/**
 * The storm archive's pages as the Worker serves them: `/archive`, and one
 * page per UTC day, `/archive/2026-11-25`, both from archive.html.
 *
 * A day's page is the same shell with that day written into it, so a search
 * engine, a link preview and a reader without script all see the day: its
 * title and description, the social tags with a preview card of the map at
 * the day's peak, structured data, and in `#archive-ssr` a summary of each
 * region with its strongest storms and links into the map. The day's
 * summaries are inlined too (`#archive-day`), so the page's script does not
 * ask the archive for them again.
 *
 * Only days worth reading about are indexed: a day with a thunderstorm, or
 * with 500 strikes or more, in either region. A quiet day, a day the archive
 * has no summary of, or a day it could not be asked about is served without
 * an index or a canonical URL, never as an indexed empty page.
 *
 * Everything here is pure: the archive is asked through `ArchiveApi`, which
 * the Worker backs with its cache (index.ts), and the HTML is returned as
 * strings for the Worker's rewriter to put in place. So the tests run it
 * under Node.
 */

import { addDays, archivePath, dayOf, dayPath, isArchiveDay, mapLink } from "../src/lib/archiveLinks";
import type { ArchiveRegion, LinkCoverage } from "../src/lib/archiveLinks";
import { PREVIEW_HEIGHT, PREVIEW_WIDTH, previewPathOf } from "../src/lib/sharePreview";
import {
  dayHeading, longDate, pageTitle, recentDayLine, REGION_NAMES, regionSummary, stormDetails, stormLine,
  stormName, stormSpan, WORDS,
} from "./archiveCopy";

/* ---- what the archive answers (`/v3/archive/days`) ------------------------ */

export interface ArchivePlace {
  name: string;
  country_code: string | null;
}

export interface ArchivePeak {
  at: number;
  lon: number;
  lat: number;
}

/** One day of one region, as the archive's calendar lists it. */
export interface ArchiveDaySummary {
  date: string;
  final: boolean;
  partial: boolean;
  strikes: number;
  hours: number[];
  storms: number;
  thunderstorms: number;
  strong: number;
  severe: number;
  peak: ArchivePeak | null;
  place: ArchivePlace | null;
}

/** One of a day's strongest thunderstorms. */
export interface ArchiveStorm {
  id: string;
  born_at: number;
  last_seen: number;
  peak_at: number;
  lon: number;
  lat: number;
  severity: number;
  peak_dbz: number | null;
  strikes: number;
  path: [number, number][];
  place: ArchivePlace | null;
}

/** One day of one region in full. */
export interface ArchiveDay extends ArchiveDaySummary {
  grid_degrees: number;
  cells: [number, number, number][];
  top_storms: ArchiveStorm[];
}

/**
 * The archive's answer to one path: its status, and for a 200 its parsed body
 * (undefined when that was not JSON). Null when it could not be asked: not
 * reached, too slow, or busy.
 */
export interface ApiAnswer {
  status: number;
  body: unknown;
}

/** Asks the archive's API for a path (`/v3/archive/days?region=eu`). */
export type ArchiveApi = (path: string) => Promise<ApiAnswer | null>;

export const COVERAGE_PATH = "/v3/archive";

export function dayApiPath(date: string, region: ArchiveRegion): string {
  return `/v3/archive/days/${date}?region=${region}`;
}

export function daysApiPath(region: ArchiveRegion): string {
  return `/v3/archive/days?region=${region}`;
}

/** A settled day's summary does not change: kept a day. */
const SETTLED_S = 86_400;
/** Anything that may still change, or a day the archive has no summary of yet: five minutes. */
const FRESH_S = 300;

/** How long the Worker keeps an answer of the archive's: a final day's a day, anything else five minutes. */
export function keepSeconds(answer: ApiAnswer): number {
  const body = answer.body as Partial<ArchiveDaySummary> | null;
  return answer.status === 200 && isObject(body) && typeof body.date === "string" && body.final === true
    ? SETTLED_S
    : FRESH_S;
}

/* ---- reading it ----------------------------------------------------------- */

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function isPlace(value: unknown): value is ArchivePlace | null {
  return value === null || (isObject(value) && typeof value.name === "string"
    && (value.country_code === null || value.country_code === undefined || typeof value.country_code === "string"));
}

function isPeak(value: unknown): value is ArchivePeak | null {
  return value === null || (isObject(value) && isNumber(value.at) && isNumber(value.lon) && isNumber(value.lat));
}

