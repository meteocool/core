import type Map from "ol/Map";
import type { RadarFrame } from "../api";
import type { TileIndex } from "../lib/tileIndex";
import { dwdLayerAt, releaseDwdLayer } from "./dwd";
import NetworkRadarLayer from "./network";
import type { Network } from "./network";
import type { NetworkCode } from "./networkHoles";
import type { RadarDrawing } from "./radarDrawing";
import { radarFrames, releaseRadarFrames } from "./radarFrames";
import type { RadarFrameLayer } from "./radarFrames";
import { picturePreviews, pictureTiles } from "./radarPicture";
import type { DwdFrame, PictureLayers, RadarPicture } from "./radarPicture";
import type ValueTileSource from "./valueTiles";
import type { PreviewJob, TileJob } from "./valueTiles";
import { NOWCAST_OPACITY } from "./ui";

/**
 * The radar on the second of two maps side by side (components/BesideMap.svelte).
 *
 * It fetches no frame and chooses none: RadarCapability hands it the picture
 * of its product for the step on screen, as it decides its own map's, and
 * asks it which tiles the steps to come need. So the one player drives both,
 * and waits for both. The tiles come decoded from the store the two maps
 * share; its textures are its own, a WebGL context's being nobody else's.
 *
 * Each layer is made with the first frame it has to draw, and there is no
 * layer for what the product never draws. Never dimmed or greyed: a single
 * radar's sweep, which the first map does that for, is not drawn on this one.
 */
export class BesideRadar {
  readonly map: Map;

  private readonly layers: PictureLayers;

  private dwd: { layer: RadarDrawing; source: ValueTileSource } | null = null;

  private readonly networks = new globalThis.Map<Network, NetworkRadarLayer>();

  private indices = new globalThis.Map<string, TileIndex | null | undefined>();

  private holes = new globalThis.Map<string, NetworkCode[]>();

  private look: { palette: string; floor: number | null } = { palette: "classic", floor: null };

  private strength = { dwd: NOWCAST_OPACITY, fade: 1 };

  constructor(map: Map) {
    this.map = map;
    this.layers = { map, dwd: (frame) => frame && this.dwdOn(frame), network: ({ network }, frame) => this.networkOn(network, frame) };
  }

  /** The layer its frames are drawn by; null where the radar is drawn by tile layers instead. */
  get frames(): RadarFrameLayer | null {
    return radarFrames(this.map);
  }

  /** Which tiles each frame DWD's layer may draw has, and which networks are cut out of it; `showing` is the one about to be shown. */
  setFrames(indices: BesideRadar["indices"], holes: BesideRadar["holes"], showing: string | undefined): void {
    this.indices = indices;
    this.holes = holes;
    this.dwd?.source.setIndices(indices);
    this.dwd?.source.setHoles(holes, showing);
  }

  /** Draw a step's picture, or nothing where it has none. */
  show(picture: RadarPicture | null): void {
    const frame = picture?.dwd ?? null;
    if (frame) this.dwdOn(frame).source.setUrl(frame.url, frame.tiles);
    this.dwd?.layer.setVisible(frame !== null);
    const shown = new globalThis.Map(picture?.networks.map(({ layer, frame: own }) => [layer.network, own]));
    for (const [network, own] of shown) this.networkOn(network, own);
    for (const [network, layer] of this.networks) layer.show(false, shown.get(network) ?? null);
  }

  /** The tiles a picture needs here, at most `max` of each layer. */
  tileJobs(picture: RadarPicture, max: number): TileJob[] {
    return pictureTiles(picture, this.layers, max) ?? [];
  }

  /** The pieces of a picture's coarse preview needed here. */
  previewJobs(picture: RadarPicture): PreviewJob[] {
    return picturePreviews(picture, this.layers) ?? [];
  }

  /** The reader's palette, and the weakest echo to draw, in dBZ. DWD's layer has them from `setDwdCmap`. */
  setLook(palette: string, floor: number | null): void {
    this.look = { palette, floor };
    for (const layer of this.networks.values()) layer.setPalette(palette, null, floor);
  }

  /** How strongly DWD's frames are drawn, and by how much every network's are faded. */
  setStrength(dwd: number, fade: number): void {
    this.strength = { dwd, fade };
    this.dwd?.layer.setOpacity(dwd);
    for (const layer of this.networks.values()) layer.setFade(fade);
  }

  private dwdOn({ url }: DwdFrame): { layer: RadarDrawing; source: ValueTileSource } {
    if (!this.dwd) {
      const [layer, source] = dwdLayerAt(this.map, url, { inked: false });
      // Until it is shown: it may be made for the tiles of a step to come.
      layer.setVisible(false);
      layer.setOpacity(this.strength.dwd);
      source.setIndices(this.indices);
      source.setHoles(this.holes, url);
      this.dwd = { layer, source };
    }
    return this.dwd;
  }

  private networkOn(network: Network, frame: RadarFrame): NetworkRadarLayer {
    let layer = this.networks.get(network);
    if (!layer) {
      layer = new NetworkRadarLayer(this.map, network, undefined, NOWCAST_OPACITY, false);
      layer.setPalette(this.look.palette, null, this.look.floor);
      layer.setFade(this.strength.fade);
      this.networks.set(network, layer);
    }
    layer.prepare(frame);
    return layer;
  }

  /** Off the map for good, with its context and every texture in it. */
  destroy(): void {
    if (this.dwd) releaseDwdLayer(this.dwd.layer);
    this.dwd = null;
    for (const layer of this.networks.values()) layer.destroy();
    this.networks.clear();
    releaseRadarFrames(this.map);
  }
}
