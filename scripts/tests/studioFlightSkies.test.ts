import assert from "node:assert/strict";
import { test } from "node:test";
import { leavesSky, PastSkies, skiesOf } from "../../src/lib/studio/flight/skies.ts";
import type { PastSky } from "../../src/lib/studio/flight/skies.ts";
import type { HistoryStorm } from "../../src/lib/studio/flight/stormOfHistory.ts";

const HOUR = 3600;
const NOW = Date.parse("2026-12-26T12:00Z") / 1000;
const storm = (hoursAgo: number): HistoryStorm => ({ at: NOW - hoursAgo * HOUR, lon: 10, lat: 45 });
const sky = (of: HistoryStorm): PastSky => ({ ...of, window: { start: of.at - 7200, end: of.at }, tiles: [], strikes: [] });
/** Never swaps two: `skiesOf` keeps the order it is given. */
const unmoved = () => 0.999;

test("two storms are flown at in a sky, or as many as it has, before the time is changed", () => {
  assert.equal(leavesSky(1, 6), false);
  assert.equal(leavesSky(2, 6), true);
  assert.equal(leavesSky(1, 1), true);
  // A clear sky is left at once.
  assert.equal(leavesSky(1, 0), true);
});

test("the past skies are each another time's, the best of it, and none of the flight's own", () => {
  const found = skiesOf([storm(3), storm(48), storm(50), storm(30), storm(75)], NOW, unmoved);
  assert.deepEqual(found.map(({ at }) => (NOW - at) / HOUR), [48, 30, 75]);
  const turned = skiesOf([storm(48), storm(30), storm(75)], NOW, () => 0);
  assert.notDeepEqual(turned, found);
  assert.equal(turned.length, 3);
});

test("the next past sky is fetched ahead, one that will not do is passed over, and they go round", async () => {
  const [bad, first, second] = [storm(30), storm(60), storm(90)];
  const asked: number[] = [];
  const skies = new PastSkies({
    list: async () => [bad, first, second],
    fetch: async (one) => {
      asked.push(one.at);
      return one === bad ? null : sky(one);
    },
    own: NOW,
    random: unmoved,
  });
  assert.equal(skies.take(), null);
  await skies.prepare();
  await new Promise((done) => { setTimeout(done, 0); });
  assert.deepEqual(asked, [bad.at, first.at]);
  const went: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    went.push(skies.take()!.at);
    await new Promise((done) => { setTimeout(done, 0); });
  }
  assert.deepEqual(went, [first.at, second.at, first.at]);
});

test("a history that does not come leaves the flight in its own sky, and is asked for again", async () => {
  let up = false;
  const skies = new PastSkies({
    list: async () => {
      if (!up) throw new Error("offline");
      return [storm(40)];
    },
    fetch: async (one) => sky(one),
    own: NOW,
    random: unmoved,
  });
  await skies.prepare();
  assert.equal(skies.take(), null);
  up = true;
  await new Promise((done) => { setTimeout(done, 0); });
  await skies.prepare();
  assert.equal(skies.take()?.at, NOW - 40 * HOUR);
});
