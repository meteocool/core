/**
 * Following the reader on the map: the rules, apart from the map and the
 * browser (lib/FollowController.ts has those).
 *
 * Following keeps the reader in the middle, and the way they are going at the
 * top while they are going anywhere. A pan by hand pauses it, since the reader
 * is looking at something else, and the button brings it back.
 */

/** `paused`: positions still arrive and move the dot, the map is left alone. */
export type FollowState = "off" | "following" | "paused";

/** What the button does next: start, stop, or pick up again after a pan. */
export function toggled(state: FollowState): FollowState {
  return state === "following" ? "off" : "following";
}

/** A pan by hand: following waits. */
export function panned(state: FollowState): FollowState {
  return state === "following" ? "paused" : state;
}

/** Slower than this a device's course is noise: 1.5 m/s, a brisk walk. */
export const COURSE_MIN_MS = 1.5;

export interface CourseLike {
  heading?: number | null;
  speed?: number | null;
}

/**
 * The way the reader is going, degrees clockwise from north, or null when
 * the device does not say or is too slow for it to mean anything: a phone
 * standing still reports whatever it last had, or NaN.
 */
export function courseOf(coords: CourseLike): number | null {
  const { heading, speed } = coords;
  if (heading == null || speed == null || !Number.isFinite(heading) || !Number.isFinite(speed)) return null;
  return speed >= COURSE_MIN_MS ? ((heading % 360) + 360) % 360 : null;
}

/** The reader's own motion, for what is worked out against it; null without a course. */
export function motionOf(coords: CourseLike): { headingDeg: number; speedKmh: number } | null {
  const headingDeg = courseOf(coords);
  return headingDeg === null ? null : { headingDeg, speedKmh: (coords.speed ?? 0) * 3.6 };
}

/**
 * The map's rotation, radians, that puts a course at the top, reached the
 * short way round from the rotation it has: a turn through north does not
 * spin the map the long way.
 */
export function rotationFor(courseDeg: number, current: number): number {
  const target = (-courseDeg * Math.PI) / 180;
  const turn = ((((target - current) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
  return current + turn;
}

/** A turn smaller than this is not followed: the map would never sit still. */
export const TURN_MIN_DEG = 5;

/** Whether the map turns from `current` radians to put `courseDeg` at the top. */
export function turns(courseDeg: number, current: number): boolean {
  return Math.abs(rotationFor(courseDeg, current) - current) >= (TURN_MIN_DEG * Math.PI) / 180;
}

/**
 * Whether a move that ended with the reader `offsetPx` from the middle of
 * the map was a pan away from them: a finger that only zoomed leaves them
 * about where they were.
 */
export const PAN_MIN_PX = 32;
export function pannedAway(offsetPx: number): boolean {
  return offsetPx > PAN_MIN_PX;
}
