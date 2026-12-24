import assert from "node:assert/strict";
import test from "node:test";
import { RING_STEPS_KM, groundResolution, ringRadiiKm, ringStepKm } from "../../src/lib/rangeRings.ts";

test("the rings are one, two and three steps out", () => {
  assert.deepEqual(ringRadiiKm(100), [10, 20, 30]);
  assert.deepEqual(ringRadiiKm(10), [1, 2, 3]);
});

test("the step is the smallest round distance that is far enough apart on screen", () => {
  // 80 px at 100 m a pixel is 8 km: the next round step up.
  assert.equal(ringStepKm(100), 10);
  assert.equal(ringStepKm(125), 10);
  assert.equal(ringStepKm(126), 20);
  assert.equal(ringStepKm(600), 50);
  for (const resolution of [5, 40, 300, 2500]) {
    const step = ringStepKm(resolution);
    assert.ok((step * 1000) / resolution >= 80, `${step} km at ${resolution} m`);
    assert.ok(RING_STEPS_KM.includes(step));
  }
});

test("zoomed out past the largest step it stays the largest, and no scale is no rings", () => {
  assert.equal(ringStepKm(40_000), 500);
  assert.deepEqual(ringRadiiKm(0), []);
  assert.deepEqual(ringRadiiKm(Number.NaN), []);
});

test("a pixel covers less ground away from the equator", () => {
  assert.equal(groundResolution(100, 0), 100);
  assert.ok(Math.abs(groundResolution(100, 60) - 50) < 1e-9);
});
