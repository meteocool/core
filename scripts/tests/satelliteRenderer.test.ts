import assert from "node:assert/strict";
import test from "node:test";
import { eyeDistance } from "../../src/layers/satelliteRenderer.ts";
import { reachOf } from "../../src/lib/satelliteMesh.ts";

/** A shape's room, from its corners. */
const reach = (...corners: number[][]) => reachOf({ positions: new Float32Array(corners.flat()) }, [0, 0, 0]);
const wide = reach([0, 3.2, 0], [5.4, 0, 0], [-5.4, 0, 0], [0, -2, 0]);

test("a shape's room is measured round the line it turns about", () => {
  const { radius, low, high } = reachOf({ positions: new Float32Array([1, 5, 0, 5, 2, 3]) }, [1, 1, 0]);
  assert.deepEqual([radius, low, high], [5, 1, 4]);
});

test("a satellite is seen from further off in a narrower picture, so its wings stay in it", () => {
  assert.ok(eyeDistance(wide, 16, 0.8) > eyeDistance(wide, 16, 1.6));
});

test("a tall satellite is held by the picture's height, however wide it is", () => {
  const tall = reach([1, -6, 0], [1, 6, 0]);
  assert.equal(eyeDistance(tall, 0, 2), eyeDistance(tall, 0, 4));
});

test("seen from higher up, a wing swings further up and down the picture", () => {
  assert.ok(eyeDistance(wide, 50, 3) > eyeDistance(wide, 16, 3));
});

test("the eye is always outside the satellite's reach", () => {
  for (const pitch of [-35, 0, 50]) assert.ok(eyeDistance(wide, pitch, 3) > wide.radius);
});
