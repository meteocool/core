/**
 * One of the chase API's sockets, kept open: hello first, then whatever it
 * sends, and when it fails, another try after a wait that doubles
 * (lib/chase/backoff.ts). A close the API means as final ends it for good.
 *
 * The page only ever says hello. Nothing else is sent on either socket.
 *
 * The socket's constructor and the timers are handed in, so the tests run it
 * on a socket and a clock of their own.
 */
import { finalClose, retryDelay } from "./backoff";
import type { FinalClose } from "./backoff";

export type LiveStatus =
  /** The first try, not yet answered. */
  | { state: "connecting" }
  /** Answered, and listening. */
  | { state: "live" }
  /** Failed, and waiting to try again. */
  | { state: "retrying" }
  /** Closed for good by the API. */
  | { state: "ended"; why: FinalClose };

export interface LiveDeps {
  /** The socket's constructor; null where there is none, and nothing is opened. */
  WebSocket: (new (url: string) => WebSocket) | null;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}

export interface LiveOptions {
  url: string;
  /** The first frame. */
  hello: string;
  /** A frame that came; true when it was one of the API's, which is what makes the socket live. */
  onFrame: (frame: string) => boolean;
  onStatus: (status: LiveStatus) => void;
  deps: LiveDeps;
}

export interface Live {
  /** Close it, and try no more. */
  close(): void;
}

/** A socket that has opened and said nothing for this long is taken as a failed one, ms. */
export const ANSWER_WITHIN_MS = 15_000;

export const browserDeps = (): LiveDeps => ({
  WebSocket: typeof WebSocket === "undefined" ? null : WebSocket,
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
});

export function openLive({ url, hello, onFrame, onStatus, deps }: LiveOptions): Live {
  let socket: WebSocket | null = null;
  let closed = false;
  let failures = 0;
  let live = false;
  let retry: unknown = null;
  let silence: unknown = null;

  const quiet = () => {
    if (silence !== null) deps.clearTimeout(silence);
    silence = null;
  };

  /** This try is over: wait and make the next, unless the close was final. */
  const failed = (code: number) => {
    quiet();
    socket = null;
    live = false;
    if (closed) return;
    const final = finalClose(code);
    if (final) {
      closed = true;
      onStatus({ state: "ended", why: final });
      return;
    }
    failures += 1;
    onStatus({ state: "retrying" });
    retry = deps.setTimeout(() => {
      retry = null;
      connect();
    }, retryDelay(failures));
  };

  function connect() {
    if (closed || !deps.WebSocket) return;
    let mine: WebSocket;
    try {
      mine = new deps.WebSocket(url);
    } catch {
      failed(0);
      return;
    }
    socket = mine;
    let over = false;
    const end = (code: number) => {
      if (over) return;
      over = true;
      if (socket === mine) failed(code);
    };
    mine.onopen = () => {
      if (socket !== mine) return;
      mine.send(hello);
      silence = deps.setTimeout(() => {
        silence = null;
        try {
          mine.close();
        } catch {
          // Already closing.
        }
        end(0);
      }, ANSWER_WITHIN_MS);
    };
    mine.onmessage = (event: MessageEvent) => {
      if (socket !== mine || typeof event.data !== "string") return;
      if (!onFrame(event.data)) return;
      quiet();
      failures = 0;
      if (live) return;
      live = true;
      onStatus({ state: "live" });
    };
    mine.onclose = (event: CloseEvent) => end(event.code);
    // An error is followed by a close, which says why.
    mine.onerror = () => undefined;
  }

  onStatus({ state: "connecting" });
  connect();

  return {
    close() {
      closed = true;
      quiet();
      if (retry !== null) deps.clearTimeout(retry);
      retry = null;
      const mine = socket;
      socket = null;
      try {
        mine?.close();
      } catch {
        // Not open yet, or already closing.
      }
    },
  };
}
