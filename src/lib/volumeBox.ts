/**
 * Which part of a volume's box is drawn.
 *
 * Since storms are boxed by map tile, each box's texture runs one voxel into
 * each neighbouring tile (the header's `apron`), so the field interpolates
 * across a seam instead of clamping at it. That voxel is the neighbour's to
 * draw: marched by both, the seam would be drawn twice, and outlined by both,
 * two outlines would overlap. Everything that draws or outlines a box asks
 * here for the part that is its own.
 *
 * Kept apart from `cellCutaway.ts`, which fetches, so the map layer and the
 * tests can use it without the fetching.
 */
import { checkVolumeSize } from "./volumeDecode";
import type { Cutaway, CutawayHeader, CutawayVelocity } from "./cellCutaway";

/**
 * The part of the box that is drawn, as fractions of the texture on each
 * axis: from `min` to `max`. All of it for a volume without an apron.
 */
export function drawnPart(header: CutawayHeader): { min: [number, number, number]; max: [number, number, number] } {
  const [ax, ay, az] = header.apron ?? [0, 0, 0];
  const min: [number, number, number] = [ax / header.nx, ay / header.ny, az / header.nz];
  return { min, max: [1 - min[0], 1 - min[1], 1 - min[2]] };
}

/** The drawn part's size on each axis, in metres: the tile itself, for a tile. */
export function drawnExtentM(cutaway: Pick<Cutaway, "header" | "extentM">): [number, number, number] {
  const { min, max } = drawnPart(cutaway.header);
  return [0, 1, 2].map((axis) => cutaway.extentM[axis] * (max[axis] - min[axis])) as [number, number, number];
}

/** A part of a box, as fractions of its texture on each axis. */
export interface BoxPart {
  min: [number, number, number];
  max: [number, number, number];
}

/**
 * The part of the box that holds any echo at or above `dbzLow` the radars
 * saw, one voxel wider on every side, or null when there is none.
 *
 * Nothing outside it can be drawn: below `dbzLow` the shader's opacity is
 * zero, and a voxel's echo reaches its neighbour only by interpolation, which
 * the margin covers. So a ray need not march there: the air above the
 * storm's top, and the empty part of a tile at the edge of a storm.
 */
export function echoPart(cutaway: Pick<Cutaway, "header" | "voxels">, dbzLow: number): BoxPart | null {
  const { header } = cutaway;
  const { nx, ny, nz } = header;
  const floor = Math.ceil((dbzLow - header.dbz_floor) * header.dbz_scale);
  const strong = (most: number) => most >= Math.max(floor, 0);
  const [[x0, x1], [y0, y1], [z0, z1]] = slicesOf(cutaway).map((slices) => [slices.findIndex(strong), slices.findLastIndex(strong)]);
  if (x1 < 0) return null;
  const fraction = (index: number, size: number) => Math.min(Math.max(index / size, 0), 1);
  return {
    min: [fraction(x0 - 1, nx), fraction(y0 - 1, ny), fraction(z0 - 1, nz)],
    max: [fraction(x1 + 2, nx), fraction(y1 + 2, ny), fraction(z1 + 2, nz)],
  };
}

/** What `slicesOf` has worked out, by the voxels it did it from. */
const sliced = new WeakMap<Cutaway["voxels"], [Int16Array, Int16Array, Int16Array]>();

/**
 * The strongest echo any radar saw in each slice of a volume, across, along
 * and up, as its bytes keep it: -1 in a slice none saw. A box round what is
 * as strong as a floor goes from the first slice that has any to the last,
 * for every floor there is, so the voxels are gone over once and not again
 * for each: they are a million, and a storm looked into is dozens of volumes.
 */
