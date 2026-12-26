/**
 * When and over what a flight is flown, as its deck says it
 * (components/studio/flight/FlightWhenWhere.svelte).
 */
import { sunAt } from "./sun";

/** The sun's height at sunset, degrees: its upper edge on the horizon, the air's bending of its light counted in. */
const SUNSET = -0.833;

/** Whether the sun is down over a place at `ms` since the epoch: when a flight without the real night (night.ts) is lit as it was not. */
export const sunDown = (lon: number, lat: number, ms: number): boolean => sunAt(lon, lat, ms).elevation < SUNSET;

/** A newest scan older than this, seconds, is not live: the volumes trail the radar by a few minutes of every five. */
const LIVE_S = 20 * 60;

/** Whether the weather flown through is the sky's now: the newest scan, a fresh one, of no past window and no recording. */
export function flownLive(
  { shown, newest }: { shown: number | null; newest: number | null },
  past: boolean,
  replayed: boolean,
  now: number,
): boolean {
  return !past && !replayed && shown === null && newest !== null && now - newest < LIVE_S;
}

/** Flown further than this, metres, the place under the aircraft is looked up again. */
const PLACE_M = 3000;

/** Further than this from where it was looked up, metres, a place is another one: put there by N, or its next lookup is long in coming. */
const PLACE_GONE_M = 25_000;

function metresFrom(from: { lon: number; lat: number }, lon: number, lat: number): number {
  const north = (lat - from.lat) * 111_320;
  const east = ((lon - from.lon + 540) % 360 - 180) * 111_320 * Math.cos((lat * Math.PI) / 180);
  return Math.hypot(north, east);
}

/** Whether the aircraft has flown far enough from where its place was last looked up, or it never was. */
export const placeOutdated = (asked: { lon: number; lat: number } | null, lon: number, lat: number): boolean => (
  !asked || metresFrom(asked, lon, lat) > PLACE_M
);

/** Whether the aircraft is so far from where the place shown was looked up that it says nothing of where it is. */
export const placeGone = (shownFor: { lon: number; lat: number }, lon: number, lat: number): boolean => metresFrom(shownFor, lon, lat) > PLACE_GONE_M;
