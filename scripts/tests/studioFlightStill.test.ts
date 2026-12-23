import assert from "node:assert/strict";
import test from "node:test";
import { carried } from "../../src/layers/weatherPass.ts";

type Vec3 = [number, number, number];
const BOX: Vec3 = [60, 40, 40];
const HOME: Vec3 = [0.31, 0.62, 0.47];

/** Where a drop is, metres in the aircraft's frame, as the weather's shader puts it in the box round the eye. */
const dropAt = (travel: Vec3, eye: Vec3): Vec3 => {
  const moved = carried(travel, eye, BOX);
  return [0, 1, 2].map((axis) => (((HOME[axis] + moved[axis] / BOX[axis]) % 1) - 0.5) * BOX[axis] + eye[axis]) as Vec3;
};

test("rain round a paused flight hangs where it is as the eye goes round it", () => {
  const travel: Vec3 = [-48_213.4, 12.7, 903.1];
  const from = dropAt(travel, [-60, 0, -12]);
  for (const eye of [[-55, 8, -12], [-20, 57, -10], [0, -90, -30], [240, 3, 5]] as Vec3[]) {
    dropAt(travel, eye).forEach((value, axis) => {
      // The same drop, or its like a whole box along.
      const boxes = (value - from[axis]) / BOX[axis];
      assert.ok(Math.abs(boxes - Math.round(boxes)) < 1e-6, `${boxes} boxes along axis ${axis}`);
      assert.ok(Math.abs(value - eye[axis]) <= BOX[axis] / 2 + 1e-9);
    });
  }
});

test("rain is carried as far as the air goes past", () => {
  const eye: Vec3 = [-60, 0, -12];
  const [before, after] = [dropAt([-100, 0, 0], eye), dropAt([-103, 1, 0.5], eye)];
  [-3, 1, 0.5].forEach((metres, axis) => assert.ok(Math.abs(after[axis] - before[axis] - metres) < 1e-6));
});
