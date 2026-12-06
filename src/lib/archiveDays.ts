/**
 * The storm archive's days, and the rules its page (archive.html) draws them
 * by: which day it shows first, how a day's lightning is graded and coloured,
 * the calendar's months, the totals of the whole period, the hours of the
 * day in the reader's time, and where its map looks.
 *
 * Days are UTC calendar days, `2026-11-25`; times are unix seconds; places
 * are `[lon, lat]` in degrees. The shapes are those of `GET /v3/archive/days`
 * and `GET /v3/archive/days/{date}`.
 *
 * Pure: no stores, no DOM, no fetches. The page hands in the reader's offset
 * from UTC and its locale.
 */
import type { components } from "../api/generated/api";
import { addDays, isArchiveDay, type ArchiveRegion } from "./archiveLinks";
import { REACH, REACH_DEGREES } from "./archiveReach";
import { OUTLINES, project, unproject } from "./archiveOutlines";

/*
 * The shapes are the API schema's own (`spec/api.openapi.json`), made exact
 * where the schema is loose: a field it marks optional but always sends, as
 * null where it has nothing, is required; a pair or a triple is a tuple.
 */
type Schemas = components["schemas"];

/** Where a day's strongest storm stood: a town, or a country's name alone at sea. */
export interface ArchivePlace extends Omit<Schemas["ArchivePlace"], "country_code"> {
  /** ISO 3166-1 alpha-2, lower case; null where the place is in no country. */
  country_code: string | null;
}

/** A day's strongest moment: where its map should look. Unix seconds on the five-minute grid. */
export type ArchivePeak = Schemas["ArchivePeak"];

/** One day of a region, as the calendar lists it. */
export interface ArchiveDaySummary extends Omit<Schemas["ArchiveDaySummary"], "peak" | "place"> {
  peak: ArchivePeak | null;
  place: ArchivePlace | null;
}

/** One of a day's strongest thunderstorms. */
export interface ArchiveStorm extends Omit<Schemas["ArchiveStorm"], "path" | "place"> {
  /** Where it went, oldest first, `[lon, lat]`. */
  path: [number, number][];
  place: ArchivePlace | null;
}

/**
 * A day's strongest radar echoes on the grid of its strikes: a box of
 * `columns` by `rows` cells from the south-west corner `west`, `south`, a
 * byte a cell, the southernmost row first and each row west to east, base64.
 * A byte is the radar tiles' own (`rvp6-u8`): (dBZ + 32.5) * 2, 0 no echo.
 */
export type ArchiveReflectivity = Schemas["ArchiveReflectivity"];

/** One day in full: its summary, its strikes on a grid, and its strongest storms. */
export interface ArchiveDay
  extends ArchiveDaySummary,
  Omit<Schemas["ArchiveDay"], keyof ArchiveDaySummary | "cells" | "top_storms" | "reflectivity"> {
  /** Strikes per cell: the cell's south-west corner and its count, `[west, south, n]`. */
  cells: [number, number, number][];
  /** Strongest first, at most ten. */
  top_storms: ArchiveStorm[];
  /** The day's strongest radar echoes; null or absent on a day summarised without them. */
  reflectivity?: ArchiveReflectivity | null;
}

/** `GET /v3/archive/days`: every day the archive has summarised, oldest first. */
export interface ArchiveDays extends Omit<Schemas["ArchiveDays"], "days" | "region"> {
  region: ArchiveRegion;
  days: ArchiveDaySummary[];
}

/** `GET /v3/archive`: what the archive still holds, unix seconds on the grid. */
export type ArchiveCoverage = Schemas["ArchiveCoverage"];

/* ------------------------------------------------------------------ */
/* Which day, and how stormy                                           */
/* ------------------------------------------------------------------ */

/**
 * How much a day had going on, for ranking days against each other: its
 * thunderstorms count most, the strong and severe ones more again, and a
 * thousand strikes count as much as one thunderstorm. Lightning out at sea
 * with no storm the radar followed ranks below a day of thunderstorms.
 */
export function activity(day: Pick<ArchiveDaySummary, "strikes" | "thunderstorms" | "strong" | "severe">): number {
  return day.strikes / 1000 + day.thunderstorms + 3 * day.strong + 10 * day.severe;
}

/** How many of the newest days the page picks its first day from. */
export const RECENT_DAYS = 14;

/**
 * The day the page shows: the one its address names, else the most active of
 * the newest fourteen the archive keeps (the newer on a tie). Null when the
 * archive keeps none and the address names none.
 */
export function shownDay(days: readonly ArchiveDaySummary[], named: string | null): string | null {
  if (named && isArchiveDay(named)) return named;
  if (!days.length) return null;
  const newest = days.reduce((last, day) => (day.date > last ? day.date : last), days[0].date);
  const from = addDays(newest, -(RECENT_DAYS - 1));
  let best: ArchiveDaySummary | null = null;
  for (const day of days) {
    if (day.date < from) continue;
    if (!best || activity(day) > activity(best) || (activity(day) === activity(best) && day.date > best.date)) best = day;
  }
  return best?.date ?? null;
}

/**
 * How much a day had going on where radar sees it: as `activity`, its
 * lightning counted only as far as its peak lies within radar's reach
 * (`radarFade`). A day whose lightning peaked far out of reach, with no
 * thunderstorm the radar followed, has none.
 */
export function activityInReach(region: ArchiveRegion, day: ArchiveDaySummary): number {
  const seen = day.peak ? radarFade(region, day.peak.lon, day.peak.lat) : 1;
  return activity({ ...day, strikes: day.strikes * seen });
}

