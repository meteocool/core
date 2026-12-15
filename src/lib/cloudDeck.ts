/**
 * The satellite's cloud deck, as a flight draws it under the radar's clouds:
 * where there is cloud, how high its top is, and where it is taken to begin.
 *
 * A radar sees the cloud that rains; a satellite sees the top of every
 * cloud, rain or not. On an overcast day without rain the radar's sky is
 * empty and the satellite's is full. Its tiles (`height-64m-u8`) say how high
 * the cloud's top is over each place, in 64 m steps above the sea, and
 * nothing of where the cloud begins. So the deck is drawn from a base made
 * up here (`deckBaseM`) to the top it measured: opaque and white, or a
 * streaked veil where the top is high enough to be cirrus (`DECK_CIRRUS`).
 *
 * The arithmetic is here, free of the map and of WebGL, so it can be stated
 * in a test: which tiles round the aircraft (`deckBlock`), how they are put
 * together (`deckMosaic`), and the base. Drawing it is layers/scenicPass.ts,
 * fetching it lib/studio/flight/cloudCover.ts.
 */
import { deepestZoom, hasTile, type TileIndex } from "./tileIndex";

/** The tiles' encoding this reads: a frame in another is not drawn. */
export const DECK_ENCODING = "height-64m-u8";
/** What a tile's byte counts in: metres above the sea a step. 0 is no cloud top. */
export const DECK_STEP_M = 64;
/** The highest a byte can say, metres: the top of the box a deck is drawn in. */
export const DECK_CEILING_M = 255 * DECK_STEP_M;
/** How deep a tile's zoom goes when its frame does not say. */
export const DECK_ZOOM = 5;
/** Tiles each way in a deck. */
export const DECK_TILES = 2;

/**
 * How deep a deck is under its top, by how high that is: a low cloud's
 * (its top under 2 km), a middle one's (under 6 km) and a high one's; eased
 * from one to the next over `DECK_DEPTH_EASE_M` round where they meet.
 */
export const DECK_DEPTHS: ReadonlyArray<{ below: number; depthM: number }> = [
  { below: 2000, depthM: 600 },
  { below: 6000, depthM: 1000 },
  { below: Infinity, depthM: 1500 },
];
/**
 * Over how many metres of its top a deck's depth eases from one of
 * `DECK_DEPTHS` to the next. Changed at once, a deck whose top went from
 * under 6 km to over it had its underside step down 500 m there, a cliff
 * under it near and a hard band edgewise far off.
 */
export const DECK_DEPTH_EASE_M = 1000;
/** The thinnest a deck is drawn, metres: one whose top is under where the stations put the clouds' base is this thin. */
export const DECK_THINNEST_M = 200;

/** How deep a deck with its top this high is, metres; eased between depths as GLSL's `smoothstep` is. */
export function deckDepthM(topM: number): number {
  let depth = DECK_DEPTHS[0].depthM;
  for (let next = 1; next < DECK_DEPTHS.length; next += 1) {
    const at = DECK_DEPTHS[next - 1].below;
    const t = Math.min(Math.max((topM - (at - DECK_DEPTH_EASE_M / 2)) / DECK_DEPTH_EASE_M, 0), 1);
    depth += (DECK_DEPTHS[next].depthM - DECK_DEPTHS[next - 1].depthM) * t * t * (3 - 2 * t);
  }
  return depth;
}

/**
 * Where a deck with its top at `topM` begins, metres above the sea, where
 * the weather stations round it put the clouds' base at `stationM`.
 *
 * A deck deep enough to reach that base begins there, as the radar's clouds
 * do, so the two meet at one height. One that is not is a sheet its depth
 * under its top. A top under the stations' base, fog or a low stratus, is
 * still a sheet under it, `DECK_THINNEST_M` thick: the measured top is
 * trusted over the stations, and the ground hides what is under it.
 */
export function deckBaseM(topM: number, stationM: number): number {
  return Math.min(Math.max(stationM, topM - deckDepthM(topM)), topM - DECK_THINNEST_M);
}

/**
 * High cloud, drawn as cirrus. A top this high is ice cloud: cirrus,
 * cirrostratus, a storm's anvil spreading out. Seen from under it, the sky
 * shows through, which a solid slab took away: a flight under a winter sky
 * of cirrus at 9 km had a grey ceiling at every level it could reach.
 *
 * A top up to `fromM` is solid as before; from there to `fullM` it turns
 * into a veil, which lets through all but `opacity` of what is behind it,
 * more and less from streak to streak.
 */
export const DECK_CIRRUS = { fromM: 6000, fullM: 8000, opacity: 0.3 } as const;

