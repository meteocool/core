/**
 * The satellites' lightning flashes, as the map draws them: how old one is,
 * how strong that makes it, and how wide the ground it lit is on screen.
 *
 * A flash is not a strike. It is a whole discharge, in the cloud or to the
 * ground, seen from above and placed at the middle of its light, kilometres
 * from where a strike of it came down. So it is drawn as the ground it lit,
 * never as a bolt at a point.
 */

/** How long a flash stays on the map, in minutes: as long as a strike does. */
export const FLASH_MINUTES = 30;
/** Its age is told in steps of this many minutes. */
export const FLASH_STEP_MINUTES = 5;

/** How strongly a flash is drawn at an age in milliseconds, 0 to 1; 0 once it is too old. */
export function flashStrength(ageMs: number): number {
  const minutes = Math.max(0, ageMs) / 60_000;
  if (minutes >= FLASH_MINUTES) return 0;
  return 1 - (0.8 * Math.floor(minutes / FLASH_STEP_MINUTES) * FLASH_STEP_MINUTES) / FLASH_MINUTES;
}

const MIN_RADIUS = 5;
const MAX_RADIUS = 60;

/**
 * The radius in pixels of a circle as large as the ground a flash lit, in
 * whole even pixels so few styles serve them all. `resolution` is Web
 * Mercator's, metres of the projection a pixel, which stretches the ground
 * by 1 / cos(lat). Never too small to see, nor wide enough to cover a phone.
 */
export function flashRadius(areaKm2: number, resolution: number, lat: number): number {
  const metres = Math.sqrt(Math.max(0, areaKm2) / Math.PI) * 1000;
  const pixels = metres / Math.cos((lat * Math.PI) / 180) / resolution;
  return Math.max(MIN_RADIUS, Math.min(MAX_RADIUS, Math.round(pixels / 2) * 2));
}
