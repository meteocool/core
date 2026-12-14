import DataTileSource from "ol/source/DataTile";
import TileLayer from "ol/layer/Tile";
import type { Options as LayerOptions } from "ol/layer/BaseTile";
import { loadStoredTile, staleOnlyWhileLoading } from "./valueTiles";
import type ValueTileSource from "./valueTiles";
import type { ValueFrame } from "./valueTiles";
import { trackTileLoads } from "../lib/tileStatus";
import { unpackValues } from "../lib/packPixels";
import { paintValues } from "../lib/rvp6";
import type { Rgba } from "../colormaps";

/**
 * Value tiles drawn without WebGL: coloured here, a tile at a time, and drawn
 * by OpenLayers' 2D canvas.
 *
 * For a browser that hands out no WebGL context (iOS in Lockdown Mode, a GPU
 * the browser has blocked, a headless browser taking a picture of the map).
 * Everywhere else the GPU looks the colours up (layers/radarFrames.ts,
 * layers/webglTile.ts). The tiles are the same jobs, decoded, cut and kept
 * the same way, and the colours come from the same tables, so the map reads
 * the same; a palette change paints the tiles in view again.
 */

/**
 * How many painted tiles a layer keeps past those in view, which OpenLayers
 * makes room for itself. Few: a painted tile is four bytes a pixel, four
 * times the decoded tile it was painted from, which `decodedTiles` keeps.
 */
const KEPT = 16;

/** A `ValueTileSource`'s tiles as pictures, in the colours of a table. */
export class PaintedTileSource extends DataTileSource {
  private readonly values: ValueTileSource;

  private table: Rgba[];

  /** Counts the tables, so that tiles painted from one are not taken for another's. */
  private tables = 0;

  constructor(values: ValueTileSource, table: Rgba[]) {
    super({
      tileGrid: values.getTileGrid()!,
      wrapX: values.getWrapX(),
      interpolate: false,
      transition: 0,
      attributions: values.getAttributions() ?? undefined,
    });
    this.values = values;
    this.table = table;
    values.onFrame = (frame) => this.show(frame);
    this.show(values.currentFrame());
  }

  /** The colours to draw in from now on. */
  setTable(table: Rgba[]): void {
    this.table = table;
    this.tables += 1;
    this.show(this.values.currentFrame());
  }

  private show(frame: ValueFrame): void {
    const { table } = this;
    this.setLoader(async (z, x, y, { signal }) => {
      const tile = await loadStoredTile(frame.job(z, x, y), signal);
      // A blank: nothing to paint.
      if (!(tile instanceof Uint8Array)) return tile;
      const size = this.values.sizeAt(z);
      const { values, coverage } = unpackValues(tile, size * size);
      return createImageBitmap(new ImageData(paintValues(values, coverage, table), size, size));
    });
    this.setKey(`${frame.key}#table:${this.tables}`);
  }
}

/** A layer drawing `values` in the colours of `table`, with no WebGL. */
export function paintedLayer(
  values: ValueTileSource,
  table: Rgba[],
  options: Pick<LayerOptions<PaintedTileSource>, "zIndex" | "opacity" | "extent">,
): { layer: TileLayer<PaintedTileSource>; source: PaintedTileSource } {
  const source = trackTileLoads(new PaintedTileSource(values, table));
  return { layer: staleOnlyWhileLoading(new TileLayer({ ...options, source, cacheSize: KEPT })), source };
}
