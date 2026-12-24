/**
 * How a storm stands to the reader: how far its centre is and which way, and
 * how near it comes and when, if both keep moving as they move now.
 *
 * Worked out here, from the storm's position, heading and speed against the
 * reader's position (and motion, when the reader is moving). `closestPass` is
 * the one way in, so an answer from elsewhere can take its place.
 *
 * It says no more than it knows. A storm's centre is a point inside something
 * kilometres across, and its motion is the last few scans': distances are
 * whole kilometres, times the nearest five minutes, and past `HORIZON_MIN`
 * nothing is said of a pass at all.
 */
import type { Translate } from "./cellPlacement";
import { compassPoint } from "./srvMotion";
import { fromSite } from "./sweepGeometry";

/** A storm slower than this has no pass to speak of. */
export const PASS_MIN_KMH = 5;
/** Two motions closer than this keep their distance: neither nearing nor leaving. */
const CLOSING_MIN_KMH = 2;
/** Minutes are said to the nearest this many. */
export const PASS_ROUND_MIN = 5;
/** A pass further off than this is not said: no storm keeps its motion that long. */
export const HORIZON_MIN = 90;
/** A storm's position older than this is not carried forward. */
const MAX_AGE_MIN = 20;

/** Something at a place, moving or not: `headingDeg` is where it goes, clockwise from north. */
export interface Moving {
  lon: number;
  lat: number;
  headingDeg?: number | null;
  speedKmh?: number | null;
}

export type Pass =
  /** Still nearing: how near the centre comes, and in how long. */
  | { kind: "approaching"; closestKm: number; inMinutes: number }
  /** As near as it gets, about now. */
  | { kind: "passing"; closestKm: number }
  | { kind: "away" };

export interface ClosestPass {
  /** The storm's centre from the reader now, whole km. */
  distanceKm: number;
  /** The bearing from the reader to it, degrees clockwise from north. */
  bearingDeg: number;
  /** Null when there is nothing to say: no motion, none between the two, or too far ahead. */
  pass: Pass | null;
}

const RAD = Math.PI / 180;

/** A heading and speed as km/h east and north; null without both. */
function velocity(of: Moving): [number, number] | null {
  if (of.headingDeg == null || of.speedKmh == null || !Number.isFinite(of.headingDeg) || !Number.isFinite(of.speedKmh)) return null;
  return [of.speedKmh * Math.sin(of.headingDeg * RAD), of.speedKmh * Math.cos(of.headingDeg * RAD)];
}

/**
 * The storm against the reader, at `now`. `seenAt` is when the storm was at
 * its position, ms: it is carried along its motion to `now` first.
 */
export function closestPass(storm: Moving & { seenAt?: number | null }, reader: Moving, now: number): ClosestPass {
  const { groundM, azimuthDeg } = fromSite(reader.lon, reader.lat, storm.lon, storm.lat);
  // The storm from the reader on a flat sheet, km east and north: at these
  // distances the sphere adds less than the storm's centre is known to.
  let east = (groundM / 1000) * Math.sin(azimuthDeg * RAD);
  let north = (groundM / 1000) * Math.cos(azimuthDeg * RAD);
  const stormMotion = velocity(storm);
  const moves = stormMotion !== null && (storm.speedKmh ?? 0) >= PASS_MIN_KMH;
  const ageMin = storm.seenAt == null ? 0 : (now - storm.seenAt) / 60_000;
  if (moves && ageMin > 0 && ageMin <= MAX_AGE_MIN) {
    east += stormMotion[0] * (ageMin / 60);
    north += stormMotion[1] * (ageMin / 60);
  }
  const distance = Math.hypot(east, north);
  const answer: ClosestPass = {
    distanceKm: Math.round(distance),
    bearingDeg: distance > 0 ? ((Math.atan2(east, north) / RAD) + 360) % 360 : 0,
    pass: null,
  };
  if (!moves || ageMin > MAX_AGE_MIN) return answer;
  const readerMotion = velocity(reader) ?? [0, 0];
  const closingEast = stormMotion[0] - readerMotion[0];
  const closingNorth = stormMotion[1] - readerMotion[1];
  const closing2 = closingEast ** 2 + closingNorth ** 2;
  if (closing2 < CLOSING_MIN_KMH ** 2) return answer;
  const minutes = (-(east * closingEast + north * closingNorth) / closing2) * 60;
  if (minutes < -PASS_ROUND_MIN / 2) return { ...answer, pass: { kind: "away" } };
  if (minutes <= PASS_ROUND_MIN / 2) return { ...answer, pass: { kind: "passing", closestKm: answer.distanceKm } };
  if (minutes > HORIZON_MIN) return answer;
  const closestKm = Math.round(Math.hypot(east + closingEast * (minutes / 60), north + closingNorth * (minutes / 60)));
  return {
    ...answer,
    pass: { kind: "approaching", closestKm, inMinutes: Math.round(minutes / PASS_ROUND_MIN) * PASS_ROUND_MIN },
  };
}

/** How far and which way, as words: "23 km NE". */
export function whereText(distanceKm: number, bearingDeg: number, t: Translate): string {
  return t("chase.where", { values: { km: distanceKm, direction: t(`storm.compass.${compassPoint(bearingDeg)}`) } });
}

/** The pass as words, or null when there is nothing to say. */
export function passText(pass: Pass | null, t: Translate): string | null {
  if (!pass) return null;
  if (pass.kind === "away") return t("chase.pass.away");
  if (pass.kind === "passing") return t("chase.pass.now");
  return t("chase.pass.approaching", { values: { minutes: pass.inMinutes, km: pass.closestKm } });
}