/** A day's summary as the archive sent it, or null for anything that is not one. */
export function readSummary(value: unknown): ArchiveDaySummary | null {
  if (!isObject(value)) return null;
  const ok = typeof value.date === "string" && isArchiveDay(value.date)
    && typeof value.final === "boolean" && typeof value.partial === "boolean"
    && isCount(value.strikes) && isCount(value.storms) && isCount(value.thunderstorms)
    && isCount(value.strong) && isCount(value.severe)
    && Array.isArray(value.hours)
    && isPeak(value.peak ?? null) && isPlace(value.place ?? null);
  return ok ? (value as unknown as ArchiveDaySummary) : null;
}

/** A day in full as the archive sent it (kept whole, for the page), or null. */
export function readDay(value: unknown): ArchiveDay | null {
  const day = readSummary(value);
  if (!day) return null;
  const full = value as Record<string, unknown>;
  return Array.isArray(full.top_storms) && Array.isArray(full.cells) ? (day as ArchiveDay) : null;
}

/** A storm of a day's list, or null for one that is not whole. */
function readStorm(value: unknown): ArchiveStorm | null {
  if (!isObject(value)) return null;
  const ok = typeof value.id === "string" && isNumber(value.born_at) && isNumber(value.last_seen)
    && isNumber(value.peak_at) && isNumber(value.lon) && isNumber(value.lat)
    && isCount(value.severity) && isCount(value.strikes)
    && (value.peak_dbz === null || value.peak_dbz === undefined || isNumber(value.peak_dbz))
    && isPlace(value.place ?? null);
  return ok ? ({ ...value, peak_dbz: value.peak_dbz ?? null, place: value.place ?? null } as ArchiveStorm) : null;
}

/** What the archive covers (`/v3/archive`), or null. */
export function readCoverage(value: unknown): LinkCoverage | null {
  if (!isObject(value) || !isNumber(value.since) || !isNumber(value.until)) return null;
  const volumes = value.volumes_since;
  return { since: value.since, until: value.until, volumes_since: isNumber(volumes) ? volumes : null };
}

/* ---- which page ----------------------------------------------------------- */

/** What a path under `/archive/` asks for: a day, or a 404 for one that is not a day yet. */
export type DayRequest = { date: string } | { notFound: true };

/**
 * The day `pathname` is the page of, or a 404 for anything else under
 * `/archive/`: a malformed date, a day that never was (30 February) or one
 * still to come. Null for a path outside `/archive/`.
 */
export function archiveDayRequest(pathname: string, now: Date): DayRequest | null {
  if (!pathname.startsWith("/archive/")) return null;
  const date = pathname.slice("/archive/".length);
  if (!isArchiveDay(date) || date > dayOf(now.getTime() / 1000)) return { notFound: true };
  return { date };
}

/** The region a page shows first: `?region=na`, else Europe. */
export function pageRegion(params: URLSearchParams): ArchiveRegion {
  return params.get("region") === "na" ? "na" : "eu";
}

/* ---- which days count ----------------------------------------------------- */

/** The strikes that make a day without a thunderstorm worth a page in search. */
export const NOTABLE_STRIKES = 500;

/** Whether a region's day is worth reading about: a thunderstorm, or 500 strikes or more. */
export function isNotable(day: ArchiveDaySummary | null | undefined): boolean {
  return Boolean(day && (day.thunderstorms >= 1 || day.strikes >= NOTABLE_STRIKES));
}

/** A UTC day in both regions, as the calendar lists them. */
export interface CalendarDay {
  date: string;
  eu: ArchiveDaySummary | null;
  na: ArchiveDaySummary | null;
}

/**
 * Both regions' calendars, day by day, newest first; null when either could
 * not be had, so a list is never half the archive's.
 */
