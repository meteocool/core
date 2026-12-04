import assert from "node:assert/strict";
import test from "node:test";
import {
  archiveDayRequest, dayApiPath, dayPage, daysApiPath, escapeHtml, isNotable, keepSeconds, loadCalendar, loadDay,
  pageRegion, recentDaysHtml, RECENT_DAYS, scriptJson, sitemapDays,
} from "../../worker/archivePage.ts";
import type { ApiAnswer, ArchiveDay, ArchiveDaySummary, DayData, DayPageOptions } from "../../worker/archivePage.ts";
import { dayHeading, placeName, regionSummary, stormDetails, stormSpan } from "../../worker/archiveCopy.ts";

/**
 * The archive's day pages as the Worker writes them: the day's words, tags
 * and links, indexed only when the day is worth reading about, and never an
 * indexed empty page when the archive has nothing to say or cannot be asked.
 */

/** 25 November 2026 as the archive summarised it, cut to its first cells and storms. */
const EU_25: ArchiveDay = {
  date: "2026-11-25", final: true, partial: false, strikes: 13497,
  hours: [34, 74, 59, 34, 26, 31, 41, 21, 38, 63, 235, 296, 460, 265, 416, 731, 1587, 1348, 1454, 1842, 1924, 1179, 531, 808],
  storms: 1099, thunderstorms: 160, strong: 28, severe: 4,
  peak: { at: 1795608900, lon: 5.2015, lat: 43.5474 },
  place: { name: "La Fare-les-Oliviers", country_code: "fr" },
  grid_degrees: 0.25,
  cells: [[-30.0, 25.0, 2], [-28.0, 25.0, 1], [-27.75, 25.25, 1]],
  top_storms: [
    {
      id: "01M88YBGP0WYAXPN4QK1T07YWB", born_at: 1795596600, last_seen: 1795614600, peak_at: 1795608900,
      lon: 5.2015, lat: 43.5474, severity: 3, peak_dbz: 69.0, strikes: 802,
      path: [[4.7186, 43.2471], [4.7218, 43.2197]], place: { name: "La Fare-les-Oliviers", country_code: "fr" },
    },
    {
      id: "01M89JNHF05ZCZ8GACK5ZQZFC1", born_at: 1795617900, last_seen: 1795624200, peak_at: 1795622100,
      lon: 5.983, lat: 43.4636, severity: 3, peak_dbz: 66.5, strikes: 72,
      path: [[5.97, 43.3545], [5.9741, 43.4279]], place: { name: "Bras", country_code: "fr" },
    },
    {
      id: "01M89SH8Q0BE18PZ06TR00JPDR", born_at: 1795625100, last_seen: 1795631100, peak_at: 1795627500,
      lon: 6.4796, lat: 43.1788, severity: 3, peak_dbz: 68.5, strikes: 39,
      path: [[6.4515, 43.1148], [6.4866, 43.1948]], place: { name: "La Môle", country_code: "fr" },
    },
  ],
};

/** The same day in North America: lightning over the sea, no storm the radars followed. */
const NA_25: ArchiveDay = {
  date: "2026-11-25", final: true, partial: false, strikes: 27467,
  hours: [933, 585, 522, 567, 761, 1285, 947, 1124, 1072, 1342, 919, 694, 713, 567, 881, 877, 1188, 819, 970, 1345, 1069, 703, 3197, 4387],
  storms: 0, thunderstorms: 0, strong: 0, severe: 0,
  peak: { at: 1795647600, lon: -76.375, lat: 26.375 }, place: null,
  grid_degrees: 0.25, cells: [[-91.25, 15.25, 3], [-91.0, 15.25, 1]], top_storms: [],
};

/** A quiet day: a few strikes, nothing the radars followed. */
function quiet(date: string, strikes = 120): ArchiveDay {
  return {
    date, final: true, partial: false, strikes, hours: new Array(24).fill(0), storms: 3, thunderstorms: 0, strong: 0,
    severe: 0, peak: null, place: null, grid_degrees: 0.25, cells: [], top_storms: [],
  };
}

