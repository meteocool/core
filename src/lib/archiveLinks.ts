/**
 * Links out of the storm archive's pages: into the map at a past moment, into
 * a flight through it, and to a day's own page.
 *
 * A map link opens the radar map on a past window around a moment, with the
 * storms and the strikes on, the way the app writes such a link itself
 * (lib/deepLink.ts), so the app reads it as it reads its own. The window is
 * kept inside what the archive still covers (`GET /v3/archive`): a link to a
 * moment the archive no longer holds would open the map on live weather
 * instead, so there is none.
 *
 * Import-free and free of browser globals: the Worker writes these links into
 * the day pages it serves (worker/archivePage.ts), and the page writes them
 * too.
 */

/** The regions the archive summarises; Europe is the default and needs no query. */
export type ArchiveRegion = "eu" | "na";
export const ARCHIVE_REGIONS: readonly ArchiveRegion[] = ["eu", "na"];

/** What the archive covers (`GET /v3/archive`): unix seconds on the five-minute grid. */
export interface LinkCoverage {
  since: number;
  until: number;
  /** The oldest step with 3D clouds; null or missing while none are kept. */
  volumes_since?: number | null;
  /** The oldest step with the satellite's clouds whole; null while they are nowhere, missing where it is not said. */
  clouds_since?: number | null;
}

/** A moment and a place: a day's peak, or a storm's. */
export interface LinkMoment {
  /** Unix seconds. */
  at: number;
  lon: number;
  lat: number;
}

/** The grid every step of the archive is on. */
const STEP_S = 300;

/** How much of the radar a map link opens before and after its moment. */
export const WINDOW_BEFORE_S = 2 * 3600;
export const WINDOW_AFTER_S = 3600;

/** The zoom a day's map link opens at: a few hundred kilometres around its peak. */
export const DAY_ZOOM = 7;
/** The zoom a storm's map link opens at: the storm and its neighbours. */
export const STORM_ZOOM = 8;

/** Every overlay of the radar map, the storms and strikes on, the rest off: the app's own spelling. */
const OVERLAYS = "cells,lightning,-mesocyclones,-sites,-stations";

/** A storm id as the map takes it: 26 characters of Crockford base 32. */
const STORM_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** `t` on the five-minute grid, at or before it. */
function onGrid(t: number): number {
  return t - (((t % STEP_S) + STEP_S) % STEP_S);
}

/** A minute as a map link writes it, UTC: `20261125T1015Z`. */
export function linkStamp(unixSeconds: number): string {
  const iso = new Date(unixSeconds * 1000).toISOString();
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}Z`;
}

/** Five decimals is a metre, as the app writes a view; never "-0.00000". */
function fixed(value: number, digits: number): string {
  const text = value.toFixed(digits);
  return /^-0(\.0*)?$/.test(text) ? text.slice(1) : text;
}

/** A past window and the frame shown in it, unix seconds on the grid. */
export interface MapWindow {
  start: number;
  end: number;
  t: number;
}

/**
 * The window a map link opens for a moment: two hours before it to one hour
 * after, on the grid, cut to what the archive covers, with the moment as the
 * frame shown. Null when the moment itself is outside the coverage.
 */
export function mapWindow(at: number, coverage: LinkCoverage): MapWindow | null {
  if (!Number.isFinite(at) || at < coverage.since || at > coverage.until) return null;
  const step = onGrid(at);
  const start = Math.max(step - WINDOW_BEFORE_S, onGrid(coverage.since));
  const end = Math.min(step + WINDOW_AFTER_S, onGrid(coverage.until));
  if (end <= start) return null;
  return { start, end, t: Math.min(Math.max(step, start), end) };
}

/**
 * The radar map at `moment`, root-relative: `/?layer=radar&latLonZ=…&from=…&to=…&t=…`,
 * with `&storm=<id>` to open that storm. Null when the archive no longer
 * covers the moment. A storm id the map would not take is left out.
 */
export function mapLink(
  moment: LinkMoment,
  coverage: LinkCoverage | null,
  options: { storm?: string | null; zoom?: number } = {},
): string | null {
  if (!coverage || !Number.isFinite(moment.lat) || !Number.isFinite(moment.lon)) return null;
  const window = mapWindow(moment.at, coverage);
  if (!window) return null;
  const zoom = options.zoom ?? (options.storm ? STORM_ZOOM : DAY_ZOOM);
  const parts = [
    "layer=radar",
    `latLonZ=${fixed(moment.lat, 5)},${fixed(moment.lon, 5)},${fixed(zoom, 2)}`,
    `overlays=${OVERLAYS}`,
    `from=${linkStamp(window.start)}`,
    `to=${linkStamp(window.end)}`,
    `t=${linkStamp(window.t)}`,
  ];
  if (options.storm && STORM_ID.test(options.storm)) parts.push(`storm=${options.storm}`);
  return `/?${parts.join("&")}`;
}

/**
 * A flight through the 3D clouds at `moment`: `/meteoair.html?fly=<lat>,<lon>&at=<YYYY-MM-DDTHH:MMZ>`,
 * as lib/studio/flightLink.ts reads it. Null unless the archive still keeps
 * the clouds of that moment, the storms' and the satellite's. Whether flights are offered at all is the
 * caller's to ask (`FEATURES.meteoair`).
 */
export function flightLink(moment: LinkMoment, coverage: LinkCoverage | null): string | null {
  const volumesSince = coverage?.volumes_since;
  if (!coverage || volumesSince === null || volumesSince === undefined) return null;
  if (!Number.isFinite(moment.at) || moment.at < volumesSince || moment.at > coverage.until) return null;
  // The satellite's clouds too, whole: a flight draws them under and round the storm.
  if (coverage.clouds_since === null || moment.at < (coverage.clouds_since ?? volumesSince)) return null;
  if (!Number.isFinite(moment.lat) || !Number.isFinite(moment.lon)) return null;
  const at = new Date(onGrid(moment.at) * 1000).toISOString().slice(0, 16) + "Z";
  return `/meteoair.html?fly=${moment.lat.toFixed(4)},${moment.lon.toFixed(4)}&at=${at}`;
}

/** A UTC day as the archive names it: `2026-11-25`. */
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether `text` is a real UTC day, `YYYY-MM-DD` (no 30 February). */
export function isArchiveDay(text: string): boolean {
  const match = DAY.exec(text);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const back = new Date(Date.UTC(year, month - 1, day));
  return back.getUTCFullYear() === year && back.getUTCMonth() === month - 1 && back.getUTCDate() === day;
}

/** The UTC day a moment falls on, `2026-11-25`. */
export function dayOf(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
}

/** The UTC day `days` after `date` (before, for a negative count). */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The archive's own page: `/archive`, or `/archive?region=na`. */
export function archivePath(region: ArchiveRegion = "eu"): string {
  return region === "eu" ? "/archive" : `/archive?region=${region}`;
}

/** A day's page: `/archive/2026-11-25`, or `/archive/2026-11-25?region=na`. */
export function dayPath(date: string, region: ArchiveRegion = "eu"): string {
  return region === "eu" ? `/archive/${date}` : `/archive/${date}?region=${region}`;
}
