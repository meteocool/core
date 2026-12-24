import { EARTH_RADIUS_M } from "./sweepGeometry";

/**
 * Points on the sphere a distance and a bearing from another: what a ring
 * round a place and a line from it are drawn from. The way back, a distance
 * and a bearing between two points, is `fromSite` (lib/sweepGeometry.ts).
 *
 * Degrees throughout, [lon, lat]; pure, and free of the map.
 */

export type LonLat = [number, number];

const RAD = Math.PI / 180;

/** Where `groundM` along `bearingDeg`, clockwise from north, from a point ends. */
export function destination(lon: number, lat: number, bearingDeg: number, groundM: number): LonLat {
  const phi1 = lat * RAD;
  const lambda1 = lon * RAD;
  const theta = bearingDeg * RAD;
  const delta = groundM / EARTH_RADIUS_M;
  const phi2 = Math.asin(Math.sin(phi1) * Math.cos(delta) + Math.cos(phi1) * Math.sin(delta) * Math.cos(theta));
  const lambda2 = lambda1 + Math.atan2(
    Math.sin(theta) * Math.sin(delta) * Math.cos(phi1),
    Math.cos(delta) - Math.sin(phi1) * Math.sin(phi2),
  );
  return [lambda2 / RAD, phi2 / RAD];
}

/**
 * A circle of `groundM` round a point: `segments` steps clockwise from its
 * northernmost point, which is also its last, so the ring is closed.
 */
export function ringAround(lon: number, lat: number, groundM: number, segments = 128): LonLat[] {
  const points: LonLat[] = [];
  for (let i = 0; i <= segments; i++) points.push(destination(lon, lat, (360 * i) / segments, groundM));
  return points;
}

/** The straightest line over the ground from a point, `groundM` along `bearingDeg`, in `segments` steps. */
export function lineFrom(lon: number, lat: number, bearingDeg: number, groundM: number, segments = 32): LonLat[] {
  const points: LonLat[] = [];
  for (let i = 0; i <= segments; i++) points.push(destination(lon, lat, bearingDeg, (groundM * i) / segments));
  return points;
}
