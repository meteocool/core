import assert from "node:assert/strict";
import test from "node:test";
import {
  SECTION_MAX_M, SECTION_PAST_S, STORM_HALF_M, axisTicks, decodeSection, distanceM, endLabel, lengthKm, lineThrough, openingStep,
  paintSection, reachRing, reachTowards, sectionFits, sectionKept, sectionQuery, sectionSteps, tickSpacingKm, windowHasSections,
  withinReach,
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

test("the panel's steps are the observed ones: two hours live, a window's own as far as sweeps are kept", () => {
  const now = Date.parse("2026-11-19T12:02:00Z");
  const newest = Date.parse("2026-11-19T12:00:00Z") / 1000;
  const live = sectionSteps(null, newest, now);
  assert.equal(live.length, 25);
  assert.deepEqual([live[0], live.at(-1)], [newest - 7200, newest]);
  assert.deepEqual(sectionSteps(null, 0, now), []);

  const hour = 3600;
  assert.equal(sectionSteps({ start: newest - 3 * hour, end: newest - 2 * hour }, newest, now).length, 13);
  const across = sectionSteps({ start: newest - 25 * hour, end: newest - 23 * hour }, newest, now);
  assert.deepEqual([across[0], across.at(-1)], [newest - 24 * hour + 300, newest - 23 * hour]);
  assert.deepEqual(sectionSteps({ start: newest - 50 * hour, end: newest - 48 * hour }, newest, now), []);
});

test("a section opens at the map's step, and never in the forecast", () => {
  const steps = [300, 600, 900];
  assert.equal(openingStep(steps, 600), 600);
  assert.equal(openingStep(steps, 1500), 900);
  assert.equal(openingStep(steps, 100), 300);
  assert.equal(openingStep(steps, 0), 900);
  assert.equal(openingStep([], 600), 0);
});

test("the axes tick at round kilometres", () => {
  assert.deepEqual(axisTicks(30_000, 10), [{ km: 0, at: 0 }, { km: 10, at: 1 / 3 }, { km: 20, at: 2 / 3 }, { km: 30, at: 1 }]);
  assert.deepEqual(axisTicks(0, 10), []);
  assert.equal(tickSpacingKm(40_000), 10);
  assert.equal(tickSpacingKm(120_000), 20);
  assert.equal(tickSpacingKm(300_000), 50);
  assert.equal(tickSpacingKm(400_000), 100);
});

test("the line's length comes off the header", () => {
  const { header } = decodeSection(encode({}, CELLS));
  assert.equal(lengthKm(header), 74);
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

const MUNICH: [number, number] = [11.58, 48.14];
const HAMBURG: [number, number] = [9.99, 53.55];
const GEODESICS: [[number, number], [number, number], number][] = [
  [[11.58, 48.14], [11.08, 49.45], 150239],
  [[11.58, 48.14], [16.5, 48.14], 366100],
  [[11.58, 48.14], [11.58, 51.7], 395970],
  [[25, 69], [33, 67.5], 370471],
  [[-80, 26], [-77, 28.5], 406178],
];

test("a distance is the ellipsoid's, not the sphere's", () => {
  // Against PROJ's geodesic on WGS84.
  for (const [a, b, metres] of GEODESICS) {
    assert.ok(Math.abs(distanceM(a, b) - metres) < 20, `${a} to ${b}: ${distanceM(a, b)} against ${metres}`);
  }
  assert.equal(distanceM(MUNICH, MUNICH), 0);
});

test("a line ends where it is asked to within reach, and at the limit on the way there past it", () => {
  assert.deepEqual(reachTowards(MUNICH, [11.08, 49.45]), [11.08, 49.45]);
  assert.equal(withinReach(MUNICH, HAMBURG), false);
  const held = reachTowards(MUNICH, HAMBURG);
  const length = distanceM(MUNICH, held);
  assert.ok(length <= SECTION_MAX_M && length > SECTION_MAX_M - 200, `${length}`);
  // On the straight line the map draws from the one to the other.
  const y = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  const along = (held[0] - MUNICH[0]) / (HAMBURG[0] - MUNICH[0]);
  assert.ok(Math.abs((y(held[1]) - y(MUNICH[1])) / (y(HAMBURG[1]) - y(MUNICH[1])) - along) < 1e-9);
  // Still within it once the query has rounded the ends.
  const [from, to] = [MUNICH, held].map(([lon, lat]) => [Number(lon.toFixed(5)), Number(lat.toFixed(5))] as [number, number]);
  assert.ok(distanceM(from, to) < SECTION_MAX_M);
});

test("the ring is the limit all the way round, and closed", () => {
  for (const centre of [MUNICH, [25, 69] as [number, number], [-80, 26] as [number, number]]) {
    const ring = reachRing(centre);
    assert.deepEqual(ring[0], ring.at(-1));
    for (const point of ring) {
      const length = distanceM(centre, point);
      assert.ok(length <= SECTION_MAX_M && length > SECTION_MAX_M - 200, `${centre} to ${point}: ${length}`);
    }
  }
});

test("a line too short or too long has no section", () => {
  assert.equal(sectionFits(MUNICH, [11.581, 48.14]), false);
  assert.equal(sectionFits(MUNICH, [11.6, 48.14]), true);
  assert.equal(sectionFits(MUNICH, HAMBURG), false);
  assert.equal(sectionFits(MUNICH, reachTowards(MUNICH, HAMBURG)), true);
});

test("an end is named by its place and letter, or by the letter alone", () => {
  assert.equal(endLabel("Kassel", "A"), "Kassel (A)");
  assert.equal(endLabel(null, "B"), "B");
});

test("a line through a storm has the storm at its middle, A behind it and B ahead", () => {
  const storm: [number, number] = [11, 48];
  const { from, to } = lineThrough(storm, 0);
  assert.ok(from[1] < storm[1] && to[1] > storm[1], "a storm going north has A to its south");
  assert.ok(Math.abs(from[0] - storm[0]) < 1e-9 && Math.abs(to[0] - storm[0]) < 1e-9);
  for (const heading of [0, 45, 135, 250]) {
    const line = lineThrough(storm, heading);
    for (const end of [line.from, line.to]) {
      assert.ok(Math.abs(distanceM(storm, end) - STORM_HALF_M) < 0.01 * STORM_HALF_M, `${heading}°`);
    }
    assert.ok(sectionFits(line.from, line.to));
  }
});

test("a storm whose heading is not known is cut from west to east", () => {
  const { from, to } = lineThrough([11, 48], null);
  assert.ok(from[0] < 11 && to[0] > 11);
  assert.ok(Math.abs(from[1] - 48) < 1e-9 && Math.abs(to[1] - 48) < 1e-9);
});
