import assert from "node:assert/strict";
import test from "node:test";
import { bakeCloudNoise } from "../../src/lib/studio/flight/cloudNoise.ts";

/** Half the size it is drawn from: every cell of every channel still has a texel or more. */
const SIZE = 32;
const noise = bakeCloudNoise(SIZE);
const at = (x: number, y: number, z: number, channel: number) => noise[((z * SIZE + y) * SIZE + x) * 4 + channel];

test("the noise is four channels to a texel", () => {
  assert.equal(noise.length, SIZE * SIZE * SIZE * 4);
});

test("every channel uses most of a byte's range", () => {
  for (let channel = 0; channel < 4; channel += 1) {
    let [least, most] = [255, 0];
    for (let i = channel; i < noise.length; i += 4) {
      least = Math.min(least, noise[i]);
      most = Math.max(most, noise[i]);
    }
    assert.ok(least < 64 && most > 192, `channel ${channel} runs ${least} to ${most}`);
  }
});

test("the noise repeats without a seam: across its sides it changes no more than inside", () => {
  for (let channel = 0; channel < 4; channel += 1) {
    let [seam, inside] = [0, 0];
    for (let a = 0; a < SIZE; a += 1) {
      for (let b = 0; b < SIZE; b += 1) {
        seam = Math.max(seam, Math.abs(at(0, a, b, channel) - at(SIZE - 1, a, b, channel)),
          Math.abs(at(a, 0, b, channel) - at(a, SIZE - 1, b, channel)), Math.abs(at(a, b, 0, channel) - at(a, b, SIZE - 1, channel)));
        for (let c = 1; c < SIZE; c += 1) inside = Math.max(inside, Math.abs(at(c, a, b, channel) - at(c - 1, a, b, channel)));
      }
    }
    assert.ok(seam <= inside, `channel ${channel}: ${seam} across a side, ${inside} inside`);
  }
});

test("the two smooth noises are apart", () => {
  let same = 0;
  for (let i = 0; i < noise.length; i += 4) if (Math.abs(noise[i] - noise[i + 3]) < 8) same += 1;
  assert.ok(same < (noise.length / 4) * 0.2);
});

test("it is the same every time", () => {
  assert.deepEqual(bakeCloudNoise(SIZE), noise);
});
