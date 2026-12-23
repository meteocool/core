import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { get } from "svelte/store";
import {
  adoptGround, groundOf, isAbsent, isServed, networkAnswered, networkGround, RECENT_NETWORKS,
} from "../../src/layers/ground.ts";
import type { CoverageDocument, Ground } from "../../src/layers/ground.ts";
import { networkAt } from "../../src/layers/networkAt.ts";
import { ALL_NETWORKS, liveNetworks, networkHoles } from "../../src/layers/networkHoles.ts";
import { STATUS_COVERAGE } from "../../src/layers/statusCoverage.ts";

/**
 * A backend can be older than the app: it does not know the newest networks,
 * and their neighbours still draw the ground those take.
 */

const coverage = JSON.parse(readFileSync(new URL("../../spec/coverage.json", import.meta.url), "utf8")) as { domains: Record<string, Ground> };
const BARCELONA = [41.39, 2.17] as const;

/** A backend without the recent networks, Spain's ground France's and Austria's Czechia's. */
function older(): CoverageDocument {
  const domains = { ...coverage.domains };
  const join = (a: Ground, b: Ground): Ground => ({
    exclusive: [...a.exclusive, ...b.exclusive], dwd_hole: [...a.dwd_hole, ...b.dwd_hole],
  });
  domains.fr = join(domains.fr, domains.es);
  domains.cz = join(domains.cz, domains.at);
  for (const code of RECENT_NETWORKS) delete domains[code];
  return { domains };
}

// The order is the page's: each test starts where the one before it left the ground.

test("before the backend has said anything, the ground is the app's, and a recent network is not named", () => {
  assert.equal(networkAt(...BARCELONA), "es");
  assert.equal(isServed("es"), false);
  assert.equal(isServed("fr"), true);
  assert.equal(isAbsent("es"), false);
  assert.deepEqual(liveNetworks(), ALL_NETWORKS);
});

test("a backend with every network leaves the ground alone and lets each be named", () => {
  const { grounds } = get(networkGround);
  const holes = networkHoles();
  adoptGround(coverage);
  assert.equal(get(networkGround).grounds, grounds);
  assert.equal(networkHoles(), holes);
  assert.deepEqual(RECENT_NETWORKS.filter((code) => !isServed(code)), []);
});

test("on a backend without them, the recent networks' neighbours draw, cut and are named there", () => {
  adoptGround(older());
  assert.equal(networkAt(...BARCELONA), "fr");
  assert.equal(networkAt(48.31, 14.29), "cz");
  assert.equal(networkAt(35.90, 14.51), undefined);
  for (const code of RECENT_NETWORKS) {
    assert.equal(isServed(code), false, code);
    assert.equal(isAbsent(code), true, code);
    assert.deepEqual(groundOf(code), [], code);
    assert.equal(liveNetworks().includes(code), false, code);
  }
  assert.equal(STATUS_COVERAGE.fr!.covers(BARCELONA[1], BARCELONA[0]), true);
  assert.equal(STATUS_COVERAGE.es!.covers(BARCELONA[1], BARCELONA[0]), false);
  const hole = (code: string) => networkHoles().find((one) => one.code === code)!.rings.length;
  assert.equal(hole("cz"), coverage.domains.cz.dwd_hole.length + coverage.domains.at.dwd_hole.length);
  assert.equal(hole("at"), 0);
});

test("once a network missing before answers with a frame, the ground is the app's again", () => {
  networkAnswered("es");
  assert.equal(networkAt(...BARCELONA), "es");
  assert.equal(isServed("es"), true);
  // Not known of yet: their own frames say so.
  assert.equal(isServed("at"), false);
  assert.equal(isAbsent("at"), false);
  networkAnswered("at");
  assert.deepEqual([isServed("es"), isServed("at")], [true, true]);
  // A product of every network is none of them.
  networkAnswered("colmax");
  assert.deepEqual(get(networkGround).served, ["es", "at"]);
});
