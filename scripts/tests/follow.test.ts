import assert from "node:assert/strict";
import test from "node:test";
import { COURSE_MIN_MS, courseOf, motionOf, panned, pannedAway, rotationFor, toggled, turns } from "../../src/lib/follow.ts";

const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

test("the button starts following, stops it, and picks it up again after a pan", () => {
  assert.equal(toggled("off"), "following");
  assert.equal(toggled("following"), "off");
  assert.equal(toggled("paused"), "following");
});

test("a pan by hand pauses following and nothing else", () => {
  assert.equal(panned("following"), "paused");
  assert.equal(panned("paused"), "paused");
  assert.equal(panned("off"), "off");
});

test("a course needs a heading and enough speed for it to mean anything", () => {
  assert.equal(courseOf({ heading: 90, speed: 10 }), 90);
  assert.equal(courseOf({ heading: 90, speed: COURSE_MIN_MS }), 90);
  assert.equal(courseOf({ heading: 90, speed: 0.4 }), null);
  assert.equal(courseOf({ heading: Number.NaN, speed: 10 }), null);
  assert.equal(courseOf({ heading: null, speed: 10 }), null);
  assert.equal(courseOf({ heading: 90, speed: null }), null);
  assert.equal(courseOf({}), null);
  assert.equal(courseOf({ heading: 360, speed: 10 }), 0);
});

test("the reader's motion is their course and their speed in km/h", () => {
  assert.deepEqual(motionOf({ heading: 45, speed: 20 }), { headingDeg: 45, speedKmh: 72 });
  assert.equal(motionOf({ heading: 45, speed: 0 }), null);
});

test("heading up turns the map against the course, the short way round", () => {
  near(rotationFor(90, 0), -Math.PI / 2);
  near(rotationFor(270, 0), Math.PI / 2);
  // From a course of 350 to one of 10: on through north, not back round.
  const from = rotationFor(350, 0);
  near(rotationFor(10, from) - from, (-20 * Math.PI) / 180);
  near(rotationFor(0, 4 * Math.PI), 4 * Math.PI);
});

test("a small change of course does not turn the map", () => {
  assert.equal(turns(3, 0), false);
  assert.equal(turns(6, 0), true);
  assert.equal(turns(358, 0), false);
});

test("a move that leaves the reader near the middle was not a pan away", () => {
  assert.equal(pannedAway(10), false);
  assert.equal(pannedAway(200), true);
});
