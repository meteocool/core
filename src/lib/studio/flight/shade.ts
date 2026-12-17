/**
 * Whether the aircraft is in a cloud's shadow.
 *
 * The maps of the clouds' shadows (layers/cloudShadow.ts) are of the sea's
 * level and say nothing of what is above or beside the aircraft, and reading
 * a pixel of them back would hold up the frame. So this asks the radar's
 * field itself, along the way from the aircraft to the sun: a few dozen
 * places, a few times a second.
 */
import { cloudOf } from "./weather";

/** How opaque cloud is to the sun, per km, as its own shadows are drawn (cloudscape.ts); where nothing is above any more, and how far is looked, km. */
const SHADE = { perKm: 1.15, topKm: 13, farKm: 150, firstKm: 0.3, growth: 1.08 } as const;

/**
 * How much of the sun reaches a place, 0 to 1: `at` is the reflectivity so
 * many metres east, north and up of it, `toward` the way to the sun as a
 * unit in the same, `altitude` and `base` (where cloud begins; under it
 * there is rain, which the sun shines through) metres above the sea.
 */
export function sunReaching(
  at: (east: number, north: number, up: number) => number | null, toward: readonly [number, number, number], altitude: number, base: number,
): number {
  let cloudKm = 0;
  let stride: number = SHADE.firstKm;
  for (let from: number = SHADE.firstKm; from < SHADE.farKm; from += stride, stride *= SHADE.growth) {
    const metres = (from + stride / 2) * 1000;
    const height = altitude + toward[2] * metres;
    if (height > SHADE.topKm * 1000) break;
    if (height < base) continue;
    cloudKm += cloudOf(at(toward[0] * metres, toward[1] * metres, toward[2] * metres)) * stride;
    if (cloudKm * SHADE.perKm > 5) return 0;
  }
  return Math.exp(-SHADE.perKm * cloudKm);
}
