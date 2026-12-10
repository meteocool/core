/**
 * A small block of noise for the flight's clouds to read, made once.
 *
 * The cloud shader used to make its noise as it went: every look at a puff or
 * a crease hashed eight corners and mixed them, several times for each step
 * of each ray. Here the noise is worked out once, on the processor, into a
 * cube of 32 by 32 by 32 values that the graphics card reads with a single
 * smoothed lookup. It costs 128 kilobytes and is cheaper to read than the
 * noise it replaces, so every flight uses it, and the shader has room to look
 * at finer detail with the time that saves.
 *
 * The cube wraps: its far side continues into its near side in all three
 * directions, so the shader can lay it side by side over the whole sky with
 * no seam. Four values are kept at every point, each for a different job.
 *
 * - Red: smooth, slowly changing noise (a rolling country of hills), for
 *   moving a cloud's edge about and for the unevenness of its base.
 * - Green: puffs of the largest size, four to a side of the cube: 1 in the
 *   middle of each, 0 in the creases between.
 * - Blue: puffs half that size, eight to a side.
 * - Alpha: puffs a quarter of the largest, sixteen to a side, the fine
 *   billows that eat into a cloud's edge.
 *
 * Nothing here draws. The cube is a pure function of its size and seed, so it
 * is the same on every machine and in the tests.
 */

/** How many values the cube has along each side. */
export const NOISE_SIZE = 32;
/** Values kept at each point of it: red, green, blue and alpha. */
export const NOISE_CHANNELS = 4;
/** How many puffs the three puffy channels have along a side of the cube, green first. */
export const PUFFS_PER_SIDE = [4, 8, 16] as const;
/** How many hills the smooth channel has along a side of the cube, for its coarse and fine halves. */
const HILLS_PER_SIDE = [4, 8] as const;

/** A number from 0 up to but not including 1 for three whole numbers and a seed: the same each time. */
function hash(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x9e3779b1) ^ Math.imul(seed | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** `value` held to a whole number of the `period` the cube wraps at: -1 is the last, `period` is the first. */
const wrap = (value: number, period: number): number => ((value % period) + period) % period;

/**
 * How far from a point of the cube (in cells of `cells` to a side, so the
 * point's own coordinates run from 0 to `cells`) to the nearest of a scatter
 * of points, one to a cell and kept to the middle of it, 0 on one and towards
 * 1 between them. The cells wrap with the cube.
 */
function nearestPoint(x: number, y: number, z: number, cells: number, seed: number): number {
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

/** Smooth noise, about -1 to 1, with `cells` hills to a side: a gradient at every corner of a cell, blended with an easing curve. */
function hills(x: number, y: number, z: number, cells: number, seed: number): number {
  const [ix, iy, iz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [fx, fy, fz] = [x - ix, y - iy, z - iz];
  const ease = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  const [u, v, w] = [ease(fx), ease(fy), ease(fz)];
  const corner = (ox: number, oy: number, oz: number): number => {
    const [wx, wy, wz] = [wrap(ix + ox, cells), wrap(iy + oy, cells), wrap(iz + oz, cells)];
    // A direction, not necessarily a unit one: three numbers from -1 to 1.
    const gx = hash(wx, wy, wz, seed) * 2 - 1;
    const gy = hash(wx, wy, wz, seed + 1) * 2 - 1;
    const gz = hash(wx, wy, wz, seed + 2) * 2 - 1;
    return gx * (fx - ox) + gy * (fy - oy) + gz * (fz - oz);
  };
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
  return lerp(
    lerp(lerp(corner(0, 0, 0), corner(1, 0, 0), u), lerp(corner(0, 1, 0), corner(1, 1, 0), u), v),
    lerp(lerp(corner(0, 0, 1), corner(1, 0, 1), u), lerp(corner(0, 1, 1), corner(1, 1, 1), u), v),
    w,
  ) * 1.6;
}

/** `value` stretched from `from` to `to` onto 0 to 1 and held there. */
const stretch = (value: number, from: number, to: number): number => Math.min(1, Math.max(0, (value - from) / (to - from)));

/**
 * The cube, as bytes: `size` cubed points, each of the four channels in turn
 * (red, green, blue, alpha), x changing fastest, then y, then z, which is the
 * order a 3D texture is uploaded in.
 */
export function cloudNoise(size: number = NOISE_SIZE, seed = 7): Uint8Array {
  const out = new Uint8Array(size * size * size * NOISE_CHANNELS);
  const byte = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 255);
  let at = 0;
  for (let z = 0; z < size; z += 1) {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        // The point's place in the cube, 0 to 1 along each side, in the middle of its voxel.
        const [u, v, w] = [(x + 0.5) / size, (y + 0.5) / size, (z + 0.5) / size];
        const [coarse, fine] = HILLS_PER_SIDE;
        const smooth = 0.65 * hills(u * coarse, v * coarse, w * coarse, coarse, seed)
          + 0.35 * hills(u * fine, v * fine, w * fine, fine, seed + 10);
        out[at] = byte(0.5 + 0.5 * smooth);
        PUFFS_PER_SIDE.forEach((cells, channel) => {
          out[at + 1 + channel] = byte(1 - nearestPoint(u * cells, v * cells, w * cells, cells, seed + 20 + 5 * channel));
        });
        at += NOISE_CHANNELS;
      }
    }
  }
  // The hills rarely reach the ends of their range: stretched so that the shader's one value of it is as lively as a hash's.
  let [low, high] = [255, 0];
  for (let k = 0; k < out.length; k += NOISE_CHANNELS) {
    low = Math.min(low, out[k]);
    high = Math.max(high, out[k]);
  }
  for (let k = 0; k < out.length; k += NOISE_CHANNELS) out[k] = byte(stretch(out[k], low, high));
  return out;
}
