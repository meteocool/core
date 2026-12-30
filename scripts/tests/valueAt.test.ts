import assert from "node:assert/strict";
import test from "node:test";
import { byteAt, pixelIn, valueText } from "../../src/lib/valueAt.ts";

test("a pixel of a whole tile is its byte, row by row from the north", () => {
  assert.equal(byteAt(Uint8Array.from([1, 2, 3, 4]), 2, 1, 0), 2);
  assert.equal(byteAt(Uint8Array.from([1, 2, 3, 4]), 2, 0, 1), 3);
});

test("a pixel cut away reads as nothing, and one on the cut's edge as its value", () => {
  const packed = Uint8Array.from([100, 0, 101, 128, 102, 255, 103, 255]);
  assert.equal(byteAt(packed, 2, 0, 0), 0);
  assert.equal(byteAt(packed, 2, 1, 0), 101);
  assert.equal(byteAt(packed, 2, 1, 1), 103);
});

test("a point falls in the pixel that covers it, its tile's far edges in the last", () => {
  const extent = [0, 0, 512, 512];
  assert.deepEqual(pixelIn(extent, 512, [0.5, 511.5]), [0, 0]);
  assert.deepEqual(pixelIn(extent, 512, [300.2, 100.7]), [300, 411]);
  assert.deepEqual(pixelIn(extent, 512, [512, 0]), [511, 511]);
});

test("a byte is read in its own encoding's unit", () => {
  assert.equal(valueText("rvp6-u8", 134), "34.5 dBZ");
  assert.equal(valueText("height-250m-u8", 33), "8.3 km");
  assert.equal(valueText("vil-0.5kg-u8", 25), "12.5 kg/m²");
});

test("a value is written as the reader's language writes numbers", () => {
  assert.equal(valueText("rvp6-u8", 134, "de"), "34,5 dBZ");
});

test("nothing drawn has no value, nor has an encoding this app does not know", () => {
  assert.equal(valueText("rvp6-u8", 0), null);
  assert.equal(valueText("height-250m-u8", 255), null);
  assert.equal(valueText("hail-u8", 12), null);
});
