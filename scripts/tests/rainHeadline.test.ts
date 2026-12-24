import assert from "node:assert/strict";
import test from "node:test";
import { forecastAllows, LIKELY_FROM_MIN, rainOutlook, roundMinutes } from "../../src/lib/rainHeadline.ts";
import type { TimelineStep } from "../../src/lib/timeline.ts";

/**
 * The line of words over the player. Every series here starts at the newest
 * scan, five minutes behind the clock as on most days, so the reading at
 * index i is i * 5 - 5 minutes from now.
 */
const NOW = 1_798_070_100;
const LATEST = NOW - 300;

/** The steps from the newest scan on, after two dry hours; `null` is a step nothing forecasts. */
function series(ahead: (number | null)[], past: (number | null)[] = [0, 0, 0]): TimelineStep[] {
  return [...past, ...ahead].map((dbz, i) => ({
    t: LATEST + (i - past.length) * 300,
    dbz,
    forecast: i > past.length,
    playable: true,
  }));
}
/** `n` steps of `dbz`. */
const run = (n: number, dbz: number | null = 0) => Array<number | null>(n).fill(dbz);
/** The nowcast's usual reach: the newest scan, and two hours past it. */
const STEPS = 25;
const outlook = (ahead: (number | null)[]) => rainOutlook(series([...ahead, ...run(STEPS - ahead.length)]), NOW, LATEST);

test("rain that ends inside the nowcast stops at its first dry step", () => {
  assert.deepEqual(outlook(run(12, 20)), { kind: "stops", minutes: 55 });
});

test("rain the newest scan still had, gone from the step the clock is on, is only just stopping", () => {
  const steps = series([20, ...run(STEPS - 1)], [20, 20, 20]);
  assert.deepEqual(rainOutlook(steps, NOW, LATEST), { kind: "stops", minutes: 5 });
});

test("rain as far as the nowcast goes is not said to stop", () => {
  assert.deepEqual(outlook(run(STEPS, 20)), { kind: "lasts", horizon: 120, broken: false, heavy: false });
  // Nor by a dry step or two at the very end, which may be a break in it.
  assert.equal(outlook(run(STEPS - 2, 20))?.kind, "lasts");
  // But only for as long as it is seen to rain.
  assert.deepEqual(outlook(run(STEPS - 5, 20)), { kind: "lasts", horizon: 90, broken: false, heavy: false });
});

test("rain until the end of the nowcast with breaks in it comes and goes", () => {
  const showers = [...run(6, 20), ...run(3), ...run(5, 20), ...run(5), ...run(6, 20)];
  assert.deepEqual(outlook(showers), { kind: "lasts", horizon: 120, broken: true, heavy: false });
  assert.deepEqual(outlook([...run(12, 20), 0, 0, ...run(11, 20)]), {
    kind: "lasts", horizon: 120, broken: false, heavy: false,
  });
});

test("a short break is part of the rain, a long one is a pause", () => {
  assert.deepEqual(outlook([...run(4, 20), ...run(2), ...run(4, 20)]), { kind: "stops", minutes: 45 });
  assert.deepEqual(outlook([...run(4, 20), ...run(6), ...run(5, 20)]), { kind: "pauses", minutes: 15, backIn: 45 });
});

test("rain on its way says when, how hard and for how long", () => {
  assert.deepEqual(outlook([...run(5), ...run(6, 20)]), { kind: "starts", minutes: 20, light: true, heavyFor: null, lasting: 30 });
  assert.deepEqual(outlook([...run(5), ...run(6, 33)]), { kind: "starts", minutes: 20, light: false, heavyFor: null, lasting: 30 });
  assert.deepEqual(outlook([...run(5), ...run(6, 45)]), { kind: "starts", minutes: 20, light: false, heavyFor: 30, lasting: 30 });
});

test("rain that is heavy for some of its time says for how much", () => {
  assert.deepEqual(outlook([...run(5), 20, 20, 42, 33, 42, 20, 20, 20]), {
    kind: "starts", minutes: 20, light: false, heavyFor: 15, lasting: 40,
  });
});

test("rain on its way that outlasts the nowcast has no duration", () => {
  assert.deepEqual(outlook([...run(5), ...run(STEPS - 5, 20)]), {
    kind: "starts", minutes: 20, light: true, heavyFor: null, lasting: null,
  });
});

test("one bright pixel does not make a drizzle heavy", () => {
  assert.deepEqual(outlook([...run(5), 14, 14, 48, 14, 14, 14]), {
    kind: "starts", minutes: 20, light: true, heavyFor: null, lasting: 30,
  });
});

