import assert from "node:assert/strict";
import test from "node:test";
import { get } from "svelte/store";
import { addMessages, format, init } from "svelte-i18n";
import {
  activity, addressOf, arcPath, beyondRadar, capitalise, clockAngle, dayGrade, dayHeat, dayWords, fitView, frameView,
  DBZ_STEPS, dbzStep, GRADE_PIPS, HEX_NUMBERS, hexBins, hexRadius, hexRgb,
  hourProfile, hourShift, logRange, logShare, monthGrids, peakHour, placeWords, positionWords, projectCells,
  radarFade, rampColour, REACH_FULL_KM, REACH_GONE_KM, readAddress, reflectivityField,
  rotateHours, secondsOfDay, sectorPath, shownDay, stepDay, stormLanes, strikeStep, strongestDays, totals,
  type ArchiveDaySummary,
} from "../../src/lib/archiveDays.ts";
import { OUTLINES, project } from "../../src/lib/archiveOutlines.ts";
import { formatLocale } from "../../src/locale/choose.ts";
import { readerClock } from "../../src/components/archive/clock.ts";
import de from "../../src/locale/archive/archive-text-de.json";

/**
 * The archive page's rules: which day it opens on, how a day is graded, the
 * calendar's months and keys, the hours in the reader's time, the storm
 * clock's geometry and where the map looks.
 */

const hours = (peak: number, n: number) => Array.from({ length: 24 }, (_unused, hour) => (hour === peak ? n : 0));

function day(date: string, fields: Partial<ArchiveDaySummary> = {}): ArchiveDaySummary {
  return {
    date, final: true, partial: false, strikes: 0, hours: hours(0, 0), storms: 0, thunderstorms: 0, strong: 0, severe: 0,
    peak: null, place: null, ...fields,
  };
}

/** Europe's last days of November 2026, as the archive summarised them. */
const NOVEMBER = [
  day("2026-11-23", { strikes: 9723, partial: true }),
  day("2026-11-24", { strikes: 854, thunderstorms: 1 }),
  day("2026-11-25", { strikes: 13497, thunderstorms: 160, strong: 28, severe: 4 }),
  day("2026-11-26", { strikes: 22223, thunderstorms: 70, strong: 7 }),
  day("2026-11-27", { strikes: 51659, thunderstorms: 1 }),
  day("2026-11-28", { strikes: 18786, thunderstorms: 2 }),
];

test("the page opens on the day its address names, kept or not", () => {
  assert.equal(shownDay(NOVEMBER, "2026-11-24"), "2026-11-24");
  assert.equal(shownDay(NOVEMBER, "2026-10-01"), "2026-10-01");
});

test("without a day in the address, the page opens on the most active of the last fourteen", () => {
  assert.equal(shownDay(NOVEMBER, null), "2026-11-25");
  // A malformed day in the address counts as none.
  assert.equal(shownDay(NOVEMBER, "2026-02-30"), "2026-11-25");
});

test("thunderstorms count for more than lightning out at sea", () => {
  assert.ok(activity(NOVEMBER[2]) > activity(NOVEMBER[4]));
  assert.ok(activity(NOVEMBER[3]) > activity(NOVEMBER[4]));
});

test("a stormy day older than fourteen days is not the one the page opens on", () => {
  const days = [day("2026-11-01", { thunderstorms: 500 }), day("2026-11-20", { strikes: 10 }), day("2026-11-21", { strikes: 20 })];
  assert.equal(shownDay(days, null), "2026-11-21");
});

test("an empty archive has no day to open on", () => {
  assert.equal(shownDay([], null), null);
});

test("the strongest days are the most active, and a day of nothing is never one", () => {
  assert.deepEqual(strongestDays(NOVEMBER, 3).map((d) => d.date), ["2026-11-25", "2026-11-26", "2026-11-27"]);
  assert.deepEqual(strongestDays([day("2026-11-30")], 6), []);
});

test("among a region's strongest days, lightning counts only where radar sees it", () => {
  // 11-30: lightning off Rhodes, no thunderstorm; 11-29: less of it, off the west of Ireland.
  const rhodes = day("2026-11-30", { strikes: 10785, peak: { at: 0, lon: 27.625, lat: 36.125 } });
  const ireland = day("2026-11-29", { strikes: 12441, thunderstorms: 1, peak: { at: 0, lon: -9.4883, lat: 53.5798 } });
  assert.deepEqual(strongestDays([rhodes, ireland], 6, "eu").map((d) => d.date), ["2026-11-29"]);
  assert.deepEqual(strongestDays([rhodes, ireland], 6).map((d) => d.date), ["2026-11-29", "2026-11-30"]);
});

