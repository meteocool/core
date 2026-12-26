/**
 * The ground a tile of a flight's water lies on: which of the terrain's
 * tiles the map draws under it, and how high they are.
 *
 * A turn of the view changes which terrain tiles are drawn every few frames,
 * and the water's surfaces are put on the ground as drawn (water.ts). All of
 * them were measured again each time, tens of thousands of points over a
 * coast, a third of a second at once, once a second for as long as the view
 * turned. Kept with each tile's water instead is what it was measured on, so
 * only the water whose own ground has changed is.
 *
 * No GL and no map here, so that it can be tested without one.
 */

/** A tile's place in the world's grid. */
export interface Place {
  wrap: number;
  z: number;
  x: number;
  y: number;
}

/** A terrain tile as the map draws it: its place, the heights it is drawn from, and how to read them (null until they are in). */
export interface GroundTile extends Place {
  heights: unknown;
  sampler: ((x: number, y: number, extent: number) => number) | null;
}

/**
 * The terrain tiles under a tile and `margin` of its side round it (its water
 * reaches a little into its neighbours'), the finest first: of two over one
 * place, the map's is the finer.
 */
export function groundUnder(drawn: readonly GroundTile[], { wrap, z, x, y }: Place, margin: number): GroundTile[] {
  const span = 1 / 2 ** z;
  const [west, north, east, south] = [(x - margin) * span, (y - margin) * span, (x + 1 + margin) * span, (y + 1 + margin) * span];
  return drawn.filter((tile) => {
    const side = 1 / 2 ** tile.z;
    return tile.wrap === wrap && tile.x * side < east && (tile.x + 1) * side > west && tile.y * side < south && (tile.y + 1) * side > north;
  }).sort((a, b) => b.z - a.z || a.x - b.x || a.y - b.y);
}

/** A tile whose water is drawn in another's place, and whose: drawn over that one's ground only. */
export interface StandIn<T> {
  tile: T;
  over: Place;
}

/**
 * What is drawn for tiles whose own water is not ready: for each, that of
 * the nearest coarser tile that has it, or without one of the finer tiles
 * inside it. A turn of the view up or down asks for another zoom of the same
 * ground many times a second, and without these the sea was gone from a tile
 * until its own was in, cut and measured.
 */
export function standIns<T extends Place>(missing: readonly Place[], kept: readonly T[]): StandIn<T>[] {
  const at = new Map(kept.map((tile) => [`${tile.wrap}/${tile.z}/${tile.x}/${tile.y}`, tile]));
  return missing.flatMap((over) => {
    const { wrap, z, x, y } = over;
    for (let up = 1; up <= z; up += 1) {
      const tile = at.get(`${wrap}/${z - up}/${x >> up}/${y >> up}`);
      if (tile) return [{ tile, over }];
    }
    return kept.filter((tile) => tile.z > z && tile.wrap === wrap && tile.x >> (tile.z - z) === x && tile.y >> (tile.z - z) === y)
      .sort((a, b) => b.z - a.z).map((tile) => ({ tile, over }));
  });
}

/** Whether two answers of `groundUnder` are the same ground: the same tiles, drawn from the same heights. */
export function sameGround(a: readonly GroundTile[], b: readonly GroundTile[]): boolean {
  return a.length === b.length && a.every((tile, index) => {
    const other = b[index];
    return tile.z === other.z && tile.x === other.x && tile.y === other.y && tile.wrap === other.wrap && tile.heights === other.heights;
  });
}

/** The tile a point lies on, Mercator's units, of those `groundUnder` found; null where none of them reaches. */
export function groundTileAt(under: readonly GroundTile[], x: number, y: number): GroundTile | null {
  for (const tile of under) {
    const scale = 2 ** tile.z;
    if (Math.floor(x * scale) === tile.x && Math.floor(y * scale) === tile.y) return tile;
  }
  return null;
}

/** How many squares across a terrain tile the map draws its ground in (MapLibre's `Terrain.meshSize`). */
export const TERRAIN_MESH = 128;

/**
 * A terrain tile's height at a point, 0 to 1 across it, as the map draws
 * it: its heights read at the corners of the squares it is drawn in, and
 * flat between them, each square two triangles cut from its north-west
 * corner to its south-east. Its heights are finer than the squares, and
 * read between their corners they were not what was drawn: on a river
 * between steep banks the ground drawn runs straight from bank to bank, tens
 * of metres over the heights at the river's middle, and water put on those
 * was under the ground.
 */
export function meshHeight(sampler: (x: number, y: number, extent: number) => number, x: number, y: number, mesh = TERRAIN_MESH): number {
  const across = Math.min(Math.max(x, 0), 1) * mesh;
  const down = Math.min(Math.max(y, 0), 1) * mesh;
  const column = Math.min(Math.floor(across), mesh - 1);
  const row = Math.min(Math.floor(down), mesh - 1);
  const east = across - column;
  const south = down - row;
  // 1 as the extent: a corner's place in the tile, 0 to 1.
  const corner = (i: number, j: number) => sampler(Math.min(i / mesh, 0.99999), Math.min(j / mesh, 0.99999), 1);
  const northWest = corner(column, row);
  const southEast = corner(column + 1, row + 1);
  if (south >= east) {
    const southWest = corner(column, row + 1);
    return northWest + south * (southWest - northWest) + east * (southEast - southWest);
  }
  const northEast = corner(column + 1, row);
  return northWest + east * (northEast - northWest) + south * (southEast - northEast);
}

/** The ground's height there as the map draws it, metres before any exaggeration; null where it draws none, or has not got its heights yet. */
export function groundAt(under: readonly GroundTile[], x: number, y: number): number | null {
  const tile = groundTileAt(under, x, y);
  if (!tile?.sampler) return null;
  const scale = 2 ** tile.z;
  return meshHeight(tile.sampler, x * scale - tile.x, y * scale - tile.y);
}
