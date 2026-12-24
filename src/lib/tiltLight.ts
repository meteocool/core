/**
 * One radar's scan laid over a storm's volume: which of its tilts passes
 * through each point of the storm, and through which points none does.
 *
 * A radar turns once round at each of a handful of elevation angles, and
 * its beam is about a degree wide. So of a storm it sees slices, each a
 * shell of a cone as thick as the beam is wide out there: thin and close
 * together near the radar, kilometres thick and kilometres apart far from
 * it. What lies under the lowest slice, in the gaps between the upper ones
 * and in the cone straight overhead, it does not see at all.
 *
 * ## The Angle a Point Is Seen At
 *
 * The beam is bent by the standard atmosphere, which is a straight beam
 * over an earth four thirds the size (lib/sweepGeometry.ts). A point a
 * ground distance `s` out and `h` over the antenna is seen at
 *
 *     tan(angle) = ((k + h) cos(s / k) - k) / ((k + h) sin(s / k))
 *
 * `elevationDeg` is that; it is `alongBeam` the other way round. The march
 * (`TILT_GLSL`) works it out for every sample in single precision, where
 * `k + h - k` loses the metres it is after, so it uses the first terms
 * instead, `atan(h - s² / 2k, s (1 + h / k))`: `elevationNearDeg` is that
 * formula, and the tests hold the two within a hundredth of a degree of
 * each other from one kilometre out to 250. Change one, change both.
 *
 * Pure: nothing of the map's and nothing of a flight's.
 */
import { EFFECTIVE_RADIUS_M } from "./sweepGeometry";

const RAD = Math.PI / 180;

/** The most tilts a scan is lit by: more than any network's volume scan has. */
export const TILTS_MOST = 20;

/**
 * How wide a weather radar's beam is, degrees, between its half-power
 * points: one degree, as the C-band and S-band radars of the national
 * networks are built to. No network publishes its antennas' own widths in
 * what it serves, so this is the same for all of them.
 */
export const BEAM_WIDTH_DEG = 1;

/** A radar's scan, and the tilt of it that is lit. */
export interface TiltLight {
  /** Where the radar stands, and its antenna, true metres above the sea. */
  lon: number;
  lat: number;
  heightM: number;
  /** Its tilts, degrees, lowest first: `TILTS_MOST` at most. */
  tilts: readonly number[];
  /** Which of them is lit, by its place among them. */
  lit: number;
  /** How wide its beam is, degrees. */
  widthDeg: number;
  /** Whether the scan may go on over its highest tilt here: what is over that is then not known to be missed. */
  partial: boolean;
}

/** Whether two scans light a storm alike: the same radar, tilts and lit tilt; or neither is one. */
export function sameTilt(a: TiltLight | null | undefined, b: TiltLight | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.lon === b.lon && a.lat === b.lat && a.heightM === b.heightM && a.lit === b.lit && a.widthDeg === b.widthDeg && a.partial === b.partial
    && a.tilts.length === b.tilts.length && a.tilts.every((tilt, index) => tilt === b.tilts[index]);
}

/** The elevation angle a radar sees a point at, degrees: `groundM` out over the ground and `aboveM` over its antenna. */
export function elevationDeg(groundM: number, aboveM: number): number {
  const k = EFFECTIVE_RADIUS_M;
  const s = groundM / k;
  return Math.atan2((k + aboveM) * Math.cos(s) - k, (k + aboveM) * Math.sin(s)) / RAD;
}

/** The same as the march works it out (`TILT_GLSL`): the earth's curve as a drop of `s² / 2k`, and the way out a little longer that high up. */
export function elevationNearDeg(groundM: number, aboveM: number): number {
  const k = EFFECTIVE_RADIUS_M;
  return Math.atan2(aboveM - (groundM * groundM) / (2 * k), groundM * (1 + aboveM / k)) / RAD;
}

/** What a scan makes of a point: the tilt whose beam it is in, by its place; or why none sees it. */
export type TiltSeen = number | "under" | "between" | "over";

