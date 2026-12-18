import assert from "node:assert/strict";
import test from "node:test";
import { airframe, flexOf, flexing, FLUTTER_TIP, permanentSet, restingBend, step, wobble } from "../../src/lib/studio/flight/airframe.ts";
import type { AirframeLoad } from "../../src/lib/studio/flight/airframe.ts";

const cruise: AirframeLoad = {
  load: 1, vertical: 0, roll: 0, slip: 0, speed: 230, stress: 0, flutter: 0, buffet: 0, onGround: false,
};

/** Steps an airframe for `seconds` at 30 frames a second under `load`, which may change with the time. */
function run(seconds: number, load: AirframeLoad | ((t: number) => AirframeLoad), from = airframe()) {
  const peaks: number[] = [];
  for (let t = 0; t < seconds; t += 1 / 30) {
    step(from, typeof load === "function" ? load(t) : load, 1 / 30);
    peaks.push(from.bend.x);
  }
  return { of: from, peaks };
}

test("a wing carrying more load bends further up, and a wing on the ground droops", () => {
  assert.ok(restingBend(2.5, false) > restingBend(1, false));
  assert.ok(restingBend(1, false) > restingBend(0, false));
  assert.ok(restingBend(0, true) < 0);
  assert.equal(restingBend(9, false), restingBend(20, false));
});

test("steady flight settles the wings at the bend of one g", () => {
  const { of } = run(12, cruise);
  assert.ok(Math.abs(of.bend.x - restingBend(1, false)) < 0.01);
  assert.ok(Math.abs(of.bend.v) < 0.01);
});

test("a gust sets the wings ringing, and the ringing dies away", () => {
  const settled = run(10, cruise).of;
  const struck = run(1 / 3, { ...cruise, vertical: 12 }, settled).of;
  const swing = run(1.5, cruise, struck).peaks;
  assert.ok(swing.length > 0);
  assert.ok(Math.max(...swing) - Math.min(...swing) > 0.15, "it rings");
  const later = run(14, cruise, struck).peaks.slice(-60);
  assert.ok(Math.max(...later) - Math.min(...later) < 0.02, "and stops");
});

test("the ringing runs at the wing's own rate of about a cycle and a half a second", () => {
  const struck = run(0.3, { ...cruise, vertical: 20 }, run(8, cruise).of);
  const { peaks } = run(6, cruise, struck.of);
  const mean = peaks.reduce((a, b) => a + b, 0) / peaks.length;
  let crossings = 0;
  for (let i = 1; i < peaks.length; i++) if ((peaks[i - 1]! - mean) * (peaks[i]! - mean) < 0) crossings++;
  // Two crossings of the mean a cycle, in the six seconds before it has all but gone.
  assert.ok(crossings >= 6 && crossings <= 22, `${crossings} crossings`);
});

test("a long step is taken in pieces and does not blow the spring up", () => {
  const of = airframe();
  step(of, { ...cruise, load: 2.5, vertical: 15 }, 5);
  assert.ok(Number.isFinite(of.bend.x));
  assert.ok(Math.abs(of.bend.x) < 5);
});

test("flutter grows towards its margin and swings the two tips against each other with a twist", () => {
  const of = run(5, cruise).of;
  const amplitude = (flutter: number) => {
    let most = 0;
    for (let i = 0; i < 90; i++) {
      step(of, cruise, 1 / 60);
      const flex = flexOf(of, { load: 1, stress: 0, flutter, still: false });
      most = Math.max(most, Math.abs(flex.left - flex.right));
    }
    return most;
  };
  const low = amplitude(0.2);
  const high = amplitude(0.9);
  assert.ok(high > low * 4, `${high} against ${low}`);
  // The twist goes with the swing: most where the tips are furthest apart.
  let twist = 0;
  for (let i = 0; i < 30; i++) {
    step(of, cruise, 1 / 60);
    twist = Math.max(twist, Math.abs(flexOf(of, { load: 1, stress: 0, flutter: 1, still: false }).twist));
  }
  assert.ok(twist > 0.01, `${twist} rad`);
});

