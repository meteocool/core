/**
 * Asking for the view from the ground (lib/studio/skywatch/skywatch.ts), from
 * the map: at a point held down on it ("Sky from here",
 * components/PointMenu.svelte), or at the reader's own place (the 3D map's
 * Sky button, components/PeelSlider.svelte).
 *
 * As a flight from the map is asked for (lib/studio/flyFromMap.ts): onto the
 * 3D map, into Studio's mode of it with none of Studio's tools, where the
 * view comes up once the map has (components/skywatch/Skywatch.svelte, a
 * chunk of its own with all of the sky's code); and when the view is left,
 * the reader is back on the map they asked from, looking where they were.
 *
 * Where the reader stands is held here, in the page's memory, for as long
 * as the view is asked for, and is nowhere else: the map's camera, which
 * the address follows, is sent to the middle of the tenth of a degree the
 * place is in (spot.ts).
 *
 * The reader's own place is the one the map already has (its blue dot), or
 * is asked of the browser through the app's one way of asking
 * (lib/geolocation.ts), and only on the button's press. Refused, or not to
 * be had, the reader is told how to pick a place instead.
 */
import { get, writable } from "svelte/store";
import { archiveStep, frameRequest, latLon, mapView, sharedActiveCap } from "../../../stores";
import { FEATURES } from "../../../features";
import { lower } from "../../curtain";
import { geolocationToastKey, requestGeolocation } from "../../geolocation";
import { reportToast } from "../../Toast";
import { t } from "../../../locale/t";
import type { LayerManager } from "../../LayerManager";
import type Cells3DCapability from "../../../caps/Cells3DCapability";
import { closeStudio, openStudio } from "../session";
import { studioOpen } from "../store";
import { coarse } from "./spot";
import type { Spot } from "./spot";

/** The element every map is drawn into; see Map.svelte. */
const MAP_TARGET = "map";
/** The zoom the 3D map looks at the place from while it comes up. */
const ARRIVAL_ZOOM = 9;

/** A view asked for: where to stand, whether that is the reader's own place, and the way back to where it was asked from. */
export interface SkywatchRequest {
  spot: Spot;
  own: boolean;
  back: () => void;
}

/** The view asked for, until it is left; null when none is. */
export const skywatchRequest = writable<SkywatchRequest | null>(null);

const cells3dOf = (layerManager: LayerManager) => layerManager.getCapability("cells3d") as Cells3DCapability | undefined;

/** Whether the view can be asked for from the map now: where this build offers it (features.ts) and the 3D map can come up. */
export function canWatchSky(layerManager: LayerManager, failed: boolean): boolean {
  return FEATURES.skywatch && Boolean(cells3dOf(layerManager)) && !failed;
}

/** Stand at `spot` and look at the sky. */
export function watchSkyFrom(layerManager: LayerManager, spot: Spot, own = false): void {
  const cells3d = cells3dOf(layerManager);
  if (!cells3d || get(studioOpen) || get(skywatchRequest)) return;
  const from = layerManager.currentCap ?? "radar";
  const was = get(mapView);
  const moment = get(archiveStep);
  skywatchRequest.set({
    spot,
    own,
    back: () => {
      // Somewhere else by then (Back went there, say), which is where the reader is.
      if (get(sharedActiveCap) !== "cells3d") return;
      // The 3D map's camera first: the switch hands it to the flat map.
      if (was) cells3d.setCamera({ lat: was.lat, lon: was.lon, zoom: was.zoom, pitch: was.pitch ?? 0, bearing: was.bearing ?? 0 });
      layerManager.setTarget(from, MAP_TARGET);
      // At the past moment they were looking at: the switch puts the player at the window's end.
      if (moment !== null && get(archiveStep) !== null) frameRequest.set(moment);
    },
  });
  // Through black, which the view lifts once it stands (lib/curtain.ts).
  void lower().then(() => {
    if (!get(skywatchRequest)) return;
    const near = coarse(spot);
    cells3d.setCamera({ lat: near.lat, lon: near.lon, zoom: ARRIVAL_ZOOM, pitch: 60, bearing: 0 });
    layerManager.setTarget("cells3d", MAP_TARGET);
    openStudio();
  });
}

/**
 * Stand at the reader's own place: the one the map has, or the browser's
 * answer now. Where it cannot be had, the reader is told why, as the map's
 * own locate button tells them, and how to pick a place instead.
 */
export async function watchSkyHere(layerManager: LayerManager): Promise<void> {
  const known = get(latLon);
  if (known) {
    watchSkyFrom(layerManager, { lat: known[0], lon: known[1] }, true);
    return;
  }
  const result = await requestGeolocation();
  if (!result.ok) {
    reportToast(`${t(geolocationToastKey(result.reason))} ${t("skywatch.pick_instead")}`, "warning", "exclamation-triangle");
    return;
  }
  // The answer is the view's alone: the map is not told of it, which would look up the place and its forecast as its own locate button does.
  watchSkyFrom(layerManager, { lat: result.fix.lat, lon: result.fix.lon }, true);
}

/** Leave the view: Studio's mode of the map put away, and the reader back where they asked from. */
export function leaveSkywatch(): void {
  const request = get(skywatchRequest);
  if (!request) return;
  skywatchRequest.set(null);
  request.back();
  closeStudio();
}

// Studio's mode of the map gone by another way (the 3D map left, the page's Back): the view asked for goes with it.
studioOpen.subscribe((open) => {
  if (!open && get(skywatchRequest)) skywatchRequest.set(null);
});
