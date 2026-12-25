import assert from "node:assert/strict";
import test from "node:test";
import { loadOpenedCutaway, PanelReplacement, PanelVelocity } from "../../src/lib/cellCutaway.ts";
import type { CellVolume } from "../../src/api/index.ts";

/** A panel's volume replaced at its path: drawn with its wind if the storm is coloured by it by then. */

const size = { code: "q", nx: 4, ny: 4, nz: 2 };
const at = "2026-10-09T18:00:00Z";

/** An object as the bucket has it: the magic, version 1, the header's length and the header, then the bytes. */
function object(magic: string, header: object, body: Uint8Array): Response {
  const text = new TextEncoder().encode(JSON.stringify({ ...size, ...header }));
  const out = new Uint8Array(12 + text.length + body.length);
  out.set(new TextEncoder().encode(magic));
  new DataView(out.buffer).setUint32(4, 1, true);
  new DataView(out.buffer).setUint32(8, text.length, true);
  out.set(text, 12);
  out.set(body, 12 + text.length);
  return new Response(out);
}
const volumeFile = () => object("MCVX", {
  reference_time: at, lon: 7, lat: 50, step_m: [1000, 1000, 500], origin_m: [-2000, -2000, 0], dbz_floor: 0, dbz_scale: 2, sites: ["f"], coverage: 1,
}, new Uint8Array(64).fill(100));
const windFile = () => object("MCVV", {
  encoding: "vrad-u8", floor_dbz: 10, site: "f", site_lon: 7, site_lat: 50, site_height_m: 1, nyquist_m_s: 32, dealiased: true, tilts: 1,
  scanned_at: at, oldest_scan_at: at,
}, new Uint8Array(32).fill(130));

test("the wind chosen while the new volume is on its way comes with it", async () => {
  const listed = (version: string) => ({ path: "b/volumes/20260922T011500/z.mcvx", version, velocity_site: "f", coverage: 1, tier: 2 }) as CellVolume;
  let come = () => {};
  let until: Promise<void> | undefined;
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (!String(input).endsWith("x")) return windFile();
    await until;
    return volumeFile();
  }) as typeof fetch;
  try {
    const shown = await loadOpenedCutaway(listed("a"));
    let wind = false;
    const winds: boolean[] = [];
    const velocities = new PanelVelocity(() => undefined);
    const replacement = new PanelReplacement(async (loaded, abort) => {
      velocities.forget();
      velocities.want(listed("b"), loaded, abort.signal);
      await new Promise((resolve) => { queueMicrotask(() => queueMicrotask(() => resolve(null))); });
      winds.push(velocities.known !== undefined);
    }, assert.fail);
    until = new Promise((resolve) => { come = resolve; });
    const drawn = replacement.follow(shown, listed("b"), () => wind);
    wind = true;
    come();
    await drawn;
    assert.deepEqual(winds, [true], "never grey between");
    velocities.forget();
  } finally {
    globalThis.fetch = original;
  }
});
