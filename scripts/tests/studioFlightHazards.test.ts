import assert from "node:assert/strict";
import test from "node:test";
import { cracked, hailDose, SCREENS_OUT_S, STRIKE_EVERY_S, strikeChance, strikeNow } from "../../src/lib/studio/flight/hazards.ts";

const near = (value: number, wanted: number, within = 1e-9) => assert.ok(Math.abs(value - wanted) <= within, `${value} is not ${wanted} ± ${within}`);

test("lightning strikes the aircraft only in charged air, and about once a minute in the most charged", () => {
  assert.equal(strikeChance(0, 1), 0);
  assert.equal(strikeChance(-1, 1), 0);
  near(strikeChance(1, STRIKE_EVERY_S), 1 - Math.exp(-1));
  assert.ok(strikeChance(0.5, 1) < strikeChance(1, 1) / 3);
  assert.equal(strikeChance(1, 0), 0);
});

test("a strike is a flash at once, the screens out and flickering back, steady again after a few seconds", () => {
  assert.equal(strikeNow(0, 7).flash, 1);
  assert.equal(strikeNow(0, 7).dark, true);
  assert.equal(strikeNow(0.3, 7).dark, true);
  assert.equal(strikeNow(-1, 7).dark, false);
  assert.equal(strikeNow(SCREENS_OUT_S + 0.01, 7).dark, false);
  assert.equal(strikeNow(5, 7).flash, 0);
  // Back on more often as it goes.
  const darkShare = (from: number, to: number) => {
    let dark = 0;
    for (let t = from; t < to; t += 0.01) dark += strikeNow(t, 7).dark ? 1 : 0;
    return dark / ((to - from) / 0.01);
  };
  assert.ok(darkShare(0.5, 1.2) > darkShare(2, 2.9));
  assert.ok(darkShare(2, 2.9) < 0.5);
  // And the same strike flickers the same way every time.
  assert.deepEqual(strikeNow(1.23, 42), strikeNow(1.23, 42));
});

test("hail cracks the windshield by its energy: more at speed, none without hail, and it stays", () => {
  assert.equal(hailDose(0, 200, 10), 0);
  near(hailDose(1, 240, 1), 4 * hailDose(1, 120, 1));
  assert.equal(cracked(0), 0);
  // A moment of hail at an approach's speed cracks nothing; ten seconds of heavy hail does.
  assert.equal(cracked(hailDose(1, 75, 2)), 0);
  assert.ok(cracked(hailDose(1, 75, 12)) > 0);
  // At cruise, three seconds.
  assert.ok(cracked(hailDose(1, 230, 3)) > 0.5);
  assert.equal(cracked(1e6), 1);
});