/** The archive's coverage on 4 December 2026. */
const COVERAGE = { since: 1795413600, until: 1796405100, step_seconds: 300, volumes_since: 1795411800 };

const PRODUCTION: DayPageOptions = {
  origin: "https://meteocool.com",
  canonicalOrigin: "https://meteocool.com",
  previewOrigin: "https://api.meteocool.com",
  region: "eu",
  today: "2026-12-04",
};

const DAY_25: DayData = { date: "2026-11-25", eu: EU_25, na: NA_25, coverage: COVERAGE };

/** A fake archive answering from `answers`, by path; anything else 404, and every ask counted. */
function archive(answers: Record<string, unknown>, failing: string[] = []) {
  const asked: string[] = [];
  const api = async (path: string): Promise<ApiAnswer | null> => {
    asked.push(path);
    if (failing.includes(path)) return null;
    return path in answers ? { status: 200, body: answers[path] } : { status: 404, body: null };
  };
  return { api, asked };
}

/** The JSON of a page's `<script type=...>`. */
function scriptOf(html: string, type: string): unknown {
  const match = new RegExp(`<script type="${type.replace(/[+.]/g, "\\$&")}"[^>]*>(.*?)</script>`, "s").exec(html);
  assert.ok(match, type);
  return JSON.parse(match[1]);
}

/* ---- which page ------------------------------------------------------------ */

test("a day's page is a real UTC day up to today; anything else under /archive/ is a 404", () => {
  const now = new Date("2026-12-04T10:00:00Z");
  assert.deepEqual(archiveDayRequest("/archive/2026-11-25", now), { date: "2026-11-25" });
  assert.deepEqual(archiveDayRequest("/archive/2026-12-04", now), { date: "2026-12-04" });
  for (const path of [
    "/archive/2026-12-05", "/archive/2027-01-01", "/archive/2026-02-30", "/archive/2026-13-01", "/archive/2026-11-5",
    "/archive/yesterday", "/archive/2026-11-25/storms", "/archive/2026-11-25.html", "/archive/%3Cscript%3E",
  ]) {
    assert.deepEqual(archiveDayRequest(path, now), { notFound: true }, path);
  }
  for (const path of ["/archive", "/archive.html", "/", "/archived/2026-11-25"]) {
    assert.equal(archiveDayRequest(path, now), null, path);
  }
});

test("a page shows North America first only when asked", () => {
  assert.equal(pageRegion(new URLSearchParams("region=na")), "na");
  assert.equal(pageRegion(new URLSearchParams("")), "eu");
  assert.equal(pageRegion(new URLSearchParams("region=<script>")), "eu");
});

/* ---- which days count ------------------------------------------------------ */

test("a day is worth indexing with a thunderstorm or 500 strikes in a region", () => {
  assert.equal(isNotable(EU_25), true);
  assert.equal(isNotable(NA_25), true);
  assert.equal(isNotable({ ...quiet("2026-11-24", 120), thunderstorms: 1 }), true);
  assert.equal(isNotable(quiet("2026-11-24", 500)), true);
  assert.equal(isNotable(quiet("2026-11-24", 499)), false);
  assert.equal(isNotable(null), false);
});

/* ---- a day's page ---------------------------------------------------------- */

