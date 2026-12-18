/**
 * The strongest echo near each part of a storm's volume: what lets a ray
 * through a scenic sky pass over empty air without working out a cloud there.
 *
 * A sky draws its cloud wider than the echo it is made from: pushed aside by
 * noise, swollen upwards, spread out as an anvil, and rain falling out of
 * its base. So to know that a point is clear air, its shader looks the echo
 * up in several places round it and works out the noise that says where,
 * at every step of every ray, most of which are in clear air. This is that
 * question answered once for the whole volume, on the processor and not on
 * the graphics card: the volume in blocks of a few voxels, and for each the
 * strongest echo any point in it could be shown (`EchoReach` says how far
 * a sky looks). A ray's step in a block whose strongest is too weak to draw
 * is one lookup and nothing more.
 *
 * Never less than what the shader would find: a block that says there is
 * nothing is skipped unseen. So every way the sky looks is taken at its
 * furthest, a lookup between voxels as the stronger of the two, and a
 * lookup past the volume's side as the voxel at its side, which is what the
 * texture gives.
 */

/** How far from a point a sky looks for the echo it draws there. */
export interface EchoReach {
  /** To either side, east-west and north-south, km. */
  asideKm: number;
  /** And further, from `highFromKm` above the sea up: an anvil's spread. */
  highFromKm: number;
  highAsideKm: number;
  /** Below it, km: what swells up to there. */
  belowKm: number;
  /** A point lower than this is also shown the echo at this height straight above it, its rain; null for a sky without. */
  rainFromKm: number | null;
}

/** A volume's blocks, x fastest, then y, then z, and the strongest echo near each as the volume's own byte. */
export interface EchoNear {
  size: [number, number, number];
  /** How many of the volume's voxels a block is, each way. */
  block: [number, number, number];
  most: Uint8Array;
}

/** Voxels to a block, across and up: a ray's step is about one across, and a level is twice as high as a voxel is wide. */
export const NEAR_BLOCK: [number, number, number] = [4, 4, 2];

/** What a sky's lengths are rounded by on their way into its shader, and a little over: every reach is this much further, km. */
const SLACK_KM = 0.02;

/** The strongest of `values` from `from` to `to` inclusive, held to its ends, `stride` apart from `at`. */
function most(values: Uint8Array, at: number, stride: number, from: number, to: number, last: number): number {
  let found = 0;
  for (let i = Math.max(from, 0), end = Math.min(to, last); i <= end; i += 1) {
    const value = values[at + i * stride];
    if (value > found) found = value;
  }
  return found;
}

/** A volume's echo alone, a byte a voxel, of its voxels of two (the echo, and how well it was seen). */
export function echoOf(voxels: Uint8Array): Uint8Array {
  const echo = new Uint8Array(voxels.length >> 1);
  for (let i = 0; i < echo.length; i += 1) echo[i] = voxels[2 * i];
  return echo;
}

/**
 * That, of the echo (`echoOf`) of a volume of `dims` voxels that is
 * `extentKm` across and high and stands on the sea.
 */
export function echoNear(
  echo: Uint8Array, dims: readonly [number, number, number], extentKm: readonly [number, number, number], reach: EchoReach,
): EchoNear {
  const [nx, ny, nz] = dims;
  const [bx, by, bz] = NEAR_BLOCK;
  const size: [number, number, number] = [Math.ceil(nx / bx), Math.ceil(ny / by), Math.ceil(nz / bz)];
  const [gx, gy, gz] = size;
  const [vx, vy, vz] = [extentKm[0] / nx, extentKm[1] / ny, extentKm[2] / nz];
  const plane = nx * ny;
  const out = new Uint8Array(gx * gy * gz);

  // The rain: the level its height lies between two of, over each block's own columns and one more either side.
  let rain: Uint8Array | null = null;
  if (reach.rainFromKm !== null) {
    const low = Math.floor((reach.rainFromKm - SLACK_KM) / vz - 0.5);
    const high = Math.floor((reach.rainFromKm + SLACK_KM) / vz - 0.5) + 1;
    const level = new Uint8Array(plane);
    for (let i = 0; i < plane; i += 1) level[i] = most(echo, i, plane, low, high, nz - 1);
    const rows = new Uint8Array(gx * ny);
    for (let y = 0; y < ny; y += 1) {
      for (let cx = 0; cx < gx; cx += 1) rows[y * gx + cx] = most(level, y * nx, 1, cx * bx - 1, (cx + 1) * bx, nx - 1);
    }
    rain = new Uint8Array(gx * gy);
    for (let cy = 0; cy < gy; cy += 1) {
      for (let cx = 0; cx < gx; cx += 1) rain[cy * gx + cx] = most(rows, cx, gx, cy * by - 1, (cy + 1) * by, ny - 1);
    }
  }

  const below = Math.ceil((reach.belowKm + SLACK_KM) / vz);
  const column = new Uint8Array(plane);
  const rows = new Uint8Array(gx * ny);
  for (let cz = 0; cz < gz; cz += 1) {
    // A point past the top or under the bottom is in the last block that way: those two reach as far as there is.
    const bottomKm = cz === 0 ? -Infinity : cz * bz * vz;
    const topKm = cz === gz - 1 ? Infinity : (cz + 1) * bz * vz;
    const asideKm = (topKm > reach.highFromKm - SLACK_KM ? Math.max(reach.asideKm, reach.highAsideKm) : reach.asideKm) + SLACK_KM;
    const [rx, ry] = [Math.ceil(asideKm / vx), Math.ceil(asideKm / vy)];
    // Up and down first, then across, then along: the strongest in a box is the strongest of the strongest along each side.
    let any = 0;
    for (let i = 0; i < plane; i += 1) {
      const found = most(echo, i, plane, cz * bz - below - 1, (cz + 1) * bz, nz - 1);
      column[i] = found;
      any |= found;
    }
    const raining = rain !== null && bottomKm < reach.rainFromKm! + SLACK_KM;
    if (!any && !raining) continue;
    for (let y = 0; y < ny; y += 1) {
      for (let cx = 0; cx < gx; cx += 1) rows[y * gx + cx] = most(column, y * nx, 1, cx * bx - rx - 1, (cx + 1) * bx + rx, nx - 1);
    }
    for (let cy = 0; cy < gy; cy += 1) {
      for (let cx = 0; cx < gx; cx += 1) {
        const found = most(rows, cx, gx, cy * by - ry - 1, (cy + 1) * by + ry, ny - 1);
        out[(cz * gy + cy) * gx + cx] = raining ? Math.max(found, rain![cy * gx + cx]) : found;
      }
    }
  }
  return { size, block: [bx, by, bz], most: out };
}

/** A reach as one word: two volumes' blocks made for the same word are made the same way. */
export const reachKey = (reach: EchoReach): string =>
  [reach.asideKm, reach.highFromKm, reach.highAsideKm, reach.belowKm, reach.rainFromKm ?? "none"].join("/");
