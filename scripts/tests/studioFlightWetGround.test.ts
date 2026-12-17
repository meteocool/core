import assert from "node:assert/strict";
import test from "node:test";
import { cubePlace, WET, wetUnder } from "../../src/layers/wetGround.ts";

test("light rain leaves the ground dry, and heavier rain wets it smoothly, all the way", () => {
  assert.equal(wetUnder(0), 0);
  assert.equal(wetUnder(WET.fromDbz), 0);
  assert.equal(wetUnder(WET.allDbz), 1);
  assert.equal(wetUnder(55), 1);
  let last = 0;
  for (let dbz = WET.fromDbz; dbz <= WET.allDbz; dbz += 0.5) {
    const wet = wetUnder(dbz);
    assert.ok(wet >= last && wet - last < 0.06, `${dbz} dBZ jumps to ${wet}`);
    last = wet;
  }
});

test("the wet map's corners land on the cloud cube where they are on the map", () => {
  // A cube 0.02 Mercator units across with its corner at (0.5, 0.3).
  const model = [0.02, 0, 0, 0, 0, 0.02, 0, 0, 0, 0, 1, 0, 0.5, 0.3, 0, 1];
  const [scaleX, scaleY, fromX, fromY] = cubePlace(model, [0.51, 0.31], 0.04);
  const cube = (u: number, v: number) => [u * scaleX + fromX, v * scaleY + fromY];
  // The map's middle is the cube's, and its corners a cube's width out from it.
  assert.deepEqual(cube(0.5, 0.5).map((value) => +value.toFixed(9)), [0.5, 0.5]);
  assert.deepEqual(cube(0, 0).map((value) => +value.toFixed(9)), [-0.5, -0.5]);
  assert.deepEqual(cube(1, 1).map((value) => +value.toFixed(9)), [1.5, 1.5]);
});
