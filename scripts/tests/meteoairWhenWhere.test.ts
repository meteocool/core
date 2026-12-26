import assert from "node:assert/strict";
import test from "node:test";
import { flownLive, placeOutdated } from "../../src/lib/studio/flight/whenWhere";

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
