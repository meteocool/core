import assert from "node:assert/strict";
import test from "node:test";
import { dipOf, DOME_COLUMNS, DOME_ROWS, domeColumn, domeRow, skyAt, skyDome } from "../../src/lib/studio/flight/skyDome.ts";

const bright = ([red, green, blue]: readonly number[]) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;
const blueness = ([red, , blue]: readonly number[]) => blue / red;

test("a clear sky is pale at the horizon and deepens all the way up", () => {
  for (const sun of [17, 33, 50]) {
    const up = [3, 6, 10, 20, 30].map((elevation) => skyAt(sun, 0.1, elevation, 110));
    for (let at = 1; at < up.length; at += 1) {
      assert.ok(bright(up[at]) < bright(up[at - 1]), `sun ${sun}, step ${at}`);
      assert.ok(blueness(up[at]) > blueness(up[at - 1]));
    }
    // Not all of it at the horizon: ten degrees up it is still well short of what it is at thirty.
    assert.ok(bright(up[2]) - bright(up[4]) > 0.08);
  }
});

test("it is what photographs of clear skies have", () => {
  // A camera's own exposure aside, which is a tenth or so either way: sun 17 and 33 degrees up.
  for (const [sun, elevation, round, wanted] of [
    [17, 4, 75, [139, 191, 233]], [17, 15, 85, [86, 139, 200]], [17, 4, 150, [150, 194, 230]],
    [33, 4, 120, [118, 155, 203]], [33, 10, 115, [90, 131, 184]],
  ] as const) {
    skyAt(sun, 0.2, elevation, round).forEach((part, at) => assert.ok(Math.abs(part - wanted[at] / 255) < 0.13, `${sun} ${elevation} ${round}: ${part * 255} is not ${wanted[at]}`));
  }
});

test("it is brighter towards the sun, and warm there with the sun low", () => {
  assert.ok(bright(skyAt(33, 0.1, 30, 15)) > bright(skyAt(33, 0.1, 30, 60)) + 0.1);
  assert.ok(blueness(skyAt(6, 0.1, 1, 10)) < 0.9);
  assert.ok(blueness(skyAt(6, 0.1, 20, 150)) > 1.2);
});

test("from high up it is darker, and what is on the map's level horizon is what is on the earth's", () => {
  assert.ok(bright(skyAt(33, 11, 25, 110)) < 0.75 * bright(skyAt(33, 0.1, 25, 110)));
  assert.ok(bright(skyAt(33, 11, 0, 110)) > 0.9 * bright(skyAt(33, 0.1, 0, 110)));
  assert.ok(Math.abs(dipOf(10) - 3.2) < 0.1);
});

test("the table holds the sky where it is looked up", () => {
  const table = skyDome(20, 2);
  assert.equal(table.length, DOME_COLUMNS * DOME_ROWS * 4);
  assert.ok(table.every((part) => part >= 0 && part <= 1));
  const [row, column] = [20, 12];
  const elevation = 90 * (row / (DOME_ROWS - 1)) ** 2, round = 180 * (column / (DOME_COLUMNS - 1)) ** 2;
  assert.ok(Math.abs(domeRow(elevation) * (DOME_ROWS - 1) - row) < 1e-9);
  assert.ok(Math.abs(domeColumn(round) * (DOME_COLUMNS - 1) - column) < 1e-9);
  skyAt(20, 2, elevation, round).forEach((part, at) => assert.ok(Math.abs(table[(row * DOME_COLUMNS + column) * 4 + at] - part) < 1e-6));
});
