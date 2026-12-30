import assert from "node:assert/strict";
import test from "node:test";
import { OBSERVED_PRODUCTS } from "../../src/lib/observedProduct.ts";
import type { ObservedProduct } from "../../src/lib/observedProduct.ts";
import { SPLIT_MIN_WIDTH, besideFor, noPicture, pointerOn, splitFits, wantsPast } from "../../src/lib/sideBySide.ts";
import { railFits } from "../../src/lib/toolRail.ts";

/** Two radar maps side by side: where they fit, what the second draws, and what it says where it draws nothing. */

const every = () => true;
const without = (...gone: ObservedProduct[]) => (product: ObservedProduct) => !gone.includes(product);

test("a laptop and a tablet on its side have room for two maps, an upright tablet and a phone have not", () => {
  assert.ok(splitFits(1440, 900, false));
  assert.ok(splitFits(1180, 820, true));
  assert.ok(splitFits(1024, 768, false));
  assert.ok(!splitFits(820, 1180, true));
  assert.ok(!splitFits(956, 440, false));
});

test("two maps fit nowhere the rail that puts the second away does not", () => {
  for (const height of [500, 650, 720]) {
    for (const inApp of [false, true]) {
      assert.equal(splitFits(SPLIT_MIN_WIDTH, height, inApp), railFits(SPLIT_MIN_WIDTH, height, inApp));
    }
  }
});

test("beside reflectivity the second map opens on the echo top, and beside a height or a weight on the lowest scan", () => {
  for (const first of ["hx", "merged", "colmax", "dmax"] as const) assert.equal(besideFor(first, null, every), "echotop18");
  for (const first of ["echotop18", "vil", "cappi5km"] as const) assert.equal(besideFor(first, null, every), "hx");
});

test("the second map opens again on what it drew last, unless the first draws that now", () => {
  assert.equal(besideFor("hx", "vil", every), "vil");
  assert.equal(besideFor("vil", "vil", every), "hx");
});

test("the second map never opens on what the first draws", () => {
  for (const first of OBSERVED_PRODUCTS) {
    for (const last of [null, ...OBSERVED_PRODUCTS]) assert.notEqual(besideFor(first, last, every), first);
  }
});

test("a product with no picture just now is not opened on", () => {
  assert.equal(besideFor("hx", "vil", without("vil")), "echotop18");
  assert.equal(besideFor("hx", null, without("echotop18")), "colmax");
  assert.equal(besideFor("merged", null, without("echotop18", "colmax")), "hx");
});

test("the lowest scan has a picture on every step, the forecast's too", () => {
  for (const observed of [true, false]) assert.equal(noPicture("hx", { observed, frame: false, behind: true }), null);
});

test("every other product has none on a forecast step, and says it has no forecast", () => {
  for (const product of OBSERVED_PRODUCTS.filter((one) => one !== "hx")) {
    assert.equal(noPicture(product, { observed: false, frame: false, behind: false }), "forecast");
  }
});

test("a product that has fallen behind the newest scan is not drawn as now, though it has a frame", () => {
  assert.equal(noPicture("vil", { observed: true, frame: true, behind: true }), "behind");
});

test("a past step a product has no frame for is a gap, and one it has a frame for is drawn", () => {
  assert.equal(noPicture("vil", { observed: true, frame: false, behind: false }), "gap");
  assert.equal(noPicture("vil", { observed: true, frame: true, behind: false }), null);
});

test("playback takes in the past beside a product with no forecast, and only then", () => {
  assert.equal(wantsPast(null), false);
  assert.equal(wantsPast("hx"), false);
  assert.equal(wantsPast("echotop18"), true);
});

test("a pointer off its map, over a button that stands on the other, is no place on either", () => {
  assert.deepEqual(pointerOn([10, 20], [720, 900]), [10, 20]);
  assert.equal(pointerOn([1400, 60], [720, 900]), null);
  assert.equal(pointerOn([-1, 60], [720, 900]), null);
  assert.equal(pointerOn([10, 20], undefined), null);
});
