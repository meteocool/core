import assert from "node:assert/strict";
import test from "node:test";
import { NEAR_M, nearestStrikes, strikeSearchBox } from "../../src/lib/nearestStrikes.ts";

const KM = 1000;

test("with no lightning there is nowhere to go", () => {
  assert.equal(nearestStrikes([0, 0], []), null);
});

test("of two storms the nearer is gone to, however much more the other strikes", () => {
  const near = [[100 * KM, 0], [110 * KM, 0]];
  const far = Array.from({ length: 50 }, (_unused, i) => [-(300 + i) * KM, 0]);
  assert.deepEqual(nearestStrikes([0, 0], [...far, ...near]), [105 * KM, 0]);
});

test("lightning far off is not near, unless the map on screen reaches it", () => {
  const strike = [NEAR_M + 100 * KM, 0];
  assert.equal(nearestStrikes([0, 0], [strike]), null);
  assert.deepEqual(nearestStrikes([0, 0], [strike], NEAR_M + 200 * KM), strike);
});

test("the map goes to the middle of a storm's strikes, not to its edge", () => {
  assert.deepEqual(nearestStrikes([0, 0], [[50 * KM, 0], [60 * KM, 10 * KM], [70 * KM, -10 * KM]]), [60 * KM, 0]);
});

test("a storm is as large on the ground at any latitude", () => {
  // 60° north, where a kilometre is two in these coordinates.
  const y = 8_399_738;
  assert.deepEqual(nearestStrikes([0, y], [[0, y], [50 * KM, y]]), [25 * KM, y]);
  assert.deepEqual(nearestStrikes([0, 0], [[0, 0], [50 * KM, 0]]), [0, 0]);
});

test("the box strikes are looked up in holds the farthest storm gone to, whole", () => {
  for (const y of [0, 8_399_738]) {
    const stretch = Math.cosh(y / 6_378_137);
    const centre = [1_000 * KM, y];
    const storm = [[centre[0] + NEAR_M * stretch, y], [centre[0] + (NEAR_M + 29 * KM) * stretch, y]];
    const [west, south, east, north] = strikeSearchBox(centre);
    const looked = storm.filter(([x, at]) => x >= west && x <= east && at >= south && at <= north);
    assert.deepEqual(nearestStrikes(centre, looked), nearestStrikes(centre, storm));
    assert.equal(looked.length, 2);
  }
});