test("a day is graded by its strongest thunderstorm, with a pip for each step", () => {
  assert.equal(dayGrade(NOVEMBER[2]), "severe");
  assert.equal(dayGrade(NOVEMBER[3]), "strong");
  assert.equal(dayGrade(NOVEMBER[1]), "thunder");
  assert.equal(dayGrade(NOVEMBER[0]), "lightning");
  assert.equal(dayGrade(day("2026-11-30")), "quiet");
  assert.deepEqual([GRADE_PIPS.thunder, GRADE_PIPS.strong, GRADE_PIPS.severe], [1, 2, 3]);
});

test("strikes are graded in decades", () => {
  assert.deepEqual([0, 1, 99, 100, 999, 1000, 41_200, 100_000, 3_000_000].map(strikeStep), [0, 1, 1, 2, 2, 3, 4, 5, 5]);
});

test("the log scale runs from nothing to its top, and no further", () => {
  assert.equal(logShare(0, 100), 0);
  assert.equal(logShare(100, 100), 1);
  assert.equal(logShare(1000, 100), 1);
  assert.equal(logShare(5, 0), 0);
  assert.ok(logShare(10, 100) > 0.4 && logShare(10, 100) < 0.6);
  // Every day on one scale: a quiet day glows less than a stormy one.
  assert.ok(dayHeat(301) < dayHeat(51_659));
});

test("days compared with each other spread over the whole scale", () => {
  assert.equal(logRange(100, 100, 10_000), 0);
  assert.equal(logRange(10_000, 100, 10_000), 1);
  assert.ok(Math.abs(logRange(1000, 100, 10_000) - 0.5) < 0.01);
  assert.equal(logRange(0, 100, 10_000), 0);
  assert.equal(logRange(5, 5, 5), 1);
});

test("the glow runs red to pale yellow, hottest densest", () => {
  assert.equal(rampColour(0), "#e51e1d");
  assert.equal(rampColour(1), "#ffffcc");
  assert.equal(rampColour(2), "#ffffcc");
  assert.equal(rampColour(Number.NaN), "#e51e1d");
});

test("the calendar shows every month kept, newest first, in whole weeks from the week's first day", () => {
  const months = monthGrids(["2026-11-23", "2026-11-30", "2026-12-04"], 1);
  assert.deepEqual(months.map((m) => m.key), ["2026-12", "2026-11"]);
  const [december, november] = months;
  // 1 December 2026 is a Tuesday: one blank Monday before it.
  assert.deepEqual(december.cells.slice(0, 2), [null, "2026-12-01"]);
  // 1 November 2026 is a Sunday: six blanks on a Monday week, none on a Sunday one.
  assert.equal(november.cells.indexOf("2026-11-01"), 6);
  assert.equal(monthGrids(["2026-11-25"], 0)[0].cells[0], "2026-11-01");
  for (const month of months) assert.equal(month.cells.length % 7, 0);
  assert.equal(november.cells.filter(Boolean).length, 30);
});

test("the calendar's keys move to the nearest kept day that way", () => {
  const kept = ["2026-11-23", "2026-11-24", "2026-11-26", "2026-12-01", "2026-12-03"];
  assert.equal(stepDay(kept, "2026-11-24", "ArrowRight"), "2026-11-26");
  assert.equal(stepDay(kept, "2026-11-26", "ArrowLeft"), "2026-11-24");
  assert.equal(stepDay(kept, "2026-11-24", "ArrowDown"), "2026-12-01");
  assert.equal(stepDay(kept, "2026-12-03", "ArrowRight"), null);
  assert.equal(stepDay(kept, "2026-11-23", "ArrowUp"), null);
  assert.equal(stepDay(kept, "2026-11-26", "Home"), "2026-11-23");
  assert.equal(stepDay(kept, "2026-12-01", "End"), "2026-12-03");
  assert.equal(stepDay(kept, "2026-11-26", "Enter"), null);
});

