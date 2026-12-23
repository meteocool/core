/**
 * The light round a storm a flight sees through (layers/stormOutline.ts), in
 * time: how far it has come up since the storm was picked, and where on its
 * way round the pulse that runs along it is; and what it runs round.
 */

/** How long the outline takes to come up, seconds, and the pulse for one lap of it: slow enough to follow. */
const RISE_S = 0.6;
export const LAP_S = 3.2;

export interface OutlineMoment {
  /** How much of the outline is there, 0 to 1. */
  shown: number;
  /** How far round the pulse is, 0 to 1, from the top. */
  lap: number;
  /** How bright the pulse is over the rest: 0 for a reader who asks for less motion, whose outline is there at once and stays as it is. */
  pulse: number;
  /**
   * Whether it is to be drawn again for its own sake, though nothing else
   * moves: over a paused flight it comes up and goes round once, and rests.
   */
  moving: boolean;
}

/** The outline `seconds` after its storm was picked. */
export function outlineAt(seconds: number, still: boolean): OutlineMoment {
  if (still) return { shown: 1, lap: 0, pulse: 0, moving: false };
  const rise = Math.min(1, Math.max(0, seconds / RISE_S));
  const turns = Math.max(0, seconds) / LAP_S;
  return { shown: rise * rise * (3 - 2 * rise), lap: turns % 1, pulse: 1, moving: turns < 1 };
}

/** What the pulse runs round: the storm's middle in the picture and how wide and tall it is there, 0 to 1 across it and up it. */
export type Surround = readonly [x: number, y: number, wide: number, tall: number];

/** How long it takes to follow the storm most of the way, seconds: a newer scan of it is another size at once, and the pulse is not to jump. */
const FOLLOW_S = 0.5;
/** The least it is wide or tall. */
const LEAST = 0.01;

/** What is round these points of the picture, which may lie well outside it; null for none. */
export function surround(points: ReadonlyArray<readonly [number, number]>): Surround | null {
  if (!points.length) return null;
  const across = points.map(([x]) => Math.min(2, Math.max(-1, x)));
  const up = points.map(([, y]) => Math.min(2, Math.max(-1, y)));
  const [west, east, foot, top] = [Math.min(...across), Math.max(...across), Math.min(...up), Math.max(...up)];
  return [(west + east) / 2, (foot + top) / 2, Math.max(LEAST, east - west), Math.max(LEAST, top - foot)];
}

/** `was`, as it follows `is` over `seconds`. */
export function followed(was: Surround, is: Surround, seconds: number): Surround {
  const share = 1 - Math.exp(-Math.max(0, seconds) / FOLLOW_S);
  const [x, y, wide, tall] = is.map((value, i) => was[i] + (value - was[i]) * share);
  return [x, y, wide, tall];
}
