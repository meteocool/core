import assert from "node:assert/strict";
import test from "node:test";
import { pointsWithin } from "../../src/layers/stormOutline.ts";
import { followed, LAP_S, outlineAt, surround } from "../../src/lib/studio/flight/outline.ts";

/** The light round a storm a flight sees through, in time (lib/studio/flight/outline.ts). */

test("the outline comes up smoothly from nothing and stays", () => {
  assert.equal(outlineAt(0, false).shown, 0);
  let before = 0;
  for (let t = 0; t < 3; t += 1 / 60) {
    const { shown } = outlineAt(t, false);
    assert.ok(shown >= before && shown - before < 0.05, `${shown} after ${before}`);
    before = shown;
  }
  assert.equal(before, 1);
});

test("the pulse goes round and round, one way and with no jump", () => {
  let before = outlineAt(0, false).lap;
  for (let t = 1 / 60; t < 4 * LAP_S; t += 1 / 60) {
    const { lap } = outlineAt(t, false);
    const step = (lap - before + 1) % 1;
    assert.ok(step > 0 && step < 0.01, `${step}`);
    before = lap;
  }
});

test("over a paused flight it asks to be drawn for one lap and then rests", () => {
  assert.ok(outlineAt(0, false).moving);
  assert.ok(outlineAt(LAP_S * 0.99, false).moving);
  assert.ok(!outlineAt(LAP_S * 1.01, false).moving);
});

test("for a reader who asks for less motion it is there at once and nothing runs round it", () => {
  assert.deepEqual(outlineAt(0, true), { shown: 1, lap: 0, pulse: 0, moving: false });
  assert.deepEqual(outlineAt(100, true), outlineAt(0, true));
});

test("only the part of the picture a storm is in is drawn on, with room round it and never out of the picture", () => {
  assert.deepEqual(pointsWithin([0.25, 0.5, 0.5, 0.75], 200, 100, 0), [50, 50, 50, 25]);
  assert.deepEqual(pointsWithin([0.25, 0.5, 0.5, 0.75], 200, 100, 10), [40, 40, 70, 45]);
  assert.deepEqual(pointsWithin([0, 0.9, 1, 1], 200, 100, 30), [0, 60, 200, 40]);
  // Nothing of it in the picture.
  const [, , wide, tall] = pointsWithin([1, 1, 0, 0], 200, 100, 0);
  assert.deepEqual([wide, tall], [0, 0]);
});

test("the pulse runs round what the storm takes up of the picture, its far corners kept in bounds", () => {
  assert.equal(surround([]), null);
  const [x, y, wide, tall] = surround([[0.2, 0.4], [0.8, 0.5], [0.5, 0.6]])!;
  for (const [value, right] of [[x, 0.5], [y, 0.5], [wide, 0.6], [tall, 0.2]]) assert.ok(Math.abs(value - right) < 1e-9);
  // A corner nearly beside the eye lands thousands of pictures away.
  assert.deepEqual(surround([[-4000, 0.5], [4000, 0.5]]), [0.5, 0.5, 3, 0.01]);
});

test("a storm that is another size from one frame to the next is followed, not jumped to", () => {
  const [was, is] = [[0.5, 0.5, 0.2, 0.2], [0.7, 0.5, 0.6, 0.2]] as const;
  assert.deepEqual(followed(was, is, 0), [...was]);
  const next = followed(was, is, 1 / 60);
  assert.ok(next[0] > was[0] && next[0] - was[0] < 0.01);
  followed(was, is, 10).forEach((value, i) => assert.ok(Math.abs(value - is[i]) < 1e-6));
});
