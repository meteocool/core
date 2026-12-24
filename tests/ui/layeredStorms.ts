import type { Page } from "@playwright/test";
import { recorded } from "./storms";

/**
 * Storms with echo in them, for the specs that read a storm's volume.
 *
 * The recorded volumes are listed but blank (offline.ts answers their files
 * as empty tiles), so a storm of the recording has a mark and nothing
 * inside: no echo at any height. `serveLayeredStorms` answers every listed
 * volume's file with a storm made here instead: a column three and a half
 * kilometres round at the middle of its tile, which is where the flight marks a storm
 * the radar network does not track, in three layers: heavy rain from the
 * ground, a weaker core over it, and cloud on top. The same in every tile,
 * so whichever storm a spec looks into, its echo is known.
 */

type Json = Record<string, any>;

const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6371008.8;
/** A tile's voxels across, its apron's on each side, and its layers, each half a kilometre thick. */
const ACROSS = 52;
const APRON = 1;
const LEVELS = 24;
const LAYER_M = 500;

/**
 * How far from its tile's middle a storm's echo reaches, metres: between three kilometres and four by more than half a
 * voxel of the coarsest tile, so that along any line through the middle its rain ends at three whole kilometres.
 */
export const STORM_ROUND_M = 3500;
/** Its layers, from the ground up: below which height, metres above the sea, the echo is how strong, dBZ. All of it under the flights' FL200. */
export const STORM_LAYERS: ReadonlyArray<readonly [number, number]> = [[2500, 55], [4000, 47], [5000, 25]];

/** The storm's echo so far from its tile's middle and so high, dBZ; 0 for none. */
export const layeredEcho = (east: number, north: number, up: number): number => (
  Math.hypot(east, north) < STORM_ROUND_M ? STORM_LAYERS.find(([below]) => up < below)?.[1] ?? 0 : 0
);

/** The volume file of one listed volume: its header as the backend writes one, and the storm's echo, seen well. */
export function layeredVolume(listed: Json): Buffer {
  const side = ACROSS + 2 * APRON;
  const step = (EARTH_CIRCUMFERENCE_M * Math.cos((listed.lat * Math.PI) / 180)) / 2 ** listed.tile[0] / ACROSS;
  const header = {
    code: listed.code, reference_time: listed.reference_time, lon: listed.lon, lat: listed.lat, nx: side, ny: side, nz: LEVELS,
    step_m: [step, step, LAYER_M], origin_m: [-(side / 2) * step, -(side / 2) * step, 0],
    dbz_floor: 0, dbz_scale: 2, sites: listed.sites, coverage: 1, network: listed.network, tier: listed.tier, tile: listed.tile, apron: [APRON, APRON, 0],
  };
  const voxels = Buffer.alloc(side * side * LEVELS * 2);
  for (let z = 0; z < LEVELS; z += 1) {
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) {
        const dbz = layeredEcho((x + 0.5 - side / 2) * step, (y + 0.5 - side / 2) * step, (z + 0.5) * LAYER_M);
        if (!dbz) continue;
        const at = (z * side + y) * side + x;
        voxels[at * 2] = dbz * 2;
        voxels[at * 2 + 1] = 255;
      }
    }
  }
  const text = Buffer.from(JSON.stringify(header));
  const preamble = Buffer.alloc(12);
  preamble.write("MCVX", 0, "ascii");
  preamble.writeUInt32LE(1, 4);
  preamble.writeUInt32LE(text.length, 8);
  return Buffer.concat([preamble, text, voxels]);
}

/** Answer every recorded volume's file with a layered storm, and any other with none; returns the paths asked for and answered. */
export async function serveLayeredStorms(page: Page): Promise<string[]> {
  const listed = new Map<string, Json>(recorded("GET_cells_volumes").volumes.map((volume: Json) => [volume.path as string, volume]));
  const served: string[] = [];
  await page.route("**/*.mcvx", (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*?(meteoradar\/)/, "$1");
    const volume = listed.get(path);
    if (!volume) return route.fulfill({ status: 404 });
    served.push(path);
    return route.fulfill({ status: 200, contentType: "application/octet-stream", body: layeredVolume(volume) });
  });
  return served;
}
