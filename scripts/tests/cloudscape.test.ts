import assert from "node:assert/strict";
import test from "node:test";
import { SCATTER_CELLS, VALUE_CELLS } from "../../src/lib/studio/flight/cloudNoise.ts";
import { cloudscape } from "../../src/lib/studio/flight/cloudscape.ts";

test("the flight's sky asks the storm layer for the noise texture, and reads a cell of it as a cell", () => {
  const sky = cloudscape(1.5);
  assert.match(sky, /^uniform highp sampler3D uNoise;$/m);
  // A unit of what the sky asks with is one cell: of the smooth noise, and of the scatter its puffs are.
  assert.ok(sky.includes(`float skyNoise(vec3 p) { return textureLod(uNoise, p * ${(1 / VALUE_CELLS).toFixed(5)}, 0.0).r; }`));
  assert.ok(sky.includes(`float scatter(vec3 p) { return textureLod(uNoise, p * ${(1 / SCATTER_CELLS).toFixed(5)}, 0.0).g; }`));
});

test("the flight's sky works none of its noise out for itself", () => {
  const sky = cloudscape(1.5);
  // The storm layer still has `noise3` for the map's own cloud, so a call to it here would build, and cost what it did.
  assert.doesNotMatch(sky, /\bnoise3\s*\(/);
  // Nor a hash of its own, by any name: one worked out in floats takes the fraction of something.
  assert.doesNotMatch(sky, /\bhash\w*\s*\(/);
  assert.doesNotMatch(sky, /\bfract\s*\(/);
});
