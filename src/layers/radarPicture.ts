import type Map from "ol/Map";
import type { Extent } from "ol/extent";
import { getForViewAndSize, getIntersection, isEmpty } from "ol/extent";
import type { RadarFrame } from "../api";
import type { TileIndex } from "../lib/tileIndex";
import type NetworkRadarLayer from "./network";
import type { RadarDrawing } from "./radarDrawing";
import type ValueTileSource from "./valueTiles";
import type { PreviewJob, TileJob } from "./valueTiles";

/** A frame as DWD's layer draws it: its name, and which tiles it has. */
export interface DwdFrame {
  url: string;
  tiles?: TileIndex | null;
}

/**
 * What the radar of one product draws on one step, whichever map draws it:
 * DWD's frame, and a frame of each network, product of all of theirs or
 * nowcast that draws there (`RadarCapability.pictureAt`).
 */
export interface RadarPicture {
  dwd: DwdFrame | null;
  networks: Array<{ layer: NetworkRadarLayer; frame: RadarFrame }>;
}

/** The layers a map draws a picture with. */
export interface PictureLayers {
  map: Map;
  /** DWD's, or null while it has none. */
  dwd(frame: DwdFrame | null): { layer: RadarDrawing; source: ValueTileSource } | null;
  /** This map's layer for what `layer` draws. */
  network(layer: NetworkRadarLayer, frame: RadarFrame): NetworkRadarLayer;
}

/**
 * What a map draws: the whole of it, about its middle; null while it has
 * no size. `calculateExtent` centres the size on the View's centre, which
 * the tray's padding moves, and missed the tiles under the tray.
 */
export function drawnExtent(map: Map): Extent | null {
  const size = map.getSize();
  const { center, resolution, rotation } = map.getView().getState();
  return size && resolution !== undefined ? getForViewAndSize(center, resolution, rotation, size) : null;
}

/** What a picture needs where a map is looking, of each layer that draws it; null while the map has no size to look with. */
function pictureNeeds<T>(
  { dwd, networks }: RadarPicture,
  layers: PictureLayers,
  ofDwd: (source: ValueTileSource, frame: DwdFrame, extent: Extent, resolution: number) => T[],
  ofNetwork: (layer: NetworkRadarLayer, frame: RadarFrame, viewExtent: Extent, resolution: number) => T[],
): T[] | null {
  const { resolution } = layers.map.getView().getState();
  const viewExtent = drawnExtent(layers.map);
  if (!viewExtent || resolution === undefined) return null;
  const needs: T[] = [];
  const drawn = dwd && layers.dwd(dwd);
  if (dwd && drawn) {
    // Only what the layer draws: nothing outside DWD's grid is asked for.
    const layerExtent = drawn.layer.getExtent();
    const extent = layerExtent ? getIntersection(viewExtent, layerExtent) : viewExtent;
    if (!isEmpty(extent)) needs.push(...ofDwd(drawn.source, dwd, extent, resolution));
  }
  for (const { layer, frame } of networks) needs.push(...ofNetwork(layers.network(layer, frame), frame, viewExtent, resolution));
  return needs;
}

/** The tiles a picture needs where a map is looking, at its zoom, as each of its layers will ask its loader for them; at most `max` of each. */
export function pictureTiles(picture: RadarPicture, layers: PictureLayers, max: number): TileJob[] | null {
  return pictureNeeds(
    picture,
    layers,
    (source, frame, extent, resolution) => source.tileJobs(frame.url, frame.tiles, extent, resolution, max),
    (layer, frame, extent, resolution) => layer.tileJobs(frame, extent, resolution, max),
  );
}

/** The pieces of a picture's coarse preview where a map is looking (lib/previewTiles.ts). */
export function picturePreviews(picture: RadarPicture, layers: PictureLayers): PreviewJob[] | null {
  return pictureNeeds(
    picture,
    layers,
    (source, frame, extent, resolution) => source.previewJobs(frame.url, frame.tiles, extent, resolution),
    (layer, frame, extent, resolution) => layer.previewJobs(frame, extent, resolution),
  );
}
