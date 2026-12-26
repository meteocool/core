import Cluster from "ol/source/Cluster";
import type { Options } from "ol/source/Cluster";
import type Feature from "ol/Feature";
import type Point from "ol/geom/Point";
import type Projection from "ol/proj/Projection";
import { boundingExtent, buffer, equals, wrapAndSliceX, type Extent } from "ol/extent";
import { onSeenChange, strikesWithin } from "./strikeSource";
import type StrikeSource from "./strikeSource";

/**
 * The flat map's strikes in clusters, made of those round what is on screen.
 *
 * The strikes are the whole world's. OpenLayers' own Cluster clusters all of
 * them on every change, and has the whole map drawn again, wherever the
 * strike was. This one does so only for a change on screen, and takes the
 * strikes of another place when the layer comes to draw it.
 */
export default class StrikeCluster extends Cluster<Feature> {
  /** What the layer last asked for: the screen and a border round it. */
  private view: Extent | null = null;

  private viewProjection: Projection | null = null;

  /** The strikes last clustered, the oldest first. Nearly the next ones, and sorting those afresh was half the work with the world on screen. */
  private inOrder: Feature[] = [];

  /** Inside the layer's own drawing, which reads the clusters next and needs no telling. */
  private drawing = false;

  constructor(strikes: StrikeSource, options: Omit<Options<Feature>, "source">) {
    // Not handed over as `source`: Cluster would cluster on every change of it.
    super(options);
    this.source = strikes;
    onSeenChange(
      strikes,
      (some) => this.view !== null && strikesWithin(some, wrapAndSliceX(this.view.slice(), this.viewProjection!)),
      () => this.refresh(),
    );
  }

  loadFeatures(extent: Extent, resolution: number, projection: Projection) {
    if (this.view && resolution === this.resolution && equals(extent, this.view)) return;
    this.view = extent.slice();
    this.resolution = resolution;
    this.viewProjection = projection;
    this.drawing = true;
    try {
      this.refresh();
    } finally {
      this.drawing = false;
    }
  }

  changed() {
    if (!this.drawing) super.changed();
  }

  /** Cluster's own, for the strikes in view, the oldest first: so a new strike or a pan leaves the marks there are in place. */
  protected cluster() {
    if (!this.source || !this.view || this.resolution === undefined) return;
    const taken = new Set<Feature>();
    const inView = new Set(this.source.getFeaturesInExtent(this.view.slice(), this.viewProjection!));
    this.inOrder = [...this.inOrder.filter((strike) => inView.delete(strike)), ...inView]
      .sort((a, b) => Number(a.getId()) - Number(b.getId()));
    for (const strike of this.inOrder) {
      if (taken.has(strike)) continue;
      const around = buffer(boundingExtent([(strike.getGeometry() as Point).getCoordinates()]), this.distance * this.resolution);
      const together = this.source.getFeaturesInExtent(around).filter((near) => !taken.has(near) && taken.add(near));
      this.features.push(this.createCluster(together, around));
    }
  }
}
