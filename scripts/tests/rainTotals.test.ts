import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_RAIN_WINDOW, RAIN_TOTAL_ENCODING, RAIN_TOTAL_SCALE, areasOf, coverOf, formatMm, isNotice, noticeCount,
  parseRainWindow, rainMm, rainTotalLegend, rainTotalStyle, rainTotalTable, readingOf, windowOf,
} from "../../src/lib/rainTotals.ts";

/**
 * Rain totals: what a tile's byte measures, how a total is coloured, and how
 * a total and a heavy-rain area are read. A missing hour must never read as a
 * dry one, and an area with a reason against it must never read as a notice.
 */

const window = (hours: number, missing: number[] = []) => ({
  hours, start: 1000, end: 1000 + hours * 3600, missing, complete: missing.length === 0,
});

test("the encoding is the one the API names", () => {
  assert.equal(RAIN_TOTAL_ENCODING, "rain-sqrt-400mm-u8");
});

test("a byte is its share of 254, squared, of 400 mm", () => {
  assert.equal(rainMm(254), 400);
  assert.equal(rainMm(127), 100);
  assert.ok(Math.abs(rainMm(75)! - 34.87) < 0.01);
  assert.ok(Math.abs(rainMm(1)! - 0.0062) < 0.0001, "the first step is any rain at all");
  // Fine where little fell and coarse where much did.
  assert.ok(rainMm(11)! - rainMm(10)! < 0.15);
  assert.ok(rainMm(201)! - rainMm(200)! > 2);
});

test("0, no rain or none measured, and 255 measure nothing", () => {
  for (const byte of [0, 255, -1, 1.5, 256, Number.NaN]) assert.equal(rainMm(byte), null);
});

test("the table draws nothing for 0 and 255 and a colour for every total", () => {
  const table = rainTotalTable();
  assert.equal(table.length, 256);
  assert.deepEqual(table[0], [0, 0, 0, 0]);
  assert.deepEqual(table[255], [0, 0, 0, 0]);
  for (let byte = 1; byte <= 254; byte++) assert.ok(table[byte][3] > 0, `byte ${byte}`);
  // The least rain is faint, and anything past the scale's end is its last colour.
  assert.ok(table[1][3] < 128);
  assert.deepEqual(table[254], RAIN_TOTAL_SCALE.stops[RAIN_TOTAL_SCALE.stops.length - 1][1]);
});

test("the scale's values rise, and every tick is one of its stops", () => {
  const values = RAIN_TOTAL_SCALE.stops.map(([value]) => value);
  assert.deepEqual(values, [...values].sort((a, b) => a - b));
  for (const tick of RAIN_TOTAL_SCALE.ticks) assert.ok(values.includes(tick), `${tick}`);
});

test("the legend's ticks fall where their stops are, evenly spaced", () => {
  const legend = rainTotalLegend(22);
  assert.equal(legend.max, 150);
  assert.equal(legend.palette.split(";").length, 23);
  const at = Object.fromEntries(legend.ticks.map((tick) => [tick.value, tick.at]));
  assert.equal(at[150], 1);
  assert.ok(Math.abs(at[1] - 1 / 11) < 1e-9);
  assert.ok(Math.abs(at[35] - 7 / 11) < 1e-9);
});

test("the style looks the byte up in the table", () => {
  const { color } = rainTotalStyle();
  assert.equal(color[0], "palette");
  assert.equal((color[2] as unknown[]).length, 256);
});

test("a window is picked by its hours, and an unknown value is the default", () => {
  const windows = [window(1), window(6), window(24)];
  assert.equal(windowOf(windows, 6), windows[1]);
  assert.equal(windowOf(windows, 12), null);
  assert.equal(parseRainWindow("24"), 24);
  assert.equal(parseRainWindow(1), 1);
  assert.equal(parseRainWindow("12"), DEFAULT_RAIN_WINDOW);
  assert.equal(parseRainWindow(undefined), DEFAULT_RAIN_WINDOW);
});

test("a window with hours missing is part of one, and with all missing none", () => {
  assert.equal(coverOf(window(6)), "whole");
  assert.equal(coverOf(window(6, [1, 2])), "part");
  assert.equal(coverOf(window(6, [1, 2, 3, 4, 5, 6])), "none");
  assert.equal(coverOf(window(1, [1])), "none");
});

test("a total is written with a decimal under 10 mm, whole from there, and a trace as under 0.1", () => {
  assert.deepEqual(formatMm(0, "en"), { text: "0.0", trace: false });
  assert.deepEqual(formatMm(0.02, "en"), { text: "0.1", trace: true });
  assert.deepEqual(formatMm(4.66, "en"), { text: "4.7", trace: false });
  assert.deepEqual(formatMm(46.6, "en"), { text: "47", trace: false });
  assert.deepEqual(formatMm(4.66, "de"), { text: "4,7", trace: false });
  assert.deepEqual(formatMm(9.96, "en"), { text: "10", trace: false });
});

test("a total no radar measured is not a number, and never nought", () => {
  assert.equal(readingOf({ ...window(6), mm: null, doubts: [] }), "unmeasured");
  assert.equal(readingOf({ ...window(6), doubts: [] }), "unmeasured");
  assert.equal(readingOf({ ...window(6), mm: 0, doubts: [] }), "plain");
});

test("a total with hours missing is a least amount", () => {
  assert.equal(readingOf({ ...window(6, [1]), mm: 12, doubts: ["incomplete"] }), "least");
  // The window lacks an hour even where the place's own flag did not say so.
  assert.equal(readingOf({ ...window(6, [1]), mm: 12, doubts: [] }), "least");
});

test("a total in the cold is doubtful, whatever else is against it", () => {
  assert.equal(readingOf({ ...window(6), mm: 46.6, doubts: ["cold"] }), "doubtful");
  assert.equal(readingOf({ ...window(6, [1]), mm: 46.6, doubts: ["incomplete", "cold", "stand_in"] }), "doubtful");
});

test("a stand-in or no gauge near is said beside the number, which reads as it is", () => {
  assert.equal(readingOf({ ...window(6), mm: 29.5, doubts: ["stand_in", "no_gauge"] }), "plain");
});

const area = (hours: number, peak: number, held: ("cold" | "gauges" | "no_gauge")[] = [], notice = held.length === 0) => ({
  hours, notice, level: "heavy" as const, peak_mm: peak, held_for: held,
});

test("an area is a notice only with nothing against it", () => {
  assert.equal(isNotice(area(6, 52.9, ["cold", "gauges"])), false);
  assert.equal(isNotice(area(1, 54.9)), true);
  // Said to be one and given a reason all the same: held back.
  assert.equal(isNotice(area(6, 52.9, ["cold"], true)), false);
  assert.equal(isNotice(area(6, 52.9, [], false)), false);
});

test("a window's areas are its own, notices first and the strongest first", () => {
  const areas = [area(6, 40, ["cold"]), area(1, 30), area(6, 59.7, ["cold"]), area(6, 38), area(6, 90)];
  assert.deepEqual(areasOf(areas, 6).map((found) => found.peak_mm), [90, 38, 59.7, 40]);
  assert.deepEqual(areasOf(areas, 24), []);
  assert.equal(noticeCount(areas, 6), 2);
  assert.equal(noticeCount(areas, 1), 1);
  assert.equal(noticeCount([area(6, 52.9, ["cold", "gauges"]), area(6, 49, ["cold", "gauges"])], 6), 0);
});