test("Page Up and Page Down move a month, to its nearest kept day", () => {
  const kept = ["2026-10-30", "2026-11-03", "2026-11-26", "2026-12-01"];
  assert.equal(stepDay(kept, "2026-11-26", "PageDown"), "2026-12-01");
  assert.equal(stepDay(kept, "2026-11-26", "PageUp"), "2026-10-30");
  assert.equal(stepDay(kept, "2026-10-30", "PageDown"), "2026-11-26");
  assert.equal(stepDay(kept, "2026-12-01", "PageDown"), null);
});

test("the period's totals add every day up, and name the stormiest", () => {
  const sums = totals(NOVEMBER);
  assert.equal(sums.days, 6);
  assert.equal(sums.strikes, 9723 + 854 + 13497 + 22223 + 51659 + 18786);
  assert.equal(sums.thunderstorms, 234);
  assert.equal(sums.stormiest, "2026-11-25");
  assert.deepEqual([sums.first, sums.last], ["2026-11-23", "2026-11-28"]);
  assert.equal(totals([]).stormiest, null);
});

test("hours move to the reader's clock, whole hours only", () => {
  assert.equal(hourShift(60), 1);
  assert.equal(hourShift(-300), -5);
  assert.equal(hourShift(330), null);
  // 23:00 UTC is midnight in Berlin's winter, 18:00 in New York's.
  assert.equal(rotateHours(hours(23, 5), 1)[0], 5);
  assert.equal(rotateHours(hours(23, 5), -5)[18], 5);
});

test("the hours of every day add up on the reader's clock, each day by its own offset", () => {
  const days = [{ date: "2026-07-01", hours: hours(14, 10) }, { date: "2026-12-01", hours: hours(14, 4) }];
  // Summer time in July, standard time in December.
  const berlin = (date: string) => (date.slice(5, 7) === "07" ? 120 : 60);
  const profile = hourProfile(days, berlin);
  assert.equal(profile.utc, false);
  assert.equal(profile.hours[16], 10);
  assert.equal(profile.hours[15], 4);
  // Half an hour off: the profile stays in UTC, and says so.
  const india = hourProfile(days, () => 330);
  assert.equal(india.utc, true);
  assert.equal(india.hours[14], 14);
});

test("the busiest hour is the one with most strikes, none on a day without", () => {
  assert.equal(peakHour(hours(19, 1924)), 19);
  assert.equal(peakHour(hours(0, 0)), null);
});

test("the clock has midnight at the top and runs clockwise", () => {
  assert.equal(clockAngle(0), 0);
  assert.equal(clockAngle(6 * 3600), 90);
  assert.equal(clockAngle(18 * 3600), 270);
  // 23:30 UTC is 00:30 in Berlin's winter.
  assert.equal(secondsOfDay(Date.UTC(2026, 10, 25, 23, 30) / 1000, 60), 30 * 60);
  assert.match(arcPath(100, 100, 50, 0, 90), /^M100 50A50 50 0 0 1 150 100$/);
  assert.match(sectorPath(100, 100, 10, 50, 0, 90), /^M100 50A50 50 0 0 1 150 100L110 100A10 10 0 0 0 100 90Z$/);
});

test("storms alive at once get rings of their own; one after another share one", () => {
  const storms = [
    { born_at: 100, last_seen: 200 },
    { born_at: 150, last_seen: 250 },
    { born_at: 300, last_seen: 400 },
    { born_at: 120, last_seen: 320 },
  ];
  assert.deepEqual(stormLanes(storms), [0, 1, 0, 2]);
});

test("a view takes the map's shape and stays inside the frame where it fits", () => {
  const frame = { width: 1000, height: 1000 };
  assert.deepEqual(fitView({ x: 400, y: 400, w: 100, h: 100 }, 2, frame), { x: 350, y: 400, w: 200, h: 100 });
  assert.deepEqual(fitView({ x: 0, y: 0, w: 100, h: 100 }, 2, frame), { x: 0, y: 0, w: 200, h: 100 });
  assert.deepEqual(fitView({ x: 950, y: 950, w: 100, h: 100 }, 1, frame), { x: 900, y: 900, w: 100, h: 100 });
  // The whole frame in a wider shape: as wide as the frame, cut top and bottom.
  assert.deepEqual(fitView({ x: 0, y: 0, w: 1000, h: 1000 }, 1.25, frame), { x: 0, y: 100, w: 1000, h: 800 });
});