test("a stray wet step is not rain on its way, and the further off, the more it takes", () => {
  assert.deepEqual(outlook([20]), { kind: "dry", horizon: 120, trace: true });
  assert.deepEqual(outlook([...run(5), 20]), { kind: "dry", horizon: 120, trace: true });
  assert.equal(outlook([...run(5), ...run(2, 20)])?.kind, "starts");
  assert.equal(outlook([...run(15), ...run(3, 20)])?.kind, "dry");
  assert.equal(outlook([...run(15), ...run(5, 20)])?.kind, "starts");
});

test("echo too weak to be rain is a trace, no echo is dry", () => {
  assert.deepEqual(outlook(run(STEPS, 4)), { kind: "dry", horizon: 120, trace: true });
  assert.deepEqual(outlook(run(STEPS, 11)), { kind: "dry", horizon: 120, trace: true });
  assert.deepEqual(outlook(run(STEPS)), { kind: "dry", horizon: 120, trace: false });
});

test("rain that has already passed does not count", () => {
  const steps = series(run(STEPS), [30, 30, 30]);
  assert.deepEqual(rainOutlook(steps, NOW, LATEST), { kind: "dry", horizon: 120, trace: false });
});

test("rain with a gap in it at the newest scan is still under way", () => {
  assert.deepEqual(rainOutlook(series([0, 0, ...run(10, 20), ...run(13)], [20, 20, 0]), NOW, LATEST), {
    kind: "stops", minutes: 55,
  });
});

test("nothing is said without a forecast at the point", () => {
  assert.equal(rainOutlook(series([20, ...run(24, null)]), NOW, LATEST), null);
  assert.equal(rainOutlook(series([0, 0, 0, ...run(22, null)]), NOW, LATEST), null);
});

test("nothing is said without a reading at the point, or without steps", () => {
  assert.equal(rainOutlook(series(run(STEPS, null), [null]), NOW, LATEST), null);
  assert.equal(rainOutlook([], NOW, LATEST), null);
});

test("nothing is said from a scan too old to speak for now", () => {
  const steps = series(run(STEPS, 20));
  assert.notEqual(rainOutlook(steps, LATEST + 20 * 60, LATEST), null);
  assert.equal(rainOutlook(steps, LATEST + 25 * 60, LATEST), null);
});

test("an unpublished tail is not read as dry", () => {
  const steps = series(run(STEPS, 0)).map((step, i) => (i > 14 ? { ...step, playable: false } : step));
  assert.deepEqual(rainOutlook(steps, NOW, LATEST), { kind: "dry", horizon: 60, trace: false });
});

test("the reach said stays the same while the nowcast's end moves behind the clock", () => {
  for (const missing of [0, 1, 2, 3]) {
    assert.deepEqual(rainOutlook(series([...run(STEPS - missing, 20), ...run(missing, null)]), NOW, LATEST), {
      kind: "lasts", horizon: 120, broken: false, heavy: false,
    });
  }
});

test("as the clock moves on over the same rain, the end stays where it is", () => {
  const steps = series([...run(12, 20), ...run(13)]);
  assert.deepEqual([0, 300, 600].map((later) => rainOutlook(steps, NOW + later, LATEST)), [
    { kind: "stops", minutes: 55 }, { kind: "stops", minutes: 50 }, { kind: "stops", minutes: 45 },
  ]);
});

test("minutes are round, and coarser past an hour, where a time is only likely", () => {
  assert.deepEqual([0, 3, 17, 55, 60, 70, 80, 110].map(roundMinutes), [5, 5, 15, 55, 60, 60, 90, 120]);
  assert.equal(LIKELY_FROM_MIN, 60);
});

test("a storm is said to come only where the forecast has its rain, or has nothing", () => {
  const allows = (ahead: (number | null)[], from: number, to = from) =>
    forecastAllows(series([...ahead, ...run(STEPS - ahead.length)]), LATEST, NOW + from * 60, NOW + to * 60);
  assert.equal(allows([...run(5), ...run(5, 35)], 25), true);
  assert.equal(allows(run(STEPS), 25), false);
  // A shower half an hour after it is not its rain, nor is a single wet step.
  assert.equal(allows([...run(12), ...run(5, 35)], 25), false);
  assert.equal(allows([...run(6), 35], 25), false);
  // A shower ending now is not its rain either, for one time or for a span.
  assert.equal(allows(run(3, 20), 10), false);
  assert.equal(allows(run(3, 20), 10, 40), false);
  assert.equal(allows(run(7, 20), 25), true);
  // Anywhere in the span said, or soon after it.
  assert.equal(allows([...run(8), ...run(4, 35)], 10, 40), true);
  assert.equal(allows(run(STEPS, null), 25), true);
});
