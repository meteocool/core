import assert from "node:assert/strict";
import test from "node:test";
import { groundAt, groundTileAt, groundUnder, sameGround, type GroundTile } from "../../src/lib/studio/flight/waterGround.ts";

const tile = (z: number, x: number, y: number, height: number | null = 0, heights: unknown = "dem"): GroundTile => ({
  wrap: 0, z, x, y, heights, sampler: height === null ? null : () => height,
});
const paths = (tiles: GroundTile[]) => tiles.map(({ z, x, y }) => `${z}/${x}/${y}`);

test("the ground under a tile is what is drawn over it, inside it and where it reaches over its side, the finest first", () => {
  const drawn = [tile(3, 2, 2), tile(5, 10, 10), tile(5, 8, 8), tile(4, 6, 5), tile(4, 7, 5), tile(5, 12, 12)];
  assert.deepEqual(paths(groundUnder(drawn, { wrap: 0, z: 4, x: 5, y: 5 }, 0)), ["5/10/10", "3/2/2"]);
  assert.deepEqual(paths(groundUnder(drawn, { wrap: 0, z: 4, x: 5, y: 5 }, 0.01)), ["5/10/10", "5/12/12", "4/6/5", "3/2/2"]);
  assert.deepEqual(groundUnder(drawn, { wrap: 1, z: 4, x: 5, y: 5 }, 0), []);
});

test("the ground is the same until a tile of it, or the heights one is drawn from, is another", () => {
  const under = [tile(5, 10, 10), tile(3, 2, 2)];
  // Read anew for every index the map makes, from the same heights: the same ground.
  assert.ok(sameGround(under, [tile(5, 10, 10), tile(3, 2, 2)]));
  assert.ok(!sameGround(under, [tile(3, 2, 2)]));
  assert.ok(!sameGround(under, [tile(5, 10, 10, 0, "finer"), tile(3, 2, 2)]));
  assert.ok(!sameGround(under, [tile(5, 10, 11), tile(3, 2, 2)]));
});

test("a point's height is the finest tile's there, and none where that one's is not in or there is none", () => {
  const under = groundUnder([tile(1, 0, 0, 100), tile(2, 0, 0, 7), tile(2, 1, 0, null)], { wrap: 0, z: 1, x: 0, y: 0 }, 0);
  assert.equal(groundAt(under, 0.1, 0.1), 7);
  assert.equal(groundAt(under, 0.1, 0.4), 100);
  assert.equal(groundAt(under, 0.3, 0.1), null);
  assert.equal(groundAt(under, 0.9, 0.1), null);
  assert.equal(groundTileAt(under, 0.1, 0.4)?.z, 1);
});

test("a tile's heights are read at the point's place in it, 0 to 1", () => {
  const [under] = [[{ ...tile(2, 1, 3), sampler: (x: number, y: number, extent: number) => x * 10 + y + extent * 100 }]];
  assert.ok(Math.abs(groundAt(under, 0.375, 0.8125)! - (5 + 0.25 + 100)) < 1e-9);
});
