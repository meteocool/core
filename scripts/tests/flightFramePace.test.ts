import assert from "node:assert/strict";
import test from "node:test";
import { everyAt, everyOf, FramePace } from "../../src/lib/studio/flight/framePace.ts";

/** Frames drawn a second on a screen of `hz`, whose frames come `jitter` ms early or late, once the pace has settled. */
function drawnAt(hz: number, jitter = 0): number {
  const pace = new FramePace();
  let drawn = 0;
  const frames = hz * 12;
  for (let i = 0; i < frames; i += 1) {
    const now = (i * 1000) / hz + (i % 2 ? jitter : -jitter);
    if (pace.draws(now) && i >= hz * 2) drawn += 1;
  }
  return drawn / 10;
}

test("a sixty-a-second screen has every frame drawn", () => {
  assert.equal(drawnAt(60), 60);
  assert.equal(drawnAt(60, 1.5), 60);
});

test("a fast screen has a whole number of its frames to each of the flight's, about sixty a second", () => {
  assert.equal(drawnAt(120), 60);
  assert.equal(drawnAt(144), 72);
  assert.equal(drawnAt(165), 55);
  assert.equal(drawnAt(240), 60);
  assert.equal(drawnAt(144, 0.8), 72);
});

test("a screen a little faster than sixty is drawn every time: half of it would be too few", () => {
  assert.equal(drawnAt(75), 75);
  assert.equal(drawnAt(90), 90);
  assert.deepEqual([60, 100, 120, 144, 165, 240, 360].map(everyOf), [1, 1, 2, 2, 3, 4, 6]);
});

test("a flight too slow for its fast screen is drawn as often as it can be", () => {
  const pace = new FramePace();
  // A 144 Hz screen, known from frames in between, then every frame taking two of the screen's to draw.
  for (let i = 0; i < 300; i += 1) pace.draws((i * 1000) / 144);
  let drawn = 0;
  for (let i = 0; i < 100; i += 1) drawn += pace.draws(3000 + (i * 2000) / 144) ? 1 : 0;
  assert.equal(drawn, 100);
});

test("a gap far too short to be the screen's does not slow a flight below sixty", () => {
  const pace = new FramePace();
  pace.draws(0);
  pace.draws(3);
  let drawn = 0;
  for (let i = 1; i <= 120; i += 1) drawn += pace.draws(3 + (i * 1000) / 60) ? 1 : 0;
  assert.equal(drawn, 120);
});

test("a flight limited to thirty a second is every second frame of a sixty a second screen, and unlimited every one of any", () => {
  assert.deepEqual([60, 120, 144].map((hz) => everyAt(hz, 30)), [2, 4, 5]);
  assert.deepEqual([60, 144, 240].map((hz) => everyAt(hz, Infinity)), [1, 1, 1]);
});
