import assert from "node:assert/strict";
import test from "node:test";
import {
  ECHO_FLOORS, PLAYBACK_SPEEDS, RAIL_MIN_HEIGHT, RAIL_MIN_HEIGHT_APP, RAIL_MIN_WIDTH, nextSpeed, railFits, railTools,
} from "../../src/lib/toolRail.ts";

const facts = { sectionsKept: true, unitedStates: false, readable: true, twoFit: true };

test("the rail offers every tool where all of them work", () => {
  assert.deepEqual(railTools(facts), ["section", "measure", "inspect", "beside", "radar", "lightning", "motion"]);
});

test("no cross-section is offered over the United States, or once its sweeps are gone", () => {
  assert.ok(!railTools({ ...facts, unitedStates: true }).includes("section"));
  assert.ok(!railTools({ ...facts, sectionsKept: false }).includes("section"));
});

test("reading values and a second map are offered only where the frame layer draws the radar", () => {
  assert.deepEqual(railTools({ ...facts, readable: false }), ["section", "measure", "radar", "lightning", "motion"]);
});

test("a second map is offered only where there is room for two", () => {
  assert.deepEqual(railTools({ ...facts, twoFit: false }), ["section", "measure", "inspect", "radar", "lightning", "motion"]);
});

test("the speed button goes through every speed and round to the first", () => {
  const seen = [1];
  while (seen.length < PLAYBACK_SPEEDS.length) seen.push(nextSpeed(seen[seen.length - 1]));
  assert.deepEqual([...seen].sort(), [...PLAYBACK_SPEEDS]);
  assert.equal(nextSpeed(seen[seen.length - 1]), 1);
});

test("all echo is the first choice of what to show, and the others get stronger", () => {
  assert.equal(ECHO_FLOORS[0], null);
  const floors = ECHO_FLOORS.slice(1) as number[];
  assert.deepEqual([...floors].sort((a, b) => a - b), floors);
});

test("a tablet and a laptop have the rail, whichever way the tablet is held", () => {
  assert.ok(railFits(744, 1133, true));
  assert.ok(railFits(1133, 744, true));
  assert.ok(railFits(1280, 650, false));
});

test("a phone has no rail, held upright or on its side", () => {
  assert.ok(!railFits(440, 956, false));
  assert.ok(!railFits(956, 440, false));
  assert.ok(!railFits(956, 440, true));
});

test("an app needs more height for the rail than a browser, its own buttons standing above it", () => {
  assert.ok(RAIL_MIN_HEIGHT_APP > RAIL_MIN_HEIGHT);
  assert.ok(railFits(RAIL_MIN_WIDTH, RAIL_MIN_HEIGHT, false));
  assert.ok(!railFits(RAIL_MIN_WIDTH, RAIL_MIN_HEIGHT, true));
});
