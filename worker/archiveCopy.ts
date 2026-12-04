/**
 * The words of the storm archive's day pages as the Worker writes them
 * (archivePage.ts): what search engines read and a reader sees before the
 * page's script is up. English, one URL per day; the page itself speaks the
 * reader's language once it runs.
 *
 * Every time here is UTC, said so, since the day is a UTC day and nothing on
 * the server knows the reader's zone. Plain text throughout: the page builder
 * escapes it.
 *
 * Kept free of Worker globals, so the tests can run it under Node.
 */

import type { ArchiveDaySummary, ArchivePlace, ArchiveStorm } from "./archivePage";
import type { ArchiveRegion } from "../src/lib/archiveLinks";

const NUMBER = new Intl.NumberFormat("en");

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export const REGION_NAMES: Record<ArchiveRegion, string> = { eu: "Europe", na: "North America" };

/** The highest severity a storm reached, as the map's key names it. */
export const SEVERITY_WORDS = ["weak", "moderate", "strong", "extreme"] as const;

export const WORDS = {
  site: "meteocool",
  archive: "Storm archive",
  breadcrumbArchive: "Archive",
  topStorms: "The strongest thunderstorms",
  openDay: "Open the day on the map",
  openStorm: "Open on the map",
  dayBefore: "The day before",
  dayAfter: "The day after",
  allDays: "Every day the archive keeps",
  recentDays: "Recent storm days",
  utcNote: "Days run midnight to midnight UTC, and the times here are UTC.",
  noLongerKept: "The radar of this day is no longer kept; its summary is.",
  partial: "The archive holds only part of this day.",
  counting: "The day is not over yet, or only just: these numbers may still grow.",
} as const;

/** `1,234`. */
export function count(n: number): string {
  return NUMBER.format(n);
}

/** `1 thunderstorm`, `2 thunderstorms`. */
function counted(n: number, one: string, many: string): string {
  return `${count(n)} ${n === 1 ? one : many}`;
}

/** `25 November 2026` for `2026-11-25`. */
export function longDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** `10:15`, UTC. */
export function utcClock(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(11, 16);
}

