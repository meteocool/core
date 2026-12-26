import assert from "node:assert/strict";
import test from "node:test";
import { get } from "svelte/store";
import SiteSweepManager from "../../src/lib/SiteSweepManager.ts";
import { setFrames, siteMode, siteSweepView } from "../../src/stores.ts";

const SCANNED = "2026-10-09T18:00:00Z";

test("a radar its own listing leaves out has no sweep at an earlier step, and is not asked for at every one", async () => {
  const original = globalThis.fetch;
  let asked = 0;
  let status = 400;
  globalThis.fetch = (async () => {
    asked += 1;
    return status === 200 ? Response.json({ sites: [] }) : new Response("", { status });
  }) as typeof fetch;
  const nothing = new Proxy({}, { get: () => () => undefined }) as never;
  const tilts = [{ elevation_deg: 0.5, scans: [{ scanned_at: SCANNED, path: "newest.mcsw", bytes: 100 }] }];
  const listed = { site: "deasb", network: "de", lat: 53.5, lon: 6.7, newest: SCANNED, reflectivity: tilts, velocity: [], shear: [] };
  const marks = { layer: nothing, setOpen() {}, site: () => listed } as never;
  const newest = Date.parse(SCANNED) / 1000;
  const step = async (minutesAgo: number) => {
    setFrames({ newest, shown: newest - minutesAgo * 60 });
    await new Promise((resolve) => { setTimeout(resolve, 30); });
  };
  try {
    new SiteSweepManager(marks, nothing, nothing, () => null);
    siteMode.set({ site: "deasb", quantity: "reflectivity", elevation: 0.5 });
    await step(30);
    assert.equal(get(siteSweepView)?.status, "failed", "a listing that will not come is not known");

    status = 200;
    await step(25);
    assert.equal(get(siteSweepView)?.status, "none");
    const before = asked;
    await step(20);
    assert.deepEqual([get(siteSweepView)?.status, asked], ["none", before]);
  } finally {
    siteMode.set(null);
    globalThis.fetch = original;
  }
});
