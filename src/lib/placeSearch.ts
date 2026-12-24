/**
 * Whether the place search is open, and what opened it (PlaceSearch.svelte).
 *
 * Apart from the component, so that what cannot find the reader (the locate
 * button, the page's start) can offer them the search instead.
 */
import { get, writable } from "svelte/store";
import type { GeolocationFailureReason } from "./geolocation";

/** The open search, and why the reader's own location is not to be had, when that is what opened it. Null while shut. */
export const placeSearch = writable<{ because: GeolocationFailureReason | null } | null>(null);

/** Whether the search is on screen to be opened: the radar map's only. Written by the component. */
export const placeSearchOffered = writable(false);

/** The page opened without the reader's location and with nowhere else to look: point at the search. */
export const placeSuggested = writable(false);

/** Open the search in place of a location that failed. False where there is none on screen, for the caller to say so itself. */
export function searchInstead(because: GeolocationFailureReason): boolean {
  if (!get(placeSearchOffered)) return false;
  placeSearch.set({ because });
  return true;
}
