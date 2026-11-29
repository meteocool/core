import assert from "node:assert/strict";
import test from "node:test";
import { StationAnswers, measuredTime, timesToLoad } from "../../src/lib/stationAnswers.ts";

const MIN = 60_000;
const NOON = Date.UTC(2026, 10, 29, 12);
const at = (minutes: number) => new Date(NOON + minutes * MIN);

test("a step's stations are the last they measured", () => {
  assert.deepEqual(measuredTime(at(0)), at(0));
  assert.deepEqual(measuredTime(at(5)), at(0));
  assert.deepEqual(measuredTime(at(9.9)), at(0));
  assert.deepEqual(measuredTime(at(10)), at(10));
});

test("two hours of five-minute steps are thirteen times, nearest the needle first", () => {
  const steps = Array.from({ length: 25 }, (_, i) => (NOON + (i - 24) * 5 * MIN) / 1000);
  const times = timesToLoad(steps, at(-60).getTime() / 1000);
  assert.equal(times.length, 13);
  assert.deepEqual(times.slice(0, 3), [at(-60), at(-50), at(-70)]);
});

test("a long window loads only what is nearest", () => {
  const steps = Array.from({ length: 1000 }, (_, i) => (NOON - i * 5 * MIN) / 1000);
  const times = timesToLoad(steps, NOON / 1000);
  assert.equal(times.length, 37);
  assert.deepEqual(times[0], at(0));
});

test("no steps, nothing to load", () => {
  assert.deepEqual(timesToLoad([], NOON / 1000), []);
});

test("an answer is held by its time, the newest apart from any", () => {
  const answers = new StationAnswers<string>();
  answers.put(null, "newest", NOON);
  answers.put(at(-30), "then", NOON);
  assert.equal(answers.get(null), "newest");
  assert.equal(answers.get(at(-30)), "then");
  assert.equal(answers.get(at(-40)), undefined);
  answers.clear();
  assert.equal(answers.get(null), undefined);
});

test("a recent time is asked for again after a while, and one all published by then never", () => {
  const answers = new StationAnswers<string>();
  for (const time of [null, at(-30), at(-90)]) answers.put(time, "", NOON);
  const later = NOON + 6 * MIN;
  assert.ok(answers.fresh(at(-30), NOON + 4 * MIN));
  assert.ok(!answers.fresh(at(-30), later));
  assert.ok(!answers.fresh(null, later));
  assert.ok(answers.fresh(at(-90), later));
  assert.ok(!answers.fresh(at(-100), later));
});

test("the oldest kept goes once there are too many", () => {
  const answers = new StationAnswers<number>();
  for (let i = 0; i < 200; i++) answers.put(at(i * 10), i, NOON);
  assert.equal(answers.get(at(0)), undefined);
  assert.equal(answers.get(at(1990)), 199);
});
