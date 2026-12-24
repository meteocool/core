import assert from "node:assert/strict";
import test from "node:test";
import { flashHistory, flashOperator, flashRate, perMinute } from "../../src/lib/stormFlashes.ts";
import { T0, at, sid, storm } from "./stormFixtures.ts";

const MINUTE = 60_000;
const flashes = (minutes: (number | null)[]) => ({ since: at(0), minutes });
const known = storm(sid("A"), { flash_rate: 4.2, flash_rate_at: at(6) }).properties;

test("a storm's own rate is taken with the time it is known up to", () => {
  assert.deepEqual(flashRate(known, null, T0 + 15 * MINUTE), { rate: 4.2, until: T0 + 6 * MINUTE });
});

test("a storm whose flashes are not known has no rate, not none a minute", () => {
  assert.equal(flashRate(storm(sid("A")).properties, null, T0), null);
  assert.equal(flashRate(storm(sid("A"), { flash_rate: null, flash_rate_at: null }).properties, null, T0), null);
  assert.equal(flashRate(null, null, T0), null);
});

test("a storm with no flash in five minutes has a rate of nought", () => {
  const quiet = storm(sid("A"), { flash_rate: 0, flash_rate_at: at(6) }).properties;
  assert.deepEqual(flashRate(quiet, null, T0 + 6 * MINUTE), { rate: 0, until: T0 + 6 * MINUTE });
});

test("in the archive the rate is the one of the step on screen", () => {
  const minutes = [1, 2, 3, 4, 5, 60];
  assert.deepEqual(flashRate(known, flashes(minutes), T0 + 5.5 * MINUTE), { rate: 3, until: T0 + 5 * MINUTE });
  // Before three minutes are known, and before the first, there is none.
  assert.equal(flashRate(known, flashes(minutes), T0 + 2 * MINUTE), null);
  assert.equal(flashRate(known, flashes(minutes), T0 - MINUTE), null);
});

test("minutes that are missing are left out of the rate, and end it when they go on", () => {
  assert.deepEqual(
    flashRate(null, flashes([1, 2, 3, null, null]), T0 + 5 * MINUTE),
    { rate: 2, until: T0 + 3 * MINUTE },
  );
  assert.equal(flashRate(null, flashes([1, 2, null, null, 3]), T0 + 5 * MINUTE)?.rate, 2);
  assert.equal(flashRate(null, flashes([1, null, null, null, 3]), T0 + 5 * MINUTE), null);
  assert.equal(flashRate(null, flashes([1, 2, 3]), T0 + 34 * MINUTE), null);
});

test("the history has a point every five minutes back from the rate, with a hole where nothing is known", () => {
  const minutes = [9, 2, 2, 2, 2, 2, null, null, null, 1, 1, 6, 6, 6, 6, 6];
  const history = flashHistory(flashes(minutes));
  assert.deepEqual(history, [
    { t: T0 + 1 * MINUTE, v: null },
    { t: T0 + 6 * MINUTE, v: 2 },
    { t: T0 + 11 * MINUTE, v: null },
    { t: T0 + 16 * MINUTE, v: 6 },
  ]);
  const now = flashRate(null, flashes(minutes), T0 + 20 * MINUTE);
  assert.deepEqual(history.at(-1), { t: now?.until, v: now?.rate });
  assert.deepEqual(flashHistory(null), []);
});

test("a rate reads in tenths up to ten, and nought as nought", () => {
  assert.deepEqual([0, 0.4, 9.94, 9.96, 37].map(perMinute), ["0/min", "0.4/min", "9.9/min", "10/min", "37/min"]);
});

test("the satellite is Europe's or America's", () => {
  assert.equal(flashOperator(10), "EUMETSAT Meteosat");
  assert.equal(flashOperator(-97), "NOAA GOES");
});