function slicesOf({ header: { nx, ny, nz }, voxels }: Pick<Cutaway, "header" | "voxels">): [Int16Array, Int16Array, Int16Array] {
  const known = sliced.get(voxels);
  if (known) return known;
  const across = new Int16Array(nx).fill(-1), along = new Int16Array(ny).fill(-1), up = new Int16Array(nz).fill(-1);
  let at = 0;
  for (let z = 0; z < nz; z += 1) {
    for (let y = 0; y < ny; y += 1) {
      let most = -1;
      for (let x = 0; x < nx; x += 1, at += 2) {
        if (voxels[at + 1] === 0) continue;
        const echo = voxels[at];
        if (echo > most) most = echo;
        if (echo > across[x]) across[x] = echo;
      }
      if (most > along[y]) along[y] = most;
      if (most > up[z]) up[z] = most;
    }
  }
  const slices: [Int16Array, Int16Array, Int16Array] = [across, along, up];
  sliced.set(voxels, slices);
  return slices;
}

/**
 * The part of a tile's box over one of the tiles in it (a quarter, a
 * quarter's quarter), as fractions of its texture: the drawn part's share
 * of it, from top to bottom; null where `tile` is not in the header's tile,
 * or the header has none. The box's y runs north, the map's rows south.
 */
export function tilePart(header: CutawayHeader, tile: readonly number[]): BoxPart | null {
  const own = header.tile;
  if (!own) return null;
  const shift = tile[0] - own[0];
  if (shift < 0 || tile[1] >> shift !== own[1] || tile[2] >> shift !== own[2]) return null;
  const n = 2 ** shift;
  const [across, down] = [tile[1] - own[1] * n, tile[2] - own[2] * n];
  const { min, max } = drawnPart(header);
  const at = (axis: 0 | 1, share: number) => min[axis] + (max[axis] - min[axis]) * share;
  return {
    min: [at(0, across / n), at(1, 1 - (down + 1) / n), min[2]],
    max: [at(0, (across + 1) / n), at(1, 1 - down / n), max[2]],
  };
}

/** Whether a part of a box holds anything: empty where `overlap` found none. */
export const holdsAny = (part: BoxPart): boolean => part.min.every((least, axis) => least < part.max[axis]);

/** Where two parts of one box overlap; empty (min past max) where they do not. */
export function overlap(a: BoxPart, b: BoxPart): BoxPart {
  return {
    min: [0, 1, 2].map((axis) => Math.max(a.min[axis], b.min[axis])) as [number, number, number],
    max: [0, 1, 2].map((axis) => Math.min(a.max[axis], b.max[axis])) as [number, number, number],
  };
}

/** A tile's code, as the worker writes it (`Tile.code`): `T`, the zoom in two digits, x and y in five. */
export function tileCode(z: number, x: number, y: number): string {
  return `T${String(z).padStart(2, "0")}${String(x).padStart(5, "0")}${String(y).padStart(5, "0")}`;
}