/**
 * The most active days, most active first; the earlier of a tie first.
 * Given a region, only what radar sees counts (`activityInReach`), and a
 * day with nothing there is never one.
 */
export function strongestDays(days: readonly ArchiveDaySummary[], count: number, region?: ArchiveRegion): ArchiveDaySummary[] {
  const score = (day: ArchiveDaySummary) => (region ? activityInReach(region, day) : activity(day));
  return days
    .map((day) => ({ day, score: score(day) }))
    .filter(({ score: s }) => s > 0)
    .sort((a, b) => b.score - a.score || (a.day.date < b.day.date ? -1 : 1))
    .slice(0, count)
    .map(({ day }) => day);
}

/** What a day was, by its strongest thunderstorm; "lightning" for strikes with no thunderstorm. */
export type DayGrade = "quiet" | "lightning" | "thunder" | "strong" | "severe";

export function dayGrade(day: Pick<ArchiveDaySummary, "strikes" | "thunderstorms" | "strong" | "severe">): DayGrade {
  if (day.severe > 0) return "severe";
  if (day.strong > 0) return "strong";
  if (day.thunderstorms > 0) return "thunder";
  return day.strikes > 0 ? "lightning" : "quiet";
}

/** How many pips a day's grade gets on the calendar: its meaning in a count, not in colour alone. */
export const GRADE_PIPS: Record<DayGrade, number> = { quiet: 0, lightning: 0, thunder: 1, strong: 2, severe: 3 };

/**
 * The storms' colours by severity, as the map draws its storms, each at
 * least 3:1 against the page's ground: weak, moderate, strong, extreme. The
 * map's own purple is too dark on this ground, so this one is lighter.
 */
export const SEVERITY_COLOURS = ["#2f9e44", "#f0b429", "#e03131", "#b45ad0"] as const;

/** The text on a disc of each severity colour, at 4.5:1 or better. */
export const SEVERITY_INKS = ["#070b11", "#070b11", "#ffffff", "#070b11"] as const;

/** A day's colour by its grade: the severity colours, slate for lightning with no thunderstorm. */
export const GRADE_COLOURS: Record<DayGrade, string> = {
  quiet: "#2a323d",
  lightning: "#7d8ba0",
  thunder: SEVERITY_COLOURS[1],
  strong: SEVERITY_COLOURS[2],
  severe: SEVERITY_COLOURS[3],
};

/* ------------------------------------------------------------------ */
/* Scales                                                              */
/* ------------------------------------------------------------------ */

/** `n` against `max` on a log scale, 0..1; 0 for nothing or nothing to compare with. */
export function logShare(n: number, max: number): number {
  if (!(n > 0) || !(max > 0)) return 0;
  return Math.min(1, Math.log1p(n) / Math.log1p(max));
}

/**
 * `n` between `low` and `high` on a log scale, 0..1: for comparing days with
 * each other, where a scale from nothing would show them all alike.
 */
export function logRange(n: number, low: number, high: number): number {
  if (!(n > 0) || !(high > low)) return n > 0 ? 1 : 0;
  const share = (Math.log1p(n) - Math.log1p(low)) / (Math.log1p(high) - Math.log1p(low));
  return Math.min(1, Math.max(0, share));
}

/** A day's strikes in decades: 0 none, 1 under 100, 2 under 1,000, 3 under 10,000, 4 under 100,000, 5 more. */
export function strikeStep(strikes: number): number {
  if (!(strikes > 0)) return 0;
  return Math.min(5, Math.max(1, Math.floor(Math.log10(strikes))));
}

/**
 * The lightning ramp read hot: red where strikes are few, through orange and
 * amber to a pale yellow where they are densest, the map's own strike
 * colours in the order of a glow rather than of age. `t` is 0..1.
 */
const RAMP: [number, [number, number, number]][] = [
  [0, [0xe5, 0x1e, 0x1d]],
  [0.38, [0xfd, 0x90, 0x3d]],
  [0.72, [0xfe, 0xdb, 0x7a]],
  [1, [0xff, 0xff, 0xcc]],
];

/** The ramp at `t`, as `[r, g, b]`. */
export function rampRgb(t: number, ramp: readonly [number, [number, number, number]][] = RAMP): [number, number, number] {
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  for (let i = 1; i < ramp.length; i += 1) {
    const [t1, c1] = ramp[i];
    if (x <= t1) {
      const [t0, c0] = ramp[i - 1];
      const f = (x - t0) / (t1 - t0);
      return [0, 1, 2].map((k) => Math.round(c0[k] + (c1[k] - c0[k]) * f)) as [number, number, number];
    }
  }
  return ramp[ramp.length - 1][1];
}

/**
 * The map's lightning: greys to white, where strikes are few to where they
 * are densest. No hue at all, so it is neither one of reflectivity's colours
 * under it nor one of the storms' severities over it.
 */
const HEX_RAMP: [number, [number, number, number]][] = [
  [0, [0x9a, 0xa6, 0xb8]],
  [0.5, [0xdf, 0xe6, 0xf0]],
  [1, [0xff, 0xff, 0xff]],
];

/** The map's lightning ramp at `t`, as `[r, g, b]`. */
export function hexRgb(t: number): [number, number, number] {
  return rampRgb(t, HEX_RAMP);
}

