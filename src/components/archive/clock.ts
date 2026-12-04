/**
 * The reader's clock, for the page's hours and times: their own time zone,
 * with its short name, where it is whole hours off UTC on every day kept,
 * which almost every zone is; UTC, and saying so, where it is not (an hour of
 * the archive is a UTC hour, and half of one cannot be moved).
 *
 * A zone's name is a day's or a moment's own: a day in summer is CEST where
 * one in winter is CET. A moment on another day of the reader's calendar than
 * the UTC day it belongs to (a storm that peaked after midnight, a reader far
 * west of UTC) says which day.
 */
import { dayWords, hourShift } from "../../lib/archiveDays";

export interface ReaderClock {
  /** The hours and times are UTC's, not the reader's. */
  utc: boolean;
  /**
   * The zone's name over every day kept: its short name where that is the
   * same on all of them (`CET`, `UTC`), else its name for the whole year
   * (`Central European Time`).
   */
  zone: string;
  /** The zone's short name on a UTC day, at its noon: `CET`, `CEST`, `GMT+1`, `UTC`. */
  zoneOf(date: string): string;
  /** The zone's short name at a moment. */
  zoneAt(unixSeconds: number): string;
  /** Minutes the clock is ahead of UTC on a UTC day (0 for UTC). */
  offsetOf(date: string): number;
  /** A moment as the clock shows it: `13:50`, `1:50 PM`. */
  time(unixSeconds: number): string;
  /**
   * A moment of the UTC day `date` as the clock shows it, with its zone's
   * name where `withZone`, and the day on the clock where that is another:
   * `13:50`, `13:50 CET`, `00:15 CET (26 Nov)`.
   */
  timeOn(unixSeconds: number, date: string, withZone?: boolean): string;
  /** An hour of the clock's day as a label: `18`, `6 PM`. */
  hour(hour: number): string;
}

/** Minutes the browser's zone is ahead of UTC at noon UTC on `date`. */
function browserOffset(date: string): number {
  const offset = -new Date(`${date}T12:00:00Z`).getTimezoneOffset();
  return offset === 0 ? 0 : offset;
}

/** The zone's name at `moment` in `style`; null where the browser cannot say. */
function zoneName(locale: string, moment: Date, style: "short" | "longGeneric", timeZone?: string): string | null {
  try {
    return new Intl.DateTimeFormat(locale, { timeZoneName: style, timeZone })
      .formatToParts(moment)
      .find((part) => part.type === "timeZoneName")?.value ?? null;
  } catch {
    return null;
  }
}

export function readerClock(locale: string, dates: readonly string[]): ReaderClock {
  const sample = dates.length ? dates : [new Date().toISOString().slice(0, 10)];
  const utc = sample.some((date) => hourShift(browserOffset(date)) === null);
  const timeZone = utc ? "UTC" : undefined;
  const names = new Map<string, string>();
  const zoneAt = (unixSeconds: number): string => {
    if (utc) return "UTC";
    const moment = new Date(unixSeconds * 1000);
    // Zones change on the hour: one lookup an hour is enough.
    const key = String(Math.floor(unixSeconds / 3600));
    let name = names.get(key);
    if (name === undefined) {
      name = zoneName(locale, moment, "short", timeZone) ?? "UTC";
      names.set(key, name);
    }
    return name;
  };
  const zoneOf = (date: string): string => zoneAt(Date.parse(`${date}T12:00:00Z`) / 1000);
  const shortNames = new Set(sample.map(zoneOf));
  const zone = shortNames.size <= 1
    ? zoneOf(sample[sample.length - 1])
    : zoneName(locale, new Date(`${sample[sample.length - 1]}T12:00:00Z`), "longGeneric", timeZone)
      ?? zoneOf(sample[sample.length - 1]);
  const times = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone });
  const hours = new Intl.DateTimeFormat(locale, { hour: "numeric", timeZone: "UTC" });
  // The clock's calendar day of a moment, as `2026-11-26`.
  const days = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone });
  const dayAt = (unixSeconds: number): string => {
    const parts = days.formatToParts(new Date(unixSeconds * 1000));
    const part = (type: string) => parts.find((each) => each.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  };
  const time = (unixSeconds: number) => times.format(new Date(unixSeconds * 1000));
  return {
    utc,
    zone,
    zoneOf,
    zoneAt,
    offsetOf: (date) => (utc ? 0 : browserOffset(date)),
    time,
    timeOn: (unixSeconds, date, withZone = false) => {
      const on = dayAt(unixSeconds);
      const shown = withZone ? `${time(unixSeconds)} ${zoneAt(unixSeconds)}` : time(unixSeconds);
      return on === date ? shown : `${shown} (${dayWords(on, locale, "short")})`;
    },
    // Any day's hour, written as the clock writes hours.
    hour: (hour) => hours.format(new Date(Date.UTC(2026, 0, 1, ((hour % 24) + 24) % 24))),
  };
}
