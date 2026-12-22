import type BaseLayer from "ol/layer/Base";
import TileLayer, { webglSupported } from "./webglTile";
import { paintedLayer } from "./paintedTiles";
import ValueTileSource, { staleOnlyWhileLoading } from "./valueTiles";
import { satelliteAttribution } from "./attributions";
import { tileSourceUrl } from "./dwd";
import { trackTileLoads } from "../lib/tileStatus";
import { radarTileCache } from "../lib/gpuBudget";
import { cloudMapStyle, cloudMapTable } from "../lib/cloudMap";
import type { CloudMapProduct } from "../lib/cloudMap";
import type { TileIndex } from "../lib/tileIndex";

/** A satellite's picture as the API hands it: where its tiles are, and which of them it has. */
export interface CloudPicture {
  tile_id: string;
  tiles?: TileIndex | null;
  values?: { tile_id: string } | null;
}

/** Under the labels, over the base map; see through to the ground it lies on. */
const CLOUD_MAP_OPACITY = 0.8;

/**
 * One picture of the clouds' map: a byte a place, a class or a height,
 * coloured on the GPU, or here where there is no WebGL. Its tiles end at
 * zoom 5, about 2 km a pixel in Europe, as fine as the satellite sees.
 */
export function cloudMapLayer(product: CloudMapProduct, picture: CloudPicture, credit: string, bucket = "meteoradar"): BaseLayer {
  const source = trackTileLoads(new ValueTileSource({
    url: tileSourceUrl(bucket, picture.values?.tile_id ?? picture.tile_id),
    index: picture.tiles,
    attributions: [satelliteAttribution(credit)],
    minZoom: 3,
    maxZoom: 5,
    transition: 300,
    tileSize: 512,
    // Classes and steps of height, no cloud among them: a blend of two is a colour neither has.
    interpolate: false,
  }));
  const options = { zIndex: 3, opacity: CLOUD_MAP_OPACITY };
  if (!webglSupported()) return paintedLayer(source, cloudMapTable(product), options).layer;
  return staleOnlyWhileLoading(new TileLayer({ ...options, source, style: cloudMapStyle(product), cacheSize: radarTileCache(64) }));
}