/** The ramp at `t`, as `#rrggbb`. */
export function rampColour(t: number): string {
  return `#${rampRgb(t).map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The strikes in one 0.25° cell over a day at which the map shows it at its
 * palest and largest: the same for every day, so a quiet day looks quiet
 * beside a stormy one.
 */
export const CELL_HOT = 600;

/** A cell's place on the map's scale, 0..1, the scale every day shares. */
export function cellHeat(n: number): number {
  return logShare(n, CELL_HOT);
}

/** A day's strikes at which the calendar's glow is at its hottest. */
export const DAY_HOT = 50_000;

/** A day's glow on the calendar, 0..1, on the scale every day shares. */
export function dayHeat(strikes: number): number {
  return logShare(strikes, DAY_HOT);
}

/* ------------------------------------------------------------------ */
/* The calendar                                                        */
/* ------------------------------------------------------------------ */

/** A month of the calendar: its days in weeks, `null` before its first and after its last. */
export interface MonthGrid {
  /** `2026-11`. */
  key: string;
  year: number;
  /** 1..12. */
  month: number;
  /** Seven a week; a day is `2026-11-25`. */
  cells: (string | null)[];
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Every month the days fall in, newest first, each as weeks starting on
 * `weekStart` (0 Sunday, 1 Monday, … as `Date.getUTCDay`). Every day of the
 * month is in it, kept or not: the page says which it keeps.
 */
export function monthGrids(dates: readonly string[], weekStart = 1): MonthGrid[] {
  const keys = [...new Set(dates.filter(isArchiveDay).map((date) => date.slice(0, 7)))].sort().reverse();
  return keys.map((key) => {
    const [year, month] = key.split("-").map(Number);
    const first = new Date(Date.UTC(year, month - 1, 1));
    const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const lead = (first.getUTCDay() - weekStart + 7) % 7;
    const cells: (string | null)[] = Array.from({ length: lead }, () => null);
    for (let day = 1; day <= length; day += 1) cells.push(`${key}-${pad(day)}`);
    while (cells.length % 7) cells.push(null);
    return { key, year, month, cells };
  });
}

/**
 * Where the calendar's focus goes from `from` on a key, among the days it
 * keeps (`kept`, oldest first): a day, a week, a month along, to the nearest
 * kept day that way; Home and End to the month's first and last kept. Null
 * for any other key, or where there is no kept day that way.
 */
export function stepDay(kept: readonly string[], from: string, key: string): string | null {
  if (!kept.length) return null;
  const has = new Set(kept);
  const oldest = kept[0];
  const newest = kept[kept.length - 1];
  const along = (by: number): string | null => {
    let day = from;
    for (;;) {
      day = addDays(day, by);
      if (day < oldest || day > newest) return null;
      if (has.has(day)) return day;
    }
  };
  switch (key) {
    case "ArrowLeft": return along(-1);
    case "ArrowRight": return along(1);
    case "ArrowUp": return along(-7);
    case "ArrowDown": return along(7);
    case "PageUp":
    case "PageDown": {
      const by = key === "PageUp" ? -1 : 1;
      const [year, month, day] = from.split("-").map(Number);
      const length = new Date(Date.UTC(year, month - 1 + by + 1, 0)).getUTCDate();
      const target = new Date(Date.UTC(year, month - 1 + by, Math.min(day, length))).toISOString().slice(0, 10);
      if (has.has(target)) return target;
      // The nearest kept day in that month, else none.
      const inMonth = kept.filter((date) => date.slice(0, 7) === target.slice(0, 7));
      if (!inMonth.length) return null;
      return inMonth.reduce((best, date) => (
        Math.abs(Date.parse(date) - Date.parse(target)) < Math.abs(Date.parse(best) - Date.parse(target)) ? date : best));
    }
    case "Home":
    case "End": {
      const inMonth = kept.filter((date) => date.slice(0, 7) === from.slice(0, 7));
      if (!inMonth.length) return null;
      return key === "Home" ? inMonth[0] : inMonth[inMonth.length - 1];
    }
    default: return null;
  }
}

/* ------------------------------------------------------------------ */
/* The whole period                                                    */
/* ------------------------------------------------------------------ */

export interface ArchiveTotals {
  days: number;
  first: string | null;
  last: string | null;
  strikes: number;
  thunderstorms: number;
  strong: number;
  severe: number;
  /** The most active day. */
  stormiest: string | null;
}

export function totals(days: readonly ArchiveDaySummary[]): ArchiveTotals {
  const sorted = days.map((day) => day.date).sort();
  return {
    days: days.length,
    first: sorted[0] ?? null,
    last: sorted[sorted.length - 1] ?? null,
    strikes: days.reduce((sum, day) => sum + day.strikes, 0),
    thunderstorms: days.reduce((sum, day) => sum + day.thunderstorms, 0),
    strong: days.reduce((sum, day) => sum + day.strong, 0),
    severe: days.reduce((sum, day) => sum + day.severe, 0),
    stormiest: strongestDays(days, 1)[0]?.date ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* Hours in the reader's time                                          */
/* ------------------------------------------------------------------ */

/**
 * The whole hours the reader's clock is ahead of UTC, for an offset in
 * minutes (east positive); null for an offset that is not whole hours, where
 * an hour of UTC is not an hour on the reader's clock and the page keeps UTC.
 */
export function hourShift(offsetMinutes: number): number | null {
  return Number.isFinite(offsetMinutes) && offsetMinutes % 60 === 0 ? offsetMinutes / 60 : null;
}

/** Strikes per UTC hour as strikes per hour of a clock `shift` hours ahead of UTC. */
export function rotateHours(hours: readonly number[], shift: number): number[] {
  const out = new Array<number>(24).fill(0);
  hours.slice(0, 24).forEach((n, utc) => { out[(((utc + shift) % 24) + 24) % 24] += n || 0; });
  return out;
}

/**
 * Strikes per hour of the reader's clock over all `days`, each day moved by
 * its own offset (`offsetOf`, minutes east of UTC on that day: summer time
 * comes and goes). In UTC, and saying so, where any offset is not whole hours.
 */
export function hourProfile(
  days: readonly Pick<ArchiveDaySummary, "date" | "hours">[],
  offsetOf: (date: string) => number,
): { hours: number[]; utc: boolean } {
  const shifts = days.map((day) => hourShift(offsetOf(day.date)));
  const utc = shifts.some((shift) => shift === null);
  const hours = new Array<number>(24).fill(0);
  days.forEach((day, i) => {
    rotateHours(day.hours, utc ? 0 : shifts[i]!).forEach((n, hour) => { hours[hour] += n; });
  });
  return { hours, utc };
}

/** The hour with the most strikes; null where none had any. */
export function peakHour(hours: readonly number[]): number | null {
  let best: number | null = null;
  hours.forEach((n, hour) => { if (n > 0 && (best === null || n > hours[best])) best = hour; });
  return best;
}

/* ------------------------------------------------------------------ */
/* The storm clock                                                     */
/* ------------------------------------------------------------------ */

/** The seconds since midnight on a clock `offsetMinutes` ahead of UTC. */
export function secondsOfDay(unixSeconds: number, offsetMinutes: number): number {
  return ((((unixSeconds + offsetMinutes * 60) % 86_400) + 86_400) % 86_400);
}

/** Where a time of day is on a clock face with midnight at the top, clockwise: degrees. */
export function clockAngle(seconds: number): number {
  return (seconds / 86_400) * 360;
}

/** A point on a circle round `(cx, cy)`, `angle` degrees clockwise from the top. */
export function polar(cx: number, cy: number, r: number, angle: number): [number, number] {
  const a = ((angle - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

const f2 = (n: number) => String(Math.round(n * 100) / 100);

/** SVG path data for a ring's sector from `a0` to `a1` degrees clockwise, between radii `r0` and `r1`. */
export function sectorPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const sweep = Math.min(359.99, Math.max(0, a1 - a0));
  const large = sweep > 180 ? 1 : 0;
  const [x0, y0] = polar(cx, cy, r1, a0);
  const [x1, y1] = polar(cx, cy, r1, a0 + sweep);
  const [x2, y2] = polar(cx, cy, r0, a0 + sweep);
  const [x3, y3] = polar(cx, cy, r0, a0);
  return `M${f2(x0)} ${f2(y0)}A${f2(r1)} ${f2(r1)} 0 ${large} 1 ${f2(x1)} ${f2(y1)}`
    + `L${f2(x2)} ${f2(y2)}A${f2(r0)} ${f2(r0)} 0 ${large} 0 ${f2(x3)} ${f2(y3)}Z`;
}

/** SVG path data for an arc of radius `r` from `a0` to `a1` degrees clockwise, to stroke. */
export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const sweep = Math.min(359.99, Math.max(0.01, a1 - a0));
  const [x0, y0] = polar(cx, cy, r, a0);
  const [x1, y1] = polar(cx, cy, r, a0 + sweep);
  return `M${f2(x0)} ${f2(y0)}A${f2(r)} ${f2(r)} 0 ${sweep > 180 ? 1 : 0} 1 ${f2(x1)} ${f2(y1)}`;
}

/**
 * A ring for each storm on the clock: the innermost one free over its whole
 * life, so arcs that overlap in time never overlap on the face. Storms in
 * the order given, which is strongest first, so the strongest sit innermost.
 */
export function stormLanes(storms: readonly Pick<ArchiveStorm, "born_at" | "last_seen">[]): number[] {
  const lanes: [number, number][][] = [];
  return storms.map((storm) => {
    const free = (lane: [number, number][]) => lane.every(([born, gone]) => storm.last_seen < born || storm.born_at > gone);
    let lane = lanes.findIndex(free);
    if (lane === -1) {
      lane = lanes.length;
      lanes.push([]);
    }
    lanes[lane].push([storm.born_at, storm.last_seen]);
    return lane;
  });
}

/* ------------------------------------------------------------------ */
/* The map's frame                                                     */
/* ------------------------------------------------------------------ */

/** A part of a region's outline frame (`archiveOutlines.ts`), in its units: x east, y down. */
export interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * `rect` grown to the shape `aspect` (width over height) about its centre,
 * cut back to fit inside the frame where it is larger (the shape kept), and
 * moved inside the frame: a map never shows past the edge of its outlines.
 */
export function fitView(rect: View, aspect: number, frame: { width: number; height: number }): View {
  let { w, h } = rect;
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  const k = Math.min(1, frame.width / w, frame.height / h);
  w *= k;
  h *= k;
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const place = (centre: number, size: number, span: number) => Math.min(Math.max(centre - size / 2, 0), span - size);
  return { x: place(cx, w, frame.width), y: place(cy, h, frame.height), w, h };
}

/* ------------------------------------------------------------------ */
/* Radar's reach                                                       */
/* ------------------------------------------------------------------ */

/**
 * How far beyond radar's reach a day's lightning is still drawn in full, and
 * how far beyond it none is, km. Lightning is located far past the last
 * radar; out there the map has no radar to set it against, so it fades out.
 */
export const REACH_FULL_KM = 200;
export const REACH_GONE_KM = 400;

const KM_PER_DEGREE = 111.2;
/** As far as a distance beyond the reach is worked out: past where the lightning is gone, by more than a cell. */
const REACH_LIMIT_KM = REACH_GONE_KM + 2 * REACH_DEGREES * KM_PER_DEGREE;

/** A region's grid of cells (`archiveReach.ts`): each cell's distance beyond radar's reach, km. */
interface Reach {
  west: number;
  south: number;
  columns: number;
  rows: number;
  km: Float32Array;
}

const reaches = new Map<ArchiveRegion, Reach>();

/** A region's distances beyond radar's reach, worked out once. */
function reachOf(region: ArchiveRegion): Reach {
  const kept = reaches.get(region);
  if (kept) return kept;
  const { west, south, columns, rows, bits } = REACH[region];
  const packed = atob(bits);
  const covered = (column: number, row: number) => {
    if (column < 0 || row < 0 || column >= columns || row >= rows) return false;
    const at = row * columns + column;
    return (packed.charCodeAt(at >> 3) & (0x80 >> (at & 7))) !== 0;
  };
  const km = new Float32Array(columns * rows).fill(REACH_LIMIT_KM);
  const side = REACH_DEGREES * KM_PER_DEGREE;
  const up = Math.ceil(REACH_LIMIT_KM / side);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      if (!covered(column, row)) continue;
      km[row * columns + column] = 0;
      // Only a cell on the reach's edge is the nearest covered one to anywhere beyond it.
      if (covered(column - 1, row) && covered(column + 1, row) && covered(column, row - 1) && covered(column, row + 1)) continue;
      const lat = south + (row + 0.5) * REACH_DEGREES;
      for (let r = Math.max(0, row - up); r <= Math.min(rows - 1, row + up); r += 1) {
        // A degree of longitude at the latitude half way between the two cells.
        const narrow = Math.max(0.05, Math.cos(((lat + ((r - row) * REACH_DEGREES) / 2) * Math.PI) / 180));
        const across = Math.ceil(REACH_LIMIT_KM / (side * narrow));
        for (let c = Math.max(0, column - across); c <= Math.min(columns - 1, column + across); c += 1) {
          const far = Math.hypot((c - column) * side * narrow, (r - row) * side);
          if (far < km[r * columns + c]) km[r * columns + c] = far;
        }
      }
    }
  }
  const made = { west, south, columns, rows, km };
  reaches.set(region, made);
  return made;
}

/**
 * How far a place lies beyond radar's reach, km: 0 within it, and no more
 * than a little past `REACH_GONE_KM` however far out. To the nearest half
 * cell of the reach's grid, some 30 km.
 */
export function beyondRadar(region: ArchiveRegion, lon: number, lat: number): number {
  const { west, south, columns, rows, km } = reachOf(region);
  // Between the middles of the four cells about the place; a place past the grid's edge reads as the edge.
  const fx = Math.min(columns - 1, Math.max(0, (lon - west) / REACH_DEGREES - 0.5));
  const fy = Math.min(rows - 1, Math.max(0, (lat - south) / REACH_DEGREES - 0.5));
  const c0 = Math.floor(fx);
  const r0 = Math.floor(fy);
  const c1 = Math.min(columns - 1, c0 + 1);
  const r1 = Math.min(rows - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;
  const south0 = km[r0 * columns + c0] * (1 - tx) + km[r0 * columns + c1] * tx;
  const north0 = km[r1 * columns + c0] * (1 - tx) + km[r1 * columns + c1] * tx;
  return south0 * (1 - ty) + north0 * ty;
}

/**
 * How much of a place's lightning the map draws, 0..1: all of it within
 * radar's reach and up to `REACH_FULL_KM` beyond, less and less from there,
 * none from `REACH_GONE_KM`.
 */
export function radarFade(region: ArchiveRegion, lon: number, lat: number): number {
  const t = (beyondRadar(region, lon, lat) - REACH_FULL_KM) / (REACH_GONE_KM - REACH_FULL_KM);
  if (t <= 0) return 1;
  if (t >= 1) return 0;
  return 1 - t * t * (3 - 2 * t);
}

/**
 * A day's strikes in the region's frame, as much of them as the map draws
 * (`radarFade`): centre x, y and count per cell, densest last. What the map
 * is framed on, so lightning it does not draw does not pull the view.
 */
export function projectCells(region: ArchiveRegion, cells: readonly [number, number, number][], grid = 0.25): Float64Array {
  const drawn: [number, number, number][] = [];
  for (const [west, south, n] of cells) {
    if (!(n > 0)) continue;
    const shown = n * radarFade(region, west + grid / 2, south + grid / 2);
    if (shown > 0) drawn.push([west, south, shown]);
  }
  drawn.sort((a, b) => a[2] - b[2]);
  const out = new Float64Array(drawn.length * 3);
  drawn.forEach(([west, south, n], i) => {
    const [x, y] = project(region, west + grid / 2, south + grid / 2);
    out[i * 3] = x;
    out[i * 3 + 1] = y;
    out[i * 3 + 2] = n;
  });
  return out;
}

/** How many points across and up each cell is spread over before it is gathered into hexagons. */
const HEX_SPREAD = 3;
/** The smallest hexagon, as its corner radius over a cell's width: no smaller than the strikes are counted. */
const HEX_LEAST = 0.6;
/** How many numbers `hexBins` gives a hexagon. */
export const HEX_NUMBERS = 4;

/**
 * The corner radius of the map's hexagons in the region's frame, for a map
 * that shows `unitsPerPixel` of the frame in each pixel: `pixels` on screen,
 * and never finer than the cells the strikes come counted in.
 */
export function hexRadius(region: ArchiveRegion, unitsPerPixel: number, pixels: number, grid = 0.25): number {
  const cell = project(region, grid, 0)[0] - project(region, 0, 0)[0];
  return Math.max(cell * HEX_LEAST, pixels * unitsPerPixel);
}

/**
 * A day's strikes gathered into a honeycomb in the region's frame: pointy
 * hexagons of corner radius `radius`, the grid's origin at the frame's own,
 * so the same radius gives the same hexagons. Each cell is spread evenly
 * over its own ground before it is gathered, so the square grid the strikes
 * were counted on does not beat against the hexagons.
 *
 * Four numbers a hexagon: centre x, y; its strikes, as strikes per cell of
 * its place (a hexagon's sum over the cells it covers), so a hexagon reads
 * on the scale of `cellHeat` whatever its size; and how much of it the map
 * draws, 0..1 (`radarFade`). A hexagon the map draws none of is left out.
 */
export function hexBins(
  region: ArchiveRegion, cells: readonly [number, number, number][], radius: number, grid = 0.25,
): Float64Array {
  if (!(radius > 0)) return new Float64Array(0);
  const sums = new Map<number, number>();
  const part = grid / HEX_SPREAD;
  const share = 1 / (HEX_SPREAD * HEX_SPREAD);
  // Axial coordinates as one key: far more hexagons each way than a frame holds.
  const SPAN = 1 << 15;
  for (const [west, south, n] of cells) {
    if (!(n > 0)) continue;
    for (let i = 0; i < HEX_SPREAD; i += 1) {
      for (let j = 0; j < HEX_SPREAD; j += 1) {
        const [x, y] = project(region, west + part * (i + 0.5), south + part * (j + 0.5));
        // The hexagon the point falls in: its place in axial coordinates, rounded as a cube.
        const fq = ((Math.sqrt(3) / 3) * x - y / 3) / radius;
        const fr = ((2 / 3) * y) / radius;
        let q = Math.round(fq);
        let r = Math.round(fr);
        const s = Math.round(-fq - fr);
        const dq = Math.abs(q - fq);
        const dr = Math.abs(r - fr);
        const ds = Math.abs(s + fq + fr);
        if (dq > dr && dq > ds) q = -r - s;
        else if (dr > ds) r = -q - s;
        const key = (q + SPAN) * 2 * SPAN + (r + SPAN);
        sums.set(key, (sums.get(key) ?? 0) + n * share);
      }
    }
  }
  const cell = project(region, grid, 0)[0] - project(region, 0, 0)[0];
  const area = 1.5 * Math.sqrt(3) * radius * radius;
  const out = new Float64Array(sums.size * HEX_NUMBERS);
  let at = 0;
  for (const [key, sum] of sums) {
    const q = Math.floor(key / (2 * SPAN)) - SPAN;
    const r = (key % (2 * SPAN)) - SPAN;
    const x = radius * Math.sqrt(3) * (q + r / 2);
    const y = radius * 1.5 * r;
    const [lon, lat] = unproject(region, x, y);
    const fade = radarFade(region, lon, lat);
    if (!(fade > 0)) continue;
    // A cell is as wide everywhere in the frame, and taller the further from the equator.
    const tall = 1 / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
    out[at] = x;
    out[at + 1] = y;
    out[at + 2] = (sum * cell * cell * tall) / area;
    out[at + 3] = fade;
    at += HEX_NUMBERS;
  }
  return out.subarray(0, at);
}

/* ------------------------------------------------------------------ */
/* The day's radar                                                     */
/* ------------------------------------------------------------------ */

/**
 * The colours of reflectivity, as the map's own scale has them, in steps of
 * 5 dBZ: each step's lowest dBZ and its `[r, g, b]`, weakest first. An echo
 * under the first step is not drawn.
 */
export const DBZ_STEPS: readonly [number, [number, number, number]][] = [
  [15, [66, 96, 161]],
  [20, [103, 200, 223]],
  [25, [15, 195, 22]],
  [30, [10, 131, 14]],
  [35, [214, 198, 3]],
  [40, [255, 167, 0]],
  [45, [226, 0, 0]],
  [50, [255, 200, 255]],
  [55, [237, 54, 239]],
  [60, [121, 0, 226]],
];

/** The step of `DBZ_STEPS` an echo of `dbz` falls in; -1 under the first. */
export function dbzStep(dbz: number): number {
  if (!(dbz >= DBZ_STEPS[0][0])) return -1;
  return Math.min(DBZ_STEPS.length - 1, Math.floor((dbz - DBZ_STEPS[0][0]) / 5));
}

/** A day's radar as a picture in the region's frame: where it lies there, and its dBZ pixel by pixel, north row first. */
export interface Field {
  x: number;
  y: number;
  w: number;
  h: number;
  width: number;
  height: number;
  values: Float32Array;
}

/** What a place with no echo counts as between cells, dBZ: well under the first step, so an echo's edge falls off inside its own cell. */
const DBZ_NONE = 0;
/** The most pixels a field is made of: a finer one is made coarser to fit. */
const FIELD_MOST = 1_600_000;

/** The encoding of `ArchiveReflectivity.values` this page reads. */
const RVP6 = "rvp6-u8";

/**
 * A day's strongest echoes (`reflectivity`) as a smooth field in the
 * region's frame: `detail` pixels across each cell of `grid` degrees, each
 * pixel's dBZ read between the four cells nearest it, so the cells' squares
 * do not show. Null where there is nothing to draw, or nothing this page
 * can read.
 */
export function reflectivityField(
  region: ArchiveRegion, echoes: ArchiveReflectivity | null | undefined, grid = 0.25, detail = 3,
): Field | null {
  if (!echoes || echoes.encoding !== RVP6 || !(grid > 0)) return null;
  const { west, south } = echoes;
  const across = Math.floor(echoes.columns);
  const up = Math.floor(echoes.rows);
  if (!(across > 0) || !(up > 0) || across * up > 1_000_000) return null;
  let bytes: string;
  try {
    bytes = atob(echoes.values);
  } catch {
    return null;
  }
  if (bytes.length < across * up) return null;
  // The cells' dBZ on their own grid, with a ring of none about them.
  const columns = across + 2;
  const rows = up + 2;
  const dbz = new Float32Array(columns * rows).fill(DBZ_NONE);
  let any = false;
  for (let row = 0; row < up; row += 1) {
    for (let column = 0; column < across; column += 1) {
      const byte = bytes.charCodeAt(row * across + column);
      if (byte === 0) continue;
      dbz[(row + 1) * columns + column + 1] = byte / 2 - 32.5;
      any = true;
    }
  }
  if (!any) return null;
  const east = west + (across - 1) * grid;
  const north = south + (up - 1) * grid;
  // The picture spans the cells' middles, the ring's included: a cell and a half beyond the outermost corners.
  const [x0, y0] = project(region, west - grid / 2, north + grid * 1.5);
  const [x1, y1] = project(region, east + grid * 1.5, south - grid / 2);
  const cell = project(region, grid, 0)[0] - project(region, 0, 0)[0];
  let unit = cell / Math.max(1, detail);
  unit *= Math.max(1, Math.sqrt(((x1 - x0) / unit) * ((y1 - y0) / unit) / FIELD_MOST));
  const width = Math.max(1, Math.round((x1 - x0) / unit));
  const height = Math.max(1, Math.round((y1 - y0) / unit));
  const values = new Float32Array(width * height);
  for (let j = 0; j < height; j += 1) {
    const lat = unproject(region, x0, y0 + ((j + 0.5) / height) * (y1 - y0))[1];
    // In cells from the ring's first middle: column 0 and row 0 of `dbz`.
    const v = Math.min(rows - 1.001, Math.max(0, (lat - south) / grid + 0.5));
    const r = Math.floor(v);
    const fv = v - r;
    for (let i = 0; i < width; i += 1) {
      const u = Math.min(columns - 1.001, Math.max(0, ((i + 0.5) / width) * (columns - 1)));
      const c = Math.floor(u);
      const fu = u - c;
      const at = r * columns + c;
      const low = dbz[at] + (dbz[at + 1] - dbz[at]) * fu;
      const high = dbz[at + columns] + (dbz[at + columns + 1] - dbz[at + columns]) * fu;
      values[j * width + i] = low + (high - low) * fv;
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, width, height, values };
}

/** The share of a day's frame a "compact" day's busiest part may span, at most, across. */
const WINDOW_SHARE = 0.42;
/** The share of the strikes the busiest part must hold for the map to frame it alone. */
const COMPACT_SHARE = 0.6;
/** The narrowest view, as a share of the frame's width: no closer than a few hundred kilometres. */
const MIN_SHARE = 0.24;

/**
 * Where a day's map looks: the busiest part of the region when most of the
 * day's lightning is in one part of it (the strikes there, the strongest
 * storms' paths, and a margin), the whole region otherwise, shaped
 * `aspect` (width over height). Points are in the region's frame, as
 * `projectCells` gives them and `project` gives the storms.
 */
export function frameView(
  region: ArchiveRegion,
  cells: Float64Array,
  storms: readonly { path: [number, number][] }[],
  aspect: number,
): View {
  const frame = OUTLINES[region];
  const whole = fitView({ x: 0, y: 0, w: frame.width, h: frame.height }, aspect, frame);
  const count = cells.length / 3;
  let total = 0;
  for (let i = 0; i < count; i += 1) total += cells[i * 3 + 2];
  if (!(total > 0)) return whole;

  // The window of a fixed size that holds the most strikes, centred on one of the densest cells.
  const ww = frame.width * WINDOW_SHARE;
  const wh = ww / Math.max(0.5, Math.min(2, aspect));
  let best = { held: 0, x: 0, y: 0 };
  const candidates = Math.min(count, 240);
  for (let c = count - 1; c >= count - candidates; c -= 1) {
    const cx = cells[c * 3];
    const cy = cells[c * 3 + 1];
    let held = 0;
    for (let i = 0; i < count; i += 1) {
      if (Math.abs(cells[i * 3] - cx) <= ww / 2 && Math.abs(cells[i * 3 + 1] - cy) <= wh / 2) held += cells[i * 3 + 2];
    }
    if (held > best.held) best = { held, x: cx, y: cy };
  }
  if (best.held < total * COMPACT_SHARE) {
    // Spread out: the whole region, its middle on the day's own middle where the frame leaves room.
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < count; i += 1) {
      sx += cells[i * 3] * cells[i * 3 + 2];
      sy += cells[i * 3 + 1] * cells[i * 3 + 2];
    }
    return fitView({ x: sx / total - whole.w / 2, y: sy / total - whole.h / 2, w: whole.w, h: whole.h }, aspect, frame);
  }

  // Compact: the cells in that window that hold 95% of its strikes, and the storms' paths near them.
  const inside: [number, number, number][] = [];
  for (let i = 0; i < count; i += 1) {
    const [x, y, n] = [cells[i * 3], cells[i * 3 + 1], cells[i * 3 + 2]];
    if (Math.abs(x - best.x) <= ww / 2 && Math.abs(y - best.y) <= wh / 2) inside.push([x, y, n]);
  }
  inside.sort((a, b) => b[2] - a[2]);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x: number, y: number) => {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  };
  let held = 0;
  for (const [x, y, n] of inside) {
    if (held >= best.held * 0.95) break;
    grow(x, y);
    held += n;
  }
  for (const storm of storms) {
    for (const [lon, lat] of storm.path) {
      const [x, y] = project(region, lon, lat);
      if (Math.abs(x - best.x) <= ww / 2 && Math.abs(y - best.y) <= wh / 2) grow(x, y);
    }
  }
  const margin = 0.18;
  let w = (maxX - minX) * (1 + 2 * margin);
  let h = (maxY - minY) * (1 + 2 * margin);
  const least = frame.width * MIN_SHARE;
  w = Math.max(w, least);
  h = Math.max(h, least / aspect);
  return fitView({ x: (minX + maxX) / 2 - w / 2, y: (minY + maxY) / 2 - h / 2, w, h }, aspect, frame);
}

/** A view part of the way from `a` to `b`, `t` 0..1. */
export function between(a: View, b: View, t: number): View {
  const mix = (p: number, q: number) => p + (q - p) * t;
  return { x: mix(a.x, b.x), y: mix(a.y, b.y), w: mix(a.w, b.w), h: mix(a.h, b.h) };
}

/* ------------------------------------------------------------------ */
/* Words and numbers                                                   */
/* ------------------------------------------------------------------ */

/**
 * A UTC day in words: `Tuesday 25 November 2026` (`long`), `25 Nov 2026`
 * (`medium`), `25 Nov` (`short`).
 *
 * The weekday is the one a calendar names the day by: some languages write
 * it inflected beside a date (Finnish "keskiviikkona", "on Wednesday"),
 * which reads wrong as a heading or after a colon, so its own form stands
 * in for it.
 */
export function dayWords(date: string, locale: string, style: "long" | "medium" | "short" = "long"): string {
  const options: Intl.DateTimeFormatOptions = {
    long: { weekday: "long", day: "numeric", month: "long", year: "numeric" } as const,
    medium: { day: "numeric", month: "short", year: "numeric" } as const,
    short: { day: "numeric", month: "short" } as const,
  }[style];
  const moment = new Date(`${date}T12:00:00Z`);
  const format = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  if (style !== "long") return format.format(moment);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(moment);
  return format.formatToParts(moment).map((part) => (part.type === "weekday" ? weekday : part.value)).join("");
}

/** `text` with its first letter a capital, as `locale` writes one: for a day's words at the head of a line. */
export function capitalise(text: string, locale: string): string {
  const first = text.codePointAt(0);
  if (first === undefined) return text;
  const head = String.fromCodePoint(first);
  let upper: string;
  try {
    upper = head.toLocaleUpperCase(locale);
  } catch {
    upper = head.toUpperCase();
  }
  return upper + text.slice(head.length);
}

/** A month in words: `November 2026`. */
export function monthWords(year: number, month: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, 15)));
}

/**
 * A place with its country, `La Fare-les-Oliviers, France`, in the reader's
 * language; the name alone where it is the country's name, or where there is
 * no country to name.
 */
export function placeWords(place: ArchivePlace | null, locale: string): string | null {
  if (!place?.name) return null;
  const code = place.country_code?.toUpperCase();
  if (!code || !/^[A-Z]{2}$/.test(code)) return place.name;
  let country: string | undefined;
  try {
    country = new Intl.DisplayNames([locale], { type: "region" }).of(code);
  } catch {
    country = undefined;
  }
  if (!country || country === code) return place.name;
  const english = (() => {
    try { return new Intl.DisplayNames(["en"], { type: "region" }).of(code); } catch { return undefined; }
  })();
  if (place.name === country || place.name === english) return country;
  return `${place.name}, ${country}`;
}

/** Where a place has no name (out at sea, say): its position, `43.5° N, 5.2° E`. */
export function positionWords(lat: number, lon: number, locale: string): string {
  const one = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `${one.format(Math.abs(lat))}° ${lat < 0 ? "S" : "N"}, ${one.format(Math.abs(lon))}° ${lon < 0 ? "W" : "E"}`;
}

/* ------------------------------------------------------------------ */
/* The page's address                                                  */
/* ------------------------------------------------------------------ */

/** What the page's address asks for: a day (`/archive/2026-11-25`) and a region (`?region=na`). */
export function readAddress(pathname: string, search: string): { date: string | null; region: ArchiveRegion } {
  const match = /^\/archive\/(\d{4}-\d{2}-\d{2})\/?$/.exec(pathname);
  const date = match && isArchiveDay(match[1]) ? match[1] : null;
  const region = new URLSearchParams(search).get("region") === "na" ? "na" : "eu";
  return { date, region };
}

/**
 * The page's address for a day and a region, keeping the rest of its query
 * (`?lang=`): `/archive/2026-11-25?region=na`; Europe has no `region`.
 */
export function addressOf(date: string | null, region: ArchiveRegion, search = ""): string {
  const query = new URLSearchParams(search);
  query.delete("region");
  if (region !== "eu") query.set("region", region);
  const text = query.toString();
  return `${date ? `/archive/${date}` : "/archive"}${text ? `?${text}` : ""}`;
}
