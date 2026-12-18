import assert from "node:assert/strict";
import test from "node:test";
import { fineCloudscape, fineSkyRuleDefines } from "../../src/lib/studio/flight/cloudscapeFine.ts";

test("a fine sky without its rules is the same text as one never told of them", () => {
  assert.equal(fineSkyRuleDefines({}), "");
  assert.equal(fineCloudscape(1.5, { pouches: false }), fineCloudscape(1.5));
  assert.doesNotMatch(fineCloudscape(1.5), /^#define SKY_POUCHES\b/m);
});

test("a fine sky with pouches under its anvils says so to its GLSL, and is still a fine sky", () => {
  const sky = fineCloudscape(1.5, { pouches: true });
  assert.match(sky, /^#define SKY_POUCHES 1$/m);
  assert.match(sky, /^#define SKY_FINE\b/m);
  assert.match(sky, /^#define SKY_REACH_KM /m);
});

test("each further rule of the fine sky is a line of its own in its GLSL, and none of them changes another's", () => {
  assert.equal(fineSkyRuleDefines({ shadows: true }), "#define SKY_PUFF_SHADE 1\n");
  assert.equal(fineSkyRuleDefines({ wisps: true }), "#define SKY_WISPS 1\n");
  assert.equal(fineSkyRuleDefines({ anatomy: true }), "#define SKY_ANATOMY 1\n");
  const all = fineCloudscape(1.5, { pouches: true, shadows: true, wisps: true, anatomy: true });
  for (const name of ["SKY_POUCHES", "SKY_PUFF_SHADE", "SKY_WISPS", "SKY_ANATOMY"]) assert.match(all, new RegExp(`^#define ${name} 1$`, "m"));
  assert.equal(fineCloudscape(1.5, { shadows: false, wisps: false, anatomy: false }), fineCloudscape(1.5));
});
