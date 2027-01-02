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
 * together (`deckMosaic`), and the base. Where the satellite's cloud type is
 * there too (cloudTypes.ts), it says more of what sort of cloud each place
 * is; the tops still say where there is cloud and how high. Drawing it is layers/scenicPass.ts,
 * fetching it lib/studio/flight/cloudCover.ts.
 */
import {
  CLOUD_TYPE, CLOUD_TYPE_ENCODING, DRAWN_LOOKS, ICE_LOOKS, isClear, isCloudless, isHigh, isOpen, isVeil, TYPE_TRUST, UNDER_VEIL, WATER_LOOKS, type CloudLooks,
} from "./cloudTypes";
import { deckStoreys } from "./cloudStoreys";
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

/**
 * From which top on, metres, cloud is in the deck's layer of ice and not its
 * layer of water: halfway into cirrus. The two are kept apart (`deckMosaic`),
 * or where a sheet at 2 km met cirrus at 10 the smoothed top climbed from one
 * to the other, and the deck had a curtain hung between them.
 */
export const DECK_ICE_M = (DECK_CIRRUS.fromM + DECK_CIRRUS.fullM) / 2;
/**
 * From which top on, metres, cloud the satellite saw through is taken for the
 * veil its class says it is, and drawn no lower than cirrus begins to be all
 * veil. What shows through it is taken for part of it as its top is measured,
 * which puts it kilometres too low: by height alone it was a solid grey
 * sheet at 6 km, or a veil half gone at 7. Under this the class and the top
 * have nothing in common, and it stays the low cloud the top says it is.
 * The same goes for a top where the satellite saw the ground (`openTops`);
 * and under this, a top where it saw all of it is no cloud at all: that deep
 * and that low it would have hidden it, and it stood there as a lone tower.
 */
export const DECK_VEIL_M = 4000;
/** How many texels the layer of water goes on under the layer of ice where it meets it, some 5 km: what the satellite could not see there. */
export const DECK_UNDER_ICE = 3;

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

/** A frame's kind of cloud, as far as it matters here: its class tiles, and the credit they ask for. */
interface DeckType {
  credit: string;
  type: { tile_id: string; tiles?: TileIndex | null; values?: { tile_id: string; encoding: string } | null };
}

/**
 * The class tiles that go with a frame's tops, or null where the tops are to
 * be drawn alone: no type in the frame, one in another encoding, or one whose
 * tiles are not at the zoom the tops' are, so that no class lies on its top.
 */
export function deckType<T extends DeckType>(frame: { kind?: T | null; top: { tiles?: TileIndex | null } }): T | null {
  const kind = frame.kind ?? null;
  if (kind?.type.values?.encoding !== CLOUD_TYPE_ENCODING) return null;
  return deckZoom(kind.type.tiles) === deckZoom(frame.top.tiles) ? kind : null;
}

/** The credits of what a deck is drawn from, in one line: the type's after the tops', and once where they are the same. */
export const deckCredit = (tops: string, type: string | null): string => (type && type !== tops ? `${tops}; ${type}` : tops);

/** A deck to draw: one picture of the block, where it is, and whose data it is. */
/**
 * Dust in the air is a layer of haze of one height all over a deck: so deep
 * under its top, metres; its top where none was measured of it, and between
 * which heights a measured one is believed; and how far one sees in it at its
 * thickest, metres (two thirds hidden over that).
 */
export const DECK_DUST = { depthM: 2500, topM: 3500, tops: [2500, 6000], seenM: 8000 } as const;
/** And a volcano's ash the same, higher up and far denser: a plume one does not see through. */
export const DECK_ASH = { depthM: 2000, topM: 7000, tops: [3000, 14000], seenM: 1000 } as const;