/** How far a deck with its top at `topM` is cirrus, 0 (solid) to 1 (a veil); smoothed, as GLSL's `smoothstep`. */
export function cirrusShare(topM: number): number {
  const t = Math.min(Math.max((topM - DECK_CIRRUS.fromM) / (DECK_CIRRUS.fullM - DECK_CIRRUS.fromM), 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * `deckDepthM`, `deckBaseM` and `cirrusShare` in GLSL, for the pass that draws the deck, from the same
 * numbers; and `deckTop`, the top of the cloud at a place of the deck's picture, from its two bytes there.
 */
export const DECK_BASE_GLSL = `
float deckDepth(float top) {
  return ${DECK_DEPTHS[0].depthM.toFixed(1)}${DECK_DEPTHS.slice(1).map(({ depthM }, at) => {
    const { below, depthM: was } = DECK_DEPTHS[at];
    const half = (DECK_DEPTH_EASE_M / 2).toFixed(1);
    return ` + ${(depthM - was).toFixed(1)} * smoothstep(${below.toFixed(1)} - ${half}, ${below.toFixed(1)} + ${half}, top)`;
  }).join("")};
}
float deckBase(float top, float station) {
  return min(max(station, top - deckDepth(top)), top - ${DECK_THINNEST_M.toFixed(1)});
}
float deckTop(vec2 cell) {
  return cell.g > 0.0 ? min(cell.r / cell.g, 1.0) * ${DECK_CEILING_M.toFixed(1)} : 0.0;
}
float cirrusShare(float top) {
  return smoothstep(${DECK_CIRRUS.fromM.toFixed(1)}, ${DECK_CIRRUS.fullM.toFixed(1)}, top);
}
const float CIRRUS_OPACITY = ${DECK_CIRRUS.opacity.toFixed(2)};`;

/** The tiles a deck is made of: the north-west one at zoom `z`, XYZ, and `DECK_TILES` each way from it. */
export interface DeckBlock {
  z: number;
  x: number;
  y: number;
}

/** Where a place is among the tiles of zoom `z`: XYZ, in tiles, fractions and all. */
function tileAt(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const phi = (Math.min(Math.max(lat, -85.05), 85.05) * Math.PI) / 180;
  return [((lon + 180) / 360) * n, ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n];
}

/**
 * The block of tiles round a place: the `DECK_TILES` by `DECK_TILES` whose
 * middle is nearest it, so it is never nearer the deck's edge than half a
 * tile, which at the tiles' zoom is a few hundred kilometres. Kept inside
 * the world's tiles at its edges.
 */
export function deckBlock(lon: number, lat: number, z: number): DeckBlock {
  const n = 2 ** z;
  const [x, y] = tileAt(lon, lat, z);
  const corner = (at: number) => Math.min(Math.max(Math.floor(at - DECK_TILES / 2 + 0.5), 0), n - DECK_TILES);
  return { z, x: corner(x), y: corner(y) };
}

/** One tile of a block to fetch: XYZ, and the row the tile's URL numbers it by (TMS). */
export interface DeckTile {
  z: number;
  x: number;
  y: number;
  tmsY: number;
}

/**
 * The tiles of a block, row by row from the north-west: each to fetch, or
 * null for one the frame's tile index says it has not, which is clear sky.
 */
export function deckTiles(block: DeckBlock, index: TileIndex | null | undefined): Array<DeckTile | null> {
  const tiles: Array<DeckTile | null> = [];
  for (let row = 0; row < DECK_TILES; row += 1) {
    for (let column = 0; column < DECK_TILES; column += 1) {
      const [x, y] = [block.x + column, block.y + row];
      const tmsY = 2 ** block.z - 1 - y;
      tiles.push(hasTile(index, block.z, x, tmsY) ? { z: block.z, x, y, tmsY } : null);
    }
  }
  return tiles;
}

/** The square a block covers, in the map's Mercator units (0 to 1 west to east, north to south): west, north, east, south. */
export function deckBounds(block: DeckBlock): [number, number, number, number] {
  const n = 2 ** block.z;
  return [block.x / n, block.y / n, (block.x + DECK_TILES) / n, (block.y + DECK_TILES) / n];
}

/**
 * Of the listing's pictures of the cloud (a satellite's each), the one to
 * draw round a place: the first whose tops have tiles there, in the
 * encoding this reads. Null for none.
 */
export function deckFrame<T extends { top: { tiles?: TileIndex | null; values?: { encoding: string } | null } }>(
  frames: readonly T[], lon: number, lat: number,
): T | null {
  return frames.find(({ top }) => {
    if (top.values?.encoding !== DECK_ENCODING) return false;
    return deckTiles(deckBlock(lon, lat, deckZoom(top.tiles)), top.tiles).some((tile) => tile !== null);
  }) ?? null;
}

/** The zoom a frame's deck is made at: the deepest it has tiles at. */
export const deckZoom = (index: TileIndex | null | undefined): number => deepestZoom(index) ?? DECK_ZOOM;

/** A deck to draw: one picture of the block, where it is, and whose data it is. */
export interface CloudDeck {
  /**
   * Two bytes a texel, `size` square, row by row from the north-west: the
   * cloud top in `DECK_STEP_M` steps, and 255 where there is cloud, 0 where
   * there is none; see `deckMosaic`.
   */
  texels: Uint8Array;
  size: number;
  /** Where it is: `deckBounds`. */
  bounds: [number, number, number, number];
  /** Its highest top, metres above the sea: as high as the deck reaches. */
  highestM: number;
  /** The middle of its cirrus sheet, on average, metres above the sea: the sheet's height where no top says otherwise; 0 with no cirrus. */
  cirrusM: number;
  /** What its source's licence asks to be shown wherever it is drawn. */
  credit: string;
}

/**
 * A block's tiles as one picture: `tiles` row by row from the north-west,
 * each a byte a pixel, `size` square, or null for a tile not there.
 *
 * Two bytes a texel: the top's step where there is cloud, and 255 there;
 * both 0 where it is clear. A tile not there is clear, and so is a place the
 * satellite did not see. Drawn smoothed, or averaged over many texels far
 * off, the first byte over the second is the mean top of the cloud there
 * alone (`deckTop` in `DECK_BASE_GLSL`), not sloping down to nothing at its
 * edge, and the edge is where the second byte is halfway.
 */
export function deckMosaic(
  tiles: ReadonlyArray<Uint8Array | null>, size: number,
): { texels: Uint8Array; size: number; highestM: number; cirrusM: number } {
  const width = size * DECK_TILES;
  const texels = new Uint8Array(width * width * 2);
  let highest = 0;
  let [veil, veils] = [0, 0];
  tiles.forEach((tile, at) => {
    if (!tile) return;
    const [left, top] = [(at % DECK_TILES) * size, Math.floor(at / DECK_TILES) * size];
    for (let row = 0; row < size; row += 1) {
      const into = ((top + row) * width + left) * 2;
      for (let column = 0; column < size; column += 1) {
        const step = tile[row * size + column];
        if (step === 0 || step === 255) continue;
        texels[into + column * 2] = step;
        texels[into + column * 2 + 1] = 255;
        if (step > highest) highest = step;
        const topM = step * DECK_STEP_M;
        if (cirrusShare(topM) > 0) {
          veil += topM - deckDepthM(topM) / 2;
          veils += 1;
        }
      }
    }
  });
  return { texels, size: width, highestM: highest * DECK_STEP_M, cirrusM: veils ? veil / veils : 0 };
}

/** How many texels round each, at every level of `deckRanges`, its range takes in. */
export const DECK_RANGE_SPREAD = 2;

/**
 * Where a ray may meet the deck: for each of the deck's mipmap levels, from
 * its own size down to a texel, two bytes a texel, the highest top's step
 * and the lowest's of all the cloud the texel stands for and of the
 * `DECK_RANGE_SPREAD` texels round it; 0 and 255 where there is none. A
 * stretch of a ray shorter than a texel of a level, looked up there where
 * it is, goes through no cloud whose slab is not between the deck's base
 * under the lowest top and the highest top: each piece of the deck, looked
 * up smoothed or averaged, has its top between them. Averaged, as the
 * mipmaps are, a far top among lower ones was lost, and a ray looked for
 * the deck where it was not.
 */
export function deckRanges(texels: Uint8Array, size: number): Uint8Array[] {
  let width = size;
  let own = new Uint8Array(width * width * 2);
  for (let at = 0; at < width * width; at += 1) {
    const cloudy = texels[at * 2 + 1] > 0;
    own[at * 2] = cloudy ? texels[at * 2] : 0;
    own[at * 2 + 1] = cloudy ? texels[at * 2] : 255;
  }
  const levels = [spread(own, width)];
  while (width > 1) {
    const half = Math.max(1, width >> 1);
    const next = new Uint8Array(half * half * 2);
    for (let row = 0; row < half; row += 1) {
      for (let column = 0; column < half; column += 1) {
        let [highest, lowest] = [0, 255];
        for (const [down, across] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
          const from = (Math.min(row * 2 + down, width - 1) * width + Math.min(column * 2 + across, width - 1)) * 2;
          highest = Math.max(highest, own[from]);
          lowest = Math.min(lowest, own[from + 1]);
        }
        next[(row * half + column) * 2] = highest;
        next[(row * half + column) * 2 + 1] = lowest;
      }
    }
    own = next;
    width = half;
    levels.push(spread(own, width));
  }
  return levels;
}

/** Each texel's highest and lowest over the `DECK_RANGE_SPREAD` texels round it: across, then down. */
function spread(level: Uint8Array, width: number): Uint8Array {
  const pass = (from: Uint8Array, down: boolean) => {
    const to = new Uint8Array(from.length);
    for (let row = 0; row < width; row += 1) {
      for (let column = 0; column < width; column += 1) {
        let [highest, lowest] = [0, 255];
        for (let off = -DECK_RANGE_SPREAD; off <= DECK_RANGE_SPREAD; off += 1) {
          const [r, c] = down ? [row + off, column] : [row, column + off];
          if (r < 0 || r >= width || c < 0 || c >= width) continue;
          highest = Math.max(highest, from[(r * width + c) * 2]);
          lowest = Math.min(lowest, from[(r * width + c) * 2 + 1]);
        }
        to[(row * width + column) * 2] = highest;
        to[(row * width + column) * 2 + 1] = lowest;
      }
    }
    return to;
  };
  return pass(pass(level, false), true);
}
