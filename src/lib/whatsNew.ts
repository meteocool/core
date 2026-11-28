/**
 * The "new" bubble: meteoair announced on the layer switcher's button and on
 * its tile in the switcher, until the reader has been to its page.
 *
 * Only where the build offers the flight (src/features.ts), so the bubble
 * comes up on meteocool.com the day the flag does. It goes the first time
 * the page's words are up (components/meteoair/Landing.svelte), on the
 * website or in the apps, and stays gone: the visit is kept in localStorage,
 * which the apps' web views keep too. A flight's link that goes straight
 * into the air does not count; the page's words after it do.
 *
 * The apps draw their own layers button, so they are told (`postToNative`):
 * `layerSwitcherNew` while the bubble is up, `layerSwitcherNotNew` once it
 * is not, on every page load and on every change. Builds from before ignore
 * both.
 */
import { writable } from "svelte/store";
import { capabilityEnabled } from "../caps/enabled";
import { FEATURES } from "../features";

export const METEOAIR_SEEN_KEY = "meteoairPageSeen";

/**
 * Whether meteoair is still news: offered, and no visit on record. Storage
 * that cannot be read is a visit: a bubble that could never be put away
 * would be there on every load.
 */
export function stillNew(offered: boolean, stored: string | null | undefined): boolean {
  return offered && stored === null;
}

function readSeen(): string | null | undefined {
  try {
    return localStorage.getItem(METEOAIR_SEEN_KEY);
  } catch {
    return undefined;
  }
}

/** The flight in this build, which needs the 3D map (McLayerSwitcher's tile). */
const offered = FEATURES.meteoair && capabilityEnabled("cells3d");

/** Whether the bubble is up. */
export const meteoairNew = writable(stillNew(offered, readSeen()));

/** The page's words have been up: the bubble goes, here and on every later load. */
export function meteoairPageSeen(now = new Date()): void {
  try {
    if (localStorage.getItem(METEOAIR_SEEN_KEY) === null) localStorage.setItem(METEOAIR_SEEN_KEY, now.toISOString());
  } catch {
    // No storage: it goes for this load only.
  }
  meteoairNew.set(false);
}

// The page open in another tab, meteoair.html beside the map: the map's bubble goes with it.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === METEOAIR_SEEN_KEY || event.key === null) meteoairNew.set(stillNew(offered, readSeen()));
  });
}
