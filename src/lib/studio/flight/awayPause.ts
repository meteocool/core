import { writable } from "svelte/store";

/** Whether the reader turned off pausing when the page goes out of sight: kept for the next visit too. */
const KEEP_FLYING_KEY = "studioFlightKeepsFlyingAway";

function storedPausesAway(): boolean {
  try {
    return localStorage.getItem(KEEP_FLYING_KEY) !== "1";
  } catch {
    return true;
  }
}

/** Whether the flight pauses itself when the page goes out of sight: on unless the reader turned it off on the pause screen. */
export const flightPausesAway = writable(storedPausesAway());

/** Pause when the page goes out of sight, or fly on; remembered. */
export function setFlightPausesAway(pauses: boolean): void {
  flightPausesAway.set(pauses);
  try {
    if (pauses) localStorage.removeItem(KEEP_FLYING_KEY);
    else localStorage.setItem(KEEP_FLYING_KEY, "1");
  } catch {
    // Storage blocked: for this visit only.
  }
}
