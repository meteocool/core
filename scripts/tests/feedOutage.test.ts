import assert from "node:assert/strict";
import test from "node:test";
import { STALLED_BEHIND_S, saysFeedStopped, stalledNetworks } from "../../src/lib/feedOutage.ts";
import { uncoveredShare } from "../../src/lib/forecastCoverage.ts";
import { viewCentre, type Extent4326 } from "../../src/lib/status.ts";
import { drawnByDomains } from "../../src/layers/statusCoverage.ts";

/**
 * Which countries' radar has stopped arriving, measured against DWD's, and
 * when the player says so in place of "No forecast here".
 */

const HX = 1_794_430_200;

test("a network level with DWD is live", () => {
  assert.deepEqual(stalledNetworks([{ code: "fr", newestScan: HX - 120, answered: true }], HX), []);
});

test("a network three cycles behind DWD is still live, one more and it has stopped", () => {
  const feeds = [
    { code: "fr" as const, newestScan: HX - STALLED_BEHIND_S, answered: true },
    { code: "pl" as const, newestScan: HX - STALLED_BEHIND_S - 60, answered: true },
  ];
  assert.deepEqual(stalledNetworks(feeds, HX), ["pl"]);
});

test("a network with no fresh frame at all has stopped once the backend has answered for it", () => {
  // 2026-11-11: EUMETNET's bucket stopped at 20:16, and every country's frame aged out.
  assert.deepEqual(stalledNetworks([{ code: "se", newestScan: null, answered: true }], HX), ["se"]);
});

test("a network not yet heard from is not an outage", () => {
  assert.deepEqual(stalledNetworks([{ code: "se", newestScan: null, answered: false }], HX), []);
});

test("nothing is stalled while DWD's own scan is unknown", () => {
  assert.deepEqual(stalledNetworks([{ code: "se", newestScan: null, answered: true }], null), []);
});

test("in place of 'no forecast' wherever a stalled network is on screen", () => {
  assert.equal(saysFeedStopped(0.1, true, false), true);
});

test("otherwise only when stalled networks draw most of the screen, its middle included", () => {
  assert.equal(saysFeedStopped(0.6, false, true), true);
  // One silent country in the middle of a wider map: nothing said.
  assert.equal(saysFeedStopped(0.5, false, true), false);
  assert.equal(saysFeedStopped(0.1, false, true), false);
  // A wide map of Germany with silent neighbours all round: nothing said.
  assert.equal(saysFeedStopped(0.7, false, false), false);
});

test("Estonia's radar down is told over Estonia, not over a map of Europe around it", () => {
  // 2026-12-14: Estonia's radar was down, and a map of Europe said so from its middle.
  const said = (view: Extent4326): boolean => {
    const stalled = (lon: number, lat: number) => drawnByDomains(["ee"], lon, lat);
    assert.ok(stalled(...viewCentre(view)), `Estonia in the middle of ${view}`);
    return saysFeedStopped(1 - uncoveredShare(view, stalled), false, true);
  };
  assert.equal(said([24.5, 58.2, 26.5, 59.2]), true);
  assert.equal(said([5, 45, 46, 67.5]), false);
});

test("never without a stalled network on screen", () => {
  assert.equal(saysFeedStopped(0, true, true), false);
});
