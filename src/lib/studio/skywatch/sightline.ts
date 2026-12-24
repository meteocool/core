/**
 * Where something in the sky stands for an eye on the ground: which way it
 * is, and how high over the horizon.
 *
 * Twice. `sightOf` is where it is: along the great circle to it, over an
 * earth that curves away under it, so that a storm top 12 km up is 6.8
 * degrees over the horizon from 100 km and gone under it from 390. That is
 * what a label says. `drawnSight` is where the 3D map has it, which is where
 * a label is put: the map is a flat Mercator, on which the same top stands
 * straight over its place however far off, and north is the same way
 * everywhere.
 *
 * The two are brought together for the storms by lowering each as far as
 * the earth's curve has (`curveDropM`, lib/studio/director.ts
 * `setTrueHeights`), and by drawing heights as they are, not taller as the
 * map does. What is left between them is small and is not corrected: a
 * storm is lowered as a whole, by its middle's share, so across one 40 km
 * wide at 100 km its near and far edge are a tenth of a degree out; the
 * map's straight line east or west is not the great circle, half a degree
 * of bearing at 100 km in the middle of Europe and a degree and a half at
 * 300 (none north and south), by which a storm stands beside the bearing
 * its label says; and the ground and the
 * satellite's cloud are not lowered at all, so a far ridge stands as much
 * too high as `curveDropM` says. The air bending the light is left out, as
 * it is for the sun (flight/sun.ts): a tenth of the curve's drop the other
 * way.
 */
import { bearingDeg, distanceM, EARTH_RADIUS_M, wrap360 } from "../flight/geo";
import { flatOffset } from "../flight/marks";

const RADIANS = Math.PI / 180;

/** Where the eye is: degrees, and true metres above the sea. */
export interface Standpoint {
  lon: number;
  lat: number;
  altitude: number;
}

export interface Sight {
  /** Which way, degrees clockwise from north, 0 to 360. */
  bearing: number;
  /** How high over the level of the eye, degrees; under it below 0. */
  elevation: number;
  /** How far off over the ground, km. */
  km: number;
}

/** Where a place `altitude` true metres above the sea is from the eye, over a round earth. */
export function sightOf(eye: Standpoint, lon: number, lat: number, altitude: number): Sight {
  const along = distanceM(eye.lon, eye.lat, lon, lat);
  const turned = along / EARTH_RADIUS_M;
  const [from, to] = [EARTH_RADIUS_M + eye.altitude, EARTH_RADIUS_M + altitude];
  return {
    bearing: bearingDeg(eye.lon, eye.lat, lon, lat),
    elevation: Math.atan2(to * Math.cos(turned) - from, to * Math.sin(turned)) / RADIANS,
    km: along / 1000,
  };
}

/** How far the earth's curve has lowered what is `metres` off, seen from the ground, metres: 0.8 km at 100 km, 7 at 300. */
export const curveDropM = (metres: number): number => (metres * metres) / (2 * EARTH_RADIUS_M);

/** How far a storm standing at a place is lowered for an eye at `eye`, true metres: what the map is told (`Stage.setTrueHeights`). */
export const sunkFrom = (eye: Pick<Standpoint, "lon" | "lat">) => (lon: number, lat: number): number => (
  curveDropM(distanceM(eye.lon, eye.lat, lon, lat))
);

/**
 * Where the flat map has the same place, lowered by `sunkM`: its offset
 * from the eye in the map's own metres, north, east and down, for
 * flight/view.ts `seenFrom`. The map's metre is longer the further north,
 * and a height is drawn in the metre of where it stands.
 */
export function drawnOffset(eye: Standpoint, lon: number, lat: number, altitude: number, sunkM = 0): [number, number, number] {
  const [north, east] = flatOffset(eye.lon, eye.lat, lon, lat);
  const taller = Math.cos(eye.lat * RADIANS) / Math.cos(lat * RADIANS);
  return [north, east, eye.altitude - (altitude - sunkM) * taller];
}

/** `drawnOffset` as a sight: where in the picture's sky the place stands. */
export function drawnSight(eye: Standpoint, lon: number, lat: number, altitude: number, sunkM = 0): Sight {
  const [north, east, down] = drawnOffset(eye, lon, lat, altitude, sunkM);
  const level = Math.hypot(north, east);
  return { bearing: wrap360(Math.atan2(east, north) / RADIANS), elevation: Math.atan2(-down, level) / RADIANS, km: level / 1000 };
}
