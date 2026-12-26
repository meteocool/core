/** Run with `npm test` (needs Node 24 for its built-in type stripping). */
import assert from "node:assert/strict";
import test from "node:test";
import { peaksApart } from "../../src/lib/studio/flight/peaks.ts";

test("a summit counts by how far the next higher one is, not by its height", () => {
  const [high, shoulder, lone, other] = peaksApart([
    { lon: 7.69, lat: 46.42, ele: 3697 },
    { lon: 7.68, lat: 46.43, ele: 3629 },
    { lon: 10.62, lat: 51.8, ele: 1141 },
    { lon: 7.69, lat: 46.49, ele: 2548 },
  ]);
  assert.equal(high, 12);
  assert.ok(shoulder < 2, `${shoulder}`);
  assert.equal(lone, 12);
  assert.ok(Math.abs(other - 7) < 1.2, `${other}`);
});

test("the next higher one is found across the squares, far north too", () => {
  const [, east] = peaksApart([{ lon: 20.2, lat: 68, ele: 2000 }, { lon: 20.0, lat: 68, ele: 1500 }]);
  assert.ok(Math.abs(east - 0.2 * 111.2 * Math.cos((68 * Math.PI) / 180)) < 0.01, `${east}`);
});

test("of two as high, one is named", () => {
  const apart = peaksApart([{ lon: 7, lat: 46, ele: 3000 }, { lon: 7.01, lat: 46, ele: 3000 }]);
  assert.deepEqual(apart.map((km) => km >= 4), [true, false]);
});