test("a flutter at its worst is a tremor on the tips, a small part of what the wing bends by under load", () => {
  const of = run(5, cruise).of;
  let most = 0;
  let twist = 0;
  for (let i = 0; i < 120; i++) {
    step(of, cruise, 1 / 60);
    const flex = flexOf(of, { load: 1, stress: 0, flutter: 1, still: false });
    most = Math.max(most, Math.abs(flex.left - flex.right) / 2);
    twist = Math.max(twist, Math.abs(flex.twist));
  }
  assert.ok(most <= FLUTTER_TIP + 0.05 && most > FLUTTER_TIP * 0.8, `${most} m`);
  assert.ok(FLUTTER_TIP < restingBend(2.5, false) / 3, "less than a third of a 2.5 g pull's bend");
  assert.ok(twist < 0.05, `${twist} rad`);
});

test("a wing past its margin stays bent after the load is gone", () => {
  assert.equal(permanentSet(0.8), 0);
  assert.ok(permanentSet(0.95) > 0);
  assert.ok(permanentSet(1) > permanentSet(0.9));
  const of = run(2, { ...cruise, stress: 1 }).of;
  const afterwards = run(10, cruise, of).of;
  const flex = flexOf(afterwards, { load: 1, stress: 0, flutter: 0, still: false });
  assert.ok(flex.left > restingBend(1, false) + 0.5);
  assert.equal(flex.left, flex.right);
});

test("the skin wrinkles in a hard pull and in a wing near its margin, not in cruise", () => {
  const of = run(5, cruise).of;
  const wrinkle = (load: number, stress: number) => flexOf(of, { load, stress, flutter: 0, still: false }).wrinkle;
  assert.equal(wrinkle(1, 0), 0);
  assert.ok(wrinkle(2.8, 0) > 0.3);
  assert.ok(wrinkle(1, 0.95) > 0.3);
  assert.ok(wrinkle(3, 1) <= 1);
});

test("the tail and the fin work in the buffet of a damaged aircraft and are still in calm air", () => {
  const calm = run(8, cruise).peaks;
  const quiet = run(8, cruise);
  assert.equal(Math.abs(quiet.of.tail.x) < 1e-3 && Math.abs(quiet.of.fin.x) < 1e-3, true);
  assert.ok(calm.length > 0);
  let tail = 0;
  let fin = 0;
  const shaken = airframe();
  for (let t = 0; t < 6; t += 1 / 30) {
    step(shaken, { ...cruise, buffet: 0.8 }, 1 / 30);
    tail = Math.max(tail, Math.abs(shaken.tail.x));
    fin = Math.max(fin, Math.abs(shaken.fin.x));
  }
  // A shiver: a centimetre or so, and no more than a few.
  assert.ok(tail > 0.008 && tail < 0.05, `tail ${tail}`);
  assert.ok(fin > 0.008 && fin < 0.05, `fin ${fin}`);
});

test("for a reader who asked for less motion the bend is a pose and nothing rings, buffets or flutters", () => {
  const of = airframe();
  for (let t = 0; t < 4; t += 1 / 30) step(of, { ...cruise, load: 2, vertical: 15, buffet: 1, flutter: 1, still: true }, 1 / 30);
  const flex = flexOf(of, { load: 2, stress: 0, flutter: 1, still: true });
  assert.deepEqual(flex, {
    left: restingBend(2, false), right: restingBend(2, false), twist: flex.twist, lead: flex.lead, nod: 0, tail: 0, fin: 0, wrinkle: flex.wrinkle,
  });
  assert.ok(Math.abs(flex.twist) < 0.03);
});

test("an airframe is worth bending the model for only once something moves it", () => {
  assert.equal(flexing(flexOf(airframe(), { load: 0, stress: 0, flutter: 0, still: false })), false);
  assert.equal(flexing(flexOf(run(6, cruise).of, { load: 1, stress: 0, flutter: 0, still: false })), true);
});

test("the wobble stays within its bounds and is not the same for two seeds", () => {
  for (let t = 0; t < 100; t += 0.37) assert.ok(Math.abs(wobble(t, 1)) <= 1);
  assert.notEqual(wobble(3, 1), wobble(3, 2));
});