test("a day whose lightning was in one part of Europe is framed close on it", () => {
  const cells: [number, number, number][] = [];
  for (let lon = 4; lon < 7; lon += 0.25) for (let lat = 43; lat < 44.5; lat += 0.25) cells.push([lon, lat, 50]);
  cells.push([25, 60, 2]);
  const view = frameView("eu", projectCells("eu", cells), [], 1.25);
  const [x, y] = project("eu", 5.5, 43.7);
  assert.ok(view.w < OUTLINES.eu.width * 0.5, "closer than half of Europe");
  assert.ok(x > view.x && x < view.x + view.w && y > view.y && y < view.y + view.h, "Provence in view");
  assert.ok(Math.abs(view.w / view.h - 1.25) < 1e-9);
});

test("a day's strikes are gathered into hexagons that read on the cells' own scale", () => {
  // A field of 40 strikes in every cell, over the south of France.
  const cells: [number, number, number][] = [];
  for (let lon = 0; lon < 6; lon += 0.25) for (let lat = 42; lat < 46; lat += 0.25) cells.push([lon, lat, 40]);
  const cell = project("eu", 0.25, 0)[0] - project("eu", 0, 0)[0];
  for (const radius of [cell * 0.9, cell * 3.7]) {
    const hexes = hexBins("eu", cells, radius);
    assert.ok(hexes.length > 0 && hexes.length % HEX_NUMBERS === 0);
    // A hexagon well inside the field holds what a cell there does, whatever its size.
    const [cx, cy] = project("eu", 3, 44);
    let nearest = 0;
    for (let i = HEX_NUMBERS; i < hexes.length; i += HEX_NUMBERS) {
      if (Math.hypot(hexes[i] - cx, hexes[i + 1] - cy) < Math.hypot(hexes[nearest] - cx, hexes[nearest + 1] - cy)) nearest = i;
    }
    assert.ok(Math.abs(hexes[nearest + 2] - 40) < 40 * 0.25, `about 40 a cell, got ${hexes[nearest + 2]}`);
    // The hexagons sit on one honeycomb: a row every 1.5 radii, each row's hexagons √3 radii apart.
    for (let i = 0; i < hexes.length; i += HEX_NUMBERS) {
      // Within radar's reach, so drawn whole.
      assert.equal(hexes[i + 3], 1);
      const row = hexes[i + 1] / (radius * 1.5);
      assert.ok(Math.abs(row - Math.round(row)) < 1e-6);
      const column = hexes[i] / (radius * Math.sqrt(3)) - Math.round(row) / 2;
      assert.ok(Math.abs(column - Math.round(column)) < 1e-6);
    }
  }
  // Fewer, larger hexagons hold the same strikes; cells with none add no hexagon.
  assert.ok(hexBins("eu", cells, cell * 3.7).length < hexBins("eu", cells, cell * 0.9).length);
  assert.equal(hexBins("eu", [[5, 45, 0]], cell).length, 0);
  assert.equal(hexBins("eu", cells, 0).length, 0);
});

test("lightning fades out from 200 km beyond radar's reach, and is gone at 400 km", () => {
  assert.equal(REACH_FULL_KM, 200);
  assert.equal(REACH_GONE_KM, 400);
  // Within the reach, and a little beyond it.
  assert.equal(beyondRadar("eu", 11.5, 48.1), 0);
  assert.equal(radarFade("eu", 11.5, 48.1), 1);
  assert.equal(beyondRadar("na", -98, 38), 0);
  const naples = beyondRadar("eu", 14.3, 40.8);
  assert.ok(naples > 50 && naples < 200, `Naples, ${naples} km`);
  assert.equal(radarFade("eu", 14.3, 40.8), 1);
  // Fading: the Ionian Sea, some 300 km out.
  const ionian = beyondRadar("eu", 19, 38);
  assert.ok(ionian > 250 && ionian < 370, `the Ionian Sea, ${ionian} km`);
  assert.ok(radarFade("eu", 19, 38) > 0.1 && radarFade("eu", 19, 38) < 0.8);
  // Gone: Crete, the middle of the Atlantic, Bermuda; and a place past the region's edge reads as its edge.
  assert.equal(radarFade("eu", 25, 35), 0);
  assert.equal(radarFade("eu", -25, 45), 0);
  assert.equal(radarFade("na", -64.7, 32.3), 0);
  assert.equal(radarFade("eu", -60, 45), 0);
  // Ever less the further out, with no step: due south from the Alps over the Mediterranean to Africa.
  let before = 1;
  for (let lat = 46; lat >= 30; lat -= 0.1) {
    const fade = radarFade("eu", 12, lat);
    assert.ok(fade <= before + 1e-9 && before - fade < 0.12, `at ${lat}: ${before} to ${fade}`);
    before = fade;
  }
  assert.equal(before, 0);
});

