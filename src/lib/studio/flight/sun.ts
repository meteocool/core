/**
 * Where the sun stands over a place at a time.
 *
 * The low-precision formulas of the Astronomical Almanac: within about a
 * hundredth of a degree for a century either side of 2000, where the sun's
 * disc is half a degree across. Refraction is left out: it lifts the sun by
 * half a degree at the horizon and by a tenth at five degrees, under which
 * the flight does not let it (light.ts).
 */

const RADIANS = Math.PI / 180;
/** Noon, universal time, on 1 January 2000: where the formulas count days from. */
const J2000_MS = Date.UTC(2000, 0, 1, 12);

export interface SunPlace {
  /** How high over the horizon, degrees; under it below 0. */
  elevation: number;
  /** Which way, degrees clockwise from north, 0 to 360. */
  azimuth: number;
}

/** Where the sun stands, seen from a place, at `ms` since the epoch. */
export function sunAt(lon: number, lat: number, ms: number): SunPlace {
  const days = (ms - J2000_MS) / 86_400_000;
  const anomaly = (357.529 + 0.98560028 * days) * RADIANS;
  const longitude = (280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RADIANS;
  const tilt = (23.439 - 3.6e-7 * days) * RADIANS;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  // How far the place has turned past the sun.
  const hour = ((18.697374558 + 24.06570982441908 * days) * 15 + lon) * RADIANS - ascension;
  const phi = lat * RADIANS;
  const elevation = Math.asin(Math.sin(phi) * Math.sin(declination) + Math.cos(phi) * Math.cos(declination) * Math.cos(hour));
  const azimuth = Math.atan2(
    -Math.sin(hour) * Math.cos(declination),
    Math.sin(declination) * Math.cos(phi) - Math.cos(declination) * Math.cos(hour) * Math.sin(phi),
  ) / RADIANS;
  return { elevation: elevation / RADIANS, azimuth: (azimuth + 360) % 360 };
}

/** The way to the sun from its place in the sky: a unit east, north and up. */
export function sunward({ elevation, azimuth }: SunPlace): [number, number, number] {
  const level = Math.cos(elevation * RADIANS);
  return [level * Math.sin(azimuth * RADIANS), level * Math.cos(azimuth * RADIANS), Math.sin(elevation * RADIANS)];
}

/** The angle between two places of the sun, degrees. */
export function sunApart(a: SunPlace, b: SunPlace): number {
  const [one, other] = [sunward(a), sunward(b)];
  return Math.acos(Math.min(1, Math.max(-1, one[0] * other[0] + one[1] * other[1] + one[2] * other[2]))) / RADIANS;
}