test("a storm day says what happened, in the title, the description, the heading and the words", () => {
  const page = dayPage(DAY_25, PRODUCTION)!;
  assert.equal(page.indexed, true);
  assert.equal(page.canonical, "https://meteocool.com/archive/2026-11-25");
  assert.match(page.head, /<title>Thunderstorms on 25 November 2026 – Storm Archive \| meteocool<\/title>/);
  const summary = "13,497 lightning strikes in Europe. 160 thunderstorms, 28 of them strong, 4 of those severe; "
    + "the strongest peaked near La Fare-les-Oliviers, France, at 69 dBZ at 12:15 UTC.";
  assert.ok(page.head.includes(`<meta name="description" content="${summary} 27,467 lightning strikes in North America, but no thunderstorms in reach of the radars." />`));
  assert.match(page.ssr, /<h1>Thunderstorms on 25 November 2026<\/h1>/);
  assert.ok(page.ssr.includes(`<p>${summary}</p>`));
  assert.match(page.ssr, /<h2>North America<\/h2>/);
  assert.match(page.ssr, /<strong>Near La Fare-les-Oliviers, France<\/strong>, 08:50–13:50 UTC: peak 69 dBZ at 12:15 UTC · 802 strikes · extreme\./);
  assert.match(page.ssr, /<strong>Near La Môle, France<\/strong>/);
  // Once each, so the shell's own are replaced rather than added to.
  for (const tag of ["<title>", "name=\"description\"", "og:title", "og:description", "og:url", "og:image\"", "twitter:card", "rel=\"canonical\""]) {
    assert.equal(page.head.split(tag).length, 2, tag);
  }
});

test("a storm day links into the map at each storm's peak, and around the day's, while the archive keeps it", () => {
  const page = dayPage(DAY_25, PRODUCTION)!;
  assert.ok(page.ssr.includes(
    "<a href=\"/?layer=radar&amp;latLonZ=43.54740,5.20150,8.00&amp;overlays=cells,lightning,-mesocyclones,-sites,-stations"
      + "&amp;from=20261125T1015Z&amp;to=20261125T1315Z&amp;t=20261125T1215Z&amp;storm=01M88YBGP0WYAXPN4QK1T07YWB\">Open on the map</a>",
  ));
  assert.equal(page.ssr.split("Open on the map").length - 1, 3);
  assert.equal(page.ssr.split("Open the day on the map").length - 1, 2);
  assert.ok(page.ssr.includes("<a href=\"/archive/2026-11-24\" rel=\"prev\">"));
  assert.ok(page.ssr.includes("<a href=\"/archive/2026-11-26\" rel=\"next\">"));
  assert.ok(page.ssr.includes("<a href=\"/archive\">"));
});

test("its card is the map at the day's peak, its structured data a page in the archive with the day's storms", () => {
  const page = dayPage(DAY_25, PRODUCTION)!;
  assert.ok(page.head.includes(
    "<meta property=\"og:image\" content=\"https://api.meteocool.com/v3/preview/og.png?aspectRatio=wide&amp;frame=true"
      + "&amp;latLonZ=43.54740,5.20150,7.00&amp;from=20261125T1015Z&amp;to=20261125T1315Z&amp;t=20261125T1215Z\" />",
  ));
  assert.match(page.head, /<meta name="twitter:card" content="summary_large_image" \/>/);
  assert.match(page.head, /<meta property="og:url" content="https:\/\/meteocool.com\/archive\/2026-11-25" \/>/);

  const data = scriptOf(page.head, "application/ld+json") as Record<string, any>;
  assert.equal(data["@type"], "WebPage");
  assert.equal(data.url, "https://meteocool.com/archive/2026-11-25");
  assert.deepEqual(data.breadcrumb.itemListElement.map((item: any) => [item.name, item.item]), [
    ["meteocool", "https://meteocool.com/"],
    ["Archive", "https://meteocool.com/archive"],
    ["25 November 2026", "https://meteocool.com/archive/2026-11-25"],
  ]);
  assert.equal(data.mainEntity["@type"], "ItemList");
  assert.equal(data.mainEntity.itemListElement.length, 3);
  assert.match(data.mainEntity.itemListElement[0].name, /^Near La Fare-les-Oliviers, France, 08:50–13:50 UTC/);
});

test("the day's summaries are inlined for the page, as the archive sent them", () => {
  const page = dayPage(DAY_25, PRODUCTION)!;
  assert.match(page.data, /^<script type="application\/json" id="archive-day">/);
  assert.deepEqual(scriptOf(page.data, "application/json"), { eu: EU_25, na: NA_25 });
});

