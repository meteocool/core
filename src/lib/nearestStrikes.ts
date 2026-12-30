/**
 * Where the tool rail's Lightning takes the map: the lightning nearest its
 * middle, and not the one strike but the middle of those around it, so the
 * storm is on screen rather than its edge.
 *
 * Only lightning on screen or not far off it: the strikes are the whole
 * world's, and there is always a storm somewhere.
 *
 * Pure, in the strikes' own coordinates: EPSG:3857 metres, which are longer
 * than the ground's by 1 / cos(latitude).
 */

const EARTH_RADIUS_M = 6_378_137;

/** How far from the map's middle lightning still counts as near, on screen or not, in metres on the ground. */
export const NEAR_M = 400_000;
/** How far around the nearest strike the others count as the same storm's, in metres on the ground. */
export const SAME_STORM_M = 30_000;

const stretch = (at: readonly number[]) => Math.cosh(at[1] / EARTH_RADIUS_M);

/** How far from `centre` lightning counts, on a map that reaches `inView` from it. */
const reachOf = (centre: readonly number[], inView: number) => Math.max(inView, NEAR_M * stretch(centre));

/** The box every strike `nearestStrikes` could use is in, for a source to look up rather than hand over the world's. */
export function strikeSearchBox([x, y]: readonly number[], inView = 0): [number, number, number, number] {
  const reach = reachOf([x, y], inView);
  const all = reach + SAME_STORM_M * stretch([x, Math.abs(y) + reach]);
  return [x - all, y - all, x + all, y + all];
}

/**
 * The middle of the strikes nearest `centre`, or null with none near it.
 * `inView` is how far from `centre` the map on screen reaches.
 */
export function nearestStrikes(
  centre: readonly number[], strikes: readonly (readonly number[])[], inView = 0,
): [number, number] | null {
  const from = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let nearest: readonly number[] | null = null;
  let away = reachOf(centre, inView);
  for (const strike of strikes) {
    const distance = from(strike, centre);
    if (distance <= away) [nearest, away] = [strike, distance];
  }
  if (nearest === null) return null;
  const seed = nearest;
  const storm = strikes.filter((strike) => from(strike, seed) <= SAME_STORM_M * stretch(seed));
  const mean = (axis: 0 | 1) => storm.reduce((sum, strike) => sum + strike[axis], 0) / storm.length;
  return [mean(0), mean(1)];
}
