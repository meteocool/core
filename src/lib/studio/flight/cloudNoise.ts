/**
 * The noise a flight's clouds are shaped by, worked out once and kept in a
 * texture (cloudscape.ts and cloudscapeFine.ts read it, scenicPass.ts holds it).
 *
 * The clouds' shader otherwise works its noise out for every sample of every
 * ray, eight hashes to a lookup; a texture gives the same for one read, and
 * can hold several sizes of it summed, which is what the fine edge of a
 * cumulus is. It repeats, in every direction, with nothing to show where:
 * each channel is laid on a lattice that wraps.
 *
 * Four channels, each 0 to 1 over the whole texture:
 * - red: smooth noise, `VALUE_CELLS` cells to the texture;
 * - green: how far to the nearest of a scatter of points, one to a cell,
 *   `SCATTER_CELLS` cells to the texture: 0 on a point, towards 1 between;
 * - blue: billows, 1 in the middle of one and 0 in the creases, of three
 *   sizes summed, the largest `DETAIL_CELLS` to the texture;
 * - alpha: smooth noise again, as red and apart from it, so that one read
 *   gives two.
 */

/** Texels along each side. */
export const NOISE_SIZE = 64;
export const VALUE_CELLS = 16;
export const SCATTER_CELLS = 8;
export const DETAIL_CELLS = 4;

/** The billows' three sizes, each half the one before: how much each counts. */
const OCTAVES = [0.5, 0.3, 0.2] as const;

/** A number from 0 to 1 for a lattice point, the same every time. */
function hash(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2f);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

const wrap = (i: number, cells: number): number => ((i % cells) + cells) % cells;

/** Smooth noise at a point, a cell a unit across, repeating every `cells`. */
function value(x: number, y: number, z: number, cells: number, seed: number): number {
  const [ix, iy, iz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const ease = (f: number) => f * f * (3 - 2 * f);
  const [fx, fy, fz] = [ease(x - ix), ease(y - iy), ease(z - iz)];
  const at = (dx: number, dy: number, dz: number) => hash(wrap(ix + dx, cells), wrap(iy + dy, cells), wrap(iz + dz, cells), seed);
  const along = (dy: number, dz: number) => at(0, dy, dz) + (at(1, dy, dz) - at(0, dy, dz)) * fx;
  const low = along(0, 0) + (along(1, 0) - along(0, 0)) * fy;
  const high = along(0, 1) + (along(1, 1) - along(0, 1)) * fy;
  return low + (high - low) * fz;
}

/**
 * How far to the nearest of a scatter of points, one to a cell and kept to
 * its middle, so the nearest is in one of the eight cells round the point:
 * 0 on one, held to 1 between. Repeating every `cells`.
 */
function scatter(x: number, y: number, z: number, cells: number, seed: number): number {
  const [bx, by, bz] = [Math.floor(x - 0.5), Math.floor(y - 0.5), Math.floor(z - 0.5)];
  let nearest = 4;
  for (let k = 0; k < 8; k += 1) {
    const [cx, cy, cz] = [bx + (k & 1), by + ((k >> 1) & 1), bz + ((k >> 2) & 1)];
    const [wx, wy, wz] = [wrap(cx, cells), wrap(cy, cells), wrap(cz, cells)];
    const dx = cx + 0.5 + (hash(wx, wy, wz, seed) - 0.5) * 0.8 - x;
    const dy = cy + 0.5 + (hash(wx, wy, wz, seed + 1) - 0.5) * 0.8 - y;
    const dz = cz + 0.5 + (hash(wx, wy, wz, seed + 2) - 0.5) * 0.8 - z;
    nearest = Math.min(nearest, dx * dx + dy * dy + dz * dz);
  }
  return Math.min(Math.sqrt(nearest), 1);
}

/** Stretch a channel to fill 0 to 255, so none of a byte's steps go unused. */
function fill(out: Uint8Array, channel: number, values: Float32Array): void {
  let [least, most] = [Infinity, -Infinity];
  for (const v of values) {
    least = Math.min(least, v);
    most = Math.max(most, v);
  }
  const span = most - least || 1;
  for (let i = 0; i < values.length; i += 1) out[i * 4 + channel] = Math.round(((values[i] - least) / span) * 255);
}

/** The texture's bytes, RGBA, `size` texels a side: x fastest, then y, then z. */
export function bakeCloudNoise(size = NOISE_SIZE): Uint8Array {
  const out = new Uint8Array(size * size * size * 4);
  const billows = new Float32Array(size * size * size);
  let i = 0;
  for (let z = 0; z < size; z += 1) {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1, i += 1) {
        // A texel stands for its middle.
        const [u, v, w] = [(x + 0.5) / size, (y + 0.5) / size, (z + 0.5) / size];
        out[i * 4] = Math.round(value(u * VALUE_CELLS, v * VALUE_CELLS, w * VALUE_CELLS, VALUE_CELLS, 1) * 255);
        out[i * 4 + 1] = Math.round(scatter(u * SCATTER_CELLS, v * SCATTER_CELLS, w * SCATTER_CELLS, SCATTER_CELLS, 11) * 255);
        out[i * 4 + 3] = Math.round(value(u * VALUE_CELLS, v * VALUE_CELLS, w * VALUE_CELLS, VALUE_CELLS, 2) * 255);
        let billow = 0;
        for (let o = 0; o < OCTAVES.length; o += 1) {
          const cells = DETAIL_CELLS << o;
          billow += OCTAVES[o] * (1 - scatter(u * cells, v * cells, w * cells, cells, 23 + 7 * o));
        }
        billows[i] = billow;
      }
    }
  }
  fill(out, 2, billows);
  return out;
}
