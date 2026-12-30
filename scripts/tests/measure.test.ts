import assert from "node:assert/strict";
import test from "node:test";
import { compassPoint } from "../../src/lib/cellPlacement.ts";
import { measured, measuredText } from "../../src/lib/measure.ts";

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
