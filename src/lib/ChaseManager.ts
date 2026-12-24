import { derived, get } from "svelte/store";
import { locale } from "svelte-i18n";
import {
  archiveWindow, capLatestObservation, capTimeIndicator, cellLayerVisible, chaseMode, heldStormGroups, hiddenStormMarks, latLon,
  rulerTo, selectedStorm, zoomlevel,
} from "../stores";
import type { ChaseLayer } from "../layers/chase";
import { t } from "../locale/t";
import { liveReference } from "./cellPulse";
import { whereText } from "./closestPass";
import { showsLatestFrame } from "./freshness";
import { groundResolution, resolutionAtZoom, ringRadiiKm } from "./rangeRings";
import { stormTracks } from "./stormTrack";
import { fromSite } from "./sweepGeometry";

/**
 * Storm chasing mode over the radar map, end to end: what the chase layer
 * draws (layers/chase.ts) and when.
 *
 * Nothing while the mode is off: every subscription below is made only when
 * it comes on, and dropped when it goes. Nothing is asked of the backend
 * either way: the tracks are drawn from the storms the map already holds.
 *
 * - The tracks, for the storms as the map draws them now (lib/stormTrack.ts):
 *   only on the newest frame, live, since a past frame's storms are where
 *   they were and a track from there would point at the present.
 * - The rings round the reader, as far apart as the zoom has room for.
 * - The ruler from the reader to the point they chose in the point menu,
 *   which moves with them.
 */

/** The ruler's far end says how far and which way, with the bearing in degrees for a compass. */
export function rulerLabel(groundM: number, bearingDeg: number): string {
  return `${whereText(Math.round(groundM / 1000), bearingDeg, t)} · ${Math.round(bearingDeg) % 360}°`;
}

export default class ChaseManager {
  private unsubscribers: (() => void)[] = [];

  private readonly layer: ChaseLayer;

  private readonly stop: () => void;

  /**
   * `wanted` is false where the mode is never drawn (a screenshot); `stop`
   * ends what the mode started elsewhere, the following, when it goes off.
   */
  constructor(layer: ChaseLayer, wanted: boolean, stop: () => void) {
    this.layer = layer;
    this.stop = stop;
    chaseMode.subscribe((on) => {
      if (on && wanted) this.start();
      else this.end();
    });
  }

  private start(): void {
    if (this.unsubscribers.length) return;
    this.layer.setVisible(true);
    this.unsubscribers = [
      derived(
        [heldStormGroups, selectedStorm, hiddenStormMarks, cellLayerVisible, capTimeIndicator, capLatestObservation, archiveWindow],
        (values) => values,
      ).subscribe(([held, selection, hidden, shown, frame, newest, past]) => {
        if (!shown || past || !showsLatestFrame(frame, newest)) {
          this.layer.setTracks([]);
          return;
        }
        const reference = liveReference(null, newest > 0 ? newest * 1000 : null, Date.now());
        this.layer.setTracks(stormTracks(held.storms, { reference, selection, hidden }));
      }),
      derived([latLon, zoomlevel], (pair) => pair).subscribe(([position, zoom]) => {
        if (!position) {
          this.layer.setRings(null, []);
          return;
        }
        this.layer.setRings([position[1], position[0]], ringRadiiKm(groundResolution(resolutionAtZoom(zoom), position[0])));
      }),
      // The language too: the ruler's label names a compass point.
      derived([latLon, rulerTo, locale], (values) => values).subscribe(([position, to]) => {
        if (!position || !to) {
          this.layer.setRuler(null);
          return;
        }
        const { groundM, azimuthDeg } = fromSite(position[1], position[0], to[1], to[0]);
        this.layer.setRuler({
          from: [position[1], position[0]], bearingDeg: azimuthDeg, groundM, label: rulerLabel(groundM, azimuthDeg),
        });
      }),
    ];
  }

  private end(): void {
    if (!this.unsubscribers.length) return;
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
    this.unsubscribers = [];
    this.layer.setVisible(false);
    this.layer.setTracks([]);
    this.layer.setRings(null, []);
    this.layer.setRuler(null);
    if (get(rulerTo)) rulerTo.set(null);
    this.stop();
  }
}
