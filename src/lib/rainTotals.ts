/**
 * Rain totals: how much rain fell over the last hour, six hours or day, and
 * the heavy-rain areas found in them.
 *
 * A total is a value tile whose `values.encoding` is `rain-sqrt-400mm-u8`: a
 * byte a pixel, fine steps for little rain and coarse ones for much, 0 where
 * none fell or none was measured. It is drawn in a scale of its own, blue
 * through violet to yellow, so a total is never read as an echo's strength.
 *
 * A total is an estimate from radar and rain gauges, and the answer says what
 * is against it: the hours a window lacks, and at a place whether it was near
 * freezing, whether the place is too near a radar to be measured, and whether
 * a gauge is near. Everything here that words a total carries those along; a
 * missing hour is never shown as a dry one.
 *
 * A heavy-rain area is either given as a flash flood notice or held back with
 * its reasons. Either is meteocool's own estimate and never an official
 * warning, and is worded so wherever it is shown.
 */
import type { Rgba } from "../colormaps";
import { colourAt, legendPosition } from "./columnValues";
import type { ColumnScale } from "./columnValues";

/** `values.encoding` of a rain total's frame. */
export const RAIN_TOTAL_ENCODING = "rain-sqrt-400mm-u8";

/** The total the highest byte stands for, mm. */
const FULL_MM = 400;
/** The highest byte that is a total. */
const STEPS = 254;
const ENTRIES = 256;

/** The windows there are totals for, in hours. */
export const RAIN_WINDOWS = [1, 6, 24] as const;
export type RainWindowHours = (typeof RAIN_WINDOWS)[number];

/** The window the map opens on: the one a cloudburst shows in first. */
export const DEFAULT_RAIN_WINDOW: RainWindowHours = 6;

/** What can be against a total at a place, in the order it is said. */
export type RainDoubt = "incomplete" | "cold" | "stand_in" | "no_gauge";

/** Why a heavy-rain area is held back. */
export type RainHeld = "cold" | "gauges" | "no_gauge";

/** A byte as millimetres; null where nothing is drawn: 0, 255 and anything that is no byte. */
export function rainMm(byte: number): number | null {
  if (!Number.isInteger(byte) || byte <= 0 || byte > STEPS) return null;
  return (byte / STEPS) ** 2 * FULL_MM;
}

/**
 * A total, 0.1 to 150 mm, its stops evenly spaced along the legend and
 * closest in value at the low end, where most totals are. Blue up to a wet
 * day's 10 mm, violet from 15, magenta from 35, where six hours' rain is
 * heavy, and orange to yellow past 75. The least rain fades in. More than
 * 150 mm is the top colour.
 */
export const RAIN_TOTAL_SCALE: ColumnScale = {
  step: 0.1,
  unit: "mm",
  stops: [
    [0.1, [158, 202, 225, 110]],
    [1, [107, 174, 214, 200]],
    [2, [66, 146, 198, 255]],
    [5, [33, 113, 181, 255]],
    [10, [43, 79, 168, 255]],
    [15, [74, 58, 167, 255]],
    [25, [122, 46, 160, 255]],
    [35, [168, 40, 143, 255]],
    [50, [209, 52, 107, 255]],
    [75, [238, 90, 69, 255]],
    [100, [249, 145, 58, 255]],
    [150, [253, 210, 60, 255]],
  ],
  ticks: [1, 5, 15, 35, 75, 150],
};

let table: Rgba[] | null = null;

/** Byte to RGBA; 0 and 255 are transparent. */
export function rainTotalTable(): Rgba[] {
  if (!table) {
    table = [];
    for (let byte = 0; byte < ENTRIES; byte++) {
      const mm = rainMm(byte);
      table.push(mm === null ? [0, 0, 0, 0] : colourAt(RAIN_TOTAL_SCALE, mm));
    }
  }
  return table;
}

/** The WebGLTile style that draws a total's tiles: an exact step per byte. */
export function rainTotalStyle() {
  const colours = rainTotalTable().map(([r, g, b, a]) => [r, g, b, a / 255]);
  return { color: ["palette", ["*", ["band", 1], 255], colours] };
}

const toHex = (c: number) => c.toString(16).padStart(2, "0");

