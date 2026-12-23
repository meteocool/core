import assert from "node:assert/strict";
import test from "node:test";
import { nearToFar } from "../../src/lib/drawOrder.ts";

/** The clouds' order where each is laid under what is drawn already (lib/drawOrder.ts). */

test("nearest first is farthest first the other way round, and leaves that as it was", () => {
  const farFirst = ["far", "middle", "near"];
  assert.deepEqual(nearToFar(farFirst), ["near", "middle", "far"]);
  assert.deepEqual(farFirst, ["far", "middle", "near"]);
});

test("a storm that is to be over the others is drawn before them, its own clouds nearest first, and the others stay in order", () => {
  assert.deepEqual(nearToFar(["d", "peeled far", "c", "peeled near", "b", "a"], (one) => one.startsWith("peeled")), ["peeled near", "peeled far", "a", "b", "c", "d"]);
});
