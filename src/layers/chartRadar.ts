import type Map from "ol/Map";
import { archiveStep, radarColorScheme } from "../stores";
import type RadarCapability from "../caps/RadarCapability";
import { dwdLayerAt, releaseDwdLayer } from "./dwd";
import NetworkRadarLayer, { NETWORKS } from "./network";
import { ALL_NETWORKS, liveNetworks } from "./networkHoles";
import type { NetworkCode } from "./networkHoles";
import { releaseRadarFrames } from "./radarFrames";
import type { RadarDrawing } from "./radarDrawing";
import type ValueTileSource from "./valueTiles";

/**
 * The radar map's reflectivity on a map of its own beside it: the flight
 * plan's chart. The same frames, drawn by the same layers in the palette the
 * reader chose, DWD's cut where another network's are drawn; the newest as
 * they come, or the step on screen of a past window.
 *
 * It asks for no frame itself: what there is to show is the radar map's to
 * say (`RadarCapability.observedNow`), whether or not that map is in view.
 */
export class ChartRadar {
  private readonly map: Map;

  private readonly radar: RadarCapability;

  private dwd: { layer: RadarDrawing; source: ValueTileSource } | null = null;

  private readonly networks: NetworkRadarLayer[];

  private readonly unsubscribe: Array<() => void>;

  constructor(map: Map, radar: RadarCapability) {
    this.map = map;
    this.radar = radar;
    this.networks = NETWORKS.map((network) => new NetworkRadarLayer(map, network));
    this.unsubscribe = [
      radar.addObserver((subject) => {
        if (subject === "grid" || subject === "networks") this.show();
      }),
      archiveStep.subscribe(() => this.show()),
      // DWD's is restyled with the radar map's (`setDwdCmap`).
      radarColorScheme.subscribe((palette) => this.networks.forEach((network) => network.setPalette(palette))),
    ];
  }

  /** Draw what the radar map has now; nothing while it has nothing. */
  private show(): void {
    const now = this.radar.observedNow();
    if (now) {
      if (!this.dwd) {
        const [layer, source] = dwdLayerAt(this.map, now.url);
        this.dwd = { layer, source };
      }
      // Live, every network's ground is its own, frame or none; of a past step, only where it has one.
      const cut: NetworkCode[] = now.live ? liveNetworks() : ALL_NETWORKS.filter((code) => now.networks[code]);
      this.dwd.source.remember(now.url, now.tiles);
      this.dwd.source.setHoles(new globalThis.Map([[now.url, cut]]), now.url);
    }
    this.dwd?.layer.setVisible(now !== null);
    for (const network of this.networks) network.show(false, now?.networks[network.network.code] ?? null);
  }

  /** Off the map for good. */
  destroy(): void {
    for (const stop of this.unsubscribe) stop();
    if (this.dwd) releaseDwdLayer(this.dwd.layer);
    this.dwd = null;
    for (const network of this.networks) network.destroy();
    releaseRadarFrames(this.map);
  }
}
