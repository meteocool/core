import type { Map as OlMap } from "ol";
import type { Coordinate } from "ol/coordinate";
import { containsCoordinate } from "ol/extent";
import { byteAt, pixelIn } from "../lib/valueAt";
import { radarFrames } from "./radarFrames";
import { loadStoredTile } from "./valueTiles";

/** What the map's radar has at a point: a byte, and what its bytes mean. */
export interface RadarValue {
  encoding: string;
  byte: number;
}

/**
 * The radar value drawn at a point of the flat map, null where nothing is.
 *
 * Read from the very tiles on screen, so it is the pixel under the pointer
 * and not the measurement nearest it: of every source drawn there, the
 * topmost with an echo. The tiles in view are decoded already as a rule, and
 * loaded again where they have been let go, which is why it is a promise.
 * Null as well where the frame layer does not draw the radar
 * (`radarFrames`), whose tiles are not to be had.
 */
export async function radarValueAt(map: OlMap, at: Coordinate): Promise<RadarValue | null> {
  const resolution = map.getView().getResolution();
  const layer = radarFrames(map);
  if (!layer || resolution === undefined) return null;
  for (const slot of [...layer.slots].reverse()) {
    const { source, extent, encoding } = slot;
    const frame = slot.frames.shown;
    if (!slot.visible || !frame || (extent && !containsCoordinate(extent, at))) continue;
    const grid = source.getTileGrid()!;
    const coord = grid.getTileCoordForCoordAndZ(at, grid.getZForResolution(resolution, source.zDirection));
    const job = frame.job(coord[0], coord[1], coord[2]);
    if (job.local) continue;
    const tile = await loadStoredTile(job);
    if (!(tile instanceof Uint8Array)) continue;
    const byte = byteAt(tile, job.size, ...pixelIn(grid.getTileCoordExtent(coord), job.size, at));
    if (byte) return { encoding, byte };
  }
  return null;
}
