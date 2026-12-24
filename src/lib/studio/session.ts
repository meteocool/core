/**
 * Going into meteocool Studio and coming back out.
 *
 * Studio borrows the 3D map: its peel becomes a setting of the scene's, which
 * a keyframe may put anywhere. Leaving hands it back as it was, so a reader
 * who only looked in finds the map they left; and with it the map's style,
 * if Studio left the storms in one only it offers (lib/cloudStyle.ts).
 */
import { get } from "svelte/store";
import { cloudStyle, peelLevel, peelManual } from "../../stores";
import { isMapStyle, mapStyleOf } from "../cloudStyle";
import { isHandheld } from "../gpuBudget";
import { flightPlanAsked, flightRequest, studioOpen, tourRequest } from "./store";
import { curtainDown, lower } from "../curtain";

/** The peel as the reader had it before Studio took it. */
let peelBefore: { manual: boolean; level: number } | null = null;

/**
 * Whether Studio's tools are offered: on a desktop. They are a panel, a
 * timeline and a pointer's precision, and a scene's scans are more volumes
 * than a phone's memory holds (lib/gpuBudget.ts).
 *
 * Not what the flight's own page asks (components/meteoair/Landing.svelte):
 * it opens Studio for the flight alone, on a phone as well. A flight needs
 * none of those tools, is flown by thumbs where there are no keys
 * (components/studio/flight/TouchControls.svelte), and holds the newest
 * scan's volumes and no other, as the 3D map does by itself.
 */
export const studioOffered = (): boolean => !isHandheld();

export function openStudio(): void {
  if (get(studioOpen)) return;
  peelBefore = { manual: get(peelManual), level: get(peelLevel) };
  studioOpen.set(true);
}

/**
 * Straight to the flight's plan, Studio's tools or not: the 3D map's own way
 * to fly (`flightPlanAsked`). Through black, which the plan lifts once it is up.
 */
export function openFlightPlan(): void {
  if (get(studioOpen) || curtainDown()) return;
  void lower().then(() => {
    if (get(studioOpen)) return;
    flightPlanAsked.set(true);
    openStudio();
  });
}

/**
 * The tour of the storm at a place (lib/studio/tour). From Studio, in place
 * of its tools until it ends. From outside it, Studio is opened for the tour
 * alone, its tools unseen, and closed when the tour ends, with `back` run
 * after: the tour cuts storms with Studio's planes and tilts the camera as
 * far as Studio does.
 */
export function openTour(at: { lon: number; lat: number }, back?: () => void): void {
  if (get(tourRequest)) return;
  if (get(studioOpen)) {
    tourRequest.set({ ...at, alone: false });
    return;
  }
  tourRequest.set({ ...at, alone: true, back });
  openStudio();
}

export function closeStudio(): void {
  // A flight asked for and not flown yet goes with Studio, and is not flown the next time it opens.
  flightRequest.set(null);
  flightPlanAsked.set(false);
  if (!get(studioOpen)) {
    tourRequest.set(null);
    return;
  }
  studioOpen.set(false);
  // After Studio itself: put away first, a tour alone would show Studio's tools for the moment between.
  tourRequest.set(null);
  if (peelBefore) {
    peelLevel.set(peelBefore.level);
    peelManual.set(peelBefore.manual);
  }
  peelBefore = null;
  // A style only Studio offers goes with it: the map is back in the reader's own.
  if (!isMapStyle(get(cloudStyle))) {
    cloudStyle.set(mapStyleOf(typeof window === "undefined" ? null : window.settings?.get("layer3dStyle")));
  }
}
