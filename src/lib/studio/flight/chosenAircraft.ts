/**
 * The aircraft the reader flies (assets.ts): chosen in the flight's plan
 * (components/studio/flight/Preflight.svelte) and kept for the next one, on
 * this visit and after. A flight from a link is flown in the link's.
 */
import { writable } from "svelte/store";
import { aircraftId } from "./assets";
import type { AircraftId } from "./assets";

export const AIRCRAFT_KEY = "meteoair.aircraft";

function storedChoice(): AircraftId {
  try {
    return aircraftId(localStorage.getItem(AIRCRAFT_KEY)) ?? "a320";
  } catch {
    return "a320";
  }
}

export const chosenAircraft = writable<AircraftId>(storedChoice());

/** Fly this aircraft from now on; remembered. */
export function chooseAircraft(id: AircraftId): void {
  chosenAircraft.set(id);
  try {
    localStorage.setItem(AIRCRAFT_KEY, id);
  } catch {
    // Storage blocked: for this visit only.
  }
}
