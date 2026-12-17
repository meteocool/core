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

export function sunNow(lon: number, lat: number): SunPlace {
  const { shown, newest } = get(cloudsTime);
  const scan = shown ?? newest;
  return sunAt(lon, lat, scan === null ? Date.now() : scan * 1000);
}

/** Which way the flight's sun stands from a place, degrees: the real one where the reader has asked for it (settings.ts). */
export const sunBearing = (lon: number, lat: number): number => (
  get(flightSettings).realSun ? sunNow(lon, lat).azimuth : SUN_BEARING
);
