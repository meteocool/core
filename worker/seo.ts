/**
 * What search engines are told: which pages to index, under which one URL,
 * and where the list of them is.
 *
 * Only the environment that names a canonical origin (production's
 * meteocool.com, cloudflare.config.ts) is indexed. Every other host's pages answer
 * with a noindex header, so next never competes with the live site;
 * robots.txt still lets them be crawled, since a crawler that may not fetch a
 * page never sees that header and can keep the bare URL indexed.
 *
 * Each page has one URL: `/index.html` and the extensionless names redirect
 * to it, and every page names it as canonical, so a shared link's query
 * (src/lib/shareLink.ts) and app.meteocool.com, where the apps open those
 * links, fold into meteocool.com's root.
 *
 * Kept free of Worker globals beyond Response, so the tests can run it under
 * Node.
 */

import { isArchiveDay } from "../src/lib/archiveLinks";
import { MAP_3D_PATH } from "../src/lib/map3dPath";

/** The storm archive's page, served from archive.html under this one name. */
export const ARCHIVE_PATH = "/archive";

/**
 * The pages worth a search result, by their one URL, and so the only ones
 * Google can pick sitelinks from. The app wrappers (ios.html, android.html)
 * are not among them, nor the imprint and the privacy policy: still served,
 * linked and crawled, but noindexed, so the map's own pages take their place.
 *
 * The archive's day pages (`/archive/2026-11-25`) are indexed too, but only
 * the days worth reading about, which only the day's numbers can tell
 * (archivePage.ts); they are listed in the sitemap by those numbers.
 */
export const INDEXED_PATHS = ["/", MAP_3D_PATH, "/meteoair.html", ARCHIVE_PATH] as const;

/** Another name a page is reached by, and the URL it is redirected to. */
const ALIASES: Record<string, string> = {
  "/index.html": "/",
  "/3d": MAP_3D_PATH,
  "/3d/": MAP_3D_PATH,
  "/meteoair": "/meteoair.html",
  "/meteoair/": "/meteoair.html",
  "/imprint": "/imprint.html",
  "/imprint/": "/imprint.html",
  "/privacy": "/privacy.html",
  "/privacy/": "/privacy.html",
  "/archive.html": ARCHIVE_PATH,
  "/archive/": ARCHIVE_PATH,
};

/** A day's page with a trailing slash, which is redirected to the day's one URL. */
const DAY_WITH_SLASH = /^\/archive\/(\d{4}-\d{2}-\d{2})\/$/;

export const ROBOTS_PATH = "/robots.txt";
export const SITEMAP_PATH = "/sitemap.xml";

/** The 301 for a page's other name, keeping the query, or null for any other URL. */
export function aliasRedirect(url: URL): Response | null {
  const day = DAY_WITH_SLASH.exec(url.pathname);
  const target = day ? `${ARCHIVE_PATH}/${day[1]}` : ALIASES[url.pathname];
  if (target === undefined) return null;
  return new Response(null, {
    status: 301,
    headers: { Location: `${target}${url.search}`, "Cache-Control": "public, max-age=86400" },
  });
}

/** The page's one URL on the canonical origin, without its query; null for a page not indexed. */
export function canonicalUrl(pathname: string, canonicalOrigin: string): string | null {
  const path = ALIASES[pathname] ?? pathname;
  return (INDEXED_PATHS as readonly string[]).includes(path) ? `${canonicalOrigin}${path}` : null;
}

/** Whether a host's pages may be indexed: only the canonical origin's own, by its hostname, whatever the scheme. */
export function isIndexedOrigin(origin: string, canonicalOrigin: string | undefined): boolean {
  return canonicalOrigin !== undefined && new URL(origin).host === new URL(canonicalOrigin).host;
}

export function robotsTxt(origin: string, canonicalOrigin: string | undefined): string {
  const lines = ["User-agent: *", "Allow: /"];
  // A sitemap lists one host's URLs, so only that host names it.
  if (isIndexedOrigin(origin, canonicalOrigin)) lines.push("", `Sitemap: ${canonicalOrigin}${SITEMAP_PATH}`);
  return `${lines.join("\n")}\n`;
}

/**
 * The indexed pages, and the archive's days worth indexing (`2026-11-25`,
 * each a day's page), newest first as given.
 *
 * No lastmod, changefreq or priority: Google ignores the last two, and a
 * lastmod it cannot trust (the map's changes every five minutes) it ignores
 * for the whole file. A day's page has no honest one either: its numbers
 * settle some time after the day ends, and the words around them change with
 * every release.
 */
export function sitemapXml(canonicalOrigin: string, archiveDays: readonly string[] = []): string {
  const paths = [...INDEXED_PATHS, ...archiveDays.filter(isArchiveDay).map((day) => `${ARCHIVE_PATH}/${day}`)];
  const urls = paths.map((path) => `  <url><loc>${canonicalOrigin}${path}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

/**
 * robots.txt or the sitemap for this host, or null for any other path.
 *
 * `archiveDays` lists the archive's days worth indexing, asked only for the
 * sitemap; null when the archive cannot say, and the sitemap then lists the
 * pages alone, for less long, so the days are back at the next ask.
 */
export async function seoFileResponse(
  url: URL,
  canonicalOrigin: string | undefined,
  archiveDays: () => Promise<readonly string[] | null> = async () => [],
): Promise<Response | null> {
  if (url.pathname === ROBOTS_PATH) {
    return new Response(robotsTxt(url.origin, canonicalOrigin), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
    });
  }
  if (url.pathname === SITEMAP_PATH) {
    if (!isIndexedOrigin(url.origin, canonicalOrigin)) return new Response("Not Found", { status: 404 });
    const days = await archiveDays().catch(() => null);
    return new Response(sitemapXml(canonicalOrigin!, days ?? []), {
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": `public, max-age=${days ? 3600 : 300}`,
      },
    });
  }
  return null;
}
