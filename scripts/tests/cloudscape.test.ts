import assert from "node:assert/strict";
import test from "node:test";
import { SCATTER_CELLS, VALUE_CELLS } from "../../src/lib/studio/flight/cloudNoise.ts";
import { cloudscape, plainCloudscape } from "../../src/lib/studio/flight/cloudscape.ts";
import { DEFAULT_SETTINGS, flightSettings } from "../../src/lib/studio/flight/settings.ts";

test("a first flight's sky is the finer one, and with it switched off the one without", () => {
  flightSettings.set({ ...DEFAULT_SETTINGS });
  assert.match(cloudscape(1.5), /^#define SKY_FINE 1$/m);
  flightSettings.set({ ...DEFAULT_SETTINGS, fineClouds: false });
  assert.equal(cloudscape(1.5), plainCloudscape(1.5));
  flightSettings.set({ ...DEFAULT_SETTINGS });
});

test("the sky without finer clouds asks the storm layer for the noise texture, and reads a cell of it as a cell", () => {
  const sky = plainCloudscape(1.5);
  assert.match(sky, /^uniform highp sampler3D uNoise;$/m);
  // A unit of what the sky asks with is one cell: of the smooth noise, and of the scatter its puffs are.
  assert.ok(sky.includes(`float skyNoise(vec3 p) { return textureLod(uNoise, p * ${(1 / VALUE_CELLS).toFixed(5)}, 0.0).r; }`));
  assert.ok(sky.includes(`float scatter(vec3 p) { return textureLod(uNoise, p * ${(1 / SCATTER_CELLS).toFixed(5)}, 0.0).g; }`));
});

test("the sky without finer clouds works none of its noise out for itself", () => {
  const sky = plainCloudscape(1.5);
  // The storm layer still has `noise3` for the map's own cloud, so a call to it here would build, and cost what it did.
  assert.doesNotMatch(sky, /\bnoise3\s*\(/);
  // Nor a hash of its own, by any name: one worked out in floats takes the fraction of something.
  assert.doesNotMatch(sky, /\bhash\w*\s*\(/);
  assert.doesNotMatch(sky, /\bfract\s*\(/);
});
