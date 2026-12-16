import assert from "node:assert/strict";
import test from "node:test";
import { addMessages, init, locale } from "svelte-i18n";
import { get } from "svelte/store";
import en from "../../src/locale/en.json";
import { EMPTY_HEALTH, nextHealth } from "../../src/lib/apiHealth.ts";
import { CATCH_UP_MIN_MS, INITIAL_CONNECTION } from "../../src/lib/connectionState.ts";
import { cleanupConnectionStatus, initConnectionStatus } from "../../src/lib/connectionStatus.ts";
import { DEGRADED_TTL_MS } from "../../src/lib/degraded.ts";
import { cleanupDegradedStatus, initDegradedStatus } from "../../src/lib/degradedStatus.ts";
import { registerPageHideCleanup } from "../../src/lib/lifecycle.ts";
import { cleanupNetworkStatus, initNetworkStatus } from "../../src/lib/networkStatus.ts";
import {
  cleanupRecovery, FIRST_PROBE_MS, initRecovery, noteTransientFailure, PROBE_MS,
} from "../../src/lib/recovery.ts";
import {
  createSocketVisibilityController, SOCKET_DOWN_AFTER_MS,
} from "../../src/lib/socketVisibility.ts";
import { TRUST_MS } from "../../src/lib/status.ts";
import {
  cleanupStatusFeed, initStatusFeed, POLL_MS, refreshStatus, SOCKET_DOWN_POLL_MS,
} from "../../src/lib/statusFeed.ts";
import {
  CLOCK_JUMP_MS, cleanupWakeup, initWakeup, isPageHidden, MIN_HIDDEN_MS, onVisibilityChange, onWake,
  WAKE_DEBOUNCE_MS, WATCHDOG_INTERVAL_MS, whenVisible,
} from "../../src/lib/wakeup.ts";
import {
  apiHealth, archiveWindow, connectionStatus, degradedStatus, networkStatus, serverStatus, socketDown,
} from "../../src/stores.ts";

/**
 * Visibility gating across wakeup, statusFeed, recovery, and the live socket:
 * hidden tabs stop polling, probing, watchdog timers, and long-idle sockets
 * without marking the live connection down, then resume cleanly on return.
 */

let epoch = 1_795_000_000_000;

interface MockBrowser {
  setVisibility: (state: DocumentVisibilityState, fireEvent?: boolean) => void;
  dispatchWindow: (type: string, extra?: Record<string, unknown>) => void;
  leaveForegroundCalls: () => number;
  wakes: Array<{ reason: string; awayMs: number | null }>;
  tick: (ms: number) => Promise<void>;
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function setupBrowser(t: test.TestContext, initialVisibility: DocumentVisibilityState = "visible"): MockBrowser {
  epoch += 100_000_000;
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: epoch });

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevFetch = globalThis.fetch;

  const docListeners = new Map<string, Set<(event?: unknown) => void>>();
  const winListeners = new Map<string, Set<(event?: unknown) => void>>();
  let visibilityState: DocumentVisibilityState = initialVisibility;
  let leaveForegroundCount = 0;

  const mockDocument = {
    get visibilityState() {
      return visibilityState;
    },
    addEventListener(type: string, fn: (event?: unknown) => void) {
      let set = docListeners.get(type);
      if (!set) {
        set = new Set();
        docListeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (event?: unknown) => void) {
      docListeners.get(type)?.delete(fn);
    },
  };

  const mockWindow = {
    setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
    clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args),
    setInterval: (...args: Parameters<typeof setInterval>) => globalThis.setInterval(...args),
    clearInterval: (...args: Parameters<typeof clearInterval>) => globalThis.clearInterval(...args),
    addEventListener(type: string, fn: (event?: unknown) => void) {
      let set = winListeners.get(type);
      if (!set) {
        set = new Set();
        winListeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (event?: unknown) => void) {
      winListeners.get(type)?.delete(fn);
    },
    leaveForeground() {
      leaveForegroundCount += 1;
    },
  };

  Object.defineProperty(globalThis, "document", { value: mockDocument, configurable: true, writable: true });
  Object.defineProperty(globalThis, "window", { value: mockWindow, configurable: true, writable: true });

  archiveWindow.set(null);
  socketDown.set(false);
  serverStatus.set(null);
  apiHealth.set(EMPTY_HEALTH);

  initWakeup();
  const wakes: Array<{ reason: string; awayMs: number | null }> = [];
  const offWake = onWake((reason, awayMs) => wakes.push({ reason, awayMs }));

  t.after(() => {
    offWake();
    cleanupStatusFeed();
    cleanupRecovery();
    cleanupWakeup();
    archiveWindow.set(null);
    socketDown.set(false);
    serverStatus.set(null);
    apiHealth.set(EMPTY_HEALTH);
    globalThis.fetch = prevFetch;
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true, writable: true });
    if (prevDocument === undefined) delete (globalThis as { document?: unknown }).document;
    else Object.defineProperty(globalThis, "document", { value: prevDocument, configurable: true, writable: true });
  });

  return {
    setVisibility(state: DocumentVisibilityState, fireEvent = true) {
      visibilityState = state;
      if (!fireEvent) return;
      for (const fn of [...(docListeners.get("visibilitychange") ?? [])]) fn();
    },
    dispatchWindow(type: string, extra: Record<string, unknown> = {}) {
      for (const fn of [...(winListeners.get(type) ?? [])]) fn(extra);
    },
    leaveForegroundCalls: () => leaveForegroundCount,
    wakes,
    async tick(ms: number) {
      t.mock.timers.tick(ms);
      await settle();
    },
  };
}

