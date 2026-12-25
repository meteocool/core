import assert from "node:assert/strict";
import test from "node:test";
import { get } from "svelte/store";
import SiteSweepManager from "../../src/lib/SiteSweepManager.ts";
import { siteMode, siteSweepView } from "../../src/stores.ts";

/**
 * A scan's shear is written before its reflectivity has come, and once more
 * at the same path after: the open radar then draws what is there now, and
 * asks for nothing the list has not changed.
 */

const PATH = "meteoradar/sweeps/de/deasb/20261009T180000/00.5/SHEAR.mcsw";
const SCANNED = "2026-10-09T18:00:00Z";

/** A sweep of two bins, both `value`. */
function sweep(value: number): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(JSON.stringify({
    site: "deasb", network: "de", lat: 53.5, lon: 6.7, height_m: 30, nrays: 1, nbins: 2, encoding: "shear-u8", elevation_deg: 0.5,
    range_step_m: 1000, range_start_m: 0, started_at: SCANNED, scanned_at: SCANNED,
  }));
  const out = new Uint8Array(12 + text.length + 2).fill(value);
  out.set(new TextEncoder().encode("MCSW"));
  new DataView(out.buffer).setUint32(4, 1, true);
  new DataView(out.buffer).setUint32(8, text.length, true);
  out.set(text, 12);
  return out;
}

test("a sweep replaced at its path is fetched again when the list says so, and what is drawn stays if it will not come", async () => {
  const bucket = { bytes: 100, value: 1 as number | null, asked: 0 };
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith(".mcsw")) {
      bucket.asked += 1;
      return bucket.value === null ? new Response("", { status: 400 }) : new Response(sweep(bucket.value));
    }
    const tilts = [{ elevation_deg: 0.5, scans: [{ scanned_at: SCANNED, path: PATH, bytes: bucket.bytes }] }];
    return Response.json({ sites: [{ site: "deasb", network: "de", lat: 53.5, lon: 6.7, newest: SCANNED, reflectivity: tilts, velocity: tilts, shear: tilts }] });
  }) as typeof fetch;
  const drawn: Array<number | null> = [];
  const nothing = new Proxy({}, { get: () => () => undefined }) as never;
  let as: string | undefined;
  const show = (next: { sweep: { bins: Uint8Array }; mode: string } | null) => {
    drawn.push(next?.sweep.bins[0] ?? null);
    as = next?.mode;
  };
  const layer = new Proxy({}, {
    get: (_, name) => (name === "show" ? show : () => undefined),
  }) as never;
  const marks = { layer: nothing, setOpen() {}, site: () => undefined } as never;
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 30); });
  try {
    const manager = new SiteSweepManager(marks, layer, nothing, () => null);
    siteMode.set({ site: "deasb", quantity: "shear", elevation: 0.5 });
    await settle();
    await manager.sitePublished("deasb");
    assert.deepEqual([drawn.at(-1), bucket.asked], [1, 1], "the same sweep still");

    Object.assign(bucket, { bytes: 90, value: 2 });
    await manager.sitePublished("deasb");
    assert.deepEqual([drawn.at(-1), bucket.asked], [2, 2]);

    Object.assign(bucket, { bytes: 80, value: null });
    await manager.sitePublished("deasb");
    assert.deepEqual([drawn.at(-1), bucket.asked], [2, 3]);
    assert.equal(get(siteSweepView)?.status, "shown");

    // Another way to draw the one file, chosen while it will not come: what the tray says is what is drawn.
    siteMode.set({ site: "deasb", quantity: "velocity", elevation: 0.5 });
    assert.deepEqual([drawn.at(-1), as, get(siteSweepView)?.status], [2, "velocity", "shown"], "while it is asked for");
    await settle();
    assert.deepEqual([drawn.at(-1), as, get(siteSweepView)?.status], [2, "velocity", "shown"]);
    assert.ok(!drawn.slice(drawn.indexOf(1)).includes(null), "never nothing between");
  } finally {
    siteMode.set(null);
    globalThis.fetch = original;
  }
});
