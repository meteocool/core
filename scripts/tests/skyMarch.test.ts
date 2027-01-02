import assert from "node:assert/strict";
import test from "node:test";
import { marchShader } from "../../src/layers/cellVolumeLayer.ts";
import { fineCloudscape } from "../../src/lib/studio/flight/cloudscapeFine.ts";

/** The march of a sky with finer detail than a ray's steps: the first of the two the shader holds, up to the other. */
function fineMarch(): string {
  const source = marchShader(fineCloudscape(1.5));
  const from = source.indexOf("void marchSky(");
  const to = source.indexOf("void marchSky(", from + 1);
  assert.ok(from >= 0 && to > from, "the shader no longer holds two marches of the sky");
  return source.slice(from, to);
}

test("the finer march asks the sky what a step's cloud is in one place, for a long step and a short one", () => {
  const march = fineMarch();
  // A graphics card runs neighbouring rays through the shader together: asked once for the rays that look for
  // cloud and once more for those that draw it, every ray at a cloud's edge waits out both.
  assert.equal(march.match(/float density = skyDensity\(p, field\);/g)?.length, 1);
  assert.doesNotMatch(march, /if \(skyDensity\(/);
  assert.match(march, /skyFinePhase = fine;/);
});

test("every ray of the finer march starts its steps elsewhere, the long ones as the short", () => {
  const march = fineMarch();
  // Long steps taken at the same places by every ray find a thin cloud by the patch, which then stands in shards.
  assert.match(march, /float t = near \+ dt \* dither;/);
  assert.match(march, /t = max\(sought, done\) \+ fineDt \* dither;/);
});

test("the finer march lays rain in long steps, and goes back in short ones for cloud alone", () => {
  const march = fineMarch();
  // Short steps are few: spent on the rain in front, none were left for the cloud over it, and its underside stood in ribs.
  assert.match(march, /if \(!lastRain\) \{\s*fine = true;/);
  assert.match(march, /clear = lastRain \? clear \+ 1\.0 : 0\.0;\s*if \(refines && clear > ratio\) fine = false;/);
  // And no stretch of it twice: each long step lays the way up to itself, and the short ones begin there.
  assert.match(march, /part = min\(t - done, dt\);\s*done = sought = t;/);
});