test("wakeup: focus while hidden does not mark visible or flush deferred work", async (t) => {
  const browser = setupBrowser(t, "hidden");
  assert.equal(isPageHidden(), true);

  let ran = 0;
  whenVisible("poke", () => { ran += 1; });

  const changes: boolean[] = [];
  const offVis = onVisibilityChange((visible) => changes.push(visible));
  t.after(offVis);

  await browser.tick(MIN_HIDDEN_MS + 10_000);
  browser.dispatchWindow("focus");

  assert.equal(ran, 0);
  assert.deepEqual(changes, []);
  assert.equal(browser.wakes.length, 0);

  // Returning visible flushes the deferred work, notifies listeners, and wakes.
  browser.setVisibility("visible");
  assert.equal(isPageHidden(), false);
  assert.equal(ran, 1);
  assert.deepEqual(changes, [true]);
  assert.equal(browser.wakes.length, 1);
  assert.ok((browser.wakes[0].awayMs ?? 0) >= MIN_HIDDEN_MS);
});

test("wakeup: watchdog interval pauses while hidden and resets expectedAt on return", async (t) => {
  let activeIntervals = 0;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;

  const browser = setupBrowser(t, "visible");
  // Re-init after wrapping timers so we count watchdog intervals cleanly.
  cleanupWakeup();
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  globalThis.setInterval = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
    activeIntervals += 1;
    return realSetInterval(fn, ms, ...args);
  }) as typeof setInterval;
  globalThis.clearInterval = ((id: ReturnType<typeof setInterval> | undefined) => {
    if (id !== undefined) activeIntervals = Math.max(0, activeIntervals - 1);
    return realClearInterval(id);
  }) as typeof clearInterval;
  t.after(() => {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  });

  initWakeup();
  assert.equal(activeIntervals, 1, "watchdog starts while visible");

  // Hide stops the watchdog immediately and calls window.leaveForeground().
  browser.setVisibility("hidden");
  assert.equal(activeIntervals, 0, "watchdog clears immediately on hide");
  assert.equal(browser.leaveForegroundCalls(), 1);

  // Brief hide from visible (< MIN_HIDDEN_MS): returning visible restarts watchdog with fresh expectedAt.
  await browser.tick(CLOCK_JUMP_MS + WATCHDOG_INTERVAL_MS);
  browser.setVisibility("visible");
  assert.equal(activeIntervals, 1, "watchdog restarts when returning visible from brief hide");
  assert.equal(browser.wakes.length, 0);
  await browser.tick(WATCHDOG_INTERVAL_MS);
  assert.equal(browser.wakes.length, 0, "fresh expectedAt after brief hide does not false-wake");

  cleanupWakeup();
  assert.equal(activeIntervals, 0);

  // Also test starting hidden: zero watchdog timers until visible.
  browser.setVisibility("hidden", false);
  initWakeup();
  assert.equal(activeIntervals, 0, "no watchdog when starting hidden");

  await browser.tick(MIN_HIDDEN_MS - 5000);
  assert.equal(browser.wakes.length, 0);

  // Become visible before MIN_HIDDEN_MS: watchdog restarts with fresh expectedAt, no wake.
  browser.setVisibility("visible");
  assert.equal(activeIntervals, 1, "watchdog restarts when becoming visible");
  assert.equal(browser.wakes.length, 0);

  await browser.tick(WATCHDOG_INTERVAL_MS);
  assert.equal(browser.wakes.length, 0, "fresh expectedAt does not trigger clock jump on first tick");

  // Unsubscribing visibility listener stops further notifications.
  const seen: boolean[] = [];
  const off = onVisibilityChange((visible) => seen.push(visible));
  browser.setVisibility("hidden");
  off();
  browser.setVisibility("visible");
  assert.deepEqual(seen, [false]);
});