test("North America first, when the page is asked for it, with its own link and card", () => {
  const na = { ...NA_25, thunderstorms: 2, top_storms: [] };
  const page = dayPage({ ...DAY_25, na }, { ...PRODUCTION, region: "na" })!;
  assert.ok(page.ssr.indexOf("<h2>North America</h2>") < page.ssr.indexOf("<h2>Europe</h2>"));
  assert.match(page.head, /og:url" content="https:\/\/meteocool.com\/archive\/2026-11-25\?region=na"/);
  assert.match(page.head, /og:image" content="[^"]*latLonZ=26\.37500,-76\.37500,7\.00/);
  // Still one page for search.
  assert.equal(page.canonical, "https://meteocool.com/archive/2026-11-25");
  assert.ok(page.ssr.includes("<a href=\"/archive/2026-11-24?region=na\" rel=\"prev\">"));
});

test("the other region is shown only when it had something to tell", () => {
  const page = dayPage({ ...DAY_25, na: quiet("2026-11-25") }, PRODUCTION)!;
  assert.doesNotMatch(page.ssr, /North America/);
  const lonely = dayPage({ ...DAY_25, eu: null }, PRODUCTION)!;
  assert.match(lonely.ssr, /<h2>North America<\/h2>/);
});

test("a quiet day is served but never indexed", () => {
  const page = dayPage({ date: "2026-12-01", eu: quiet("2026-12-01"), na: quiet("2026-12-01", 499), coverage: COVERAGE }, PRODUCTION)!;
  assert.equal(page.indexed, false);
  assert.equal(page.canonical, null);
  assert.doesNotMatch(page.head, /rel="canonical"/);
  assert.match(page.ssr, /<h1>Lightning on 1 December 2026<\/h1>/);
  assert.match(page.ssr, /120 lightning strikes in Europe, but no thunderstorms in reach of the radars\./);
});

test("no page is indexed where no canonical origin is set", () => {
  const page = dayPage(DAY_25, { ...PRODUCTION, origin: "https://next.meteocool.com", canonicalOrigin: undefined })!;
  assert.equal(page.indexed, false);
  assert.doesNotMatch(page.head, /rel="canonical"/);
  assert.match(page.head, /og:url" content="https:\/\/next.meteocool.com\/archive\/2026-11-25"/);
});

test("a day the archive no longer keeps the radar of keeps its words, without links or a card", () => {
  const later = { ...COVERAGE, since: 1795900000 };
  const page = dayPage({ ...DAY_25, coverage: later }, PRODUCTION)!;
  assert.equal(page.indexed, true);
  assert.doesNotMatch(page.ssr, /Open on the map|Open the day on the map/);
  assert.match(page.ssr, /The radar of this day is no longer kept; its summary is\./);
  assert.match(page.head, /og:image" content="https:\/\/meteocool.com\/assets\/logo.png"/);
  assert.match(page.head, /twitter:card" content="summary"/);
  assert.doesNotMatch(page.head, /og:image:width/);
  // Without the archive's coverage, no links and no note.
  const unknown = dayPage({ ...DAY_25, coverage: null }, PRODUCTION)!;
  assert.doesNotMatch(unknown.ssr, /Open on the map|no longer kept/);
});

test("a day after today has no link", () => {
  const page = dayPage({ ...DAY_25, date: "2026-12-04", eu: { ...EU_25, date: "2026-12-04" } }, PRODUCTION)!;
  assert.doesNotMatch(page.ssr, /rel="next"/);
});

test("a settled day's page is cached a day, a day still counting five minutes", () => {
  assert.equal(dayPage(DAY_25, PRODUCTION)!.cacheControl, "public, max-age=86400");
  assert.equal(dayPage({ ...DAY_25, na: { ...NA_25, final: false } }, PRODUCTION)!.cacheControl, "public, max-age=300");
  // A link about to fall out of the archive would soon open live weather.
  const edge = { ...COVERAGE, since: EU_25.peak!.at - 3600 };
  assert.equal(dayPage({ ...DAY_25, coverage: edge }, PRODUCTION)!.cacheControl, "public, max-age=300");
  // Without the coverage the page has no links, which the next ask may well have.
  assert.equal(dayPage({ ...DAY_25, coverage: null }, PRODUCTION)!.cacheControl, "public, max-age=300");
});

test("a day the archive has nothing of is no page", () => {
  assert.equal(dayPage({ date: "2026-01-01", eu: null, na: null, coverage: COVERAGE }, PRODUCTION), null);
});

test("whatever a place is called, it stays text", () => {
  const evil = { name: "<script>alert(\"x\")</script> & 'co'", country_code: "<b>" };
  const eu: ArchiveDay = {
    ...EU_25,
    place: evil,
    top_storms: [{ ...EU_25.top_storms[0], place: evil, id: "\"><script>" }],
  };
  const page = dayPage({ ...DAY_25, eu }, PRODUCTION)!;
  for (const html of [page.head, page.ssr, page.data]) {
    assert.doesNotMatch(html, /<script>alert/);
    assert.doesNotMatch(html, /<\/script>(?!$)/);
  }
  assert.ok(page.ssr.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;co&#39;"));
  assert.doesNotMatch(page.ssr, /storm=/);
  assert.ok(page.data.includes("\\u003cscript\\u003e"));
  // And the structured data still reads back as the name.
  const data = scriptOf(page.head, "application/ld+json") as Record<string, any>;
  assert.ok(data.mainEntity.itemListElement[0].name.includes("<script>alert(\"x\")</script>"));
  assert.equal(escapeHtml("a\"b"), "a&quot;b");
  assert.equal(scriptJson("</script><!--\u2028"), "\"\\u003c/script\\u003e\\u003c!--\\u2028\"");
});

/* ---- asking the archive ---------------------------------------------------- */

test("a day is asked of both regions and the coverage at once", async () => {
  const { api, asked } = archive({
    [dayApiPath("2026-11-25", "eu")]: EU_25,
    [dayApiPath("2026-11-25", "na")]: NA_25,
    "/v3/archive": COVERAGE,
  });
  const data = await loadDay(api, "2026-11-25");
  assert.deepEqual(data, { date: "2026-11-25", eu: EU_25, na: NA_25, coverage: { since: COVERAGE.since, until: COVERAGE.until, volumes_since: COVERAGE.volumes_since } });
  assert.deepEqual(asked.sort(), ["/v3/archive", "/v3/archive/days/2026-11-25?region=eu", "/v3/archive/days/2026-11-25?region=na"]);
});

test("a region the archive has no summary of is none; a region it could not be asked about fails the day", async () => {
  const eu = { [dayApiPath("2026-11-25", "eu")]: EU_25, "/v3/archive": COVERAGE };
  assert.equal((await loadDay(archive(eu).api, "2026-11-25"))?.na, null);
  assert.deepEqual(await loadDay(archive({}).api, "2026-11-25"), { date: "2026-11-25", eu: null, na: null, coverage: null });
  assert.equal(await loadDay(archive(eu, [dayApiPath("2026-11-25", "na")]).api, "2026-11-25"), "unavailable");
  // Coverage that cannot be had only costs the links.
  const noCoverage = await loadDay(archive({ ...eu }, ["/v3/archive"]).api, "2026-11-25");
  assert.ok(typeof noCoverage === "object");
  assert.equal(noCoverage.coverage, null);
  assert.equal(noCoverage.eu, EU_25);
});

test("an answer that is not a day, or another day's, makes the day unreadable rather than unavailable", async () => {
  for (const body of [{ error: "nope" }, "<html>", undefined, { ...EU_25, strikes: -1 }, { ...EU_25, top_storms: undefined }, { ...EU_25, date: "2026-11-24" }]) {
    const { api } = archive({ [dayApiPath("2026-11-25", "eu")]: body });
    assert.equal(await loadDay(api, "2026-11-25"), "unreadable", JSON.stringify(body ?? null).slice(0, 40));
  }
  // A status that is neither a day nor "none" too.
  const odd = async (path: string): Promise<ApiAnswer | null> => (path === "/v3/archive" ? null : { status: 500, body: null });
  assert.equal(await loadDay(odd, "2026-11-25"), "unreadable");
  // Not reached wins: that one is worth asking again soon.
  const both = async (path: string): Promise<ApiAnswer | null> => (path.includes("region=na") ? null : { status: 500, body: null });
  assert.equal(await loadDay(both, "2026-11-25"), "unavailable");
});

test("a final day is kept a day, anything else five minutes", () => {
  assert.equal(keepSeconds({ status: 200, body: EU_25 }), 86_400);
  assert.equal(keepSeconds({ status: 200, body: { ...EU_25, final: false } }), 300);
  assert.equal(keepSeconds({ status: 404, body: null }), 300);
  assert.equal(keepSeconds({ status: 200, body: { region: "eu", days: [EU_25] } }), 300);
  assert.equal(keepSeconds({ status: 200, body: COVERAGE }), 300);
});

/* ---- the calendar, the archive's page and the sitemap ---------------------- */

/** Sixty days to 4 December 2026, each a storm day in one region or the other, but every third quiet. */
function calendar(): Record<string, unknown> {
  const eu: ArchiveDaySummary[] = [];
  const na: ArchiveDaySummary[] = [];
  for (let i = 0; i < 60; i += 1) {
    const date = new Date(Date.UTC(2026, 9, 6 + i)).toISOString().slice(0, 10);
    const stormy = i % 3 !== 0;
    eu.push({ ...quiet(date), thunderstorms: stormy && i % 2 === 0 ? 4 : 0 });
    na.push({ ...quiet(date, stormy && i % 2 === 1 ? 900 : 30) });
  }
  return { [daysApiPath("eu")]: { region: "eu", days: eu }, [daysApiPath("na")]: { region: "na", days: na } };
}

test("the storm days are both regions' notable days, newest first", async () => {
  const days = await sitemapDays(archive(calendar()).api);
  assert.ok(days);
  assert.equal(days.length, 40);
  assert.equal(days[0], "2026-12-04");
  assert.ok(!days.includes("2026-12-02"));
  assert.deepEqual([...days].sort().reverse(), days);
});

test("the storm days are none rather than half when a region's list cannot be had", async () => {
  assert.equal(await sitemapDays(archive(calendar(), [daysApiPath("na")]).api), null);
  assert.equal(await sitemapDays(archive({ [daysApiPath("eu")]: { region: "eu", days: [] } }).api), null);
  assert.equal(await sitemapDays(archive({ [daysApiPath("eu")]: "<html>", [daysApiPath("na")]: { days: [] } }).api), null);
});

test("the archive's page lists the most recent storm days for crawlers, each a link to its page", async () => {
  const days = (await loadCalendar(archive(calendar()).api))!;
  const html = recentDaysHtml(days);
  const links = [...html.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)];
  assert.equal(links.length, RECENT_DAYS);
  assert.deepEqual([links[0][1], links[0][2]], ["/archive/2026-12-04", "4 December 2026"]);
  assert.match(html, /<h2>Recent storm days<\/h2>/);
  assert.match(html, /4 December 2026<\/a> – Europe: 120 strikes; North America: 900 strikes</);
  assert.match(html, /3 December 2026<\/a> – Europe: 120 strikes, 4 thunderstorms; North America: 30 strikes</);
  assert.doesNotMatch(html, /2 December 2026/);
  assert.equal(recentDaysHtml([]), "");
});

/* ---- the words ------------------------------------------------------------- */

test("the words count right, one and many", () => {
  const one = { ...quiet("2026-11-25", 1), thunderstorms: 1, strong: 1 };
  assert.equal(regionSummary("eu", one, null), "1 lightning strike in Europe. 1 thunderstorm, a strong one.");
  assert.equal(regionSummary("eu", { ...one, strong: 0 }, EU_25.top_storms[0]),
    "1 lightning strike in Europe. 1 thunderstorm; it peaked near La Fare-les-Oliviers, France, at 69 dBZ at 12:15 UTC.");
  assert.equal(regionSummary("na", { ...one, thunderstorms: 3, strong: 0, strikes: 2000 }, null),
    "2,000 lightning strikes in North America. 3 thunderstorms, none of them strong.");
  assert.equal(regionSummary("eu", quiet("2026-11-24", 0), null),
    "A quiet day in Europe: no lightning, and no thunderstorms in reach of the radars.");
  assert.equal(regionSummary("eu", { ...quiet("2026-12-04", 301), final: false, partial: true }, null),
    "301 lightning strikes in Europe, but no thunderstorms in reach of the radars. "
      + "The archive holds only part of this day. The day is not over yet, or only just: these numbers may still grow.");
  assert.equal(regionSummary("eu", { ...quiet("2026-12-04", 301), final: false }, null, false),
    "301 lightning strikes in Europe, but no thunderstorms in reach of the radars.");
});

test("a storm's peak without a place or a reflectivity is told without them", () => {
  const bare = { ...EU_25.top_storms[0], place: null, peak_dbz: null };
  assert.match(regionSummary("eu", EU_25, bare), /the strongest peaked at 12:15 UTC\.$/);
});

test("the heading says what kind of day it was", () => {
  assert.equal(dayHeading("2026-11-25", [EU_25, NA_25]), "Thunderstorms on 25 November 2026");
  assert.equal(dayHeading("2026-11-23", [quiet("2026-11-23", 9723), null]), "Lightning on 23 November 2026");
  assert.equal(dayHeading("2026-01-02", [quiet("2026-01-02", 0), null]), "2 January 2026: a quiet day");
});

test("a place is named with its country, once", () => {
  assert.equal(placeName({ name: "Martigues", country_code: "fr" }), "Martigues, France");
  assert.equal(placeName({ name: "France", country_code: "fr" }), "France");
  assert.equal(placeName({ name: "Stone County", country_code: "us" }), "Stone County, United States");
  assert.equal(placeName({ name: "Nowhere", country_code: null }), "Nowhere");
  assert.equal(placeName({ name: "Nowhere", country_code: "zz9" }), "Nowhere");
  assert.equal(placeName(null), null);
});

test("a storm's life past midnight names its days", () => {
  const late = { ...EU_25.top_storms[0], born_at: 1795649400, last_seen: 1795653600 };
  assert.equal(stormSpan(late, "2026-11-25"), "23:30 – 26 Nov 00:40 UTC");
  assert.equal(stormSpan(EU_25.top_storms[0], "2026-11-25"), "08:50–13:50 UTC");
});

test("a storm born late that peaks after midnight is told at its own day's moment", () => {
  // Born 23:30, at its strongest at 00:15 the next morning.
  const late = { ...EU_25.top_storms[0], born_at: 1795649400, peak_at: 1795652100, last_seen: 1795653600 };
  assert.equal(stormDetails(late, "2026-11-25"), "peak 69 dBZ at 00:15 UTC on 26 Nov · 802 strikes · extreme");
  assert.equal(stormDetails({ ...late, peak_dbz: null }, "2026-11-25"), "peak at 00:15 UTC on 26 Nov · 802 strikes · extreme");
  assert.equal(stormDetails(EU_25.top_storms[0], "2026-11-25"), "peak 69 dBZ at 12:15 UTC · 802 strikes · extreme");
  const one = { ...quiet("2026-11-25", 40), thunderstorms: 1 };
  assert.equal(regionSummary("eu", one, late),
    "40 lightning strikes in Europe. 1 thunderstorm; it peaked near La Fare-les-Oliviers, France, at 69 dBZ at 00:15 UTC on 26 Nov.");
  // Its link opens the map around that moment, not the day's.
  const page = dayPage({ ...DAY_25, eu: { ...EU_25, top_storms: [late] } }, PRODUCTION)!;
  assert.ok(page.ssr.includes("from=20261125T2215Z&amp;to=20261126T0115Z&amp;t=20261126T0015Z&amp;storm="));
  assert.match(page.ssr, /23:30 – 26 Nov 00:40 UTC: peak 69 dBZ at 00:15 UTC on 26 Nov/);
});