test("lightning the map does not draw adds no hexagon and does not pull the view", () => {
  const cell = project("eu", 0.25, 0)[0] - project("eu", 0, 0)[0];
  // Off Crete: gone. In the Ionian Sea: there, but faint.
  assert.equal(hexBins("eu", [[25, 35, 500]], cell).length, 0);
  const faint = hexBins("eu", [[19, 38, 500]], cell);
  assert.ok(faint.length > 0);
  for (let i = 0; i < faint.length; i += HEX_NUMBERS) assert.ok(faint[i + 3] > 0 && faint[i + 3] < 1);
  // A storm over Provence and far more lightning off Crete: the map frames Provence.
  const cells: [number, number, number][] = [];
  for (let lon = 4; lon < 7; lon += 0.25) for (let lat = 43; lat < 44.5; lat += 0.25) cells.push([lon, lat, 50]);
  for (let lon = 23; lon < 27; lon += 0.25) for (let lat = 33.5; lat < 35.5; lat += 0.25) cells.push([lon, lat, 400]);
  const view = frameView("eu", projectCells("eu", cells), [], 1.25);
  const [x, y] = project("eu", 5.5, 43.7);
  assert.ok(view.w < OUTLINES.eu.width * 0.5, "closer than half of Europe");
  assert.ok(x > view.x && x < view.x + view.w && y > view.y && y < view.y + view.h, "Provence in view");
  assert.equal(projectCells("eu", [[25, 35, 500]]).length, 0);
});

test("the map's hexagons are one size on screen, and never finer than the cells", () => {
  const cell = project("eu", 0.25, 0)[0] - project("eu", 0, 0)[0];
  assert.equal(hexRadius("eu", 15, 6.5), 97.5);
  assert.equal(hexRadius("eu", 0.1, 6.5), cell * 0.6);
});

test("the map's lightning has no hue: grey to white, paler the more strikes", () => {
  let before = 0;
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const [r, g, b] = hexRgb(t);
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 40, `near grey at ${t}`);
    assert.ok(r + g + b > before, `paler at ${t}`);
    before = r + g + b;
  }
  assert.deepEqual(hexRgb(1), [0xff, 0xff, 0xff]);
});

/** A day's radar as the archive sends it: `rows` of dBZ, the southernmost first, 0 for no echo. */
function echoes(west: number, south: number, rows: number[][]) {
  const bytes = rows.flat().map((dbz) => (dbz ? (dbz + 32.5) * 2 : 0));
  return {
    west, south, columns: rows[0].length, rows: rows.length, encoding: "rvp6-u8" as const, values: btoa(String.fromCharCode(...bytes)),
  };
}

test("reflectivity is coloured in steps of 5 dBZ, and nothing under the first", () => {
  assert.equal(dbzStep(14.5), -1);
  assert.equal(dbzStep(NaN), -1);
  assert.equal(dbzStep(15), 0);
  assert.equal(dbzStep(19.9), 0);
  assert.equal(dbzStep(47), 6);
  assert.equal(dbzStep(75), DBZ_STEPS.length - 1);
  DBZ_STEPS.forEach(([from], step) => assert.equal(from, 15 + 5 * step));
});

test("a day's radar is a smooth field in the frame, each cell's echo at its middle", () => {
  // Two cells of 50 dBZ beside one of 30, in Provence.
  const field = reflectivityField("eu", echoes(5, 43.5, [[50, 50, 30]]), 0.25, 4)!;
  const at = (lon: number, lat: number) => {
    const [x, y] = project("eu", lon, lat);
    const i = Math.floor(((x - field.x) / field.w) * field.width);
    const j = Math.floor(((y - field.y) / field.h) * field.height);
    return field.values[j * field.width + i];
  };
  // The field reaches a cell beyond the echoes' middles each way, and no further.
  const [west, north] = project("eu", 4.875, 43.875);
  const [east, south] = project("eu", 5.875, 43.375);
  for (const [found, wanted] of [[field.x, west], [field.y, north], [field.x + field.w, east], [field.y + field.h, south]]) {
    assert.ok(Math.abs(found - wanted) < 1e-6);
  }
  assert.equal(field.width, 16);
  assert.ok(Math.abs(at(5.125, 43.625) - 50) < 4, "a cell's middle reads its own echo");
  assert.ok(Math.abs(at(5.25, 43.625) - 50) < 4, "and so does the ground between two alike");
  const between = at(5.5, 43.625);
  assert.ok(between > 34 && between < 46, `between 50 and 30, got ${between}`);
  // An echo fades out within a cell of its edge: nothing is drawn at the field's rim.
  assert.equal(dbzStep(at(4.89, 43.625)), -1);
  assert.equal(dbzStep(at(5.125, 43.86)), -1);
});