test("statusFeed: gates initial fetch and poll interval on visibility, dedupes with onWake", async (t) => {
  const browser = setupBrowser(t, "hidden");
  let statusFetches = 0;
  globalThis.fetch = (async () => {
    statusFetches += 1;
    return new Response(JSON.stringify({
      server_time: Math.floor(Date.now() / 1000),
      replay: false,
      components: [],
      notices: [],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  // Wire the same onWake status refresh App.svelte performs to verify dedupe.
  const offWake = onWake(() => { void refreshStatus(); });
  t.after(offWake);

  initStatusFeed();
  await settle();
  assert.equal(statusFetches, 0, "opening hidden must not fetch /v3/status");

  await browser.tick(POLL_MS * 2);
  assert.equal(statusFetches, 0, "hidden page must not poll /v3/status");

  // Returning visible after >= MIN_HIDDEN_MS triggers exactly one deduped fetch.
  browser.setVisibility("visible");
  await settle();
  assert.equal(statusFetches, 1, "whenVisible + onVisibilityChange + onWake dedupe to one fetch");

  // Visible polling runs at POLL_MS (stepped inside CLOCK_JUMP_MS so watchdog does not mask poll).
  for (let elapsed = 0; elapsed < POLL_MS; elapsed += WATCHDOG_INTERVAL_MS) {
    await browser.tick(Math.min(WATCHDOG_INTERVAL_MS, POLL_MS - elapsed));
  }
  assert.equal(statusFetches, 2);

  // Brief hide (< POLL_MS): stops polling while hidden, restarts without immediate refetch on return,
  // and still polls within the remaining interval so TRUST_MS never expires serverStatus.
  for (let elapsed = 0; elapsed < POLL_MS - 30_000; elapsed += WATCHDOG_INTERVAL_MS) {
    await browser.tick(Math.min(WATCHDOG_INTERVAL_MS, POLL_MS - 30_000 - elapsed));
  }
  browser.setVisibility("hidden");
  await browser.tick(10_000);
  assert.equal(statusFetches, 2);

  browser.setVisibility("visible");
  await settle();
  assert.equal(statusFetches, 2, "within POLL_MS so no extra immediate fetch on short return");
  assert.notEqual(get(serverStatus), null, "serverStatus still trusted on return");

  // Remaining time is 20s (270s - 250s); must poll before TRUST_MS (300s) expires serverStatus.
  for (let elapsed = 0; elapsed < 20_000; elapsed += WATCHDOG_INTERVAL_MS) {
    await browser.tick(Math.min(WATCHDOG_INTERVAL_MS, 20_000 - elapsed));
  }
  assert.equal(statusFetches, 3, "short hide preserves remaining poll budget before TRUST_MS expires");
  assert.notEqual(get(serverStatus), null, "serverStatus remains live across short hide");

  // Full POLL_MS while hidden: stops polling while hidden, refetches once on return.
  browser.setVisibility("hidden");
  await browser.tick(POLL_MS + 1000);
  assert.equal(statusFetches, 3, "no background polling across POLL_MS while hidden");

  browser.setVisibility("visible");
  await settle();
  assert.equal(statusFetches, 4, "elapsed interval refetches immediately on return");

  // Socket-down polling uses SOCKET_DOWN_POLL_MS while visible and pauses while hidden.
  socketDown.set(true);
  for (let elapsed = 0; elapsed < SOCKET_DOWN_POLL_MS; elapsed += WATCHDOG_INTERVAL_MS) {
    await browser.tick(Math.min(WATCHDOG_INTERVAL_MS, SOCKET_DOWN_POLL_MS - elapsed));
  }
  assert.equal(statusFetches, 5);

  browser.setVisibility("hidden");
  await browser.tick(SOCKET_DOWN_POLL_MS + 1000);
  assert.equal(statusFetches, 5, "no socket-down status polling while hidden");

  browser.setVisibility("visible");
  await settle();
  assert.equal(statusFetches, 6);

  offWake();
  cleanupStatusFeed();
  for (let elapsed = 0; elapsed < POLL_MS; elapsed += WATCHDOG_INTERVAL_MS) {
    await browser.tick(Math.min(WATCHDOG_INTERVAL_MS, POLL_MS - elapsed));
  }
  assert.equal(statusFetches, 6, "cleanupStatusFeed stops polling");

  // cleanupStatusFeed while hidden cancels any deferred initial fetch on later return visible.
  browser.setVisibility("hidden");
  initStatusFeed();
  cleanupStatusFeed();
  browser.setVisibility("visible");
  await settle();
  assert.equal(statusFetches, 6, "cleaned-up hidden feed does not fetch on return");
  assert.ok(TRUST_MS > POLL_MS);
});

test("statusFeed: catch-up pollDelay does not spin in a 0 ms loop while a fetch is still pending", async (t) => {
  const browser = setupBrowser(t, "visible");
  let resolveFetch!: (res: Response) => void;
  let fetches = 0;
  globalThis.fetch = (() => {
    fetches += 1;
    if (fetches === 1) {
      return Promise.resolve(new Response(JSON.stringify({
        server_time: Math.floor(Date.now() / 1000),
        replay: false,
        components: [],
        notices: [],
      }), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    return new Promise<Response>((resolve) => { resolveFetch = resolve; });
  }) as typeof fetch;

  initStatusFeed();
  await settle();
  assert.equal(fetches, 1);

  // Trigger a second fetch that stalls (asking remains pending), advance past SOCKET_DOWN_POLL_MS, then flip socketDown.
  const pendingPromise = refreshStatus();
  assert.equal(fetches, 2);
  for (let elapsed = 0; elapsed < SOCKET_DOWN_POLL_MS + 10_000; elapsed += WATCHDOG_INTERVAL_MS) {
    await browser.tick(Math.min(WATCHDOG_INTERVAL_MS, SOCKET_DOWN_POLL_MS + 10_000 - elapsed));
  }

  let timeoutCalls = 0;
  const realSetTimeout = globalThis.setTimeout;
  const origSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
    timeoutCalls += 1;
    return realSetTimeout(fn, ms, ...args);
  }) as typeof setTimeout;
  t.after(() => { globalThis.setTimeout = origSetTimeout; });

  // socketDown flips true while elapsed > SOCKET_DOWN_POLL_MS and asking is still pending -> schedules one 0 ms catch-up.
  socketDown.set(true);
  await browser.tick(100);
  assert.ok(timeoutCalls <= 2, `expected at most 2 setTimeout calls, got ${timeoutCalls} (0 ms spin loop)`);

  resolveFetch(new Response(JSON.stringify({
    server_time: Math.floor(Date.now() / 1000),
    replay: false,
    components: [],
    notices: [],
  }), { status: 200, headers: { "Content-Type": "application/json" } }));
  await pendingPromise;
});

test("recovery: pauses probe loop when hidden and resumes immediately on visible", async (t) => {
  const browser = setupBrowser(t, "visible");
  initRecovery();

  let up = false;
  let probes = 0;
  const ask = async () => {
    probes += 1;
    if (!up) return false;
    apiHealth.update((health) => nextHealth(health, "/v3/radar/timeseries"));
    return true;
  };
  apiHealth.update((health) => nextHealth(health, "/v3/radar/timeseries", new Error("offline")));
  noteTransientFailure("/v3/radar/timeseries", ask);

  await browser.tick(FIRST_PROBE_MS);
  assert.equal(probes, 1);

  // Hide while PROBE_MS timer is pending: zero probes run while hidden.
  browser.setVisibility("hidden");
  await browser.tick(PROBE_MS * 5);
  assert.equal(probes, 1, "no probes run while hidden");

  // Becoming visible resumes probing immediately without waiting PROBE_MS.
  up = true;
  browser.setVisibility("visible");
  await settle();
  assert.equal(probes, 2);
  assert.equal(browser.wakes.length, 1);

  // Note transient failure while already hidden: waits until visible.
  cleanupRecovery();
  initRecovery();
  up = false;
  apiHealth.update((health) => nextHealth(health, "/cells/tracks", new Error("offline")));
  browser.setVisibility("hidden");
  noteTransientFailure("/cells/tracks", ask);
  await browser.tick(FIRST_PROBE_MS + PROBE_MS * 2);
  assert.equal(probes, 2);

  browser.setVisibility("visible");
  await settle();
  assert.equal(probes, 3);
  await browser.tick(WAKE_DEBOUNCE_MS);
});

test("socketVisibility: handles hidden startup, brief hide, long hide, and native enterForeground", async (t) => {
  const browser = setupBrowser(t, "visible");
  let connected = true;
  let connects = 0;
  let disconnects = 0;

  const controller = createSocketVisibilityController({
    screenshot: false,
    isSocketDown: () => get(socketDown),
    isSocketConnected: () => connected,
    setSocketDown: (down) => socketDown.set(down),
    connectSocket: () => {
      connects += 1;
      connected = true;
      controller.onSocketConnect();
    },
    disconnectSocket: () => {
      disconnects += 1;
      connected = false;
      // socket.io emits "disconnect" synchronously on client disconnect.
      controller.socketLost();
    },
  });
  const offVis = onVisibilityChange(controller.onVisibilityChange);
  const offWake = onWake(() => controller.onWake());
  t.after(() => {
    offVis();
    offWake();
    controller.destroy();
  });

  // Brief hide (< MIN_HIDDEN_MS): does not disconnect.
  browser.setVisibility("hidden");
  await browser.tick(MIN_HIDDEN_MS - 1000);
  assert.equal(disconnects, 0);
  assert.equal(controller.isPausedForHidden(), false);
  browser.setVisibility("visible");
  await browser.tick(10_000);
  assert.equal(disconnects, 0);

  // Long hide (>= MIN_HIDDEN_MS): disconnects cleanly without setting socketDown = true.
  browser.setVisibility("hidden");
  await browser.tick(MIN_HIDDEN_MS);
  assert.equal(disconnects, 1);
  assert.equal(controller.isPausedForHidden(), true);

  await browser.tick(SOCKET_DOWN_AFTER_MS * 2);
  assert.equal(get(socketDown), false, "hidden disconnect must never mark socketDown");

  // Returning visible reconnects synchronously and clears pause flag without arming a stray outage timer.
  browser.setVisibility("visible");
  assert.equal(connects, 1);
  assert.equal(controller.isPausedForHidden(), false);

  // A real disconnect 10s after synchronous reconnect gets the full SOCKET_DOWN_AFTER_MS grace window.
  await browser.tick(10_000);
  connected = false;
  controller.socketLost();
  await browser.tick(SOCKET_DOWN_AFTER_MS - 1);
  assert.equal(get(socketDown), false, "disconnect after synchronous resume still gets full 30s grace");
  await browser.tick(1);
  assert.equal(get(socketDown), true);
  connected = true;
  controller.onSocketConnect();
  assert.equal(get(socketDown), false);

  // Brief hide (< MIN_HIDDEN_MS) with a socket drop while hidden: never marks socketDown while hidden,
  // and re-arms a fresh SOCKET_DOWN_AFTER_MS window upon returning visible.
  browser.setVisibility("hidden");
  connected = false;
  controller.socketLost();
  for (let elapsed = 0; elapsed < SOCKET_DOWN_AFTER_MS + 5000; elapsed += WATCHDOG_INTERVAL_MS) {
    await browser.tick(Math.min(WATCHDOG_INTERVAL_MS, SOCKET_DOWN_AFTER_MS + 5000 - elapsed));
  }
  assert.equal(get(socketDown), false, "disconnect during brief hide must not mark socketDown while hidden");
  browser.setVisibility("visible");
  await browser.tick(SOCKET_DOWN_AFTER_MS - 1);
  assert.equal(get(socketDown), false, "returning visible re-arms full SOCKET_DOWN_AFTER_MS grace window");
  await browser.tick(1);
  assert.equal(get(socketDown), true);
  connected = true;
  controller.onSocketConnect();
  assert.equal(get(socketDown), false);

  // Elapsed visible outage budget is preserved across a brief hide (25s visible + 10s hidden -> 5s left).
  connected = false;
  controller.socketLost();
  for (let elapsed = 0; elapsed < 25_000; elapsed += WATCHDOG_INTERVAL_MS) {
    await browser.tick(WATCHDOG_INTERVAL_MS);
  }
  assert.equal(get(socketDown), false);
  browser.setVisibility("hidden");
  await browser.tick(10_000);
  assert.equal(get(socketDown), false, "still stays false while hidden");
  browser.setVisibility("visible");
  await browser.tick(4999);
  assert.equal(get(socketDown), false);
  await browser.tick(1);
  assert.equal(get(socketDown), true, "marks socketDown after remaining 5s visible outage budget");
  connected = true;
  controller.onSocketConnect();
  assert.equal(get(socketDown), false);

  // Elapsed visible outage budget is also preserved across a long hide (>= MIN_HIDDEN_MS) if reconnect stays down.
  let longHideReconnectDown = false;
  let outageConnects = 0;
  const outageCtrl = createSocketVisibilityController({
    screenshot: false,
    isSocketDown: () => longHideReconnectDown,
    isSocketConnected: () => false,
    setSocketDown: (down) => {
      longHideReconnectDown = down;
      socketDown.set(down);
    },
    connectSocket: () => { outageConnects += 1; },
    disconnectSocket: () => {},
  });
  t.after(() => outageCtrl.destroy());
  outageCtrl.socketLost();
  for (let elapsed = 0; elapsed < 25_000; elapsed += WATCHDOG_INTERVAL_MS) {
    await browser.tick(WATCHDOG_INTERVAL_MS);
  }
  assert.equal(longHideReconnectDown, false);
  browser.setVisibility("hidden", false);
  outageCtrl.onVisibilityChange(false);
  await browser.tick(MIN_HIDDEN_MS);
  assert.equal(outageCtrl.isPausedForHidden(), true);
  assert.equal(longHideReconnectDown, false);
  browser.setVisibility("visible", false);
  outageCtrl.onVisibilityChange(true);
  assert.equal(outageConnects, 1);
  await browser.tick(4999);
  assert.equal(longHideReconnectDown, false);
  await browser.tick(1);
  assert.equal(longHideReconnectDown, true, "long hide preserves prior 25s visible outage budget");
  socketDown.set(false);

  // Native enterForeground() path: if socket stays paused when wake runs, onWake reconnects and arms socketLost().
  browser.setVisibility("hidden");
  await browser.tick(MIN_HIDDEN_MS);
  assert.equal(disconnects, 2);
  // Override connectSocket via a second controller simulating a disconnected server on wake.
  const nativeCtrl = createSocketVisibilityController({
    screenshot: false,
    isSocketDown: () => get(socketDown),
    isSocketConnected: () => false,
    setSocketDown: (down) => socketDown.set(down),
    connectSocket: () => { connects += 1; },
    disconnectSocket: () => { disconnects += 1; },
  });
  t.after(() => nativeCtrl.destroy());
  browser.setVisibility("hidden", false);
  nativeCtrl.onVisibilityChange(false);
  await browser.tick(MIN_HIDDEN_MS);
  assert.equal(nativeCtrl.isPausedForHidden(), true);
  browser.setVisibility("visible", false);
  nativeCtrl.onWake();
  assert.equal(nativeCtrl.isPausedForHidden(), false);
  assert.equal(connects, 2);
  await browser.tick(SOCKET_DOWN_AFTER_MS);
  assert.equal(get(socketDown), true, "re-armed socketLost marks socketDown if reconnect fails after return");

  // Starting hidden: paused immediately, zero connects or socketDown until visible.
  socketDown.set(false);
  browser.setVisibility("hidden", false);
  let startConnects = 0;
  const hiddenStartCtrl = createSocketVisibilityController({
    screenshot: false,
    isSocketDown: () => get(socketDown),
    isSocketConnected: () => false,
    setSocketDown: (down) => socketDown.set(down),
    connectSocket: () => { startConnects += 1; },
    disconnectSocket: () => {},
  });
  t.after(() => hiddenStartCtrl.destroy());
  hiddenStartCtrl.socketLost();
  assert.equal(hiddenStartCtrl.isPausedForHidden(), true);
  await browser.tick(SOCKET_DOWN_AFTER_MS * 2);
  assert.equal(get(socketDown), false);
  assert.equal(startConnects, 0);

  browser.setVisibility("visible", false);
  hiddenStartCtrl.onVisibilityChange(true);
  assert.equal(hiddenStartCtrl.isPausedForHidden(), false);
  assert.equal(startConnects, 1);
});

test("bfcache: persisted pagehide/pageshow restores wakeup, status polling, socket and offline tracking without duplicates", async (t) => {
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  addMessages("en", en);
  void init({ fallbackLocale: "en", initialLocale: "en" });
  void locale.set("en");
  let online = true;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      get onLine() {
        return online;
      },
    },
  });

  const browser = setupBrowser(t, "visible");
  cleanupWakeup();

  let statusFetches = 0;
  globalThis.fetch = (async () => {
    statusFetches += 1;
    return new Response(JSON.stringify({
      server_time: Math.floor(Date.now() / 1000),
      replay: false,
      components: [],
      notices: [],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  let activeIntervals = 0;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  globalThis.setInterval = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
    activeIntervals += 1;
    return origSetInterval(fn, ms, ...args);
  }) as typeof setInterval;
  globalThis.clearInterval = ((id: ReturnType<typeof setInterval> | undefined) => {
    if (id !== undefined) activeIntervals = Math.max(0, activeIntervals - 1);
    return origClearInterval(id);
  }) as typeof clearInterval;

  t.after(() => {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
    cleanupConnectionStatus();
    cleanupDegradedStatus();
    cleanupNetworkStatus();
    connectionStatus.set(INITIAL_CONNECTION);
    degradedStatus.set({ degraded: false, reasons: [] });
    networkStatus.set({ online: true, effectiveType: null, isSlow: false });
    if (prevNavDesc) Object.defineProperty(globalThis, "navigator", prevNavDesc);
    else delete (globalThis as { navigator?: unknown }).navigator;
  });

  initNetworkStatus();
  initDegradedStatus();
  initConnectionStatus();
  initWakeup();
  initRecovery();
  initStatusFeed();

  const offPageHide = registerPageHideCleanup();
  const win = window;
  const onFeedHide = (event: unknown) => {
    if (!(event as { persisted?: boolean } | undefined)?.persisted) cleanupStatusFeed();
  };
  win.addEventListener("pagehide", onFeedHide);
  t.after(() => {
    offPageHide();
    win.removeEventListener("pagehide", onFeedHide);
  });

  let connected = true;
  let connects = 0;
  let disconnects = 0;
  const socketCtrl = createSocketVisibilityController({
    screenshot: false,
    isSocketDown: () => get(socketDown),
    isSocketConnected: () => connected,
    setSocketDown: (down) => socketDown.set(down),
    connectSocket: () => {
      connects += 1;
      connected = true;
      socketCtrl.onSocketConnect();
    },
    disconnectSocket: () => {
      disconnects += 1;
      connected = false;
      socketCtrl.socketLost();
    },
  });
  const offVis = onVisibilityChange(socketCtrl.onVisibilityChange);
  const offWake = onWake(() => {
    socketCtrl.onWake();
    void refreshStatus();
  });
  t.after(() => {
    offVis();
    offWake();
    socketCtrl.destroy();
  });

  await settle();
  assert.equal(get(connectionStatus).state, "online");
  assert.equal(statusFetches, 1);
  // degradedStatus (1) + wakeup watchdog (1) + statusFeed poll (1)
  assert.equal(activeIntervals, 3);

  // Navigate away into bfcache: pagehide with persisted=true keeps listeners intact.
  browser.setVisibility("hidden");
  browser.dispatchWindow("pagehide", { persisted: true });
  await browser.tick(MIN_HIDDEN_MS);
  assert.equal(disconnects, 1);
  assert.equal(activeIntervals, 1, "watchdog and status poll stopped while hidden");

  // Back restore: pageshow(persisted=true) when visibilityState is visible (even without visibilitychange).
  browser.setVisibility("visible", false);
  browser.dispatchWindow("pageshow", { persisted: true });
  await settle();

  assert.equal(browser.wakes.at(-1)?.reason, "bfcache restore");
  assert.equal(connects, 1, "socket reconnected once on bfcache restore");
  assert.equal(activeIntervals, 2, "watchdog resumed without duplicate intervals while statusFeed schedules remaining poll delay");
  assert.equal(statusFetches, 2, "status polled once on restore");

  // Once the remaining poll window elapses, statusFeed switches back to its steady interval.
  for (let elapsed = 0; elapsed < POLL_MS; elapsed += WATCHDOG_INTERVAL_MS) {
    await browser.tick(WATCHDOG_INTERVAL_MS);
  }
  assert.equal(statusFetches, 3, "statusFeed resumes periodic polling after restore");
  assert.equal(activeIntervals, 3, "degraded + watchdog + statusFeed intervals active without duplicates");

  // Taking the browser offline after Back must immediately transition connectionStatus to offline.
  online = false;
  browser.dispatchWindow("offline");
  assert.equal(get(connectionStatus).state, "offline");

  // Coming back online recovers to catching-up and fires a single wake after debounce window.
  await browser.tick(WAKE_DEBOUNCE_MS);
  online = true;
  browser.dispatchWindow("online");
  assert.equal(get(connectionStatus).state, "catching-up");
  assert.equal(browser.wakes.at(-1)?.reason, "back online");
  await browser.tick(3_000);
  assert.equal(get(connectionStatus).state, "online");

  // Second bfcache round-trip where connectivity drops while frozen in bfcache (no offline event).
  await browser.tick(WAKE_DEBOUNCE_MS);
  browser.setVisibility("hidden");
  browser.dispatchWindow("pagehide", { persisted: true });
  await browser.tick(MIN_HIDDEN_MS);
  online = false;
  browser.setVisibility("visible", false);
  browser.dispatchWindow("pageshow", { persisted: true });
  await settle();

  assert.equal(get(connectionStatus).state, "offline", "pageshow refreshes navigator.onLine changed while in bfcache");
  assert.equal(connects, 2);
  assert.equal(activeIntervals, 2, "repeated bfcache restores do not stack watchdog intervals");

  // Recover back online.
  await browser.tick(WAKE_DEBOUNCE_MS);
  online = true;
  browser.dispatchWindow("online");
  await browser.tick(3_000);
  assert.equal(get(connectionStatus).state, "online");

  // Persisted pagehide WITHOUT visibilitychange:
  // 1) pageshow settles catching-up -> online once CATCH_UP_MIN_MS elapsed in bfcache,
  //    and resets watchdog baseline so no duplicate clock-jump wake fires.
  await browser.tick(WAKE_DEBOUNCE_MS);
  online = false;
  browser.dispatchWindow("offline");
  online = true;
  browser.dispatchWindow("online");
  assert.equal(get(connectionStatus).state, "catching-up");

  await browser.tick(WAKE_DEBOUNCE_MS);
  const wakesBeforeFreeze = browser.wakes.length;
  browser.dispatchWindow("pagehide", { persisted: true });
  t.mock.timers.setTime(Date.now() + CATCH_UP_MIN_MS + CLOCK_JUMP_MS + WATCHDOG_INTERVAL_MS);
  browser.dispatchWindow("pageshow", { persisted: true });
  await settle();

  assert.equal(browser.wakes.length, wakesBeforeFreeze + 1);
  assert.equal(browser.wakes.at(-1)?.reason, "bfcache restore");
  assert.equal(get(connectionStatus).state, "online", "pageshow settles catching-up once deadline elapsed in bfcache");

  await browser.tick(WATCHDOG_INTERVAL_MS + 1000);
  assert.equal(browser.wakes.length, wakesBeforeFreeze + 1, "watchdog does not fire duplicate clock-jump wake after bfcache restore");

  // 2) pageshow refreshes expired degraded state immediately when DEGRADED_TTL_MS elapsed in bfcache.
  await browser.tick(WAKE_DEBOUNCE_MS);
  apiHealth.update((health) => nextHealth(health, "/v3/radar/timeseries", new Error("500")));
  assert.equal(get(degradedStatus).degraded, true);
  assert.equal(get(connectionStatus).state, "degraded");

  browser.dispatchWindow("pagehide", { persisted: true });
  t.mock.timers.setTime(Date.now() + DEGRADED_TTL_MS + 1000);
  browser.dispatchWindow("pageshow", { persisted: true });
  await settle();

  assert.equal(get(degradedStatus).degraded, false, "pageshow refreshes expired degraded state immediately");
  assert.equal(get(connectionStatus).state, "catching-up", "clearing degraded transitions connectionStatus to catching-up");
  await browser.tick(CATCH_UP_MIN_MS + 500);
  assert.equal(get(connectionStatus).state, "online");

  // Final unload (persisted=false) tears everything down cleanly.
  const wakesBeforeUnload = browser.wakes.length;
  browser.dispatchWindow("pagehide", { persisted: false });
  assert.equal(activeIntervals, 0, "final unload clears all intervals");
  online = false;
  browser.dispatchWindow("offline");
  assert.equal(get(connectionStatus).state, "online", "cleaned-up listeners ignore post-unload events");
  browser.dispatchWindow("pageshow", { persisted: true });
  assert.equal(browser.wakes.length, wakesBeforeUnload);
});
