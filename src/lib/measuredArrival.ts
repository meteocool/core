/**
 * When a storm gets to the other end of a line measured from it: the tool
 * rail's Measure, for a line with an end on a storm (MeasureManager.ts).
 *
 * The storm's way there is worked out as for the player's line about a
 * thunderstorm on its way (lib/stormApproach.ts), and holds only while it
 * keeps moving as it does. That line speaks up by itself, so it is kept for
 * the storms most likely to arrive; here the reader picked the storm and the
 * place and asked, so any storm with a steady motion is answered for, one
 * that passes to the side as well, further ahead and with a wider span.
 *
 * Pure: the words are here, the asking for storms is not.
 */
import type { Translate } from "./cellPlacement";
import { HORIZON_MIN } from "./closestPass";
import { arrivalOf, courseOf, kmFromStorm, MAX_AGE_MIN, MAX_STRAY_KM, MIN_TRACKED_MIN } from "./stormApproach";
import type { TrackedStorm } from "./stormApproach";

type LonLat = readonly [number, number];

/** An end this near a storm's edge is on it, km: the outline is of its heavy rain, and a finger is wide. */
export const ON_STORM_KM = 6;
/** Passing no further to the side than this, it gets there: the outline is no nearer the truth, km. */
const THERE_KM = 2;
/** Passing further off than this, it is headed somewhere else, km. */
const PASSES_KM = 15;
/** A storm slower than this grows and dies where it is, and its direction is mostly its shape changing. */
const MIN_KMH = 10;
/** The span of time given is as wide as it was found to need to be up to here, and widens with the wait after it. */
const WIDER_AFTER_MIN = 30;

export type Arrival =
  /** It gets there, or passes `km` to the side, between two times, unix seconds: the same twice for one. */
  | { kind: "there"; from: number; to: number }
  | { kind: "passes"; km: number; from: number; to: number }
  /** It has been, or goes elsewhere. */
  | { kind: "elsewhere" }
  /** Headed there, but too far ahead to give a time. */
  | { kind: "far" }
  /** Too new, too slow, too erratic or not seen lately: there is no motion to go by. */
  | { kind: "unclear" };

/** The storm a point is on: the one whose edge is nearest, if any is near enough. */
export function stormAt(storms: readonly TrackedStorm[], point: LonLat): TrackedStorm | null {
  let nearest: TrackedStorm | null = null;
  let within = ON_STORM_KM;
  for (const storm of storms) {
    const km = kmFromStorm(storm, point);
    if (km <= within) [nearest, within] = [storm, km];
  }
  return nearest;
}

/** When `storm` gets to `point`; null for a point it is over, to which there is no way to go. */
export function arrivalAt(storm: TrackedStorm, point: LonLat, now: number): Arrival | null {
  if (kmFromStorm(storm, point) === 0) return null;
  const course = courseOf(storm, point, now);
  if (!course || course.speedKmh < MIN_KMH || course.strayKm > MAX_STRAY_KM
    || course.trackedMin < MIN_TRACKED_MIN || course.ageMin > MAX_AGE_MIN) return { kind: "unclear" };
  // Level with the point already in its newest frame, not since: that would be arriving about now.
  if (course.leadMin + course.ageMin <= 0 || course.missKm > PASSES_KM) return { kind: "elsewhere" };
  if (course.leadMin > HORIZON_MIN) return { kind: "far" };
  const times = arrivalOf(course.leadMin, now, Math.max(1, course.leadMin / WIDER_AFTER_MIN));
  return course.missKm <= THERE_KM ? { kind: "there", ...times } : { kind: "passes", km: Math.round(course.missKm), ...times };
}

/** It in words: "Storm there around 16:40". */
export function arrivalText(arrival: Arrival, t: Translate, locale?: string | null, timeZone?: string): string {
  const clock = (at: number) => new Date(at * 1000)
    .toLocaleTimeString(locale ?? "en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
  if (arrival.kind === "far") return t("tools.arrival.far", { values: { minutes: HORIZON_MIN } });
  if (arrival.kind !== "there" && arrival.kind !== "passes") return t(`tools.arrival.${arrival.kind}`);
  const { from, to } = arrival;
  const km: Record<string, number> = arrival.kind === "passes" ? { km: arrival.km } : {};
  return from === to
    ? t(`tools.arrival.${arrival.kind}_around`, { values: { ...km, time: clock(from) } })
    : t(`tools.arrival.${arrival.kind}_between`, { values: { ...km, from: clock(from), to: clock(to) } });
}