/**
 * Which tilt's beam a point seen at `angleDeg` is in: the one nearest it,
 * where it is within half a beam's width of that. Otherwise under the
 * lowest beam, over the highest, or in a gap between two.
 */
export function tiltSeeing(angleDeg: number, tilts: readonly number[], widthDeg = BEAM_WIDTH_DEG): TiltSeen {
  if (!tilts.length) return "under";
  let nearest = 0;
  for (let index = 1; index < tilts.length; index++) {
    if (Math.abs(tilts[index] - angleDeg) < Math.abs(tilts[nearest] - angleDeg)) nearest = index;
  }
  if (Math.abs(tilts[nearest] - angleDeg) <= widthDeg / 2) return nearest;
  if (angleDeg < tilts[0]) return "under";
  return angleDeg > tilts[tilts.length - 1] ? "over" : "between";
}

/** The colour of what no beam passes through, and how much of its own colour the rest of the storm keeps beside the lit tilt. */
export const TILT_UNSEEN: readonly [number, number, number] = [0.62, 0.2, 0.42];
/** And of what is over the highest tilt of a scan that may go on higher: not known to be seen, nor to be missed. */
export const TILT_UNKNOWN: readonly [number, number, number] = [0.4, 0.45, 0.55];
export const TILT_OTHERS = 0.6;

/**
 * The march's part: a sample's colour under a scan. The lit tilt's slice
 * keeps the radar's colours, brighter; what the other tilts see is greyed
 * and dimmed; what none sees is one flat colour that is none of the
 * radar's. `km` is the sample east and north of the box's centre, as the
 * wind's radar is placed (lib/volumeVelocity.ts), and `upKm` its height.
 */
export const TILT_GLSL = `
uniform vec4 uTiltRadar;              // the radar: km east and north of the box's centre, its antenna km above the sea, half its beam's width in radians
uniform float uTilts[${TILTS_MOST}];  // its tilts, radians, lowest first
uniform ivec3 uTiltLit;               // how many of them there are, which is lit, and 1 where the scan may go on over the highest

vec3 tiltColour(vec3 colour, vec2 km, float upKm) {
  float ground = max(length(km - uTiltRadar.xy), 0.001);
  float above = upKm - uTiltRadar.z;
  // The earth's curve under the bent beam: a drop of the square of the way out over twice the 4/3 earth's radius.
  float angle = atan(above - ground * ground / ${((2 * EFFECTIVE_RADIUS_M) / 1000).toFixed(1)}, ground * (1.0 + above / ${(EFFECTIVE_RADIUS_M / 1000).toFixed(1)}));
  float off = 1000.0;
  int nearest = 0;
  for (int index = 0; index < ${TILTS_MOST}; index++) {
    if (index >= uTiltLit.x) break;
    float away = abs(angle - uTilts[index]);
    if (away < off) { off = away; nearest = index; }
  }
  float grey = dot(colour, vec3(0.299, 0.587, 0.114));
  bool unknown = uTiltLit.z == 1 && uTiltLit.x > 0 && angle > uTilts[uTiltLit.x - 1];
  vec3 unseen = (unknown ? vec3(${TILT_UNKNOWN.join(", ")}) : vec3(${TILT_UNSEEN.join(", ")})) * (0.55 + 0.45 * grey);
  // The other tilts' slices keep a little of their colour, and every second one is a shade darker, so that each can be told from the next.
  vec3 others = (mix(vec3(grey), colour, 0.3) * ${TILT_OTHERS} + 0.1) * (1.0 - 0.2 * mod(float(nearest), 2.0));
  // A beam's edge over a twentieth of its width: no stair of pixels along it.
  vec3 rest = mix(others, unseen, smoothstep(uTiltRadar.w * 0.95, uTiltRadar.w * 1.05, off));
  // The lit tilt's beam is lit whole, where the tilt next to it is close enough for their beams to lie over each other too.
  float lit = abs(angle - uTilts[uTiltLit.y]);
  return mix(min(colour * 1.35 + 0.06, 1.0), rest, smoothstep(uTiltRadar.w * 0.95, uTiltRadar.w * 1.05, lit));
}
`;
