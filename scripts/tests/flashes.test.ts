import assert from "node:assert/strict";
import test from "node:test";
import { FLASH_MINUTES, flashRadius, flashStrength } from "../../src/lib/flashes.ts";

const minutes = (n: number) => n * 60_000;

test("a flash fades in steps over half an hour, and is gone after it", () => {
  assert.equal(flashStrength(0), 1);
  assert.equal(flashStrength(minutes(4.9)), 1);
  const steps = [5, 10, 15, 20, 25].map((n) => flashStrength(minutes(n)));
  steps.reduce((before, now) => {
    assert.ok(now < before && now > 0, `${now} after ${before}`);
    return now;
  }, 1);
  assert.equal(flashStrength(minutes(FLASH_MINUTES)), 0);
});

test("a flash from a clock ahead of ours is a new one", () => {
  assert.equal(flashStrength(minutes(-3)), 1);
});

test("a flash is as wide as the ground it lit, on the map's own scale", () => {
  // 1257 km² is a circle of 20 km radius.
  assert.equal(flashRadius(1257, 1000, 0), 20);
  // Web Mercator doubles it at 60 degrees.
  assert.equal(flashRadius(1257, 1000, 60), 40);
});

test("a flash is never too small to see nor wider than a phone", () => {
  assert.equal(flashRadius(0, 1000, 50), 5);
  assert.equal(flashRadius(300, 10_000, 50), 5);
  assert.equal(flashRadius(5000, 50, 50), 60);
});
