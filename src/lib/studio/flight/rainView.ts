/**
 * Where the flight's page first looks: at the radar's strongest storm
 * system, the whole of it, with the map around it.
 *
 * The rain is the radar's storm tiles (`/cells/volumes`), grouped into
 * systems and ranked as the flight ranks them (spawn.ts): by how much of the
 * ground they rain on, in km², and how hard. Not by how much of a Web
 * Mercator map they fill, which overstates the north fourfold by 60°N and
 * favours a tight patch of clutter over a front twice its size.
 *
 * The view is that system's tiles framed with room around them: no more
 * than `FILL` of the map either way, so the towns and coast it lies over
 * show; never wider than a country, nor closer than a region.
 */
import { fromLonLat } from "ol/proj";
import { fetchCurrentVolumes } from "../../../api";
import { stormGroups, stormSystem } from "./spawn";
import type { StormTile } from "./spawn";

/** Web Mercator's half-width, m. */
const HALF = 20037508.342789244;
/** The share of the map's width and height the storm may span at most. */
export const FILL = 0.6;
/** The widest the view goes, about a country; and the closest, about a region. */
const MIN_ZOOM = 5;
const MAX_ZOOM = 8;

/** A storm box in Web Mercator metres: west, south, east, north. */
export type Box = readonly [number, number, number, number];

/** A storm tile that knows its map tile. */
export type RainTile = StormTile & { tile: readonly [number, number, number] };

/** Where to look: the middle in Web Mercator, and metres a pixel. */
export interface RainView {
  x: number;
  y: number;
  resolution: number;
}

/** A z/x/y tile's box in Web Mercator. */
export function tileBox([z, x, y]: readonly [number, number, number]): Box {
  const size = (2 * HALF) / 2 ** z;
  return [-HALF + x * size, HALF - (y + 1) * size, -HALF + (x + 1) * size, HALF - y * size];
}

/** Metres a pixel at `zoom`, in Web Mercator. */
const resolutionAt = (zoom: number) => (2 * HALF) / 256 / 2 ** zoom;

/**
 * The view onto the strongest system of `tiles` for a region of the screen
 * `width` by `height` px. Null where there is no rain at all.
 */
export function rainView(tiles: readonly RainTile[], width: number, height: number): RainView | null {
  if (!tiles.length || width <= 0 || height <= 0) return null;
  let strongest: { members: RainTile[]; strength: number; lon: number; lat: number } | null = null;
  for (const members of stormGroups(tiles)) {
    const { strength, lon, lat } = stormSystem(members);
    if (!strongest || strength > strongest.strength) strongest = { members, strength, lon, lat };
  }
  if (!strongest) return null;
  const boxes = strongest.members.map((member) => tileBox(member.tile));
  const west = Math.min(...boxes.map((box) => box[0]));
  const south = Math.min(...boxes.map((box) => box[1]));
  const east = Math.max(...boxes.map((box) => box[2]));
  const north = Math.max(...boxes.map((box) => box[3]));
  const fit = Math.max((east - west) / (FILL * width), (north - south) / (FILL * height));
  const resolution = Math.min(resolutionAt(MIN_ZOOM), Math.max(resolutionAt(MAX_ZOOM), fit));
  if (fit <= resolution) return { x: (west + east) / 2, y: (south + north) / 2, resolution };
  // Larger than the widest view: on its strongest echo, where the towers are.
  const [x, y] = fromLonLat([strongest.lon, strongest.lat]);
  return { x, y, resolution };
}

/** The radar's storm tiles now, or at `at` (unix seconds) in a past window; none where the list does not come. */
export async function rainTiles(at: number | null = null): Promise<RainTile[]> {
  try {
    const { volumes } = await fetchCurrentVolumes(undefined, { at });
    return (volumes ?? []).flatMap((volume) => (volume.tile && !volume.coarse
      ? [{
        lon: volume.lon, lat: volume.lat, peakDbz: volume.peak_dbz ?? null, areaKm2: volume.area_km2 ?? null,
        coarse: false, tile: volume.tile as unknown as readonly [number, number, number],
      }]
      : []));
  } catch {
    return [];
  }
}
