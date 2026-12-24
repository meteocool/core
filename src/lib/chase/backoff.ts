/**
 * When a chase socket that failed is tried again: after 5 s, doubling to two
 * minutes. Some closes are final until the reader does something, and one is
 * final for the socket it ends; neither is tried again. Every other close, a
 * frame refused, a hello that came late and a team with too many watchers
 * among them, is.
 */

export const RETRY_FIRST_MS = 5_000;
export const RETRY_MOST_MS = 120_000;

/** The wait before the try after `failures` failures in a row (1 for the first). */
export function retryDelay(failures: number): number {
  const n = Math.max(1, Math.floor(failures));
  return Math.min(RETRY_MOST_MS, RETRY_FIRST_MS * 2 ** Math.min(n - 1, 20));
}

/** Close codes the chase API ends a socket with. */
export const CLOSE = {
  /** A frame it would not take. Tried again. */
  malformed: 4400,
  /** A wrong key or credential, or a link since replaced. */
  refused: 4401,
  /** Not allowed: removed from the team, or the team is not on the shared map. */
  forbidden: 4403,
  /** No such team, or one since deleted. */
  missing: 4404,
  /** No hello in time. Tried again. */
  late: 4408,
  /** Another socket took this member's place: final for this one. */
  replaced: 4409,
  /** Too many watchers on the team just now. Tried again. */
  crowded: 4429,
} as const;

/** Why a socket ended for good. */
export type FinalClose = "refused" | "forbidden" | "missing" | "replaced";

/** The final close a code is, or null for one that is tried again. */
export function finalClose(code: number): FinalClose | null {
  if (code === CLOSE.refused) return "refused";
  if (code === CLOSE.forbidden) return "forbidden";
  if (code === CLOSE.missing) return "missing";
  if (code === CLOSE.replaced) return "replaced";
  return null;
}
