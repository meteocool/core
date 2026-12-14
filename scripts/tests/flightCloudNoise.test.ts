import assert from "node:assert/strict";
import test from "node:test";
import { cloudNoise, NOISE_CHANNELS, NOISE_SIZE } from "../../src/lib/studio/flight/cloudNoise.ts";

const noise = cloudNoise();

/** The value of one channel at a voxel. */
const at = (x: number, y: number, z: number, channel: number): number => (
  noise[((z * NOISE_SIZE + y) * NOISE_SIZE + x) * NOISE_CHANNELS + channel]
);

/**
 * How far apart two neighbouring voxels along an axis are, on average, over
 * the whole layer of the cube between `from` and the voxel after it (which
 * wraps round to the first), for one channel.
 */
function stride(axis: "x" | "y" | "z", from: number, channel: number): number {
  const next = (from + 1) % NOISE_SIZE;
  let sum = 0;
  for (let a = 0; a < NOISE_SIZE; a += 1) {
    for (let b = 0; b < NOISE_SIZE; b += 1) {
      const [p, q] = axis === "x" ? [at(from, a, b, channel), at(next, a, b, channel)]
        : axis === "y" ? [at(a, from, b, channel), at(a, next, b, channel)]
          : [at(a, b, from, channel), at(a, b, next, channel)];
      sum += Math.abs(p - q);
    }
  }
  return sum / (NOISE_SIZE * NOISE_SIZE);
}

test("the noise cube holds four bytes for every voxel", () => {
  assert.equal(noise.length, NOISE_SIZE ** 3 * NOISE_CHANNELS);
});

test("the noise cube is the same every time it is made", () => {
  assert.deepEqual(cloudNoise(), noise);
});

test("another seed makes another cube", () => {
  assert.notDeepEqual(cloudNoise(NOISE_SIZE, 8), noise);
});

test("every channel uses the whole of its range and is lively, not flat", () => {
  for (let channel = 0; channel < NOISE_CHANNELS; channel += 1) {
    let [low, high, sum] = [255, 0, 0];
    for (let k = channel; k < noise.length; k += NOISE_CHANNELS) {
      low = Math.min(low, noise[k]);
      high = Math.max(high, noise[k]);
      sum += noise[k];
    }
    const mean = sum / (noise.length / NOISE_CHANNELS) / 255;
    assert.ok(low <= 12, `channel ${channel} starts at ${low}`);
    assert.ok(high >= 243, `channel ${channel} ends at ${high}`);
    assert.ok(mean > 0.2 && mean < 0.7, `channel ${channel} averages ${mean}`);
  }
});

test("the cube wraps: its far side is no more of a jump to its near side than any two neighbours are", () => {
  for (let channel = 0; channel < NOISE_CHANNELS; channel += 1) {
    for (const axis of ["x", "y", "z"] as const) {
      const seam = stride(axis, NOISE_SIZE - 1, channel);
      const inside = (stride(axis, 7, channel) + stride(axis, 15, channel) + stride(axis, 23, channel)) / 3;
      assert.ok(seam < inside * 1.4 + 1, `channel ${channel} along ${axis}: ${seam} at the seam, ${inside} inside`);
    }
  }
});

test("the puffs are finer in each channel than in the one before it", () => {
  // Finer puffs change faster from one voxel to the next.
  const [large, medium, small] = [1, 2, 3].map((channel) => stride("x", 10, channel));
  assert.ok(large < medium, `${large} against ${medium}`);
  assert.ok(medium < small, `${medium} against ${small}`);
});

test("the smooth channel changes more slowly than the finest puffs", () => {
  assert.ok(stride("x", 10, 0) < stride("x", 10, 3));
});

test("a smaller cube can be made, and holds as many bytes as it should", () => {
  assert.equal(cloudNoise(8).length, 8 ** 3 * NOISE_CHANNELS);
});
