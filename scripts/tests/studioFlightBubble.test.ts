import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BUBBLE_M, BUBBLE_SIZES_M, bubbleAt, bubbleFace, bubbleFromOutside, bubbleGrown, bubbleHolds, bubbleLeast, bubbleNextSize, bubbleRung, bubbleSaid,
  bubbleShare, bubbleSize, bubbleStepped, bubbleStruckFrom,
} from "../../src/lib/studio/flight/bubble.ts";
import { AIRCRAFT } from "../../src/lib/studio/flight/plan.ts";
import { DRY, sheltered } from "../../src/lib/studio/flight/precipitation.ts";
import { Keys } from "../../src/lib/studio/flight/controls.ts";
import { frameOf } from "../../src/lib/studio/flight/board/frame.ts";

const near = (a: number, b: number, tolerance: number) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b} ± ${tolerance}`);

test("a bubble is never smaller than its least nor larger than its most, and the usual one where nothing is said", () => {
  assert.equal(bubbleSize(10), BUBBLE_M.least);
  assert.equal(bubbleSize(1e9), BUBBLE_M.most);
  assert.equal(bubbleSize(Number.NaN), BUBBLE_M.usual);
  assert.equal(bubbleSize(2_000), 2_000);
  // Round a smaller aircraft, as small as that one.
  assert.equal(bubbleSize(3, 7), 7);
  assert.equal(bubbleSize(10, 7), 10);
});

test("the smallest is the aircraft's own size: it is in it from nose to tail and wingtip to wingtip, with little to spare", () => {
  for (const { length, span } of AIRCRAFT) {
    const least = bubbleLeast(length, span);
    const half = Math.max(length, span) / 2;
    assert.ok(least > half, `${least} m holds ${half} m`);
    assert.ok(least < half * 1.25, `${least} m is not much more than ${half} m`);
  }
  assert.equal(bubbleLeast(37.57, 35.8), BUBBLE_M.least);
});

test("a press makes it a quarter larger or as much smaller, in round numbers, and stops at its ends", () => {
  assert.equal(bubbleStepped(1_500, true), 1_900);
  assert.equal(bubbleStepped(1_500, false), 1_200);
  assert.equal(bubbleStepped(BUBBLE_M.most, true), BUBBLE_M.most);
  assert.equal(bubbleStepped(BUBBLE_M.least, false), BUBBLE_M.least);
  // Down to the aircraft's own size, whatever its figures, and no further.
  assert.equal(bubbleStepped(8, false, 7), 7);
  assert.equal(bubbleStepped(7, false, 7), 7);
  // Up and up, it gets to the largest and every step is a larger one.
  let size: number = BUBBLE_M.least;
  for (let i = 0; i < 40 && size < BUBBLE_M.most; i += 1) {
    const next = bubbleStepped(size, true);
    assert.ok(next > size);
    size = next;
  }
  assert.equal(size, BUBBLE_M.most);
});

test("a finger goes through its sizes one after the other and round again", () => {
  assert.equal(bubbleNextSize(1_500), 2_000);
  assert.equal(bubbleNextSize(2_000), 4_000);
  // After the largest, the aircraft's own size, and on from there.
  assert.equal(bubbleNextSize(BUBBLE_SIZES_M[BUBBLE_SIZES_M.length - 1]), BUBBLE_M.least);
  assert.equal(bubbleNextSize(BUBBLE_M.most, 7), 7);
  assert.equal(bubbleNextSize(BUBBLE_M.least), BUBBLE_SIZES_M[0]);
});

test("its slider is as long for each doubling, and gives back the size it stands at", () => {
  assert.equal(bubbleShare(BUBBLE_M.least), 0);
  assert.equal(bubbleShare(BUBBLE_M.most), 1);
  near(bubbleShare(2_000) - bubbleShare(1_000), bubbleShare(8_000) - bubbleShare(4_000), 1e-9);
  assert.equal(bubbleAt(0), BUBBLE_M.least);
  assert.equal(bubbleAt(1), BUBBLE_M.most);
  for (const size of [40, 500, 1_500, 4_000, 9_000]) near(bubbleAt(bubbleShare(size)), size, size * 0.05);
  // And round another aircraft, from its own smallest.
  assert.equal(bubbleShare(7, 7), 0);
  assert.equal(bubbleAt(0, 7), 7);
  assert.equal(bubbleAt(1, 7), BUBBLE_M.most);
});

test("an eye further from the aircraft than it reaches is outside it, as far as it is drawn", () => {
  assert.equal(bubbleFromOutside(22, { north: -55, east: 0, up: 20 }), true);
  assert.equal(bubbleFromOutside(1_500, { north: -55, east: 0, up: 20 }), false);
  assert.equal(bubbleFromOutside(22, { north: 14, east: 0.5, up: 2 }), false);
});

test("a small one has none of the radar's colours on its wall, and a large one all of them", () => {
  assert.equal(bubbleFace(BUBBLE_M.least), 0);
  assert.equal(bubbleFace(150), 0);
  assert.equal(bubbleFace(BUBBLE_M.usual), 1);
  const some = bubbleFace(600);
  assert.ok(some > 0 && some < 1);
  assert.ok(bubbleFace(400) < some);
});

test("it grows quickly, gets there, and is gone once it is down to nothing", () => {
  const first = bubbleGrown(0, 1_500, 1 / 60);
  assert.ok(first > 0 && first < 1_500);
  let size = 0;
  for (let i = 0; i < 240; i += 1) size = bubbleGrown(size, 1_500, 1 / 60);
  assert.equal(size, 1_500);
  for (let i = 0; i < 240; i += 1) size = bubbleGrown(size, 0, 1 / 60);
  assert.equal(size, 0);
  // A frame that took no time moves nothing.
  assert.equal(bubbleGrown(700, 1_500, 0), 700);
});

test("it keeps nothing off the aircraft until it is there, and all of it once it is as large as the aircraft", () => {
  assert.equal(bubbleHolds(0), 0);
  assert.equal(bubbleHolds(BUBBLE_M.least), 1);
  assert.equal(bubbleHolds(BUBBLE_M.usual), 1);
  const half = bubbleHolds(BUBBLE_M.least / 2);
  assert.ok(half > 0 && half < 1);
  assert.ok(bubbleHolds(BUBBLE_M.least / 4) < half);
  // Round a smaller aircraft, sooner.
  assert.equal(bubbleHolds(7, 7), 1);
});

test("the heights marked on it are a thousand feet apart, and five thousand on a large one", () => {
  near(bubbleRung(1_500), 304.8, 1e-9);
  near(bubbleRung(8_000), 1_524, 1e-9);
});

test("a strike lands on it from over the aircraft, a unit away", () => {
  for (const [a, b] of [[0, 0], [0.3, 0.5], [0.9, 1]]) {
    const from = bubbleStruckFrom(a, b);
    near(Math.hypot(...from), 1, 1e-9);
    assert.ok(from[2] < 0);
  }
  assert.deepEqual(bubbleStruckFrom(0.2, 1).slice(0, 2).map((part) => Math.abs(part) < 1e-9), [true, true]);
});

test("its size is written in metres under a kilometre and in kilometres from there", () => {
  assert.equal(bubbleSaid(22), "22 m");
  assert.equal(bubbleSaid(86), "86 m");
  assert.equal(bubbleSaid(404), "400 m");
  assert.equal(bubbleSaid(1_500), "1.5 km");
  assert.equal(bubbleSaid(2_000), "2 km");
  assert.equal(bubbleSaid(12_000), "12 km");
});

test("what falls reaches a sheltered aircraft by that share, its hail no smaller", () => {
  const wet = { ...DRY, rain: 0.8, heavy: 0.6, hail: 0.4, glaze: 0.2, hailMm: 30 };
  assert.equal(sheltered(wet, 1), wet);
  const half = sheltered(wet, 0.5);
  near(half.rain, 0.4, 1e-9);
  near(half.hail, 0.2, 1e-9);
  assert.equal(half.hailMm, 30);
  assert.deepEqual(sheltered(wet, 0), { ...DRY, hailMm: 30 });
});

test("E puts the bubble up, minus and plus make it smaller and larger, and none of them flies the aircraft", () => {
  const scope = globalThis as unknown as { window: EventTarget; document: EventTarget & { hidden: boolean } };
  scope.window = new EventTarget();
  scope.document = Object.assign(new EventTarget(), { hidden: false });
  const actions: string[] = [];
  let flown = 0;
  const keys = new Keys((action) => actions.push(action), () => { flown += 1; });
  keys.start();
  try {
    for (const [code, key] of [["KeyE", "e"], ["Minus", "-"], ["Equal", "="], ["NumpadSubtract", "-"], ["NumpadAdd", "+"]]) {
      scope.window.dispatchEvent(Object.assign(new Event("keydown"), { code, key, metaKey: false, ctrlKey: false, altKey: false, repeat: false }));
    }
    assert.deepEqual(actions, ["bubble", "bubbleSmaller", "bubbleLarger", "bubbleSmaller", "bubbleLarger"]);
    assert.equal(flown, 0);
  } finally {
    keys.stop();
  }
});

test("the deck's sliders give the focus back once they are let go, and the flight has its keys again", () => {
  const deck = readFileSync(new URL("../../src/components/studio/flight/FlightDeck.svelte", import.meta.url), "utf8");
  const sliders = deck.match(/<input type="range"(?:(?!\/>)[^])*\/>/g) ?? [];
  for (const sets of ["pilot.bubbleAlong", "pilot.moveCut", "pilot.peelTo"]) {
    assert.equal(sliders.filter((slider) => slider.includes(sets)).length, 1, `no slider, or two, for ${sets}`);
  }
  for (const slider of sliders) {
    assert.match(slider, /on:change=\{\(event\) => event\.currentTarget\.blur\(\)\}/);
    assert.match(slider, /tabindex="-1"/);
  }
});

test("a flight that has had the bubble up says so to the board, and one with none known of does not", () => {
  const base = {
    state: { lon: 1, lat: 2, altitude: 3000, onGround: false, touchdown: null, crash: null, tas: 120 },
    score: { points: 12, synced: 0, feats: [] }, flight: 1, flown: 30,
  };
  assert.equal(frameOf(base as never).sheltered, false);
  assert.equal(frameOf({ ...base, bubble: { radius: 0, used: true } } as never).sheltered, true);
  assert.equal(frameOf({ ...base, bubble: { radius: 0, used: false } } as never).sheltered, false);
});
