/**
 * How much of the map has rain on it, from the radar tiles drawn there: what
 * a dry map is told by (lib/stations.ts `stationsByDefault`).
 */

/** The weakest echo that counts as rain, about 0.1 mm/h: what is under it is mostly clutter. */
export const RAIN_DBZ = 7;

/** The same as a value tile's byte (lib/rvp6.ts). */
const RAIN_BYTE = (RAIN_DBZ + 32.5) * 2;

/** Every how many pixels of a tile, each way, one is looked at. */
const STRIDE = 4;

/** A reflectivity tile on the map: its ground, and its packed values (lib/packPixels.ts), or null for a blank. */
export interface EchoTile {
  extent: number[];
  size: number;
  packed: Uint8Array | null;
}

/** The share of `view`, in the tiles' own units, with rain on it, 0 to 1. */
export function echoShare(tiles: readonly EchoTile[], view: readonly number[]): number {
  const [west, south, east, north] = view;
  const area = (east - west) * (north - south);
  if (!(area > 0)) return 0;
  let rain = 0;
  for (const { extent, size, packed } of tiles) {
    if (!packed) continue;
    const pixel = (extent[2] - extent[0]) / size;
    // A tile cut along an antialiased edge has its coverage as a second byte.
    const bands = packed.length === size * size * 2 ? 2 : 1;
    let found = 0;
    for (let row = STRIDE >> 1; row < size; row += STRIDE) {
      const y = extent[3] - (row + 0.5) * pixel;
      if (y < south || y > north) continue;
      for (let column = STRIDE >> 1; column < size; column += STRIDE) {
        const x = extent[0] + (column + 0.5) * pixel;
        if (x >= west && x <= east && packed[(row * size + column) * bands] >= RAIN_BYTE) found += 1;
      }
    }
    rain += found * (pixel * STRIDE) ** 2;
  }
  return Math.min(1, rain / area);
}
