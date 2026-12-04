import assert from "node:assert/strict";
import test from "node:test";
import { get } from "svelte/store";
import { addMessages, format, init } from "svelte-i18n";
import {
  activity, addressOf, arcPath, capitalise, clockAngle, dayGrade, dayHeat, dayWords, fitView, frameView, GRADE_PIPS,
  hourProfile, hourShift, logRange, logShare, monthGrids, peakHour, placeWords, positionWords, projectCells, rampColour, readAddress,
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

test("a day whose lightning was all over the region is shown whole", () => {
  const cells: [number, number, number][] = [[-20, 40, 100], [-10, 62, 100], [12, 71, 100], [30, 33, 100], [45, 60, 100], [8, 46, 100]];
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
