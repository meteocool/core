import assert from "node:assert/strict";
import test from "node:test";
import { blendLayer, stripPlaces } from "../../src/layers/wideCopy.ts";

/** The strip round a storm from a neighbour of another size: each voxel blended from the four of the neighbour's round it. */

const [NX, NY] = [12, 9];
const hash = (n: number) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
/** Two layers, most of it empty, as echo is. */
const from = Uint8Array.from({ length: NX * NY * 2 * 2 }, (_, i) => (hash(i) > 0.6 ? Math.floor(hash(i + 0.5) * 256) : 0));

const places = (count: number, first: number, size: number, step: number) => {
  const out = stripPlaces(count);
  out.count = count;
  for (let i = 0; i < count; i += 1) {
    const voxel = Math.min(i * step, size - 1.001);
    out.place[i] = first + i;
    out.low[i] = Math.floor(voxel);
    out.share[i] = voxel - Math.floor(voxel);
  }
  return out;
};

test("a strip is its neighbour's voxels blended, both channels, on the layer asked for and nowhere else", () => {
  const [width, height] = [30, 20];
  const [xs, ys] = [places(21, 4, NX, 0.53), places(13, 5, NY, 0.61)];
  const into = new Uint8Array(width * height * 2 * 2);
  blendLayer(into, width * height, width, from, NX * NY, NX, xs, ys);
  const wanted = new Uint8Array(into.length);
  for (let j = 0; j < ys.count; j += 1) {
    for (let i = 0; i < xs.count; i += 1) {
      for (const channel of [0, 1]) {
        const voxel = (dx: number, dy: number) => from[2 * (NX * NY + (ys.low[j] + dy) * NX + xs.low[i] + dx) + channel];
        const south = voxel(0, 0) + (voxel(1, 0) - voxel(0, 0)) * xs.share[i];
        const north = voxel(0, 1) + (voxel(1, 1) - voxel(0, 1)) * xs.share[i];
        wanted[2 * (width * height + ys.place[j] * width + xs.place[i]) + channel] = south + (north - south) * ys.share[j];
      }
    }
  }
  assert.ok(wanted.some(Boolean));
  assert.deepEqual(into, wanted);
});

test("only the places counted are written", () => {
  const xs = places(5, 0, NX, 1);
  xs.count = 0;
  const into = new Uint8Array(400);
  blendLayer(into, 0, 10, from, 0, NX, xs, places(5, 0, NY, 1));
  assert.ok(into.every((value) => value === 0));
});
