/**
 * The "new" bubble: meteoair and the clouds layer, each announced on its tile
 * in the layer switcher until the reader has been to it, and on the
 * switcher's button until the reader has been to both.
 *
 * meteoair only where the build offers the flight (src/features.ts), so its
 * bubble comes up on meteocool.com the day the flag does. It goes the first
 * time the page's words are up (components/meteoair/Landing.svelte), on the
 * website or in the apps. A flight's link that goes straight into the air
 * does not count; the page's words after it do. The clouds' goes the first
 * time their map is the one on screen, whichever way it was opened. Both stay
 * gone: the visit is kept in localStorage, which the apps' web views keep too.
 *
 * The apps draw their own layers button, so they are told (`postToNative`):
 * `layerSwitcherNew` while the button's bubble is up, `layerSwitcherNotNew`
 * once it is not, on every page load and on every change. Builds from before
 * ignore both.
 */
import { derived, writable, type Readable } from "svelte/store";
import { capabilityEnabled } from "../caps/enabled";
import { FEATURES } from "../features";
import { sharedActiveCap } from "../stores";

export const METEOAIR_SEEN_KEY = "meteoairPageSeen";
export const CLOUDS_SEEN_KEY = "cloudsLayerSeen";

/**
 * Whether something is still news: offered, and no visit on record. Storage
 * that cannot be read is a visit: a bubble that could never be put away
 * would be there on every load.
 */
export function stillNew(offered: boolean, stored: string | null | undefined): boolean {
  return offered && stored === null;
}

/** One thing announced: whether its bubble is up, and what puts it away, here and on every later load. */
function news(key: string, offered: boolean): { isNew: Readable<boolean>; seen: (now?: Date) => void } {
  const read = (): string | null | undefined => {
    try {
      return localStorage.getItem(key);
    } catch {
      return undefined;
    }
  };
  const isNew = writable(stillNew(offered, read()));
  // Visited in another tab, meteoair.html beside the map say: the bubble here goes with it.
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      if (event.key === key || event.key === null) isNew.set(stillNew(offered, read()));
    });
  }
  return {
    isNew,
    seen(now = new Date()) {
      try {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, now.toISOString());
      } catch {
        // No storage: it goes for this load only.
      }
      isNew.set(false);
    },
  };
}

// The flight needs the 3D map (McLayerSwitcher's tile).
const meteoair = news(METEOAIR_SEEN_KEY, FEATURES.meteoair && capabilityEnabled("cells3d"));
const clouds = news(CLOUDS_SEEN_KEY, capabilityEnabled("clouds"));

/** Whether meteoair's bubble is up. */
export const meteoairNew = meteoair.isNew;
/** Whether the clouds layer's bubble is up. */
export const cloudsNew = clouds.isNew;
/** Whether the layer switcher's button wears the bubble: while any of its tiles does. */
export const layersNew = derived([meteoairNew, cloudsNew], (each) => each.some(Boolean));

/** meteoair's page has had its words up. */
export const meteoairPageSeen = meteoair.seen;

sharedActiveCap.subscribe((cap) => { if (cap === "clouds") clouds.seen(); });
