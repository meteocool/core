import assert from "node:assert/strict";
import test from "node:test";
import {
  elevationOf, hazeShare, onScreenShare, raysNow, RAYS_GONE_DEG, sunHeightShare, sunOf, sunOnScreen,
} from "../../src/lib/studio/flight/sunRays.ts";

/** A camera at the origin looking north along the map's -y, up its z, with a 90 degree lens: clip x is east, clip y up, w how far north. */
const LOOKING_NORTH = [
  1, 0, 0, 0,
  0, 0, 0, -1,
  0, 1, 0, 0,
  0, 0, 0, 0,
];

const near = (value: number, wanted: number, within = 1e-9) => assert.ok(Math.abs(value - wanted) <= within, `${value} is not ${wanted}`);

test("a sun straight ahead is in the middle of the picture, one to the side or above where the lens puts it", () => {
  const ahead = sunOnScreen(LOOKING_NORTH, [0, 1, 0])!;
  near(ahead[0], 0);
  near(ahead[1], 0);
  // 45 degrees to the east is the picture's right edge with a 90 degree lens; 45 up its top.
  near(sunOnScreen(LOOKING_NORTH, [Math.SQRT1_2, Math.SQRT1_2, 0])![0], 1);
  near(sunOnScreen(LOOKING_NORTH, [0, Math.SQRT1_2, Math.SQRT1_2])![1], 1);
});

test("a sun behind the eye, or beside it, is not in the picture at all", () => {
  assert.equal(sunOnScreen(LOOKING_NORTH, [0, -1, 0]), null);
  assert.equal(sunOnScreen(LOOKING_NORTH, [1, 0, 0]), null);
});

test("rays are whole with the sun in the picture and gone a third of the picture outside it", () => {
  assert.equal(onScreenShare([0, 0]), 1);
  assert.equal(onScreenShare([-1, 0.99]), 1);
  const outside = onScreenShare([1.3, 0]);
  assert.ok(outside > 0 && outside < 1);
  assert.equal(onScreenShare([1 + 2 / 3, 0]), 0);
  assert.equal(onScreenShare([0, -3]), 0);
});

test("a low sun throws the strongest rays, a high one weaker, and one a few degrees under the horizon none", () => {
  assert.equal(sunHeightShare(RAYS_GONE_DEG), 0);
  assert.equal(sunHeightShare(-10), 0);
  assert.equal(sunHeightShare(5), 1);
  assert.ok(sunHeightShare(-1) > 0 && sunHeightShare(-1) < 1);
  assert.ok(sunHeightShare(30) < sunHeightShare(10));
  near(sunHeightShare(70), 0.4);
});

test("the rays are stronger in the haze near the ground than high up", () => {
  near(hazeShare(0), 1);
  assert.ok(hazeShare(1) > hazeShare(5));
  assert.ok(hazeShare(12) > 0.45 && hazeShare(12) < 0.5);
  near(hazeShare(-1), 1);
});

test("the night's sun is the one under the horizon, the day's the light's own", () => {
  const day = { toward: [0, 2, 0] as [number, number, number] };
  assert.deepEqual(sunOf(day), [0, 1, 0]);
  const dusk = { toward: [0, 1, 0.2] as [number, number, number], night: { sun: [0, 1, -0.1] } as never };
  near(sunOf(dusk)[2], -0.1 / Math.hypot(1, 0.1));
  near(elevationOf([0, 1, 1]), 45);
});

test("one frame's rays: where the sun is and how strong, or none for a sun behind or set", () => {
  const low = { toward: [0, Math.cos(0.1), Math.sin(0.1)] as [number, number, number] };
  const now = raysNow(LOOKING_NORTH, low, 0)!;
  near(now.at[0], 0);
  assert.ok(now.at[1] > 0);
  near(now.strength, 1);
  assert.ok(raysNow(LOOKING_NORTH, low, 10)!.strength < now.strength);
  assert.equal(raysNow(LOOKING_NORTH, { toward: [0, -1, 0.1] }, 0), null);
  assert.equal(raysNow(LOOKING_NORTH, { toward: [0, 1, 0], night: { sun: [0, 1, -0.2] } as never }, 0), null);
});
