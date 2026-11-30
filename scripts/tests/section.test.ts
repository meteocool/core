import assert from "node:assert/strict";
import test from "node:test";
import {
  SECTION_PAST_S, axisTicks, decodeSection, lengthKm, momentFor, paintSection, sectionKept, sectionQuery, sweepAges,
  tickSpacingKm, windowHasSections,
} from "../../src/lib/section.ts";
import type { SectionHeader } from "../../src/lib/section.ts";
import type { Rgba } from "../../src/colormaps.ts";

/** A section object as the server writes it, already unwrapped: magic, version, header, cells. */
function encode(header: Partial<SectionHeader>, cells: number[]): ArrayBuffer {
  const full: SectionHeader = {
    from: [11, 48],
    to: [12, 48],
    at: "2026-11-05T14:35:00+00:00",
    length_m: 74_000,
    n: 2,
    nz: 2,
    step_m: [250, 250],
    dbz_floor: -32,
    dbz_scale: 2,
    sites: ["deisn"],
    coverage: 0.5,
    scanned_at: "2026-11-05T14:33:00+00:00",
    oldest_scan_at: "2026-11-05T14:25:00+00:00",
    ...header,
  };
  const json = new TextEncoder().encode(JSON.stringify(full));
  const out = new Uint8Array(12 + json.length + cells.length);
  const view = new DataView(out.buffer);
  out.set([0x4d, 0x43, 0x58, 0x53], 0); // "MCXS"
  view.setUint32(4, 1, true);
  view.setUint32(8, json.length, true);
  out.set(json, 12);
  out.set(cells, 12 + json.length);
  return out.buffer;
}

// Two columns, two levels: [dbz, confidence] per cell, ground level first.
const CELLS = [
  144, 255, 0, 0, // ground: 40 dBZ seen; nothing reached
  100, 128, 144, 0, // up: 18 dBZ half seen; a byte left in an unseen cell
];

test("a section unpacks to its header and cells", () => {
  const section = decodeSection(encode({}, CELLS));
  assert.equal(section.header.n, 2);
  assert.equal(section.header.nz, 2);
  assert.deepEqual([...section.cells], CELLS);
});

test("anything that is not a section is refused", () => {
  assert.throws(() => decodeSection(new ArrayBuffer(4)), /not a section/);
  assert.throws(() => decodeSection(encode({ n: 3 }, CELLS)), /bytes/);
  const wrong = new Uint8Array(encode({}, CELLS));
  wrong[0] = 0x58;
  assert.throws(() => decodeSection(wrong.buffer), /not a section/);
});

test("the pixels are the palette's colours, faded by confidence, top level first", () => {
  const table: Rgba[] = Array.from({ length: 256 }, (_, i) => [i, 0, 0, 200]);
  const pixels = paintSection(decodeSection(encode({}, CELLS)), table, "dark");
  // Row 0 is the top level: 18 dBZ half seen, then the unseen cell.
  assert.deepEqual([...pixels.slice(0, 4)], [100, 0, 0, 100]);
  // Row 1 is the ground: 40 dBZ fully seen.
  assert.deepEqual([...pixels.slice(8, 12)], [144, 0, 0, 200]);
});

test("a cell no beam reached is hatched, never drawn as what its byte says", () => {
  const table: Rgba[] = Array.from({ length: 256 }, () => [9, 9, 9, 255]);
  const pixels = paintSection(decodeSection(encode({}, CELLS)), table, "dark");
  // The top-right cell is unseen and carries a reflectivity byte: its pixel
  // is the hatch's or nothing, never the palette's.
  const topRight = [...pixels.slice(4, 8)];
  assert.ok(topRight[0] !== 9);
  const bottomRight = [...pixels.slice(12, 16)];
  assert.ok(bottomRight[0] !== 9);
  // Across a hatched area some cells carry ink and some none.
  const wide = paintSection(decodeSection(encode({ n: 4, nz: 1 }, [1, 0, 1, 0, 1, 0, 1, 0])), table, "light");
  const alphas = [wide[3], wide[7], wide[11], wide[15]];
  assert.ok(alphas.some((alpha) => alpha > 0));
  assert.ok(alphas.some((alpha) => alpha === 0));
});

test("the query names both ends and the moment", () => {
  assert.equal(
    sectionQuery([11.5812345, 48.14], [11.08, 49.45], new Date("2026-11-05T14:35:00Z")),
    "from=11.58123%2C48.14000&to=11.08000%2C49.45000&at=2026-11-05T14%3A35%3A00.000Z",
  );
});

test("a forecast step asks for the newest observation and says so", () => {
  const observed = momentFor(1_762_353_000, 1_762_353_600);
  assert.deepEqual(observed, { at: new Date(1_762_353_000 * 1000), observed: true });
  const forecast = momentFor(1_762_354_200, 1_762_353_600);
  assert.deepEqual(forecast, { at: new Date(1_762_353_600 * 1000), observed: false });
  assert.equal(momentFor(0, 1), null);
});

test("the axes tick at round kilometres", () => {
  assert.deepEqual(axisTicks(30_000, 10), [{ km: 0, at: 0 }, { km: 10, at: 1 / 3 }, { km: 20, at: 2 / 3 }, { km: 30, at: 1 }]);
  assert.deepEqual(axisTicks(0, 10), []);
  assert.equal(tickSpacingKm(40_000), 10);
  assert.equal(tickSpacingKm(120_000), 20);
  assert.equal(tickSpacingKm(300_000), 50);
  assert.equal(tickSpacingKm(400_000), 100);
});

test("the caption's numbers come off the header", () => {
  const { header } = decodeSection(encode({}, CELLS));
  assert.equal(lengthKm(header), 74);
  assert.deepEqual(sweepAges(header), { newest: 2, oldest: 10 });
  assert.equal(sweepAges({ ...header, scanned_at: null }), null);
});

test("a past step is asked for while its sweeps are kept, and not after", () => {
  const now = Date.parse("2026-11-19T12:00:00Z");
  assert.equal(sectionKept(new Date(now - 20 * 3_600_000), now), true);
  assert.equal(sectionKept(new Date(now - SECTION_PAST_S * 1000), now), true);
  assert.equal(sectionKept(new Date(now - SECTION_PAST_S * 1000 - 300_000), now), false);
});

test("a past window is offered a cross-section only if it reaches into the kept day", () => {
  const now = Date.parse("2026-11-19T12:00:00Z");
  const hours = (h: number) => now / 1000 - h * 3600;
  assert.equal(windowHasSections(null, now), true);
  // Ending three hours ago: its every step is kept.
  assert.equal(windowHasSections({ start: hours(6), end: hours(3) }, now), true);
  // Ending a little inside the day: its later steps are.
  assert.equal(windowHasSections({ start: hours(30), end: hours(23) }, now), true);
  // Two days ago: none of it.
  assert.equal(windowHasSections({ start: hours(51), end: hours(48) }, now), false);
});