export interface CloudDeck {
  /**
   * Two bytes a texel, `size` square, row by row from the north-west: the
   * cloud top in `DECK_STEP_M` steps, and 255 where there is cloud, 0 where
   * there is none; see `deckMosaic`. Cloud of water, its top under `DECK_ICE_M`.
   */
  texels: Uint8Array;
  /** The same of the ice cloud over it, its top there or higher. */
  ice: Uint8Array;
  /** The cloud of water in two layers where its tops jump, four bytes a texel: `deckStoreys`. None, or null, where nothing does. */
  storeys?: Uint8Array | null;
  size: number;
  /** Where it is: `deckBounds`. */
  bounds: [number, number, number, number];
  /** Its highest top, metres above the sea: as high as the deck reaches. */
  highestM: number;
  /** The middle of its cirrus sheet, on average, metres above the sea: the sheet's height where no top says otherwise; 0 with no cirrus. */
  cirrusM: number;
  /** What sort of cloud each layer is, place by place, `kindSize` square: `deckKinds`. */
  kinds: Uint8Array;
  iceKinds: Uint8Array;
  kindSize: number;
  /** The tops of `texels` as they were measured, a step each, where some are drawn as others (`DECK_SHOWERS`); null where none are. */
  measured?: Uint8Array | null;
  /** The satellite's class at each texel (cloudTypes.ts), a byte each, 0 where it has none; null for a deck of tops alone. */
  classes: Uint8Array | null;
  /** What the classes have drawn of their own, place by place, `kindSize` square: `deckLooks`; null where they have nothing. */
  looks: Uint8Array | null;
  /** How high its dust reaches, metres above the sea (`DECK_DUST`); 0 with none. */
  dustM: number;
  /** And its ash (`DECK_ASH`). */
  ashM: number;
  /** What its sources' licences ask to be shown wherever it is drawn. */
  credit: string;
  /** What its tops were read from, as the listing names it (lib/studio/flight/satellites.ts), and when the satellite saw them, unix seconds. */
  source?: string;
  seenAt?: number;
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
 *
 * In two layers, water and ice, by how high the top is (`DECK_ICE_M`) and
 * whether the satellite saw through it (`DECK_VEIL_M`); a
 * texel is in one, but for the water's edge, which goes on a little way
 * under the ice (`DECK_UNDER_ICE`), and under all of a veil the satellite
 * saw lower cloud through (`underVeil`).
 *
 * `types` are the class tiles of the same block, in the same order and of the
 * same size; without any, or where they have no class, the deck is what its
 * tops alone make it. Where the class says there is no cloud but dust or ash,
 * the deck has none, and the top put there is the dust's or the ash's.
 */
export function deckMosaic(
  tiles: ReadonlyArray<Uint8Array | null>, size: number, types?: ReadonlyArray<Uint8Array | null>,
): Omit<CloudDeck, "bounds" | "credit"> {
  const width = size * DECK_TILES;
  const texels = new Uint8Array(width * width * 2);
  const ice = new Uint8Array(width * width * 2);
  let highest = 0;
  let [veil, veils] = [0, 0];
  let [dust, dusts, ash, ashes] = [0, 0, 0, 0];
  const classes = types ? classMosaic(types, size) : null;
  tiles.forEach((tile, at) => {
    if (!tile) return;
    const [left, top] = [(at % DECK_TILES) * size, Math.floor(at / DECK_TILES) * size];
    for (let row = 0; row < size; row += 1) {
      const into = ((top + row) * width + left) * 2;
      for (let column = 0; column < size; column += 1) {
        const step = tile[row * size + column];
        if (step === 0 || step === 255) continue;
        const type = classes ? classes[(top + row) * width + left + column] : CLOUD_TYPE.NONE;
        if (isCloudless(type)) {
          if (type === CLOUD_TYPE.ASH) [ash, ashes] = [ash + step, ashes + 1];
          else [dust, dusts] = [dust + step, dusts + 1];
          continue;
        }
        const measuredM = step * DECK_STEP_M;
        const topM = isVeil(type) && measuredM >= DECK_VEIL_M ? Math.max(measuredM, DECK_CIRRUS.fullM) : measuredM;
        const drawn = Math.round(topM / DECK_STEP_M);
        const layer = topM >= DECK_ICE_M ? ice : texels;
        layer[into + column * 2] = drawn;
        layer[into + column * 2 + 1] = 255;
        if (drawn > highest) highest = drawn;
        if (layer === ice) {
          veil += topM - deckDepthM(topM) / 2;
          veils += 1;
        }
      }
    }
  });
  const showers = deckShowers(texels, ice, classes, width);
  const measured = showers && new Uint8Array(width * width).map((_, at) => texels[at * 2]);
  const opened = classes && openTops(texels, ice, classes, width);
  if (opened) {
    const [steps, topM] = [Math.round(DECK_CIRRUS.fullM / DECK_STEP_M), DECK_CIRRUS.fullM];
    highest = Math.max(highest, steps);
    veil += opened.count * (topM - deckDepthM(topM) / 2);
    veils += opened.count;
  }
  const { kinds, kindSize } = deckKinds(texels, width, ice, classes ? { classes, looks: WATER_LOOKS } : undefined);
  const iceKinds = deckKinds(ice, width, undefined, classes ? { classes, looks: ICE_LOOKS } : undefined).kinds;
  if (showers) apart(texels, kinds, width, showers);
  // Worked out before the water goes on under the ice: from the tops measured alone.
  const under = lowerTops(texels, ice, classes, width, opened?.tops);
  if (under) unmeasured(texels, width, under);
  underIce(texels, ice, classes, width);
  if (classes && under) underVeil(texels, ice, classes, width, under);
  const looks = classes ? deckLooks(classes, ice, width) : null;
  // How high a haze reaches, where the deck's looks (in that byte of each) have any: as its tops were put on average, if they can be a layer of it.
  const reaches = (byte: number, steps: number, count: number, haze: typeof DECK_DUST | typeof DECK_ASH) => {
    if (!looks?.some((look, at) => at % 4 === byte && look > 0)) return 0;
    return count ? Math.min(Math.max((steps / count) * DECK_STEP_M, haze.tops[0]), haze.tops[1]) : haze.topM;
  };
  const [dustM, ashM] = [reaches(2, dust, dusts, DECK_DUST), reaches(3, ash, ashes, DECK_ASH)];
  return {
    texels, ice, storeys: deckStoreys(texels, width), size: width, highestM: Math.max(highest * DECK_STEP_M, dustM, ashM), cirrusM: veils ? veil / veils : 0,
    kinds, iceKinds, kindSize, classes, looks, dustM, ashM, measured,
  };
}

/** As how much of the sky within `CLEAR_TEXELS` the cloud the ground is not seen past may cover for a sky to be open; see `openTops`. */
const OPEN_SKY = 0.25;

/**
 * Put high cloud where the satellite saw the ground, all of it or past
 * broken cloud, in the layer of ice as a veil. Such a wisp is thin, or it
 * would have hidden the ground; drawn by its top alone it was a tower, from
 * a kilometre up to six, in a sky all but clear. Under `DECK_VEIL_M`, where
 * it saw all of the ground, there is none: as deep and as low it would have
 * hidden it too.
 *
 * Only where less than `OPEN_SKY` of the sky round about has cloud that did
 * hide it: at the edge of an overcast, or in a gap of one, the satellite's
 * two pictures need only differ by a cell, and the sheet came apart there.
 * A veil counts as such cloud, but for a thin one: broken cloud beside a
 * dense veil, or one with cloud under it, was a grey sky in most of ten
 * photos and nearer to nine of them left as it was, and beside thin veils
 * and clear sky it was wisps in a blue one.
 *
 * In a field of showers (`DECK_SHOWERS`) as well: a shower's own top hides
 * the ground, and of 250 high ones round Le Touquet and Berck it was seen
 * past a dozen. But that field is told with them in it, and the height of
 * the cloud under a veil (`lowerTops`): `tops` are those taken out, as they
 * were measured, and `count` how many of them became a veil.
 */
function openTops(texels: Uint8Array, ice: Uint8Array, classes: Uint8Array, size: number): { tops: Uint8Array; count: number } | null {
  const veil = Math.round(DECK_CIRRUS.fullM / DECK_STEP_M);
  let tops: Uint8Array | null = null;
  let count = 0;
  const cloudy = (at: number) => texels[at * 2 + 1] > 0 || ice[at * 2 + 1] > 0;
  const hidden = shareNear(size, CLEAR_TEXELS, (at) => cloudy(at) && !isOpen(classes[at]) && classes[at] !== CLOUD_TYPE.THIN_VEIL);
  for (let at = 0; at < size * size; at += 1) {
    const high = texels[at * 2] * DECK_STEP_M >= DECK_VEIL_M;
    if (texels[at * 2 + 1] === 0 || !(high ? isOpen(classes[at]) : isClear(classes[at])) || hidden(at) >= OPEN_SKY) continue;
    tops ??= new Uint8Array(size * size);
    tops[at] = texels[at * 2];
    if (high) {
      count += 1;
      ice[at * 2] = veil;
      ice[at * 2 + 1] = 255;
    }
    texels[at * 2] = texels[at * 2 + 1] = 0;
  }
  return tops && { tops, count };
}

/** The class tiles put together as the tops are, a byte a texel; null where not one of them came. */
function classMosaic(types: ReadonlyArray<Uint8Array | null>, size: number): Uint8Array | null {
  if (!types.some((tile) => tile)) return null;
  const width = size * DECK_TILES;
  const classes = new Uint8Array(width * width);
  types.forEach((tile, at) => {
    if (!tile) return;
    const [left, top] = [(at % DECK_TILES) * size, Math.floor(at / DECK_TILES) * size];
    for (let row = 0; row < size; row += 1) classes.set(tile.subarray(row * size, (row + 1) * size), (top + row) * width + left);
  });
  return classes;
}

/** What `lowerTops` works out. */
interface LowerTops { tops: Float32Array; across: number }

/** How many texels each way one place of `lowerTops` sums up: some 25 km. */
const LOWER_TEXELS = 16;
/** How many times a place is doubled in looking for low cloud to go by, the widest with those beside it: further off it says nothing of the cloud here. */
const LOWER_WIDER = 2;
/**
 * A top of the lowest step there is, up to 96 m above the sea, is none that
 * was measured: a fifth of a satellite's low cloud over the sea can have it
 * and next to none the few steps above. Drawn as said, broken cloud at a
 * kilometre was a fog on the water.
 */
const UNMEASURED_STEP = 1;
/**
 * And where that is so of more than this share of the low cloud, tops up to
 * this many steps, in the lowest 300 m, are no measure of the others: most of
 * them are not measured either, and broken cloud as high as they say closed
 * round whoever was under it.
 */
const UNMEASURED = { share: 0.02, steps: 4 } as const;

/**
 * How high the cloud under a veil is taken to be, place by place, `across`
 * square, in `DECK_STEP_M` steps: the mean top of the water cloud measured
 * there or, where there is none, over the nearest wider square that has
 * some, as far as `LOWER_WIDER` and the squares beside that one; with none so near, 0, for a top that is a
 * guess (`UNDER_VEIL`). The satellite saw that there is cloud under the veil
 * and not how high it is. High cloud with its top in the layer of water is left out: the
 * veil's own lower parts would put the cloud under it right against it. Tops not measured
 * (`UNMEASURED_STEP`) are to be put as high too. `opened` are the tops `openTops` took out of the
 * layer: they count, or the cloud under a veil came down onto the hills. Null where no veil has cloud under it and every top was measured.
 */
function lowerTops(texels: Uint8Array, ice: Uint8Array, classes: Uint8Array | null, width: number, opened?: Uint8Array): LowerTops | null {
  let across = Math.max(1, Math.ceil(width / LOWER_TEXELS));
  let [sum, count] = [new Float32Array(across * across), new Float32Array(across * across)];
  let wanted = false;
  let [low, lowest] = [0, 0];
  for (let at = 0; at < width * width * 2; at += 2) {
    if (texels[at + 1] === 0) continue;
    low += 1;
    if (texels[at] === UNMEASURED_STEP) lowest += 1;
  }
  const from = lowest > low * UNMEASURED.share ? UNMEASURED.steps + 1 : 0;
  for (let y = 0, at = 0; y < width; y += 1) {
    const row = Math.floor(y / LOWER_TEXELS) * across;
    for (let x = 0; x < width; x += 1, at += 1) {
      if (texels[at * 2 + 1] > 0) {
        if (texels[at * 2] === UNMEASURED_STEP) {
          wanted = true;
          continue;
        }
        if (texels[at * 2] < from || (classes && isHigh(classes[at]))) continue;
        const into = row + Math.floor(x / LOWER_TEXELS);
        sum[into] += texels[at * 2];
        count[into] += 1;
      } else if (opened?.[at]) {
        const into = row + Math.floor(x / LOWER_TEXELS);
        sum[into] += opened[at];
        count[into] += 1;
      } else if (classes?.[at] === CLOUD_TYPE.VEIL_OVER_CLOUD && ice[at * 2 + 1] > 0) wanted = true;
    }
  }
  if (!wanted) return null;
  const levels = [{ sum, count, across }];
  while (across > 1 && levels.length <= LOWER_WIDER) {
    const [finer, was] = [levels[levels.length - 1], across];
    across = Math.ceil(across / 2);
    [sum, count] = [new Float32Array(across * across), new Float32Array(across * across)];
    for (let at = 0; at < was * was; at += 1) {
      const into = (Math.floor(at / was) >> 1) * across + ((at % was) >> 1);
      sum[into] += finer.sum[at];
      count[into] += finer.count[at];
    }
    levels.push({ sum, count, across });
  }
  const [own] = levels;
  const tops = new Float32Array(own.sum.length);
  for (let at = 0; at < tops.length; at += 1) {
    const [row, column] = [Math.floor(at / own.across), at % own.across];
    const found = levels.some((level, up) => {
      const from = (row >> up) * level.across + (column >> up);
      if (!level.count[from]) return false;
      tops[at] = level.sum[from] / level.count[from];
      return true;
    });
    if (found) continue;
    // The widest square's edge may be right beside the place: what is on the other side of it is as near.
    const [widest, up] = [levels[levels.length - 1], levels.length - 1];
    let [sum, count] = [0, 0];
    for (let r = Math.max((row >> up) - 1, 0); r <= Math.min((row >> up) + 1, widest.across - 1); r += 1) {
      for (let c = Math.max((column >> up) - 1, 0); c <= Math.min((column >> up) + 1, widest.across - 1); c += 1) {
        sum += widest.sum[r * widest.across + c];
        count += widest.count[r * widest.across + c];
      }
    }
    if (count) tops[at] = sum / count;
  }
  return { tops, across: own.across };
}

/**
 * Let the layer of water go on under every veil the satellite saw lower cloud
 * through, as high as `lowerTops` has it, smoothed between its places; where
 * that has nothing, as high as such cloud is guessed to be (`UNDER_VEIL`),
 * which is well under any veil's own depth.
 */
function underVeil(
  texels: Uint8Array, ice: Uint8Array, classes: Uint8Array, width: number, { tops: measured, across }: LowerTops,
): void {
  const last = across - 1;
  const guessed = UNDER_VEIL.topM / DECK_STEP_M;
  const tops = measured.map((top) => top || guessed);
  for (let y = 0, at = 0; y < width; y += 1) {
    const down = Math.min(Math.max((y + 0.5) / LOWER_TEXELS - 0.5, 0), last);
    const [r, v] = [Math.floor(down), down - Math.floor(down)];
    const [upper, lower] = [r * across, Math.min(r + 1, last) * across];
    for (let x = 0; x < width; x += 1, at += 1) {
      if (classes[at] !== CLOUD_TYPE.VEIL_OVER_CLOUD || ice[at * 2 + 1] === 0 || texels[at * 2 + 1] > 0) continue;
      const over = Math.min(Math.max((x + 0.5) / LOWER_TEXELS - 0.5, 0), last);
      const [c, u] = [Math.floor(over), over - Math.floor(over)];
      const next = Math.min(c + 1, last);
      const top = (tops[upper + c] * (1 - u) + tops[upper + next] * u) * (1 - v) + (tops[lower + c] * (1 - u) + tops[lower + next] * u) * v;
      texels[at * 2] = Math.max(1, Math.round(top));
      texels[at * 2 + 1] = 255;
    }
  }
}

/** Put the cloud whose top was not measured as high as the low cloud round it is; with none near, it stays where it was. */
function unmeasured(texels: Uint8Array, width: number, { tops, across }: LowerTops): void {
  for (let at = 0; at < width * width; at += 1) {
    if (texels[at * 2 + 1] === 0 || texels[at * 2] !== UNMEASURED_STEP) continue;
    const near = tops[Math.floor(Math.floor(at / width) / LOWER_TEXELS) * across + Math.floor((at % width) / LOWER_TEXELS)];
    if (near) texels[at * 2] = Math.round(near);
  }
}

/** How far round a place, texels, some 10 km, `clearNear` looks. */
const CLEAR_TEXELS = 6;
/** Whether the satellite saw clear sky near each texel: no cloud of either layer. */
function clearNear(texels: Uint8Array, ice: Uint8Array, width: number): (at: number) => boolean {
  const share = shareNear(width, CLEAR_TEXELS, (at) => texels[at * 2 + 1] === 0 && ice[at * 2 + 1] === 0);
  return (at) => share(at) > 0;
}

/** As how much of the texels up to so many from one, each way, are something; worked out for all of them at once. */
function shareNear(width: number, reach: number, is: (at: number) => boolean): (at: number) => number {
  // How many there are north and west of each corner.
  const across = width + 1;
  const sums = new Uint32Array(across * across);
  for (let y = 0; y < width; y += 1) {
    for (let x = 0, row = 0; x < width; x += 1) {
      if (is(y * width + x)) row += 1;
      sums[(y + 1) * across + x + 1] = sums[y * across + x + 1] + row;
    }
  }
  return (at) => {
    const [x, y] = [at % width, Math.floor(at / width)];
    const [west, east] = [Math.max(x - reach, 0), Math.min(x + reach + 1, width)];
    const [north, south] = [Math.max(y - reach, 0), Math.min(y + reach + 1, width)];
    const found = sums[south * across + east] - sums[south * across + west] - sums[north * across + east] + sums[north * across + west];
    return found / ((east - west) * (south - north));
  };
}

/**
 * Let the layer of water go on under the ice beside it, `DECK_UNDER_ICE` texels in, each as high as those of it beside it;
 * but not where the satellite saw past the ice and saw none: under broken high cloud, which had a grey ceiling, nor under a veil
 * with clear sky near. With none near the two are one overcast, and between its layers, seen from under them, was a slot of blue.
 */
function underIce(texels: Uint8Array, ice: Uint8Array, classes: Uint8Array | null, width: number): void {
  const beside = (at: number): number[] => {
    const [x, y] = [at % width, Math.floor(at / width)];
    return [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, y > 0 ? at - width : -1, y < width - 1 ? at + width : -1].filter((next) => next >= 0);
  };
  const open = classes && clearNear(texels, ice, width);
  const isSeenPast = (at: number, type: number) => type === CLOUD_TYPE.FRACTIONAL || (isVeil(type) && type !== CLOUD_TYPE.VEIL_OVER_CLOUD && open!(at));
  const bare = (at: number) => ice[at * 2 + 1] > 0 && texels[at * 2 + 1] === 0 && !(classes && isSeenPast(at, classes[at]));
  let edge = new Set<number>();
  for (let at = 0; at < width * width; at += 1) {
    if (!bare(at)) continue;
    const x = at % width;
    if ((x > 0 && texels[at * 2 - 1] > 0) || (x < width - 1 && texels[at * 2 + 3] > 0)
      || (at >= width && texels[(at - width) * 2 + 1] > 0) || (at < width * (width - 1) && texels[(at + width) * 2 + 1] > 0)) edge.add(at);
  }
  for (let deep = 0; deep < DECK_UNDER_ICE && edge.size; deep += 1) {
    const tops = [...edge].map((at): [number, number] => {
      const known = beside(at).filter((next) => texels[next * 2 + 1] > 0);
      return [at, Math.round(known.reduce((sum, next) => sum + texels[next * 2], 0) / known.length)];
    });
    for (const [at, top] of tops) {
      texels[at * 2] = top;
      texels[at * 2 + 1] = 255;
    }
    edge = new Set(tops.flatMap(([at]) => beside(at).filter(bare)));
  }
}

/**
 * How many of the deck's texels, each way, one place of `deckKinds` sums up,
 * and how many such places round one it is worked out over: some 20 km, as
 * far as it takes to tell a field of cumulus from a hole in a sheet.
 */
export const DECK_KIND_TEXELS = 4;
const KIND_REACH = 1;
/**
 * How uneven the tops are, metres of difference between two places two
 * texels apart on average: under the first a sheet, over the second heaps.
 * On the pictures of 2026-12-17 01:08Z and 2026-12-11 12:00Z a quarter of
 * the low cloud was under the first and a quarter over the second.
 */
export const DECK_UNEVEN_M = [40, 220] as const;

/**
 * What sort of cloud the deck is, from the shape of its tops: for each `DECK_KIND_TEXELS` square of it, two bytes, both over the
 * places round it. The first is how heaped it is, 0 a smooth sheet and 255
 * heaps: by how much its tops differ from place to place, and how broken up
 * it is. The second is how much of the sky there it covers.
 *
 * With the height of the top, the two tell the sorts of cloud apart:
 *
 * |      | a sheet        | heaped, closed | heaped, broken |
 * |------|----------------|----------------|----------------|
 * | low  | stratus, fog   | stratocumulus  | cumulus        |
 * | mid  | altostratus    | altocumulus    | altocumulus    |
 * | high | cirrostratus   | cirrus         | cirrus         |
 *
 * They are amounts and not names, so that where one sort turns into another
 * the sky does too, with no line between (flight/deckShape.ts).
 *
 * Of one layer of the deck; `over` is a layer over it, which hides what
 * there is of this one under it: not clear there, but not known.
 *
 * `typed` is the satellite's class at each texel and what each says of this
 * layer (cloudTypes.ts). The amounts go from the shape's towards the
 * classes', as far as the cloud there is of a class with something to say
 * (`TYPE_TRUST`); with none, they are the shape's to the byte. And cloud seen
 * through a veil over it, which has no top of its own, is as heaped as the
 * cloud measured round it and covers no less than `UNDER_VEIL` does; with
 * none measured round it, it is what `UNDER_VEIL` is.
 */
export function deckKinds(
  texels: Uint8Array, size: number, over?: Uint8Array, typed?: { classes: Uint8Array; looks: CloudLooks },
): { kinds: Uint8Array; kindSize: number } {
  const kindSize = Math.max(1, Math.floor(size / DECK_KIND_TEXELS));
  // Of each square: its cloudy texels, how far their tops differ and over how many pairs, the pairs that are cloud and clear, and the texels seen.
  const sums = new Float32Array(kindSize * kindSize * 5);
  // And of its classes: the texels whose class says how heaped they are and how much that comes to,
  // the sky they leave clear, how far they close, and those seen through a veil.
  const said = typed ? new Float32Array(kindSize * kindSize * 5) : null;
  const covered = DECK_KIND_TEXELS * kindSize;
  for (let y = 0; y < covered; y += 1) {
    for (let x = 0; x < covered; x += 1) {
      const at = (y * size + x) * 2;
      const into = (Math.floor(y / DECK_KIND_TEXELS) * kindSize + Math.floor(x / DECK_KIND_TEXELS)) * 5;
      if (over && over[at + 1] > 0) {
        if (typed && said && typed.classes[at >> 1] === CLOUD_TYPE.VEIL_OVER_CLOUD) said[into + 4] += 1;
        continue;
      }
      sums[into + 4] += 1;
      const cloudy = texels[at + 1] > 0;
      if (cloudy) sums[into] += 1;
      const look = cloudy && typed && said ? typed.looks[typed.classes[at >> 1]] : undefined;
      if (look && said) {
        if (look.heaped !== undefined) {
          said[into] += 1;
          said[into + 1] += look.heaped;
        }
        said[into + 2] += 1 - (look.covers ?? 1);
        said[into + 3] += look.closes ?? 0;
      }
      for (const beside of [x + 2 < size ? at + 4 : -1, y + 2 < size ? at + 4 * size : -1]) {
        if (beside < 0 || (over && over[beside + 1] > 0)) continue;
        const too = texels[beside + 1] > 0;
        if (cloudy && too) {
          sums[into + 1] += Math.abs(texels[at] - texels[beside]);
          sums[into + 2] += 1;
        } else if (cloudy !== too) sums[into + 3] += 1;
      }
    }
  }
  const ease = (value: number, low: number, high: number) => {
    const t = Math.min(Math.max((value - low) / (high - low), 0), 1);
    return t * t * (3 - 2 * t);
  };
  const kinds = new Uint8Array(kindSize * kindSize * 2);
  for (let row = 0; row < kindSize; row += 1) {
    for (let column = 0; column < kindSize; column += 1) {
      let [cloudy, uneven, pairs, edges, seen] = [0, 0, 0, 0, 0];
      let [shaped, heaps, clear, closed, veiled] = [0, 0, 0, 0, 0];
      for (let r = Math.max(row - KIND_REACH, 0); r <= Math.min(row + KIND_REACH, kindSize - 1); r += 1) {
        for (let c = Math.max(column - KIND_REACH, 0); c <= Math.min(column + KIND_REACH, kindSize - 1); c += 1) {
          const from = (r * kindSize + c) * 5;
          cloudy += sums[from];
          uneven += sums[from + 1];
          pairs += sums[from + 2];
          edges += sums[from + 3];
          seen += sums[from + 4];
          if (!said) continue;
          shaped += said[from];
          heaps += said[from + 1];
          clear += said[from + 2];
          closed += said[from + 3];
          veiled += said[from + 4];
        }
      }
      const rough = pairs ? ease((uneven / pairs) * DECK_STEP_M, ...DECK_UNEVEN_M) : 1;
      // One straight edge of a sheet across the place is a tenth of its pairs; a field of heaps has edges all over.
      const broken = seen ? ease(edges / (2 * seen), 0.08, 0.25) : 1;
      const into = (row * kindSize + column) * 2;
      kinds[into] = Math.round(255 * Math.max(rough, broken));
      kinds[into + 1] = seen ? Math.round((255 * cloudy) / seen) : 0;
      if (!shaped && !clear && !closed && !veiled) continue;
      let heaped = Math.max(rough, broken);
      let covers = seen ? cloudy / seen : 0;
      if (cloudy) {
        heaped += (TYPE_TRUST * (heaps - shaped * heaped)) / cloudy;
        covers *= 1 - (TYPE_TRUST * clear) / cloudy;
        covers += ((1 - covers) * TYPE_TRUST * closed) / cloudy;
      }
      if (veiled) {
        const share = veiled / (veiled + seen);
        if (!cloudy) heaped += (UNDER_VEIL.heaped - heaped) * share;
        covers += (Math.max(UNDER_VEIL.covers, covers) - covers) * share;
      }
      kinds[into] = Math.round(255 * heaped);
      kinds[into + 1] = Math.round(255 * covers);
    }
  }
  return { kinds, kindSize };
}

/**
 * A field of showers: tops from under one kilometre to five and more, side by
 * side. The satellite's cells are some two kilometres across, so the blue
 * between the heaps is lost in them and nearly each says cloud; drawn as said
 * it was one closed grey deck, and the towers in it stood hidden. So where the
 * tops are as uneven as that it is taken for heaps apart.
 *
 * - `reach`: how many squares of `deckKinds` round one it is worked out over: some 30 km.
 * - `fewest`: of how many tops at least.
 * - `spreadM`: how far the tops lie apart (their standard deviation), metres: under the first
 *   no such field, over the second all of one.
 * - `unevenM`, `uneven`: and how many of those squares have tops so far apart within themselves: few
 *   do where a low sheet only ends at a high one.
 * - `within`: as how much of all the unevenness lies within the squares: little where it is that of whole stretches.
 * - `meanM`: how high they are on average: over the second a rough sheet higher up.
 * - `over`: how much of the sky there has high cloud over it: with more, what is under it is not known.
 * - `covers`: how much of the sky the heaps cover.
 * - `gaps`: the tops so many of those deviations under the mean are left out, for the sky between.
 * - `near`: under the mean over so many squares round one, too: a low deck beside a high one is no gap.
 * - `topM`, `keeps`: how high the heaps are drawn: from there up, only so much of what was measured.
 *   The high ones are the showers themselves, which the radar has, as tall as they are and where they
 *   are; a heap as tall and a kilometre wide was a chimney.
 */
export const DECK_SHOWERS = {
  reach: 2, fewest: 40, spreadM: [900, 1500], unevenM: 300, uneven: [0.2, 0.35], within: [0.05, 0.15], meanM: [3200, 4500], over: [0.15, 0.4],
  covers: 0.5, gaps: 0.5, near: 1, topM: 1500, keeps: 0.2,
} as const;

/** The fields of showers in a deck: for each square of `deckKinds` how far it is in one, 0 to 1, and the step under which its tops are gaps. */
interface DeckShowers { share: Float32Array; gaps: Float32Array }

/** Where a deck's tops are a field of showers (`DECK_SHOWERS`); null where none are. */
function deckShowers(texels: Uint8Array, ice: Uint8Array, classes: Uint8Array | null, size: number): DeckShowers | null {
  const across = Math.max(1, Math.floor(size / DECK_KIND_TEXELS));
  // Of each square: its tops that are not high cloud's, their sum and the sum of their squares, in kilometres, and its texels with high cloud.
  const sums = new Float32Array(across * across * 4);
  for (let y = 0; y < across * DECK_KIND_TEXELS; y += 1) {
    for (let x = 0; x < across * DECK_KIND_TEXELS; x += 1) {
      const at = y * size + x;
      const into = (Math.floor(y / DECK_KIND_TEXELS) * across + Math.floor(x / DECK_KIND_TEXELS)) * 4;
      if (ice[at * 2 + 1] > 0 || (classes && isVeil(classes[at]))) sums[into + 3] += 1;
      else if (texels[at * 2] > UNMEASURED_STEP) {
        const top = (texels[at * 2] * DECK_STEP_M) / 1000;
        sums[into] += 1;
        sums[into + 1] += top;
        sums[into + 2] += top * top;
      }
    }
  }
  const { reach, fewest, spreadM, unevenM, uneven, within, meanM, over, gaps, near } = DECK_SHOWERS;
  /**
   * Over the squares so many round one: how many tops, their mean and how far apart they lie, metres; how much of
   * that lies within the squares, and how many of them are uneven; and how much of the sky has high cloud.
   */
  const round = (row: number, column: number, reach: number) => {
    let [count, sum, squares, high, seen] = [0, 0, 0, 0, 0];
    let [own, uneven, clouded] = [0, 0, 0];
    for (let r = Math.max(row - reach, 0); r <= Math.min(row + reach, across - 1); r += 1) {
      for (let c = Math.max(column - reach, 0); c <= Math.min(column + reach, across - 1); c += 1) {
        const from = (r * across + c) * 4;
        count += sums[from];
        sum += sums[from + 1];
        squares += sums[from + 2];
        high += sums[from + 3];
        seen += DECK_KIND_TEXELS * DECK_KIND_TEXELS;
        if (!sums[from]) continue;
        const apart = Math.max(sums[from + 2] - sums[from + 1] ** 2 / sums[from], 0);
        own += apart;
        clouded += 1;
        if (Math.sqrt(apart / sums[from]) * 1000 > unevenM) uneven += 1;
      }
    }
    const mean = count ? sum / count : 0;
    const spread = count ? Math.max(squares / count - mean * mean, 0) : 0;
    return {
      count, meanM: mean * 1000, spreadM: Math.sqrt(spread) * 1000, high: high / seen,
      within: spread ? own / count / spread : 0, uneven: clouded ? uneven / clouded : 0,
    };
  };
  const ease = (value: number, [low, high]: readonly [number, number]) => {
    const t = Math.min(Math.max((value - low) / (high - low), 0), 1);
    return t * t * (3 - 2 * t);
  };
  const showers: DeckShowers = { share: new Float32Array(across * across), gaps: new Float32Array(across * across) };
  let any = false;
  for (let at = 0; at < across * across; at += 1) {
    const [row, column] = [Math.floor(at / across), at % across];
    const wide = round(row, column, reach);
    if (wide.count < fewest || wide.spreadM <= spreadM[0]) continue;
    const share = ease(wide.spreadM, spreadM) * ease(wide.uneven, uneven) * ease(wide.within, within) * (1 - ease(wide.meanM, meanM)) * (1 - ease(wide.high, over));
    if (share <= 0) continue;
    any = true;
    showers.share[at] = share;
    const beside = round(row, column, near);
    // The less it is one the fewer are left out, down to none.
    const under = gaps + 2 * (1 - share);
    showers.gaps[at] = Math.min(wide.meanM - wide.spreadM * under, beside.meanM - beside.spreadM * under) / DECK_STEP_M;
  }
  return any ? showers : null;
}

/** Draw the heaps of its fields of showers apart (`DECK_SHOWERS`): their sort, and their tops. */
function apart(texels: Uint8Array, kinds: Uint8Array, size: number, showers: DeckShowers): void {
  const across = Math.max(1, Math.floor(size / DECK_KIND_TEXELS));
  const { covers, topM, keeps } = DECK_SHOWERS;
  showers.share.forEach((share, at) => {
    const [heaped, covered] = [kinds[at * 2], kinds[at * 2 + 1]];
    kinds[at * 2] = Math.round(heaped + (255 - heaped) * share);
    kinds[at * 2 + 1] = Math.round(covered + (Math.min(255 * covers, covered) - covered) * share);
  });
  const from = topM / DECK_STEP_M;
  for (let y = 0; y < size; y += 1) {
    const row = Math.min(Math.floor(y / DECK_KIND_TEXELS), across - 1) * across;
    for (let x = 0; x < size; x += 1) {
      const at = (y * size + x) * 2;
      const own = row + Math.min(Math.floor(x / DECK_KIND_TEXELS), across - 1);
      if (showers.share[own] <= 0 || texels[at] <= UNMEASURED_STEP) continue;
      if (texels[at] < showers.gaps[own]) texels[at] = texels[at + 1] = 0;
      else if (texels[at] > from) texels[at] = Math.round(from + (texels[at] - from) * (1 - (1 - keeps) * showers.share[own]));
    }
  }
}

/**
 * What the satellite's classes have drawn of their own (cloudTypes.ts
 * `DRAWN_LOOKS`): for each `DECK_KIND_TEXELS` square of the deck, four bytes.
 * The first is how far the ice cloud there is thick, 0 a veil as its top
 * alone has it and 255 cloud nothing is seen through; the second how far that
 * is a storm's anvil. Both are shares of the square's ice cloud, not of the
 * square: at a cloud's edge it is as thick as inside it, and a square with
 * none takes what those round it have, so that smoothed between squares the
 * edge does not thin away. The third is how much dust there is in the air, as
 * a share of all the square, and the last how much ash.
 *
 * Null where no class has anything to draw: the deck is then drawn as it was
 * without them, and nothing looks this up.
 */
export function deckLooks(classes: Uint8Array, ice: Uint8Array, size: number): Uint8Array | null {
  if (!classes.some((type) => DRAWN_LOOKS[type] !== undefined)) return null;
  const kindSize = Math.max(1, Math.floor(size / DECK_KIND_TEXELS));
  // Of each square: how thick its ice cloud is, how far an anvil, how many texels of it there are, and how much dust and ash.
  const sums = new Float32Array(kindSize * kindSize * 5);
  const covered = DECK_KIND_TEXELS * kindSize;
  for (let y = 0; y < covered; y += 1) {
    for (let x = 0; x < covered; x += 1) {
      const at = y * size + x;
      const drawn = DRAWN_LOOKS[classes[at]];
      const into = (Math.floor(y / DECK_KIND_TEXELS) * kindSize + Math.floor(x / DECK_KIND_TEXELS)) * 5;
      sums[into + 3] += drawn?.dust ?? 0;
      sums[into + 4] += drawn?.ash ?? 0;
      if (ice[at * 2 + 1] === 0) continue;
      sums[into] += drawn?.thick ?? 0;
      sums[into + 1] += drawn?.anvil ?? 0;
      sums[into + 2] += 1;
    }
  }
  const looks = new Uint8Array(kindSize * kindSize * 4);
  let any = false;
  for (let row = 0; row < kindSize; row += 1) {
    for (let column = 0; column < kindSize; column += 1) {
      const own = (row * kindSize + column) * 5;
      const into = (row * kindSize + column) * 4;
      looks[into + 2] = Math.round((255 * sums[own + 3]) / (DECK_KIND_TEXELS * DECK_KIND_TEXELS));
      looks[into + 3] = Math.round((255 * sums[own + 4]) / (DECK_KIND_TEXELS * DECK_KIND_TEXELS));
      any ||= looks[into + 2] > 0 || looks[into + 3] > 0;
      let [thick, anvil, count] = [sums[own], sums[own + 1], sums[own + 2]];
      if (!count) {
        for (let r = Math.max(row - 1, 0); r <= Math.min(row + 1, kindSize - 1); r += 1) {
          for (let c = Math.max(column - 1, 0); c <= Math.min(column + 1, kindSize - 1); c += 1) {
            const from = (r * kindSize + c) * 5;
            thick += sums[from];
            anvil += sums[from + 1];
            count += sums[from + 2];
          }
        }
      }
      if (!count) continue;
      looks[into] = Math.round((255 * thick) / count);
      looks[into + 1] = Math.round((255 * anvil) / count);
      any ||= looks[into] > 0 || looks[into + 1] > 0;
    }
  }
  return any ? looks : null;
}

/**
 * Where the deck's looks are to be looked up at all: for each level of
 * `deckRanges`, a byte a texel, 255 where a square of `deckLooks` the texel
 * stands for, or one of those round it as far as its range reaches, has
 * anything, and 0 elsewhere. A ray asks it where it asks for its range, and
 * looks nothing more up where the answer is none. `DECK_MARK_ANVIL` where
 * that is mostly a storm's anvil, which has more drawn under it, and
 * `DECK_MARK` for the rest.
 */
/** From how far an anvil a square's cloud is, of 255, it is marked as one: no more than a ray asks before it looks for what is under it. */
const DECK_ANVIL_FROM = 40;
export const DECK_MARK = 128;
export const DECK_MARK_ANVIL = 255;
export function deckMarks(looks: Uint8Array, kindSize: number, size: number): Uint8Array[] {
  const marked = new Uint8Array(size * size * 2);
  for (let row = 0; row < kindSize; row += 1) {
    for (let column = 0; column < kindSize; column += 1) {
      const at = (row * kindSize + column) * 4;
      if (!looks[at] && !looks[at + 1] && !looks[at + 2] && !looks[at + 3]) continue;
      const mark = looks[at + 1] >= DECK_ANVIL_FROM ? DECK_MARK_ANVIL : DECK_MARK;
      // And the squares beside it: smoothed, a look reaches into them.
      const [top, left] = [Math.max(row - 1, 0) * DECK_KIND_TEXELS, Math.max(column - 1, 0) * DECK_KIND_TEXELS];
      const [bottom, right] = [Math.min((row + 2) * DECK_KIND_TEXELS, size), Math.min((column + 2) * DECK_KIND_TEXELS, size)];
      for (let y = top; y < bottom; y += 1) {
        // Two bytes a texel, as `deckRanges` reads the deck: the mark, and that there is any.
        for (let x = left; x < right; x += 1) marked.set([Math.max(marked[(y * size + x) * 2], mark), 255], (y * size + x) * 2);
      }
    }
  }
  return deckRanges(marked, size).map((level) => level.filter((_, at) => at % 2 === 0));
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

/** How high over the eye `deckSun` looks for cloud on the way to the sun, metres, and how much of the sun a veil of ice hides: thick ice cloud hides it all. */
const SUN_LOOKS_M = [500, 1200, 2500, 5000, 9000] as const;
const VEIL_HIDES = 0.6;
/**
 * How much of the sun an eye so high, metres, at a place in Mercator units
 * sees past a deck, 0 to 1: the way to the sun east, north and up, and how
 * many metres a Mercator unit is there. As the picture is opened up for:
 * nothing of where in a broken deck a gap is, only how much of it is one.
 */
export function deckSun(
  { texels, ice, classes, size, bounds: [west, north, east, south] }: Pick<CloudDeck, "texels" | "ice" | "size" | "bounds"> & Partial<Pick<CloudDeck, "classes">>,
  x: number, y: number, eyeM: number, [toEast, toNorth, up]: readonly [number, number, number], unitM: number,
): number {
  const level = Math.max(up / Math.hypot(toEast, toNorth, 1e-6), 0.02);
  const perM = 1 / unitM / Math.hypot(toEast, toNorth, 1e-6);
  // The mean of three by three texels, smoothly from one to the next.
  const hides = (layer: Uint8Array, column: number, row: number, high: number, thick = false) => {
    let [covered, weights] = [0, 0];
    for (let r = Math.floor(row) - 1; r <= Math.floor(row) + 2; r += 1) {
      for (let c = Math.floor(column) - 1; c <= Math.floor(column) + 2; c += 1) {
        const weight = Math.max(0, 1 - Math.hypot(r - row, c - column) / 2);
        weights += weight;
        if (r < 0 || c < 0 || r > size - 1 || c > size - 1) continue;
        const at = (r * size + c) * 2, cover = layer[at + 1] / 255;
        if (thick && classes?.[at / 2] !== CLOUD_TYPE.HIGH && classes?.[at / 2] !== CLOUD_TYPE.VERY_HIGH) continue;
        if (cover > 0) covered += weight * cover * Math.min(Math.max((Math.min(layer[at] / layer[at + 1], 1) * DECK_CEILING_M - high) / 400 + 1, 0), 1);
      }
    }
    return covered / weights;
  };
  let [cloud, veil] = [0, 0];
  for (const over of SUN_LOOKS_M) {
    const far = (over / level) * perM;
    const column = ((x + toEast * far - west) / (east - west)) * size - 0.5, row = ((y - toNorth * far - north) / (south - north)) * size - 0.5;
    cloud = Math.max(cloud, hides(texels, column, row, eyeM + over), classes ? hides(ice, column, row, eyeM + over, true) : 0);
    veil = Math.max(veil, hides(ice, column, row, eyeM + over));
  }
  return (1 - cloud) * (1 - VEIL_HIDES * veil);
}

/** Over how many of the deck's texels each way `deckRoof` looks: some 15 km. */
const ROOF_TEXELS = 4;
/**
 * How far a deck closes the sky over an eye so high, metres, at a place in
 * Mercator units, 0 to 1: how much of the sky round it has cloud of water
 * over it, once that is most of it. What the haze there has lost of the sun.
 */
export function deckRoof({ texels, size, bounds: [west, north, east, south] }: Pick<CloudDeck, "texels" | "size" | "bounds">, x: number, y: number, eyeM: number): number {
  const [column, row] = [((x - west) / (east - west)) * size - 0.5, ((y - north) / (south - north)) * size - 0.5];
  if (column < 0 || row < 0 || column > size - 1 || row > size - 1) return 0;
  let [covered, weights] = [0, 0];
  for (let r = Math.ceil(row - ROOF_TEXELS); r <= row + ROOF_TEXELS; r += 1) {
    for (let c = Math.ceil(column - ROOF_TEXELS); c <= column + ROOF_TEXELS; c += 1) {
      // Fading to nothing where it ends, so that nothing jumps as a texel comes in.
      const weight = Math.max(0, 1 - Math.hypot(r - row, c - column) / ROOF_TEXELS);
      const at = (Math.min(Math.max(r, 0), size - 1) * size + Math.min(Math.max(c, 0), size - 1)) * 2;
      const cover = texels[at + 1] / 255;
      const top = cover > 0 ? Math.min(texels[at] / texels[at + 1], 1) * DECK_CEILING_M : 0;
      covered += weight * cover * Math.min(Math.max((top - eyeM) / 500, 0), 1);
      weights += weight;
    }
  }
  const share = Math.min(Math.max((covered / weights - 0.7) / 0.3, 0), 1);
  return share * share * (3 - 2 * share);
}