test("a day with no radar, none to draw, or radar this page cannot read has no field", () => {
  assert.equal(reflectivityField("eu", null), null);
  assert.equal(reflectivityField("eu", undefined), null);
  assert.equal(reflectivityField("eu", echoes(5, 43.5, [[0, 0]])), null);
  assert.equal(reflectivityField("eu", { west: 5, south: 43.5, columns: 0, rows: 0, encoding: "rvp6-u8", values: "" }), null);
  // Fewer bytes than cells, bytes that are not base64, and an encoding of another kind.
  assert.equal(reflectivityField("eu", { ...echoes(5, 43.5, [[50]]), columns: 3 }), null);
  assert.equal(reflectivityField("eu", { ...echoes(5, 43.5, [[50]]), values: "%%%" }), null);
  assert.equal(reflectivityField("eu", { ...echoes(5, 43.5, [[50]]), encoding: "height-250m-u8" as never }), null);
});

test("a field over the whole region is made coarser rather than larger than a browser should hold", () => {
  const rows = Array.from({ length: 200 }, () => Array.from({ length: 320 }, () => 30));
  const field = reflectivityField("eu", echoes(-30, 25, rows), 0.25, 6)!;
  assert.ok(field.width * field.height <= 1_650_000, `${field.width} by ${field.height}`);
  assert.ok(field.width > 900);
});

test("a day whose lightning was all over the region is shown whole", () => {
  const cells: [number, number, number][] = [[-8, 53, 100], [-1, 43, 100], [14, 69, 100], [26, 46, 100], [30, 62, 100], [8, 46, 100]];
  const view = frameView("eu", projectCells("eu", cells), [], 1.25);
  assert.equal(view.w, OUTLINES.eu.width);
  assert.deepEqual(frameView("eu", new Float64Array(0), [], 1.25).w, OUTLINES.eu.width);
});

test("numbers and dates are written in the reader's own variety of the page's language", () => {
  assert.equal(formatLocale("en", ["en-GB", "de-DE"]), "en-GB");
  assert.equal(formatLocale("de", ["en-GB", "de-AT"]), "de-AT");
  assert.equal(formatLocale("fr", ["en-GB"]), "fr");
});

test("a sentence's numbers are written as the figures' are: one locale for both", async () => {
  // As the page sets its words up (components/archive/text.ts): the language's words, the reader's variety's
  // numbers. One reader a run: svelte-i18n keeps a message's formatter under the locale it was first used in.
  addMessages("de", { archive_page: de });
  const tag = formatLocale("de", ["en-GB", "de-CH"]);
  await init({ fallbackLocale: "en", initialLocale: tag });
  const figure = new Intl.NumberFormat(tag).format(13497);
  assert.notEqual(figure, new Intl.NumberFormat("de").format(13497), "Swiss German groups thousands its own way");
  assert.equal(get(format)("archive_page.caption_strikes", { values: { count: 13497 } }), `${figure} Einschläge`);
});

test("a day is named as a UTC day, whatever the reader's zone", () => {
  assert.match(dayWords("2026-11-25", "en-GB"), /^Wednesday,? 25 November 2026$/);
  assert.equal(dayWords("2026-11-25", "en-GB", "medium"), "25 Nov 2026");
  assert.equal(dayWords("2026-11-25", "en-GB", "short"), "25 Nov");
});

