import assert from "node:assert/strict";
import { test } from "node:test";
import { cameraStrip } from "../../src/lib/studio/flight/cameraStrip.ts";

test("a screen with no camera at its side has no strip for the buttons", () => {
  assert.equal(cameraStrip(0, 402, 402), null);
  assert.equal(cameraStrip(24, 402, 402), null);
  assert.equal(cameraStrip(NaN, 402, 402), null);
});

test("the whole screen flown on has room for two buttons above the camera, island or notch", () => {
  assert.deepEqual(cameraStrip(62, 402, 402), { over: 2, notched: false });
  assert.deepEqual(cameraStrip(47, 390, 390), { over: 2, notched: true });
});

test("a browser's bars take the room above the camera: one button's first, then all of it", () => {
  assert.deepEqual(cameraStrip(62, 340, 402), { over: 1, notched: false });
  assert.deepEqual(cameraStrip(62, 292, 402), { over: 0, notched: false });
  // A notch reaches higher.
  assert.deepEqual(cameraStrip(47, 332, 390), { over: 0, notched: true });
});
