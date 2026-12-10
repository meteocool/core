import assert from "node:assert/strict";
import test from "node:test";
import { cloudBudget, OCTAVES_MOST, SKY_TAPS_MOST, STANDARD_BUDGET, STEPS_EXTRA, SUN_TAPS_MOST } from "../../src/lib/studio/flight/cloudBudget.ts";
import { fidelityOf, STANDARD } from "../../src/lib/studio/flight/fidelity.ts";
import { QUALITY_LEAST } from "../../src/lib/studio/flight/sharpness.ts";

/** Every sharpness a flight can have, from the least to all of it, in steps of a twentieth. */
const QUALITIES = Array.from({ length: 19 }, (_, i) => Math.min(1, QUALITY_LEAST + i * 0.05));

test("standard fidelity spends what the flight always has, at any sharpness", () => {
  assert.deepEqual(cloudBudget(STANDARD), STANDARD_BUDGET);
  assert.deepEqual(cloudBudget(fidelityOf(false, QUALITY_LEAST)), STANDARD_BUDGET);
});

test("high fidelity at full sharpness spends all of the extra", () => {
  assert.deepEqual(cloudBudget(fidelityOf(true, 1)), {
    stepShare: 1 + STEPS_EXTRA, sunTaps: SUN_TAPS_MOST, skyTaps: SKY_TAPS_MOST, octaves: OCTAVES_MOST, erosion: 1,
  });
});

test("high fidelity never spends less than standard, even on a machine that is struggling", () => {
  for (const quality of QUALITIES) {
    const budget = cloudBudget(fidelityOf(true, quality));
    assert.ok(budget.stepShare >= STANDARD_BUDGET.stepShare);
    assert.ok(budget.sunTaps >= STANDARD_BUDGET.sunTaps);
    assert.ok(budget.skyTaps >= STANDARD_BUDGET.skyTaps);
    assert.ok(budget.octaves >= STANDARD_BUDGET.octaves);
    assert.ok(budget.erosion > 0);
  }
});

test("the budget does not grow as the sharpness falls", () => {
  const falling = [...QUALITIES].reverse().map((quality) => cloudBudget(fidelityOf(true, quality)));
  for (let k = 1; k < falling.length; k += 1) {
    assert.ok(falling[k].stepShare <= falling[k - 1].stepShare);
    assert.ok(falling[k].sunTaps <= falling[k - 1].sunTaps);
    assert.ok(falling[k].skyTaps <= falling[k - 1].skyTaps);
    assert.ok(falling[k].octaves <= falling[k - 1].octaves);
    assert.ok(falling[k].erosion <= falling[k - 1].erosion);
  }
});

test("the looks are whole numbers, which the shader counts its loops in", () => {
  for (const quality of QUALITIES) {
    const budget = cloudBudget(fidelityOf(true, quality));
    for (const count of [budget.sunTaps, budget.skyTaps, budget.octaves]) assert.equal(count, Math.round(count));
  }
});

test("at the least extra work a machine that is struggling still gets more steps than standard", () => {
  assert.ok(cloudBudget(fidelityOf(true, QUALITY_LEAST)).stepShare > 1);
});