export async function loadCalendar(api: ArchiveApi): Promise<CalendarDay[] | null> {
  const [eu, na] = await Promise.all([api(daysApiPath("eu")), api(daysApiPath("na"))]);
  const lists = [eu, na].map((answer) => {
    if (!answer || answer.status !== 200 || !isObject(answer.body) || !Array.isArray(answer.body.days)) return null;
    return answer.body.days.map(readSummary).filter((day): day is ArchiveDaySummary => day !== null);
  });
  if (!lists[0] || !lists[1]) return null;
  const byDate = new Map<string, CalendarDay>();
  for (const [region, days] of [["eu", lists[0]], ["na", lists[1]]] as const) {
    for (const day of days) {
      const entry = byDate.get(day.date) ?? { date: day.date, eu: null, na: null };
      entry[region] = day;
      byDate.set(day.date, entry);
    }
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** The days worth indexing, newest first. */
export function notableDays(calendar: readonly CalendarDay[]): CalendarDay[] {
  return calendar.filter((day) => isNotable(day.eu) || isNotable(day.na));
}

/** The dates of the days worth indexing, newest first, for the sitemap; null when the archive cannot say. */
export async function sitemapDays(api: ArchiveApi): Promise<string[] | null> {
  const calendar = await loadCalendar(api);
  return calendar ? notableDays(calendar).map((day) => day.date) : null;
}

/** How many recent storm days the archive's own page lists for crawlers. */
export const RECENT_DAYS = 30;

/**
 * The archive page's list of the most recent storm days, each a link to its
 * page, for crawlers and readers without script; "" when there is none.
 */
export function recentDaysHtml(calendar: readonly CalendarDay[]): string {
  const days = notableDays(calendar).slice(0, RECENT_DAYS);
  if (!days.length) return "";
  const items = days.map((day) => `<li><a href="${escapeHtml(dayPath(day.date))}">${escapeHtml(longDate(day.date))}</a> – ${escapeHtml(recentDayLine(day))}</li>`);
  return `\n<section id="archive-recent">\n<h2>${escapeHtml(WORDS.recentDays)}</h2>\n<ul>\n${items.join("\n")}\n</ul>\n</section>\n`;
}

/* ---- a day's page --------------------------------------------------------- */

/** What a day's page is made from: both regions' days in full (null where the archive has none) and its coverage. */
export interface DayData {
  date: string;
  eu: ArchiveDay | null;
  na: ArchiveDay | null;
  coverage: LinkCoverage | null;
}

/**
 * Why a day's page cannot be written: the archive could not be asked or
 * failed to answer ("unavailable", worth asking again soon), or answered something that is not
 * the day ("unreadable", which asking again soon will not mend).
 */
export type DayFailure = "unavailable" | "unreadable";

/**
 * The day in both regions, and what the archive covers, asked at once; a
 * failure when either region could not be had. Coverage that cannot be had
 * only costs the page its links into the map.
 */
export async function loadDay(api: ArchiveApi, date: string): Promise<DayData | DayFailure> {
  const [eu, na, coverage] = await Promise.all([
    api(dayApiPath(date, "eu")), api(dayApiPath(date, "na")), api(COVERAGE_PATH),
  ]);
  const read = (answer: ApiAnswer | null): ArchiveDay | null | DayFailure => {
    if (!answer) return "unavailable";
    if (answer.status === 404) return null;
    const day = answer.status === 200 ? readDay(answer.body) : null;
    // A day under another date is not this day's.
    return day && day.date === date ? day : "unreadable";
  };
  const [euDay, naDay] = [read(eu), read(na)];
  if (euDay === "unavailable" || naDay === "unavailable") return "unavailable";
  if (euDay === "unreadable" || naDay === "unreadable") return "unreadable";
  return {
    date,
    eu: euDay,
    na: naDay,
    coverage: coverage?.status === 200 ? readCoverage(coverage.body) : null,
  };
}

export interface DayPageOptions {
  /** The origin the page was asked on, for its own links where no canonical origin is set. */
  origin: string;
  /** The one origin whose pages are indexed; unset, nothing is. */
  canonicalOrigin?: string;
  /** Where the preview cards are drawn. */
  previewOrigin: string;
  /** The region shown first, the page's `?region=`. */
  region: ArchiveRegion;
  /** Today, UTC, `2026-12-04`: the newest day with a page. */
  today: string;
}

/** A day's page, as strings for the rewriter to put in place. */
export interface DayPage {
  /** Whether search engines may index it, under `canonical`. */
  indexed: boolean;
  canonical: string | null;
  /** The head's tags, to replace the shell's title, description and social tags. */
  head: string;
  /** The contents of `#archive-ssr`. */
  ssr: string;
  /** The `#archive-day` script with both regions' days. */
  data: string;
  /** The page's own Cache-Control. */
  cacheControl: string;
}

/** The logo, the picture of a page without a card. */
const LOGO_PATH = "/assets/logo.png";

/** A link into the map that falls out of the archive within this long is not cached as settled. */
const LINK_MARGIN_S = 86_400;

/**
 * The page of a day the archive has a summary of in at least one region; null
 * for a day it has none of.
 */
export function dayPage(data: DayData, options: DayPageOptions): DayPage | null {
  const { date, coverage } = data;
  const other: ArchiveRegion = options.region === "eu" ? "na" : "eu";
  const primary = data[options.region];
  const secondary = data[other];
  if (!primary && !secondary) return null;

  // The region asked for, and the other where it had something to tell.
  const shown: ArchiveRegion[] = primary ? [options.region] : [];
  if (secondary && (!primary || isNotable(secondary))) shown.push(other);

  const indexed = Boolean(options.canonicalOrigin) && (isNotable(data.eu) || isNotable(data.na));
  const base = options.canonicalOrigin ?? options.origin;
  const canonical = indexed ? `${options.canonicalOrigin}${dayPath(date)}` : null;
  const pageUrl = `${base}${dayPath(date, options.region)}`;

  const heading = dayHeading(date, [data.eu, data.na]);
  const summary = (region: ArchiveRegion, notes: boolean) => {
    const day = data[region]!;
    return regionSummary(region, day, topStorms(day)[0] ?? null, notes);
  };
  const summaries = shown.map((region) => summary(region, true));
  // A search result's few words: the region with something to tell first, and
  // the numbers alone.
  const description = [...shown]
    .sort((a, b) => Number(isNotable(data[b])) - Number(isNotable(data[a])))
    .map((region) => summary(region, false))
    .join(" ");

  // The card: the map at the peak of the region asked for, or of the other
  // where that one was quiet; the logo where the archive no longer has either.
  const withCard = [options.region, other]
    .map((region) => ({ region, link: data[region]?.peak ? mapLink(data[region]!.peak!, coverage) : null }))
    .filter((card) => card.link !== null);
  const cardLink = (withCard.find((card) => isNotable(data[card.region])) ?? withCard[0])?.link ?? null;
  const image = cardLink
    ? `${options.previewOrigin}${previewPathOf(new URLSearchParams(cardLink.split("?")[1]))}`
    : `${base}${LOGO_PATH}`;

  const title = pageTitle(heading);
  const head = [
    `<title>${escapeHtml(title)}</title>`,
    meta("name", "description", description),
    meta("property", "og:site_name", WORDS.site),
    meta("property", "og:type", "website"),
    meta("property", "og:locale", "en_US"),
    meta("property", "og:title", heading),
    meta("property", "og:description", description),
    meta("property", "og:url", pageUrl),
    meta("property", "og:image", image),
    ...(cardLink ? [meta("property", "og:image:width", String(PREVIEW_WIDTH)), meta("property", "og:image:height", String(PREVIEW_HEIGHT))] : []),
    meta("name", "twitter:card", cardLink ? "summary_large_image" : "summary"),
    meta("name", "twitter:title", heading),
    meta("name", "twitter:description", description),
    ...(canonical ? [`<link rel="canonical" href="${escapeHtml(canonical)}" />`] : []),
    `<script type="application/ld+json">${scriptJson(structuredData(data, shown, { heading, description, base, pageUrl }))}</script>`,
  ].join("\n");

  const sections = shown.map((region, i) => regionSection(region, data[region]!, coverage, summaries[i], date));
  const before = addDays(date, -1);
  const after = addDays(date, 1);
  const more = [
    `<a href="${escapeHtml(dayPath(before, options.region))}" rel="prev">${escapeHtml(WORDS.dayBefore)}</a>`,
    `<a href="${escapeHtml(archivePath(options.region))}">${escapeHtml(WORDS.allDays)}</a>`,
    // No link into the future: a day still to come is not a page yet.
    ...(after <= options.today
      ? [`<a href="${escapeHtml(dayPath(after, options.region))}" rel="next">${escapeHtml(WORDS.dayAfter)}</a>`]
      : []),
  ];
  const ssr = [
    `<nav aria-label="Breadcrumb"><a href="/">${escapeHtml(WORDS.site)}</a> › <a href="${escapeHtml(archivePath(options.region))}">${escapeHtml(WORDS.archive)}</a> › ${escapeHtml(longDate(date))}</nav>`,
    `<h1>${escapeHtml(heading)}</h1>`,
    ...sections,
    `<p><small>${escapeHtml(WORDS.utcNote)}</small></p>`,
    `<nav aria-label="${escapeHtml(WORDS.allDays)}">${more.join(" · ")}</nav>`,
  ].join("\n");

  // Settled: every region's day final, the archive's coverage known (without
  // it the page has no links into the map, which the next ask may well have),
  // and no link on the page about to fall out of the archive, which would
  // open the map on live weather instead.
  const moments = shown.flatMap((region) => {
    const day = data[region]!;
    return [day.peak?.at, ...topStorms(day).map((storm) => storm.peak_at)].filter(isNumber);
  });
  const fragile = coverage !== null && moments.some((at) => at >= coverage.since && at < coverage.since + LINK_MARGIN_S);
  const settled = coverage !== null && [data.eu, data.na].every((day) => !day || day.final) && !fragile;

  return {
    indexed,
    canonical,
    head,
    ssr,
    data: dayDataScript(data.eu, data.na),
    cacheControl: `public, max-age=${settled ? SETTLED_S : FRESH_S}`,
  };
}

/** The `#archive-day` script: both regions' days as the archive sent them, null where it has none. */
export function dayDataScript(eu: ArchiveDay | null, na: ArchiveDay | null): string {
  return `<script type="application/json" id="archive-day">${scriptJson({ eu, na })}</script>`;
}

/** A day's top storms that are whole, strongest first. */
function topStorms(day: ArchiveDaySummary): ArchiveStorm[] {
  const storms = (day as Partial<ArchiveDay>).top_storms;
  return Array.isArray(storms) ? storms.map(readStorm).filter((storm): storm is ArchiveStorm => storm !== null) : [];
}

function regionSection(
  region: ArchiveRegion,
  day: ArchiveDay,
  coverage: LinkCoverage | null,
  summary: string,
  date: string,
): string {
  const parts = [`<section>`, `<h2>${escapeHtml(REGION_NAMES[region])}</h2>`, `<p>${escapeHtml(summary)}</p>`];
  const dayLink = day.peak ? mapLink(day.peak, coverage) : null;
  if (dayLink) parts.push(`<p><a href="${escapeHtml(dayLink)}">${escapeHtml(WORDS.openDay)}</a></p>`);
  else if (coverage && day.peak && day.peak.at < coverage.since) parts.push(`<p>${escapeHtml(WORDS.noLongerKept)}</p>`);
  const storms = topStorms(day);
  if (storms.length) {
    const items = storms.map((storm) => {
      const link = mapLink({ at: storm.peak_at, lon: storm.lon, lat: storm.lat }, coverage, { storm: storm.id });
      const open = link ? ` <a href="${escapeHtml(link)}">${escapeHtml(WORDS.openStorm)}</a>` : "";
      return `<li><strong>${escapeHtml(stormName(storm))}</strong>, ${escapeHtml(stormSpan(storm, date))}: ${escapeHtml(stormDetails(storm, date))}.${open}</li>`;
    });
    parts.push(`<h3>${escapeHtml(WORDS.topStorms)}</h3>`, `<ol>`, ...items, `</ol>`);
  }
  parts.push(`</section>`);
  return parts.join("\n");
}

/** The page as schema.org has it: a page in the archive, with the day's strongest storms. */
function structuredData(
  data: DayData,
  shown: readonly ArchiveRegion[],
  page: { heading: string; description: string; base: string; pageUrl: string },
): object {
  const storms = shown.flatMap((region) => topStorms(data[region]!));
  return {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: page.heading,
    description: page.description,
    url: page.pageUrl,
    inLanguage: "en",
    isPartOf: { "@type": "WebSite", name: WORDS.site, url: `${page.base}/` },
    breadcrumb: {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: WORDS.site, item: `${page.base}/` },
        { "@type": "ListItem", position: 2, name: WORDS.breadcrumbArchive, item: `${page.base}${archivePath()}` },
        { "@type": "ListItem", position: 3, name: longDate(data.date), item: `${page.base}${dayPath(data.date)}` },
      ],
    },
    ...(storms.length ? {
      mainEntity: {
        "@type": "ItemList",
        name: `${WORDS.topStorms}, ${longDate(data.date)}`,
        itemListElement: storms.map((storm, i) => ({
          "@type": "ListItem", position: i + 1, name: stormLine(storm, data.date),
        })),
      },
    } : {}),
  };
}

/* ---- escaping ------------------------------------------------------------- */

/** Text for an element's content or a quoted attribute. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function meta(key: "name" | "property", name: string, content: string): string {
  return `<meta ${key}="${name}" content="${escapeHtml(content)}" />`;
}

/**
 * JSON inside a <script>: nothing in it can close the element or open a
 * comment, whatever the archive's strings hold.
 */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll(" ", "\\u2028")
    .replaceAll(" ", "\\u2029");
}