/** The legend: the strip as ScaleLine takes it, and each tick where it falls on it. */
export function rainTotalLegend(samples = 64): { palette: string; ticks: { value: number; at: number }[]; max: number } {
  const { stops, ticks } = RAIN_TOTAL_SCALE;
  const entries: string[] = [];
  for (let i = 0; i <= samples; i++) {
    // Along the strip, back to a value: the stops are evenly spaced on it.
    const along = (i / samples) * (stops.length - 1);
    const at = Math.min(Math.floor(along), stops.length - 2);
    const value = stops[at][0] + (along - at) * (stops[at + 1][0] - stops[at][0]);
    entries.push(`${i}:${colourAt(RAIN_TOTAL_SCALE, value).map(toHex).join("")}`);
  }
  return {
    palette: entries.join(";"),
    ticks: ticks.map((value) => ({ value, at: legendPosition(RAIN_TOTAL_SCALE, value) })),
    max: stops[stops.length - 1][0],
  };
}

/** A window as the answer gives it. */
export interface RainWindowLike {
  hours: number;
  start: number;
  end: number;
  missing: readonly number[];
  complete: boolean;
}

/** The window of an answer that covers `hours`, if it has one. */
export function windowOf<W extends RainWindowLike>(windows: readonly W[], hours: number): W | null {
  return windows.find((window) => window.hours === hours) ?? null;
}

/** A setting or a link's value as a window: anything else is the default. */
export function parseRainWindow(value: unknown): RainWindowHours {
  return RAIN_WINDOWS.find((hours) => hours === Number(value)) ?? DEFAULT_RAIN_WINDOW;
}

/**
 * How much of a window there is rain for:
 *
 * - `whole`: every hour of it.
 * - `part`: some hours are missing, so the total is of the others alone and
 *   at least that much fell.
 * - `none`: every hour is missing. There is no total, which is not a total
 *   of nothing.
 */
export type RainCover = "whole" | "part" | "none";

export function coverOf(window: RainWindowLike): RainCover {
  if (window.missing.length === 0) return "whole";
  return window.missing.length >= window.hours ? "none" : "part";
}

/**
 * A total as it is written: one decimal under 10 mm, whole millimetres from
 * there, and "under 0.1" for the trace a gauge would not have counted.
 * `null`, not measured, is never a number: the caller words it.
 */
export function formatMm(mm: number, tag: string | null | undefined): { text: string; trace: boolean } {
  if (mm > 0 && mm < 0.05) return { text: (0.1).toLocaleString(tag ?? "en"), trace: true };
  const digits = mm < 9.95 ? 1 : 0;
  return {
    text: mm.toLocaleString(tag ?? "en", { minimumFractionDigits: digits, maximumFractionDigits: digits }),
    trace: false,
  };
}

/** A total at a place, as the answer gives it. */
export interface RainAtLike extends RainWindowLike {
  mm?: number | null;
  doubts: readonly RainDoubt[];
}

/**
 * How a total at a place is to be read:
 *
 * - `unmeasured`: no radar measured any hour of it here. No number.
 * - `least`: hours are missing, so at least this much fell.
 * - `doubtful`: it was near or below freezing, where the radar reads
 *   melting snow as too much and dry snow as too little. The number is
 *   shown, and not to be trusted either way.
 * - `plain`: nothing is against it that changes how the number reads.
 *
 * A stand-in, or no gauge near, is said beside the number and does not
 * change its reading.
 */
export type RainReading = "unmeasured" | "least" | "doubtful" | "plain";

export function readingOf(at: RainAtLike): RainReading {
  if (at.mm === null || at.mm === undefined) return "unmeasured";
  if (at.doubts.includes("cold")) return "doubtful";
  if (at.doubts.includes("incomplete") || !at.complete) return "least";
  return "plain";
}

/** A heavy-rain area as the answer gives it, as far as it is judged here. */
export interface HeavyRainAreaLike {
  hours: number;
  notice: boolean;
  level: "heavy" | "extreme";
  peak_mm: number;
  held_for: readonly RainHeld[];
}

/** The areas found in one window, notices first and the strongest first among each. */
export function areasOf<A extends HeavyRainAreaLike>(areas: readonly A[], hours: number): A[] {
  return areas
    .filter((area) => area.hours === hours)
    .sort((a, b) => Number(b.notice) - Number(a.notice) || b.peak_mm - a.peak_mm);
}

/**
 * Whether an area is a flash flood notice. Only what the answer gives as one
 * and gives no reason against: an area with a reason is held back whatever
 * else it says, so a notice is never made of a doubt.
 */
export function isNotice(area: HeavyRainAreaLike): boolean {
  return area.notice && area.held_for.length === 0;
}

/** How many notices a window has, for the line that says so. */
export function noticeCount(areas: readonly HeavyRainAreaLike[], hours: number): number {
  return areas.filter((area) => area.hours === hours && isNotice(area)).length;
}