/** `25 Nov`, the UTC day of a moment. */
function utcShortDay(unixSeconds: number): string {
  const iso = new Date(unixSeconds * 1000).toISOString();
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)}`;
}

/** Whether a moment falls on `date`, a UTC day. */
function isOnDay(unixSeconds: number, date: string): boolean {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10) === date;
}

/** `25 Nov 10:15`, UTC: a moment on another day than the page's. */
function utcDayClock(unixSeconds: number): string {
  return `${utcShortDay(unixSeconds)} ${utcClock(unixSeconds)}`;
}

/**
 * `at 10:15 UTC`, or `at 00:20 UTC on 26 Nov` for a moment past the page's
 * day: a storm born late in the evening can peak after midnight.
 */
function atMoment(unixSeconds: number, date: string): string {
  const clock = `at ${utcClock(unixSeconds)} UTC`;
  return isOnDay(unixSeconds, date) ? clock : `${clock} on ${utcShortDay(unixSeconds)}`;
}

/** A country's English name by its ISO code, or null for a code that names none. */
function countryName(code: string | null): string | null {
  if (!code || !/^[a-z]{2}$/i.test(code)) return null;
  try {
    const name = new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase());
    return name && name !== code.toUpperCase() ? name : null;
  } catch {
    return null;
  }
}

/** `La Fare-les-Oliviers, France`; a country alone (a point at sea) once. */
export function placeName(place: ArchivePlace | null): string | null {
  if (!place?.name) return null;
  const country = countryName(place.country_code);
  return country && country !== place.name ? `${place.name}, ${country}` : place.name;
}

/** The page's heading: what kind of day it was, by both regions together. */
export function dayHeading(date: string, days: ReadonlyArray<ArchiveDaySummary | null>): string {
  const present = days.filter((day): day is ArchiveDaySummary => day !== null);
  if (present.some((day) => day.thunderstorms > 0)) return `Thunderstorms on ${longDate(date)}`;
  if (present.some((day) => day.strikes > 0)) return `Lightning on ${longDate(date)}`;
  return `${longDate(date)}: a quiet day`;
}

/** The browser tab's and the search result's title. */
export function pageTitle(heading: string): string {
  return `${heading} – Storm Archive | meteocool`;
}

/**
 * A region's day in a few sentences: its strikes, its thunderstorms and how
 * many were strong or severe, and where and when the strongest peaked; then,
 * with `notes`, whether the archive holds all of the day and whether its
 * numbers are settled. `strongest` is the day's first top storm, where the
 * day has its details.
 */
export function regionSummary(
  region: ArchiveRegion,
  day: ArchiveDaySummary,
  strongest: ArchiveStorm | null,
  notes = true,
): string {
  const where = REGION_NAMES[region];
  const sentences: string[] = [];
  if (day.thunderstorms === 0) {
    sentences.push(day.strikes === 0
      ? `A quiet day in ${where}: no lightning, and no thunderstorms in reach of the radars.`
      : `${counted(day.strikes, "lightning strike", "lightning strikes")} in ${where}, but no thunderstorms in reach of the radars.`);
  } else {
    sentences.push(`${counted(day.strikes, "lightning strike", "lightning strikes")} in ${where}.`);
    const storms = counted(day.thunderstorms, "thunderstorm", "thunderstorms");
    const strong = day.thunderstorms === 1
      ? day.strong ? (day.severe ? ", a severe one" : ", a strong one") : ""
      : day.strong === 0 ? ", none of them strong"
        : `, ${count(day.strong)} of them strong${day.severe ? `, ${count(day.severe)} of those severe` : ""}`;
    const peak = strongest ? stormPeak(strongest, day.thunderstorms === 1 ? "it" : "the strongest", day.date) : "";
    sentences.push(`${storms}${strong}${peak ? `; ${peak}` : ""}.`);
  }
  if (notes && day.partial) sentences.push(WORDS.partial);
  if (notes && !day.final) sentences.push(WORDS.counting);
  return sentences.join(" ");
}

/** `the strongest peaked near Martigues, France, at 69 dBZ at 10:15 UTC`, on `date`'s page. */
function stormPeak(storm: ArchiveStorm, subject: string, date: string): string {
  const place = placeName(storm.place);
  const parts = [`${subject} peaked`];
  if (place) parts.push(` near ${place},`);
  if (storm.peak_dbz !== null && Number.isFinite(storm.peak_dbz)) parts.push(` at ${Math.round(storm.peak_dbz)} dBZ`);
  parts.push(` ${atMoment(storm.peak_at, date)}`);
  return parts.join("");
}

/** A top storm's name in the list: where it peaked. */
export function stormName(storm: ArchiveStorm): string {
  const place = placeName(storm.place);
  return place ? `Near ${place}` : "A thunderstorm";
}

/** `08:50–13:50 UTC`, the days named where the storm's life leaves the page's. */
export function stormSpan(storm: ArchiveStorm, date: string): string {
  const onDay = (t: number) => isOnDay(t, date);
  if (onDay(storm.born_at) && onDay(storm.last_seen)) {
    return `${utcClock(storm.born_at)}–${utcClock(storm.last_seen)} UTC`;
  }
  const end = (t: number) => (onDay(t) ? utcClock(t) : utcDayClock(t));
  return `${end(storm.born_at)} – ${end(storm.last_seen)} UTC`;
}

/** A top storm's numbers on `date`'s page: `peak 69 dBZ at 10:15 UTC · 802 strikes · extreme`. */
export function stormDetails(storm: ArchiveStorm, date: string): string {
  const peak = storm.peak_dbz !== null && Number.isFinite(storm.peak_dbz)
    ? `peak ${Math.round(storm.peak_dbz)} dBZ ${atMoment(storm.peak_at, date)}`
    : `peak ${atMoment(storm.peak_at, date)}`;
  const severity = SEVERITY_WORDS[storm.severity] ?? null;
  return [peak, counted(storm.strikes, "strike", "strikes"), severity].filter(Boolean).join(" · ");
}

/** A top storm in one line, for the structured data. */
export function stormLine(storm: ArchiveStorm, date: string): string {
  return `${stormName(storm)}, ${stormSpan(storm, date)}: ${stormDetails(storm, date)}`;
}

/** A day in the archive page's list of recent storm days: `Europe: 13,497 strikes, 160 thunderstorms`. */
export function recentDayLine(days: Partial<Record<ArchiveRegion, ArchiveDaySummary | null>>): string {
  const parts: string[] = [];
  for (const region of ["eu", "na"] as const) {
    const day = days[region];
    if (!day || (day.strikes === 0 && day.thunderstorms === 0)) continue;
    const storms = day.thunderstorms ? `, ${counted(day.thunderstorms, "thunderstorm", "thunderstorms")}` : "";
    parts.push(`${REGION_NAMES[region]}: ${counted(day.strikes, "strike", "strikes")}${storms}`);
  }
  return parts.join("; ");
}
