/**
 * Range rings round the reader: how far apart they are at a scale.
 *
 * Three rings at one, two and three times a step, the step a round number of
 * kilometres chosen so the rings are far enough apart on screen to read and
 * close enough that one is usually in view.
 */

/** The steps a ring may be at, km. */
export const RING_STEPS_KM: readonly number[] = [1, 2, 5, 10, 20, 50, 100, 200, 500];

/** How many rings are drawn. */
export const RING_COUNT = 3;

/** The least a step is on screen, px. */
const STEP_MIN_PX = 80;

/** Metres of ground a pixel covers at a latitude, from the map's resolution at the equator. */
export function groundResolution(resolution: number, lat: number): number {
  return resolution * Math.cos((lat * Math.PI) / 180);
}

/** The step between rings on a map of `groundResolutionM` metres a pixel, km. */
export function ringStepKm(groundResolutionM: number): number {
  const fits = RING_STEPS_KM.find((step) => (step * 1000) / groundResolutionM >= STEP_MIN_PX);
  return fits ?? RING_STEPS_KM[RING_STEPS_KM.length - 1];
}

/** The rings' radii at that scale, km, nearest first; none for a scale that is no scale. */
export function ringRadiiKm(groundResolutionM: number): number[] {
  if (!(groundResolutionM > 0)) return [];
  const step = ringStepKm(groundResolutionM);
  return Array.from({ length: RING_COUNT }, (_, index) => step * (index + 1));
}

/** The map's resolution at the equator at a zoom, metres a pixel: 256-pixel tiles, as the flat map counts zooms. */
export function resolutionAtZoom(zoom: number): number {
  return 156_543.033_928_04 / 2 ** zoom;
}
