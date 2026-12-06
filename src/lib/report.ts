/**
 * Failures shown to the reader ("could not be loaded", a Retry button) go
 * through here. They are written to the browser console and nothing is sent
 * anywhere.
 */
import { failureKind } from "./shownFailure";
import { isAbort } from "./timedFetch";

/** Kept per surface and kind a page: a Retry or a wake asks again and fails the same way. */
const SHOWN_KEPT = 3;
const reported = new Map<string, number>();

/**
 * A failure the reader was shown, under the surface it was shown on. Not
 * logged: a request called off on purpose, and a failure while the browser
 * knows it is offline.
 */
export function reportShown(surface: string, error: unknown, context: Record<string, unknown> = {}): void {
  if (isAbort(error)) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const kind = failureKind(error);
  const key = `${surface}/${kind}`;
  const count = (reported.get(key) ?? 0) + 1;
  reported.set(key, count);
  if (count > SHOWN_KEPT) return;
  console.warn(`Shown to the reader (${surface}, ${kind}):`, error, context);
}
