import assert from "node:assert/strict";
import test from "node:test";
import { HIDDEN_GLSL, sharedPoints } from "../../src/layers/cellVolumeLayer.ts";
import { sameStand } from "../../src/layers/cockpitMask.ts";

test("two parts of a picture share the points both of them have", () => {
  assert.equal(sharedPoints([0, 0, 10, 10], [5, 6, 10, 10]), 20);
  assert.equal(sharedPoints([0, 0, 10, 10], [2, 2, 3, 3]), 9);
  // Apart both ways: two negatives are not a share.
  assert.equal(sharedPoints([0, 0, 10, 10], [20, 20, 5, 5]), 0);
  assert.equal(sharedPoints([0, 0, 10, 10], [10, 0, 5, 5]), 0);
});

test("a ray as opaque as a march ever makes one hides what is behind it, kept in a byte", () => {
  // A march stops past 0.985, and a picture rounds that down to 251 of 255.
  const kept = Math.round(0.9851 * 255) / 255;
  assert.ok(1 - kept <= Number(HIDDEN_GLSL));
  // One that something can still be seen through does not.
  assert.ok(1 - 249 / 255 > Number(HIDDEN_GLSL));
});

test("the flight deck stands where it did while the head is still, and not once it turns", () => {
  const turned = (degrees: number) => {
    const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
    return { modelView: [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0.1, 0.2, 0.3, 1], fov: 60 };
  };
  assert.ok(sameStand(turned(10), turned(10.05)));
  assert.ok(!sameStand(turned(10), turned(11)));
  assert.ok(!sameStand(turned(10), { ...turned(10), fov: 59 }));
});
