import { DEFAULT_PRODUCT } from "./observedProduct";
import type { ObservedProduct } from "./observedProduct";
import { railFits } from "./toolRail";

/**
 * Two radar maps side by side: the tool rail splits the radar map's room in
 * two halves, the second drawing another product of the same place at the
 * same time (components/BesideMap.svelte).
 *
 * What the second half draws, and what it says where it draws nothing, is
 * decided here from plain values; RadarCapability has the frames.
 */

/**
 * The narrowest page with room for two maps: a tablet on its side. Under it,
 * the rail would cover most of the first half.
 */
export const SPLIT_MIN_WIDTH = 1000;

/** Whether a page of this size has room for two maps, and for the rail that opens and closes the second. */
export function splitFits(width: number, height: number, inApp: boolean): boolean {
  return width >= SPLIT_MIN_WIDTH && railFits(width, height, inApp);
}

/** Reflectivity near the ground or of the whole column: what an echo's height adds to. */
const FLAT: readonly ObservedProduct[] = [DEFAULT_PRODUCT, "merged", "colmax", "dmax"];

/**
 * What the second map opens on beside `first`: what it had the last time;
 * else the 18 dBZ echo top beside reflectivity, since how high the echo
 * reaches is what the lowest scan does not say and any rain has one, and the
 * column maximum while there is no echo top; and the lowest scan beside a
 * height or a weight, which is read against how hard it rains.
 *
 * Never what the first draws, nor what has no picture just now (`has`).
 */
export function besideFor(
  first: ObservedProduct, last: ObservedProduct | null, has: (product: ObservedProduct) => boolean,
): ObservedProduct {
  const wanted: Array<ObservedProduct | null> = [last, ...(FLAT.includes(first) ? ["echotop18", "colmax"] as const : []), DEFAULT_PRODUCT];
  return wanted.find((product): product is ObservedProduct => product !== null && product !== first && has(product)) ?? "echotop18";
}

/**
 * Whether playback has to take in the past for the second map to have
 * anything to show: its product has no forecast, and a loop is of nothing
 * else as a rule (lib/playbackLoop.ts).
 */
export function wantsPast(second: ObservedProduct | null): boolean {
  return second !== null && second !== DEFAULT_PRODUCT;
}

/** Why a map has no picture of its product on a step. */
export type NoPicture = "forecast" | "behind" | "gap";

/** What is known of a product on one step. */
export interface ProductOnStep {
  /** Whether the step is an observed one, rather than a forecast's. */
  observed: boolean;
  /** Whether the product has a frame of its own there. */
  frame: boolean;
  /** Whether the step is the newest, and the product too far behind it to be drawn as now (`fallsBehind`). */
  behind: boolean;
}

/**
 * Why the second map draws nothing on a step, or null where it has a picture.
 *
 * The first map draws the default where the chosen product has none. Here
 * that would pass for the product the half is named after, or draw the first
 * half's picture twice, so the half stays empty and says why. The default
 * forecasts, and has a picture wherever the timeline has a step.
 */
export function noPicture(product: ObservedProduct, { observed, frame, behind }: ProductOnStep): NoPicture | null {
  if (product === DEFAULT_PRODUCT) return null;
  if (!observed) return "forecast";
  if (behind) return "behind";
  return frame ? null : "gap";
}

/**
 * Where a pointer on one of the two maps is, in pixels from its map's
 * corner, or null where that is not over the map: over a button of the first
 * map's that stands on the second (Map.svelte). The halves are the same size
 * and look at the same ground, so it is the same place on either.
 */
export function pointerOn(pixel: readonly number[], size: readonly number[] | undefined): [number, number] | null {
  if (!size) return null;
  const [x, y] = pixel;
  return x >= 0 && y >= 0 && x <= size[0] && y <= size[1] ? [x, y] : null;
}
