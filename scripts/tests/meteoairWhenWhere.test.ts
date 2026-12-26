import assert from "node:assert/strict";
import test from "node:test";
import { flownLive, placeGone, placeOutdated, sunDown } from "../../src/lib/studio/flight/whenWhere";

const NOW = 1_800_000_000;

test("only the newest scan, fresh, is live", () => {
  const newest = NOW - 8 * 60;
  assert.equal(flownLive({ shown: null, newest }, false, false, NOW), true);
  assert.equal(flownLive({ shown: null, newest: null }, false, false, NOW), false);
  assert.equal(flownLive({ shown: newest - 300, newest }, false, false, NOW), false);
  assert.equal(flownLive({ shown: null, newest: NOW - 3600 }, false, false, NOW), false);
  assert.equal(flownLive({ shown: null, newest }, true, false, NOW), false);
  assert.equal(flownLive({ shown: null, newest }, false, true, NOW), false);
});

test("the place is looked up again some kilometres on", () => {
  assert.equal(placeOutdated(null, 11.5, 48), true);
  assert.equal(placeOutdated({ lon: 11.5, lat: 48 }, 11.52, 48.01), false);
  assert.equal(placeOutdated({ lon: 11.5, lat: 48 }, 11.5, 48.03), true);
  assert.equal(placeOutdated({ lon: 11.5, lat: 48 }, 11.55, 48), true);
});

test("a place is taken away once the aircraft is somewhere else, not while its next lookup is on its way", () => {
  assert.equal(placeGone({ lon: 11.5, lat: 48 }, 11.6, 48.05), false);
  assert.equal(placeGone({ lon: 11.5, lat: 48 }, 9, 45), true);
  // Beside each other across the date line.
  assert.equal(placeGone({ lon: 179.95, lat: 48 }, -179.95, 48), false);
});

test("the sun is down by the clock of the weather flown through, and by the place", () => {
  assert.equal(sunDown(11.5, 48, Date.UTC(2026, 11, 26, 3)), true);
  assert.equal(sunDown(11.5, 48, Date.UTC(2026, 11, 26, 11)), false);
  // Five in the morning: night in December, day in June.
  assert.equal(sunDown(11.5, 48, Date.UTC(2026, 11, 26, 4)), true);
  assert.equal(sunDown(11.5, 48, Date.UTC(2026, 5, 21, 4)), false);
  // One moment, day over Munich and night over Denver.
  assert.equal(sunDown(-105, 39.7, Date.UTC(2026, 11, 26, 11)), true);
});
