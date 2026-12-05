import { isPageHidden, MIN_HIDDEN_MS } from "./wakeup";

/** How long a socket may stay down before the map switches to polling and says so. */
export const SOCKET_DOWN_AFTER_MS = 30_000;

export interface SocketVisibilityOptions {
  screenshot: boolean;
  isSocketDown: () => boolean;
  isSocketConnected: () => boolean;
  setSocketDown: (down: boolean) => void;
  connectSocket: () => void;
  disconnectSocket: () => void;
}

export interface SocketVisibilityController {
  isPausedForHidden: () => boolean;
  onSocketConnect: () => void;
  socketLost: () => void;
  onVisibilityChange: (visible: boolean) => void;
  onWake: () => void;
  destroy: () => void;
}

/**
 * Coordinates the live radar socket across hidden/visible transitions.
 *
 * Brief alt-tabs (< MIN_HIDDEN_MS) keep the socket connected to avoid
 * reconnect churn while preserving elapsed visible outage time; longer hides
 * intentionally disconnect without marking `socketDown = true`, then
 * reconnect and re-arm `socketLost()` on return.
 */
export function createSocketVisibilityController(options: SocketVisibilityOptions): SocketVisibilityController {
  const {
    screenshot,
    isSocketDown,
    isSocketConnected,
    setSocketDown,
    connectSocket,
    disconnectSocket,
  } = options;

  let socketPausedForHidden = !screenshot && isPageHidden();
  let socketDownTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
  let hideDisconnectTimer: ReturnType<typeof globalThis.setTimeout> | undefined;
  let visibleOutageSince: number | null = null;
  let outageElapsedMs = 0;

  function clearSocketDownTimer() {
    if (socketDownTimer === undefined) return;
    globalThis.clearTimeout(socketDownTimer);
    socketDownTimer = undefined;
  }

  function clearHideDisconnectTimer() {
    if (hideDisconnectTimer === undefined) return;
    globalThis.clearTimeout(hideDisconnectTimer);
    hideDisconnectTimer = undefined;
  }

  function resetOutageBudget() {
    visibleOutageSince = null;
    outageElapsedMs = 0;
  }

  function pauseOutageBudget() {
    if (visibleOutageSince !== null) {
      outageElapsedMs += Math.max(0, Date.now() - visibleOutageSince);
      visibleOutageSince = null;
    }
    clearSocketDownTimer();
  }

  function socketLost() {
    if (screenshot || socketPausedForHidden || socketDownTimer !== undefined || isSocketDown() || isSocketConnected() || isPageHidden()) {
      return;
    }
    const now = Date.now();
    visibleOutageSince ??= now;
    const elapsed = outageElapsedMs + Math.max(0, now - visibleOutageSince);
    const remaining = Math.max(0, SOCKET_DOWN_AFTER_MS - elapsed);
    socketDownTimer = globalThis.setTimeout(() => {
      socketDownTimer = undefined;
      if (socketPausedForHidden || isPageHidden() || isSocketConnected()) return;
      resetOutageBudget();
      setSocketDown(true);
    }, remaining);
  }

  function onSocketConnect() {
    clearSocketDownTimer();
    resetOutageBudget();
    setSocketDown(false);
  }

  function resumeFromHidden() {
    if (screenshot) return;
    clearHideDisconnectTimer();
    if (socketPausedForHidden) {
      socketPausedForHidden = false;
      connectSocket();
    }
    socketLost();
  }

  function onVisibilityChange(visible: boolean) {
    if (screenshot) return;
    if (visible) {
      resumeFromHidden();
      return;
    }
    pauseOutageBudget();
    if (socketPausedForHidden || hideDisconnectTimer !== undefined) return;
    hideDisconnectTimer = globalThis.setTimeout(() => {
      hideDisconnectTimer = undefined;
      if (!isPageHidden()) return;
      socketPausedForHidden = true;
      clearSocketDownTimer();
      disconnectSocket();
    }, MIN_HIDDEN_MS);
  }

  function destroy() {
    clearHideDisconnectTimer();
    clearSocketDownTimer();
    resetOutageBudget();
  }

  return {
    isPausedForHidden: () => socketPausedForHidden,
    onSocketConnect,
    socketLost,
    onVisibilityChange,
    onWake: resumeFromHidden,
    destroy,
  };
}
