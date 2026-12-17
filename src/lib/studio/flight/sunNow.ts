/**
 * The sun over a place for the flight as it is now: where it stood when the
 * radar saw the storms that are flown through, which for an earlier window
 * is that window's sun and not today's.
 */
import { get } from "svelte/store";
import { cloudsTime } from "../../../stores";
import { flightSettings } from "./settings";
import { SUN_BEARING } from "./spawn";
import { sunAt, type SunPlace } from "./sun";

/** The time the flight's sky is drawn for, ms since the epoch: the radar's, or now while there is none. */
export function skyTime(): number {
  const { shown, newest } = get(cloudsTime);
  const scan = shown ?? newest;
  return scan === null ? Date.now() : scan * 1000;
}

export const sunNow = (lon: number, lat: number): SunPlace => sunAt(lon, lat, skyTime());

/** Which way the flight's sun stands from a place, degrees: the real one where the reader has asked for it (settings.ts). */
export const sunBearing = (lon: number, lat: number): number => (
  get(flightSettings).realSun ? sunNow(lon, lat).azimuth : SUN_BEARING
);
