import assert from "node:assert/strict";
import test from "node:test";
import { ancestorCrop, imageryFinder } from "../../src/layers/satellite.ts";
import { isDarkBasemap } from "../../src/layers/casing.ts";

test("a tile past the imagery is cut out of the right corner of its ancestor", () => {
  // z14 (8705, 5681) sits in z12 (2176, 1420), second column, second row of four.
  assert.deepEqual(ancestorCrop(14, 8705, 5681, 2), { z: 12, x: 2176, y: 1420, sx: 128, sy: 128, size: 128 });
  assert.deepEqual(ancestorCrop(13, 4352, 2841, 1), { z: 12, x: 2176, y: 1420, sx: 0, sy: 256, size: 256 });
});

test("labels, casings and chrome treat the imagery as a dark basemap", () => {
  assert.equal(isDarkBasemap("satellite"), true);
  assert.equal(isDarkBasemap("light"), false);
});

test("a tile with no imagery is found in its nearest ancestor, and what is missing is asked for once", async () => {
  const asked: string[] = [];
  // The open sea: imagery to zoom 8, none deeper.
  const find = imageryFinder(async (z, x, y) => {
    asked.push(`${z}/${x}/${y}`);
    return z <= 8 ? `image ${z}` : null;
  });
  assert.deepEqual(await find(10, 522, 301), { image: "image 8", levels: 2 });
  assert.deepEqual(asked, ["10/522/301", "9/261/150", "8/130/75"]);
  // Its neighbour under the same missing tile, and a deeper one: nothing more to ask.
  assert.deepEqual(await find(10, 523, 301), { image: "image 8", levels: 2 });
  assert.deepEqual(await find(12, 2089, 1205), { image: "image 8", levels: 4 });
  assert.equal(asked.length, 3);
  assert.deepEqual(await find(8, 130, 75), { image: "image 8", levels: 0 });
});

test("an ancestor lost on the way is asked for again, not taken for missing", async () => {
  let lost = true;
  const find = imageryFinder(async (z) => {
    if (z === 9) return null;
    if (lost) throw new Error("offline");
    return "image";
  });
  await assert.rejects(find(9, 2, 2));
  lost = false;
  assert.deepEqual(await find(9, 2, 2), { image: "image", levels: 1 });
});
