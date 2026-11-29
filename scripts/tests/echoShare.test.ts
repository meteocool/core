import assert from "node:assert/strict";
import test from "node:test";
import { echoShare } from "../../src/lib/echoShare.ts";

const SIZE = 64;
const EXTENT = [0, 0, 64, 64];
const rain = 100;
const tile = (fill: (row: number, column: number) => number, bands = 1) => {
  const packed = new Uint8Array(SIZE * SIZE * bands);
  for (let row = 0; row < SIZE; row++) {
    for (let column = 0; column < SIZE; column++) packed[(row * SIZE + column) * bands] = fill(row, column);
  }
  return { extent: EXTENT, size: SIZE, packed };
};

test("blank tiles and no tiles are dry", () => {
  assert.equal(echoShare([], EXTENT), 0);
  assert.equal(echoShare([{ extent: EXTENT, size: SIZE, packed: null }], EXTENT), 0);
  assert.equal(echoShare([tile(() => 0)], EXTENT), 0);
});

test("echo too weak to be rain is dry", () => {
  assert.equal(echoShare([tile(() => 70)], EXTENT), 0);
});

test("the share is of the view, whatever the tile's reach", () => {
  assert.equal(echoShare([tile(() => rain)], EXTENT), 1);
  assert.equal(echoShare([tile(() => rain)], [0, 0, 128, 64]), 0.5);
  // The north half rains, and the view is the south one.
  const north = tile((row) => (row < SIZE / 2 ? rain : 0));
  assert.equal(echoShare([north], EXTENT), 0.5);
  assert.equal(echoShare([north], [0, 0, 64, 32]), 0);
  assert.equal(echoShare([north], [0, 32, 64, 64]), 1);
});

test("a tile with its coverage beside its values is read by its values", () => {
  const cut = tile((row) => (row < SIZE / 2 ? rain : 0), 2);
  for (let i = 1; i < cut.packed.length; i += 2) cut.packed[i] = 255;
  assert.equal(echoShare([cut], EXTENT), 0.5);
});

test("a view of nothing is dry", () => {
  assert.equal(echoShare([tile(() => rain)], [5, 5, 5, 5]), 0);
});