/** The longitude and latitude of a tile's middle in Mercator, which is where a box filling it is centred. */
export function tileCentre(z: number, x: number, y: number): [number, number] {
  const n = 2 ** z;
  return [((x + 0.5) / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI];
}

/** A tile's west, south, east and north edges in degrees, as the map draws it. */
export function tileBounds(z: number, x: number, y: number): [number, number, number, number] {
  const n = 2 ** z;
  const lat = (row: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return [(x / n) * 360 - 180, lat(y + 1), ((x + 1) / n) * 360 - 180, lat(y)];
}

/** MapLibre's earth, as `cloudFootprint.ts` and the worker measure a tile by. */
const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6371008.8;

/**
 * The four core tiles' blocks side by side, as their parent holds them:
 * `stride` bytes a voxel, zero where a tile gives none. `child` is the size
 * the four share; `blocks` are in `parentOf`'s order. Rows run south to
 * north, so the southern pair fills the lower rows.
 */
export function stitchQuad(
  child: Pick<CutawayHeader, "nx" | "nz" | "apron">, blocks: ReadonlyArray<Uint8Array | null>, stride: number,
): Uint8Array {
  const apron = child.apron?.[0] ?? 0;
  const inner = child.nx - 2 * apron;
  const side = 2 * inner + 2 * apron;
  const childSide = child.nx;
  checkVolumeSize(side, side, child.nz);
  const stitched = new Uint8Array(side * side * child.nz * stride);
  for (let level = 0; level < child.nz; level += 1) {
    for (let row = 0; row < side; row += 1) {
      // The southern pair fills the lower rows, its own rows unshifted.
      const south = row < apron + inner;
      const childRow = south ? row : row - inner;
      for (const east of [0, 1]) {
        const block = blocks[(south ? 2 : 0) + east];
        if (!block) continue;
        // The western child gives its apron and inner columns, the eastern
        // its inner columns and apron, shifted left by one tile's inner width.
        const from = east ? apron + inner : 0;
        const to = east ? side : apron + inner;
        const source = ((level * childSide + childRow) * childSide + from - east * inner) * stride;
        const target = ((level * side + row) * side + from) * stride;
        stitched.set(block.subarray(source, source + (to - from) * stride), target);
      }
    }
  }
  return stitched;
}

/**
 * A core tile's parent, made of the four core tiles in it, for the panels.
 *
 * A core's tile is 13 km across, which is too narrow a window on a storm:
 * the panel's cut and sweep need the weather around the core too. The four
 * share their step and their voxel count, so their parent is their inner
 * voxels side by side, with the outer ring of their aprons as its apron. A
 * child that was not built (too little echo, or past a cap) is empty air.
 *
 * `children` holds the north-west, north-east, south-west and south-east
 * tiles in that order, null where one is missing; `own` is the one opened,
 * whose header the parent's is made from. Rows run south to north, so the
 * southern pair fills the lower rows.
 */
export function parentOf(
  own: Cutaway, children: ReadonlyArray<Cutaway | null>, place: (header: CutawayHeader, voxels: Uint8Array) => Cutaway,
): Cutaway {
  const { header } = own;
  const [z, x, y] = header.tile!;
  const apron = header.apron?.[0] ?? 0;
  const inner = header.nx - 2 * apron;
  const side = 2 * inner + 2 * apron;
  const voxels = stitchQuad(header, children.map((child) => child?.voxels ?? null), 2);
  const parent: [number, number, number] = [z - 1, x >> 1, y >> 1];
  const [lon, lat] = tileCentre(...parent);
  const step = (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / 2 ** parent[0] / (2 * inner);
  const present = children.filter((child): child is Cutaway => child !== null);
  return place({
    ...header,
    lon,
    lat,
    nx: side,
    ny: side,
    tile: parent,
    step_m: [step, step, header.step_m[2]],
    origin_m: [-(inner + apron) * step, -(inner + apron) * step, 0],
    sites: [...new Set(present.flatMap((child) => child.header.sites))].sort(),
    coverage: present.reduce((sum, child) => sum + child.header.coverage, 0) / present.length,
  }, voxels);
}

/**
 * A core tile's parent's velocity, made of the four tiles' velocity objects
 * as `parentOf` makes its voxels of theirs: `velocities` in its order, null
 * where a tile has none, `opened` the index of the tile opened, and `child`
 * the size the four share. Null where the opened tile has none.
 *
 * The opened tile's radar's alone: one radar's velocity per picture, because
 * two radars measure two different numbers along two different beams at one
 * voxel, and side by side they would show a wind turning at the seam that
 * is only the radars changing. A tile whose velocity is another radar's, or
 * that has none, leaves its quarter zero, which is drawn grey, rather than
 * mixed in. The caption's radar is the opened tile's, whose header this
 * keeps, sized to the parent.
 */
export function parentVelocity(
  child: Pick<CutawayHeader, "nx" | "nz" | "apron">, velocities: ReadonlyArray<CutawayVelocity | null>, opened: number,
): CutawayVelocity | null {
  const own = velocities[opened];
  if (!own) return null;
  const plane = stitchQuad(child, velocities.map((velocity) => (
    velocity && velocity.header.site === own.header.site ? velocity.plane : null
  )), 1);
  const apron = child.apron?.[0] ?? 0;
  const side = 2 * (child.nx - 2 * apron) + 2 * apron;
  return { header: { ...own.header, nx: side, ny: side }, plane };
}
