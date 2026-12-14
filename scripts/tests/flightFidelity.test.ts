import assert from "node:assert/strict";
import test from "node:test";
import { EXTRA_LEAST, fidelityOf, sameFidelity, STANDARD } from "../../src/lib/studio/flight/fidelity.ts";
import { QUALITY_LEAST } from "../../src/lib/studio/flight/sharpness.ts";

/** Every sharpness a flight can have, from the least to all of it, in steps of a hundredth. */
const QUALITIES = Array.from({ length: 91 }, (_, i) => QUALITY_LEAST + i / 100);

test("a flight without high fidelity is standard at full sharpness", () => {
  assert.deepEqual(STANDARD, { high: false, quality: 1, extra: 0 });
  assert.deepEqual(fidelityOf(false, 1), STANDARD);
});

test("with high fidelity off there is no extra work, whatever the sharpness", () => {
  for (const quality of QUALITIES) assert.deepEqual(fidelityOf(false, quality), { high: false, quality, extra: 0 });
});

test("with high fidelity on, all of the extra work is done at full sharpness", () => {
  assert.deepEqual(fidelityOf(true, 1), { high: true, quality: 1, extra: 1 });
});

test("all of the extra work is kept down to a sharpness of 0.7", () => {
  assert.equal(fidelityOf(true, 0.7).extra, 1);
  assert.ok(fidelityOf(true, 0.69).extra < 1);
});

test("the extra work falls with the sharpness, to a quarter at 0.3, and never to nothing", () => {
  assert.ok(fidelityOf(true, 0.5).extra < 1);
  assert.ok(fidelityOf(true, 0.5).extra > EXTRA_LEAST);
  assert.equal(fidelityOf(true, 0.3).extra, EXTRA_LEAST);
  assert.equal(fidelityOf(true, QUALITY_LEAST).extra, EXTRA_LEAST);
  for (const quality of QUALITIES) assert.ok(fidelityOf(true, quality).extra >= 0.25);
});

test("a lower sharpness never gives more of the extra work", () => {
  let before = -Infinity;
  for (const quality of QUALITIES) {
    const { extra } = fidelityOf(true, quality);
    assert.ok(extra >= before, `${extra} at ${quality} is less than ${before}`);
    before = extra;
  }
});

test("a sharpness out of the flight's range is held to it", () => {
  assert.deepEqual(fidelityOf(true, 7), fidelityOf(true, 1));
  assert.deepEqual(fidelityOf(true, -3), fidelityOf(true, QUALITY_LEAST));
  assert.deepEqual(fidelityOf(true, Number.NaN), fidelityOf(true, 1));
});

test("two fidelities are the same when all of them is", () => {
  assert.ok(sameFidelity(fidelityOf(true, 0.5), fidelityOf(true, 0.5)));
  assert.ok(!sameFidelity(fidelityOf(true, 0.5), fidelityOf(true, 0.6)));
  assert.ok(!sameFidelity(fidelityOf(true, 1), fidelityOf(false, 1)));
});
