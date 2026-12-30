import assert from "node:assert/strict";
import test from "node:test";
import { compassPoint } from "../../src/lib/cellPlacement.ts";
import { captionLift, measured, measuredText } from "../../src/lib/measure.ts";

const t = (key: string) => key.replace("compass_", "");
const MUNICH: [number, number] = [11.576, 48.137];
const AUGSBURG: [number, number] = [10.898, 48.371];

test("a line's length and bearing are from its first point to its second", () => {
  const { metres, bearing } = measured(MUNICH, AUGSBURG);
  assert.ok(Math.abs(metres - 56_600) < 500, `${metres}`);
  assert.equal(bearing, 298);
  assert.equal(measured(AUGSBURG, MUNICH).bearing, 117);
});

test("a long line reads in whole kilometres, a short one in tenths", () => {
  assert.match(measuredText(MUNICH, AUGSBURG, t), /^5\d km · 298° NW$/);
  assert.match(measuredText(MUNICH, [11.576, 48.182], t), /^5\.0 km · 0° N$/);
  assert.match(measuredText(MUNICH, [11.576, 48.182], t, "de"), /^5,0 km/);
});

test("a bearing is named by the compass point nearest it, round through north", () => {
  assert.equal(compassPoint(22), "N");
  assert.equal(compassPoint(23), "NE");
  assert.equal(compassPoint(235), "SW");
  assert.equal(compassPoint(350), "N");
});

test("the caption stands on a line longer than it, and over one whose ends it would cover", () => {
  assert.equal(captionLift("42 km · 235° SW", [300, 10]), 0);
  assert.equal(captionLift("42 km · 235° SW", [10, 200]), 0);
  // Clear of the upper end, whichever way the line leans.
  assert.ok(captionLift("42 km · 235° SW", [60, 40]) < -20 - 17);
  // A second row makes it wider and higher.
  assert.equal(captionLift("4 km · 5° N", [140, 0]), 0);
  assert.ok(captionLift("4 km · 5° N\nStorm there 03:15–03:45", [140, 0]) < 0);
});
