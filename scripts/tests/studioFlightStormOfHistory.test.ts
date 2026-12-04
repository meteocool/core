import assert from "node:assert/strict";
import { test } from "node:test";
import { historyCandidates, stormListWindow, STORMS_BACK_S } from "../../src/lib/studio/flight/stormOfHistory.ts";

const coverage = { since: Date.parse("2026-11-22T00:00Z") / 1000, until: Date.parse("2026-11-25T00:00Z") / 1000 };

const storm = (born: string, last: string, rating: number, peak = 60, lon = 4, lat = 44) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lon + 1, lat] },
  properties: {
    born_at: born, last_seen: last, rating, peak_dbz: peak,
    path: { type: "LineString", coordinates: [[lon, lat], [lon + 0.5, lat], [lon + 1, lat]] },
  },
}) as never;

test("the history's storms are ranked by how much they mattered, for as long as they lasted, at the middle of their life", () => {
  const found = historyCandidates([
    storm("2026-11-23T10:00Z", "2026-11-23T11:00Z", 2.0),
    storm("2026-11-22T13:00Z", "2026-11-22T15:00Z", 1.8, 60, 0, 45),
  ], coverage);
  // Two hours at 1.8 outweighs one at 2.0.
  assert.equal(found[0].at, Date.parse("2026-11-22T14:00Z") / 1000);
  assert.deepEqual([found[0].lon, found[0].lat], [0.5, 45]);
  assert.equal(found[1].at, Date.parse("2026-11-23T10:30Z") / 1000);
});

test("clutter and storms the history no longer keeps are left out", () => {
  assert.deepEqual(historyCandidates([
    // A blip: strong, but a quarter of an hour.
    storm("2026-11-23T10:00Z", "2026-11-23T10:15Z", 3, 76),
    // Weak echo.
    storm("2026-11-23T10:00Z", "2026-11-23T12:00Z", 1, 40),
    // Its middle before the history begins.
    storm("2026-11-21T22:00Z", "2026-11-22T00:30Z", 2),
  ], coverage), []);
});

test("the storms are asked for over the last 29 days of the history at most", () => {
  const now = Date.parse("2026-12-23T06:02:17Z") / 1000;
  const since = Date.parse("2026-11-23T06:00Z") / 1000;
  const until = Date.parse("2026-12-23T05:55Z") / 1000;
  const window = stormListWindow({ since, until }, now)!;
  // Clamped: on the grid, inside the 29 days, and nowhere near the storm list's month.
  assert.equal(window.until, until);
  assert.equal(window.since % 300, 0);
  assert.ok(now - window.since <= STORMS_BACK_S);
  assert.ok(now - window.since > STORMS_BACK_S - 300);
  assert.ok(now - window.since < 30 * 86_400);
  // A history younger than that is asked for whole.
  assert.deepEqual(stormListWindow(coverage, Date.parse("2026-11-26T00:00Z") / 1000), coverage);
  // One whose newest step is older than the 29 days has nothing to ask for.
  assert.equal(stormListWindow(coverage, Date.parse("2027-01-30T00:00Z") / 1000), null);
});
