import assert from "node:assert/strict";
import test from "node:test";
import { cloudShades, cloudWhite, dipOf, DOME_COLUMNS, DOME_ROWS, domeColumn, domeRow, groundShades, skyAt, skyDome } from "../../src/lib/studio/flight/skyDome.ts";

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

test("over a low sun it is deep, its warm colours low down, and never violet", () => {
  for (const sun of [1, 3, 5, 8]) {
    const [low, over] = [skyAt(sun, 0.1, 3, 8), skyAt(sun, 0.1, sun + 22, 8)];
    assert.ok(bright(over) < 0.7 * bright(low), `sun ${sun}`);
    assert.ok(blueness(low) < 0.8 && blueness(over) > 0.85);
    // Green is never far under red and blue both: that is violet.
    for (const elevation of [2, 10, 25, 50]) {
      for (const round of [5, 40, 120]) {
        const [red, green, blue] = skyAt(sun, 0.1, elevation, round);
        assert.ok(green > Math.min(red, blue) - 0.035, `sun ${sun}, ${elevation} up, ${round} round`);
      }
    }
  }
  // From an airliner a warm band under the sun, and blue well over it.
  for (const sun of [1, 3, 5]) assert.ok(blueness(skyAt(sun, 11, 1, 10)) < 0.9 && blueness(skyAt(sun, 11, 25, 10)) > 1.05, `sun ${sun}`);
});

test("it changes without a step as the sun goes down, from the ground and from high up", () => {
  for (const eye of [0.1, 11]) {
    for (const [elevation, round] of [[2, 5], [15, 5], [3, 170], [40, 90]]) {
      for (let sun = 22; sun > -2; sun -= 0.5) {
        const [before, after] = [skyAt(sun, eye, elevation, round), skyAt(sun - 0.5, eye, elevation, round)];
        before.forEach((part, at) => assert.ok(Math.abs(part - after[at]) < 0.1, `eye ${eye}, sun ${sun}, ${elevation} up, ${round} round`));
      }
    }
  }
});

test("the picture is closed for the clouds too towards a low sun, and hardly from high up", () => {
  assert.ok(cloudShades(3, 0.1, 1) > cloudShades(20, 0.1, 1) && cloudShades(20, 0.1, 1) >= cloudShades(33, 0.1, 1));
  assert.ok(cloudShades(3, 11, 1) < 0.2 * cloudShades(3, 0.1, 1));
  // Nor for a sun that is behind cloud, and for the sky by less.
  assert.equal(cloudShades(3, 0.1, 0), 0);
  assert.ok(bright(skyAt(5, 0.1, 25, 10, 0)) > bright(skyAt(5, 0.1, 25, 10, 1)) + 0.02);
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
test("over a sun all but set the sky is blue again from some fifteen degrees up, and its warm colours are low", () => {
  for (const sun of [1, 3]) {
    const [high, low] = [skyAt(sun, 0.3, 25, 8), skyAt(sun, 0.3, 1, 8)];
    assert.ok(high[2] > high[0] * 1.15, `${sun}: ${high}`);
    assert.ok(low[0] > low[2] * 1.5, `${sun}: ${low}`);
  }
});

test("between a low sun's glow and the sky away from it there is no dark band", () => {
  for (const sun of [1.5, 4, 8]) {
    for (const elevation of [12, 30]) {
      const round = [0, 15, 30, 45, 60, 75, 90, 120, 160].map((at) => bright(skyAt(sun, 0.2, elevation, at)));
      const least = Math.min(...round);
      assert.ok(round[6] < least * 1.35, `sun ${sun}, ${elevation} up: ${round[6]} beside ${least}`);
    }
  }
});

test("what is white for a cloud towards a low sun is as for the sky, and nothing is by day or from high up", () => {
  const [red, , blue] = cloudWhite(3, 0.1);
  assert.ok(red < 0.7 && blue > 1.3);
  cloudWhite(33, 0.1).forEach((part) => assert.ok(Math.abs(part - 1) < 1e-9));
  cloudWhite(3, 11).forEach((part) => assert.ok(Math.abs(part - 1) < 0.1));
  // The ground is shown darker that way, by less than the sky, and not under a high sun.
  assert.ok(groundShades(3, 0.1, 1) > 0.5 && groundShades(3, 0.1, 1) < 1.2);
  assert.equal(groundShades(40, 0.1, 1), 0);
});
