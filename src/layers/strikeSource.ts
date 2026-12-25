import VectorSource from "ol/source/Vector";
import type Feature from "ol/Feature";
import type Point from "ol/geom/Point";
import { containsCoordinate, type Extent } from "ol/extent";
import { fromLonLat, get as getProjection } from "ol/proj";

/** How often a map with strikes on it is drawn again for their age alone, which moves in minutes. */
export const STRIKE_AGE_MS = 15_000;

/**
 * Call `draw` for the changes of `strikes` a map can show.
 *
 * The strikes are the whole world's, a few every second whatever the weather
 * here. So a change is drawn when `seen` says one of the strikes it added or
 * took out is on screen; and every STRIKE_AGE_MS when any strike is, for them
 * to grow older. The map itself takes up what it was not told of when it moves.
 */
export function onSeenChange(strikes: VectorSource, seen: (some: Feature[]) => boolean, draw: () => void) {
  let edited: Feature[] = [];
  let agedAt = 0;
  const note = ({ feature }: { feature?: Feature }) => { if (feature) edited.push(feature); };
  strikes.on("addfeature", note);
  strikes.on("removefeature", note);
  strikes.on("change", () => {
    const some = edited;
    edited = [];
    const now = Date.now();
    const due = now - agedAt >= STRIKE_AGE_MS;
    if (due) agedAt = now;
    if (seen(some) || (due && seen(strikes.getFeatures()))) draw();
  });
}

/** Whether any of `some` lies in one of `extents`. */
export const strikesWithin = (some: Feature[], extents: Extent[]) => some.some((strike) => {
  const at = (strike.getGeometry() as Point).getCoordinates();
  return extents.some((extent) => containsCoordinate(extent, at));
});

/** The strikes that can be within `km` of a place, and some in the corners round it, without going through the world's. */
export function strikesRound(strikes: VectorSource, lon: number, lat: number, km: number): Feature[] {
  const [x, y] = fromLonLat([lon, lat]);
  // A map's metres are longer than the ground's, the most at the edge nearest a pole.
  const reach = (km * 1000) / Math.cos((Math.min(85, Math.abs(lat) + km / 100) * Math.PI) / 180);
  return strikes.getFeaturesInExtent([x - reach, y - reach, x + reach, y + reach], getProjection("EPSG:3857")!);
}

/**
 * A vector source that can take many strikes for one change.
 *
 * The flat map draws its strikes in clusters (strikeCluster.ts), made again
 * on a change of the source under them. Added one at a time, the thousand
 * strikes /lightning_cache answers with were a thousand reclusterings of a
 * growing set: a third of a second of main thread on every page load, and
 * every wake. Inside `batch` features are still added and removed one by one,
 * for repeats to be refused and the oldest to make room; only the change
 * events are held back and sent as one at the end.
 */
export default class StrikeSource extends VectorSource {
  private batching = false;

  private changedInBatch = false;

  /** Run `edit`, with whatever change it makes announced once, when it is done. */
  batch(edit: () => void) {
    if (this.batching) {
      edit();
      return;
    }
    this.batching = true;
    try {
      edit();
    } finally {
      this.batching = false;
      if (this.changedInBatch) {
        this.changedInBatch = false;
        this.changed();
      }
    }
  }

  changed() {
    if (this.batching) {
      this.changedInBatch = true;
      return;
    }
    super.changed();
  }
}