test("a day's weekday is the one a calendar names it by, and a heading starts with a capital", () => {
  // Finnish writes the weekday beside a date as "on Wednesday" (keskiviikkona) in some versions of the browsers' data.
  assert.match(dayWords("2026-11-25", "fi"), /^keskiviikko 25\. marraskuuta 2026$/);
  assert.equal(capitalise(dayWords("2026-11-25", "fi"), "fi"), "Keskiviikko 25. marraskuuta 2026");
  assert.equal(capitalise("mercredi 25 novembre 2026", "fr"), "Mercredi 25 novembre 2026");
  assert.equal(capitalise("", "en"), "");
});

/** `run` with the browser's clock in `zone`. */
function inZone(zone: string, run: () => void) {
  const was = process.env.TZ;
  process.env.TZ = zone;
  try {
    run();
  } finally {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  }
}
const at = (iso: string) => Date.parse(iso) / 1000;

test("a day's times carry that day's zone, summer or winter", () => {
  inZone("Europe/Berlin", () => {
    const clock = readerClock("en-GB", ["2026-10-20", "2026-11-25"]);
    assert.equal(clock.utc, false);
    assert.equal(clock.zoneOf("2026-10-20"), "CEST");
    assert.equal(clock.zoneOf("2026-11-25"), "CET");
    assert.equal(clock.timeOn(at("2026-10-20T13:00:00Z"), "2026-10-20", true), "15:00 CEST");
    assert.equal(clock.timeOn(at("2026-11-25T13:00:00Z"), "2026-11-25", true), "14:00 CET");
    // Over a period with both, the zone by its name for the whole year.
    assert.equal(clock.zone, "Central European Time");
    assert.equal(readerClock("en-GB", ["2026-11-24", "2026-11-25"]).zone, "CET");
  });
});

test("a moment on another day of the reader's calendar says which", () => {
  inZone("Europe/Berlin", () => {
    const clock = readerClock("en-GB", ["2026-11-25"]);
    // A storm born late on the 25th that peaked after midnight.
    assert.equal(clock.timeOn(at("2026-11-25T23:30:00Z"), "2026-11-25", true), "00:30 CET (26 Nov)");
    assert.equal(clock.timeOn(at("2026-11-25T22:30:00Z"), "2026-11-25"), "23:30");
  });
  inZone("America/New_York", () => {
    const clock = readerClock("en-GB", ["2026-11-25"]);
    assert.equal(clock.timeOn(at("2026-11-25T02:00:00Z"), "2026-11-25", true), "21:00 GMT-5 (24 Nov)");
  });
});

test("a zone off UTC by part of an hour keeps the page in UTC", () => {
  inZone("Asia/Kolkata", () => {
    const clock = readerClock("en-GB", ["2026-11-25"]);
    assert.equal(clock.utc, true);
    assert.equal(clock.zone, "UTC");
    assert.equal(clock.zoneOf("2026-11-25"), "UTC");
    assert.equal(clock.timeOn(at("2026-11-25T23:30:00Z"), "2026-11-25", true), "23:30 UTC");
  });
});

test("a place is named with its country, once", () => {
  assert.equal(placeWords({ name: "La Fare-les-Oliviers", country_code: "fr" }, "en"), "La Fare-les-Oliviers, France");
  assert.equal(placeWords({ name: "Ireland", country_code: "ie" }, "en"), "Ireland");
  assert.equal(placeWords({ name: "Ireland", country_code: "ie" }, "de"), "Irland");
  assert.equal(placeWords({ name: "Mid-Atlantic", country_code: null }, "en"), "Mid-Atlantic");
  assert.equal(placeWords(null, "en"), null);
});

test("a place without a name is given by its position", () => {
  assert.equal(positionWords(43.5474, 5.2015, "en"), "43.5° N, 5.2° E");
  assert.equal(positionWords(-33.9, -70.62, "de"), "33,9° S, 70,6° W");
});

test("the address names a day and a region, and is written back the same", () => {
  assert.deepEqual(readAddress("/archive/2026-11-25", "?region=na"), { date: "2026-11-25", region: "na" });
  assert.deepEqual(readAddress("/archive", ""), { date: null, region: "eu" });
  assert.deepEqual(readAddress("/archive/2026-02-30", "?region=xx"), { date: null, region: "eu" });
  assert.equal(addressOf("2026-11-25", "eu", "?region=na&lang=de"), "/archive/2026-11-25?lang=de");
  assert.equal(addressOf("2026-11-25", "na", ""), "/archive/2026-11-25?region=na");
  assert.equal(addressOf(null, "eu", ""), "/archive");
});
