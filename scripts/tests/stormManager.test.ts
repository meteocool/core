import assert from "node:assert/strict";
import test from "node:test";
import VectorSource from "ol/source/Vector";
import type { Storm } from "../../src/api/index.ts";
import type { Extent } from "../../src/lib/cellGeometry.ts";
import StormManager, { holdsAllSeenLately } from "../../src/lib/StormManager.ts";
import { heldStormsIn } from "../../src/lib/stormResolver.ts";
import { sid, storm } from "./stormFixtures.ts";

/**
 * What the map's storms can be taken for by others: all there are in an area,
 * and only while they are kept current.
 */

const VIEW: Extent = [5, 47, 15, 55];
const INSIDE: Extent = [9.5, 49.5, 12, 51];
const seenAgo = (id: string, minutes: number) => storm(id, { last_seen: new Date(Date.now() - minutes * 60_000).toISOString() });

/** A backend that holds each `/storms` answer back until it is let go. */
function slowBackend(answer: () => Storm[]) {
  const waiting: (() => void)[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    const features = answer();
    await new Promise<void>((resolve) => { waiting.push(resolve); });
    return new Response(JSON.stringify({ type: "FeatureCollection", features }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { letGo: () => waiting.splice(0).forEach((go) => go()), restore: () => { globalThis.fetch = original; } };
}
const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });

test("the map vouches for an area once its answer is in, and only the last asked for counts", async () => {
  const server = slowBackend(() => [seenAgo(sid("A"), 5)]);
  try {
    const manager = new StormManager(new VectorSource());
    manager.enable(true);
    const overtaken = manager.reload(VIEW);
    const last = manager.reload(VIEW, { force: true });
    assert.equal(heldStormsIn(INSIDE), null);
    await settle();
    server.letGo();
    assert.deepEqual(await Promise.all([overtaken, last]), [false, true]);
    assert.equal(heldStormsIn(INSIDE)?.length, 1);
    assert.equal(heldStormsIn([30, 49.5, 32, 51]), null);
    assert.equal(await manager.reload(VIEW), false);
  } finally {
    server.restore();
  }
});

test("storms switched off while they are asked for are not held on to", async () => {
  const server = slowBackend(() => [seenAgo(sid("A"), 5)]);
  try {
    const manager = new StormManager(new VectorSource());
    manager.enable(true);
    const asked = manager.reload(VIEW);
    await settle();
    manager.enable(false);
    server.letGo();
    assert.equal(await asked, false);
    assert.equal(heldStormsIn(INSIDE), null);
  } finally {
    server.restore();
  }
});

test("a full answer has every storm seen lately only if it reaches back further than that", () => {
  const many = (minutes: number) => Array.from({ length: 200 }, (_, i) => seenAgo(`${i}`, (i * minutes) / 199));
  assert.equal(holdsAllSeenLately(many(60), Date.now()), true);
  assert.equal(holdsAllSeenLately(many(12), Date.now()), false);
  assert.equal(holdsAllSeenLately(many(12).slice(1), Date.now()), true);
});
