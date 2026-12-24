import assert from "node:assert/strict";
import test from "node:test";
import { shoves, tiltOnlyOnShove, type TouchPitch } from "../../src/lib/touchTilt.ts";

/**
 * Two fingers on the 3D map tilt it only when they shove it straight up or
 * down together; every other two-finger drag is left to pan, pinch and turn.
 * Travel is each finger's, in CSS px, since they came down.
 */

test("a shove up or down tilts", () => {
  assert.equal(shoves({ x: 0, y: -40 }, { x: 0, y: -40 }), true);
  assert.equal(shoves({ x: 3, y: 30 }, { x: -2, y: 26 }), true);
  // A finger lagging a little behind the other.
  assert.equal(shoves({ x: 0, y: -20 }, { x: 0, y: -12 }), true);
});

test("a two-finger pan that leans pans", () => {
  assert.equal(shoves({ x: 30, y: -40 }, { x: 30, y: -40 }), false);
  assert.equal(shoves({ x: 40, y: 0 }, { x: 40, y: 0 }), false);
});

test("a pinch drifting up or down pinches", () => {
  assert.equal(shoves({ x: -15, y: -40 }, { x: 15, y: -40 }), false);
  assert.equal(shoves({ x: 0, y: -40 }, { x: 0, y: -10 }), false);
});

test("fingers moving apart up and down turn or pinch", () => {
  assert.equal(shoves({ x: 0, y: -30 }, { x: 0, y: 30 }), false);
});

test("nothing is decided before both fingers have gone a few pixels", () => {
  assert.equal(shoves({ x: 0, y: -4 }, { x: 0, y: -4 }), undefined);
  assert.equal(shoves({ x: 0, y: -40 }, { x: 0, y: -2 }), undefined);
});

/** MapLibre's handler as far as the rule touches it: its own verdict, and the one it keeps. */
function pitch(own: boolean | undefined, valid?: boolean): TouchPitch {
  return { _valid: valid, gestureBeginsVertically: () => own };
}

test("MapLibre's tilt is held to a shove; its no and its wait stand", () => {
  const up = { x: 0, y: -40 };
  const leaning = { x: 30, y: -40 };
  for (const [own, a, b, expected] of [
    [true, up, up, true],
    [true, leaning, leaning, false],
    [false, up, up, false],
    [undefined, up, up, undefined],
  ] as const) {
    const handler = pitch(own);
    tiltOnlyOnShove(handler);
    assert.equal(handler.gestureBeginsVertically(a, b, 0), expected);
  }
});

test("a verdict once made holds for the rest of the gesture", () => {
  const handler = pitch(true, false);
  tiltOnlyOnShove(handler);
  assert.equal(handler.gestureBeginsVertically({ x: 0, y: -40 }, { x: 0, y: -40 }, 0), false);
});
