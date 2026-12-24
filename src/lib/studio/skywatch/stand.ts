/**
 * How high the eye of the view from the ground is: a person's, over the
 * ground they stand on.
 *
 * The ground is the 3D map's, which has it from tiles that come in coarse
 * first and finer after, and draws it between their posts as flat pieces.
 * So the eye is stood over the highest of the ground at its place and round
 * it, asked again as the tiles come: on a slope a piece of the drawn ground
 * is higher than the place's own height, and an eye under it, or within the
 * map's nearest drawn distance of it, sees a hole where the ground is. That
 * puts it a little over 1.7 m on a hillside, which from there is not seen.
 */
import { destination } from "../flight/geo";
import type { Spot } from "./spot";

/** A standing person's eye over the ground, metres. */
export const EYE_M = 1.7;
/** How far round the place the ground is also asked for, metres: a few posts of the relief drawn at the eye's feet apart. */
const ROUND_M = 15;

/** The place and four round it, where the ground is asked for. */
export const footing = ({ lon, lat }: Spot): Array<[number, number]> => [
  [lon, lat], ...[0, 90, 180, 270].map((bearing) => destination(lon, lat, bearing, ROUND_M)),
];

/** Lower than any ground there is, metres: a height under it is a tile with nothing in it, read as one. */
const NO_GROUND_BELOW_M = -500;

/** The eye's height, true metres above the sea, over ground of these heights; null while the map has none of them. */
export function eyeAltitude(ground: ReadonlyArray<number | null>): number | null {
  const known = ground.filter((height): height is number => height !== null && Number.isFinite(height) && height > NO_GROUND_BELOW_M);
  return known.length ? Math.max(...known) + EYE_M : null;
}

/**
 * How old the radar's picture of the storms is, whole minutes: the storms
 * are drawn as the radars last saw them, some minutes ago, not as they are
 * this second. Null where there is no scan to say.
 */
export const minutesOld = (scan: number | null, nowMs: number): number | null => (
  scan === null ? null : Math.max(0, Math.round((nowMs / 1000 - scan) / 60))
);
