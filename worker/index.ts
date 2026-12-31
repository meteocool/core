/**
 * The Worker in front of the static build.
 *
 * Its one job is OpenGraph: a shared meteocool link should preview as the map
 * at the shared location, in the sharer's language, and those tags have to be
 * in the HTML when a crawler fetches it, since no scraper runs the app to find
 * out where it was pointed. So the tags are injected per request from `latLonZ` and
 * `share_lang` rather than baked into index.html.
 *
 * Replaces functions/_middleware.js, which did the same thing as a Cloudflare
 * Pages Function. Two things changed in the move: the meta-tag HTML is built as
 * a local instead of held in module scope (the Pages version wrote to a
 * module-level `ogtag` on every request, so two overlapping requests could swap
 * each other's language), and the rewriter only runs when the response is HTML.
 *
 * It also forwards the native apps' API calls to this environment's backend
 * (api.ts), answers the files that open shared links in the apps
 * (appLinks.ts), the byte ranges a streamed soundtrack asks for
 * (ranges.ts), and what search engines are told about each page (seo.ts).
 * And it serves the storm archive's pages, `/archive` and one per day,
 * writing each day into the page as it goes (archivePage.ts).
 */

import {
  appApiRequest,
  isApiAsk,
  isAppApiPath,
  isAppApiRead,
  isAppDataPath,
  isPreviewRead,
  isVolumePath,
  volumeRedirect,
} from "./api";
import { appLinksResponse } from "./appLinks";
import { isStreamedPath, withByteRange } from "./ranges";
import { alternateLocales, previewCopy } from "./previewCopy";
import { aliasRedirect, ARCHIVE_PATH, canonicalUrl, isIndexedOrigin, seoFileResponse, SITEMAP_PATH } from "./seo";
import {
  archiveDayRequest, dayPage, keepSeconds, loadCalendar, loadDay, pageRegion, recentDaysHtml,
  sitemapDays,
} from "./archivePage";
import type { ApiAnswer, ArchiveApi } from "./archivePage";
import { dayOf } from "../src/lib/archiveLinks";
import { CHASE_PATH } from "../src/lib/chase/link";
import { FLIGHT_CARD, flightCardPathOf, PREVIEW_HEIGHT, PREVIEW_WIDTH, previewPathOf } from "../src/lib/sharePreview";

interface Env {
  ASSETS: Fetcher;
  /**
   * Origin serving `/v3/preview/og.png`, set per mode in cloudflare.config.ts.
   * A hardcoded default would have next advertising another environment's
   * preview image in its OpenGraph tags. Falls back to production so a deploy
   * that forgets the var behaves as it always did.
   */
  PREVIEW_ORIGIN?: string;
  /**
   * The preview Worker, which the apps' preview requests are handed to,
   * addressed to PREVIEW_ORIGIN (api.ts). Unbound, those paths 404.
   */
  PREVIEW?: Fetcher;
  /**
   * Origin of the API this environment's build talks to, set per mode
   * in cloudflare.config.ts. The apps' API calls are forwarded there (api.ts).
   * Unset, nothing is forwarded and those paths 404, so a missing var shows up
   * as failed registrations rather than registrations on the wrong backend.
   */
  API_ORIGIN?: string;
  /**
   * Origin of this environment's data service, which the iOS app's AR view
   * reads through this hostname (api.ts). Unset, those paths 404.
   */
  DATA_ORIGIN?: string;
  /** Origin of this environment's asset host, where storm volumes live. */
  ASSET_ORIGIN?: string;
  /**
   * The one origin whose pages are indexed, which every hostname of this
   * environment names as its pages' canonical URL (seo.ts). Production's
   * alone: unset, as on next, every page is noindexed.
   */
  CANONICAL_ORIGIN?: string;
}

const DEFAULT_PREVIEW_ORIGIN = "https://api.meteocool.com";

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;");
}

function metaTags(
  url: string,
  params: URLSearchParams,
  lang: string | null,
  previewOrigin: string,
): string {
  const copy = previewCopy(lang);
  const alternates = alternateLocales(copy)
    .map((locale) => `<meta property="og:locale:alternate" content="${locale}" />`)
    .join("\n      ");
  // The same card the share dialog shows the sender (src/lib/sharePreview.ts):
  // the link's view, at the moment it shows.
  const preview = `${previewOrigin}${previewPathOf(params)}`;

  return `
      <meta property="og:title" content="${escapeAttribute(copy.title)}" />
      <meta property="og:description" content="${escapeAttribute(copy.description)}" />
      <meta property="og:locale" content="${copy.locale}" />
      ${alternates}
      <meta property="og:type" content="website" />
      <meta property="og:url" content="${escapeAttribute(url)}" />
      <meta property="og:image" content="${escapeAttribute(preview)}" />
      <meta property="og:image:height" content="${PREVIEW_HEIGHT}" />
      <meta property="og:image:width" content="${PREVIEW_WIDTH}" />

      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content="${escapeAttribute(copy.title)}" />
      <meta name="twitter:description" content="${escapeAttribute(copy.description)}" />

      <meta name="description" content="${escapeAttribute(copy.description)}" />
    `;
}

/**
 * An HTML page as search engines should see it, with `tags` added to its
 * head: an indexed page on production's hostnames with its canonical link,
 * and any other noindexed. Anything but HTML passes through untouched.
 */
function forSearch(response: Response, url: URL, env: Env, tags = ""): Response {
  if (!(response.headers.get("Content-Type") ?? "").includes("text/html")) return response;

  const canonical = env.CANONICAL_ORIGIN ? canonicalUrl(url.pathname, env.CANONICAL_ORIGIN) : null;
  const head = `${tags}${canonical ? `<link rel="canonical" href="${escapeAttribute(canonical)}" />\n` : ""}`;
  const page = head
    ? new HTMLRewriter().on("head", { element: (element) => { element.append(head, { html: true }); } }).transform(response)
    : response;
  // A page without one URL to fold into: next's, the apps' wrappers, and the
  // imprint and privacy policy, kept out of search results (seo.ts).
  return canonical ? page : withHeader(page, "X-Robots-Tag", "noindex");
}

function withHeader(response: Response, name: string, value: string): Response {
  const copy = new Response(response.body, response);
  copy.headers.set(name, value);
  return copy;
}

/* ---- a flight's link ------------------------------------------------------ */

/** The page a flight's link opens on (src/lib/studio/flightLink.ts). */
const FLIGHT_PAGE_PATH = "/meteoair.html";
/** What a flight's link says as it unfurls: sent by someone, to be flown again. */
const FLIGHT_LINK_COPY = {
  title: "Fly into this storm with me · meteoair",
  description: "Real radar clouds in 3D. The link takes off from the moment I shared it: the same place, level and speed.",
};

/** The flight page's own picture as tags, on the page's own host: its own, and every flight link's. */
function flightPageCard(url: URL): string {
  return `
      <meta property="og:image" content="${escapeAttribute(`${url.origin}${FLIGHT_CARD.path}`)}" />
      <meta property="og:image:width" content="${FLIGHT_CARD.width}" />
      <meta property="og:image:height" content="${FLIGHT_CARD.height}" />
      <meta property="og:image:alt" content="meteoair: an A320 flying past a rain storm, its radar echoes outlined in the clouds" />
    `;
}

/**
 * A flight's link (`/meteoair.html?fly=…`) as a messenger unfurls it: words
 * for a link a friend sent, with the flight page's picture. The page's own
 * tags give way to these; the page without a flight keeps its own.
 */
async function flightLinkPage(request: Request, url: URL, env: Env): Promise<Response> {
  const response = await staticFile(request, env);
  if (!flightCardPathOf(url.searchParams) || !(response.headers.get("Content-Type") ?? "").includes("text/html")) {
    return forSearch(response, url, env, flightPageCard(url));
  }
  const tags = `
      <meta property="og:type" content="website" />
      <meta property="og:title" content="${escapeAttribute(FLIGHT_LINK_COPY.title)}" />
      <meta property="og:description" content="${escapeAttribute(FLIGHT_LINK_COPY.description)}" />
      <meta property="og:url" content="${escapeAttribute(url.href)}" />
      ${flightPageCard(url)}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content="${escapeAttribute(FLIGHT_LINK_COPY.title)}" />
      <meta name="twitter:description" content="${escapeAttribute(FLIGHT_LINK_COPY.description)}" />
    `;
  const remove = { element: (element: Element) => { element.remove(); } };
  const bare = new HTMLRewriter().on("meta[property^=\"og:\"]", remove).on("meta[name^=\"twitter:\"]", remove).transform(response);
  return forSearch(bare, url, env, tags);
}

/* ---- the storm archive's pages ------------------------------------------- */

/**
 * How long a page waits for the archive before it is served without it: not
 * long, since the page's script can still ask the archive itself, and a
 * reader should not stare at nothing while a backend hangs.
 */
const ARCHIVE_TIMEOUT_MS = 2000;

/**
 * How long the archive is taken to be down once it was not reached, so the
 * pages asked for meanwhile are served at once rather than each waiting out
 * the timeout again.
 */
const ARCHIVE_DOWN_S = 60;

/**
 * Where the archive's answers are kept in the cache: under the Worker's own
 * origin and a path no page has, never the API's own URL, which the page's
 * script fetches itself and must get from the API, with its own headers.
 */
const ARCHIVE_CACHE_PATH = "/__archive-api";

/**
 * The archive's statuses that mean "busy, ask again soon", like not being
 * reached at all: any server error, and a refusal or a "too many" that the
 * next ask may not get. A page then says "come back later", never that the
 * day is not worth indexing.
 */
function archiveBusy(status: number): boolean {
  return status >= 500 || status === 429 || status === 403;
}

/** An answer of the archive's as a page reads it: a 200's body parsed, undefined where it is not JSON. */
function apiAnswer(status: number, text: string): ApiAnswer {
  if (status !== 200) return { status, body: null };
  try {
    return { status, body: JSON.parse(text) };
  } catch {
    return { status, body: undefined };
  }
}

/**
 * The archive's API at `apiOrigin`, each answer kept in this data centre's
 * cache for as long as it can still be trusted (`keepSeconds`: a final day's a
 * day, the rest five minutes), so a crawl of every day page costs the API one
 * ask per day, not one per page view. `pageOrigin` is the origin the page was
 * asked on, which the cache keys are made under.
 */
function archiveApi(apiOrigin: string, pageOrigin: string, ctx: ExecutionContext): ArchiveApi {
  const cache = caches.default;
  const down = new Request(`${pageOrigin}${ARCHIVE_CACHE_PATH}/down`);
  const keep = (key: Request, response: Response) => {
    ctx.waitUntil(cache.put(key, response).catch(() => undefined));
  };
  return async (path: string): Promise<ApiAnswer | null> => {
    const key = new Request(`${pageOrigin}${ARCHIVE_CACHE_PATH}${path}`);
    const hit = await cache.match(key).catch(() => undefined);
    if (hit) return apiAnswer(hit.status, await hit.text());
    if (await cache.match(down).catch(() => undefined)) return null;
    let status: number;
    let text: string;
    try {
      const response = await fetch(`${apiOrigin}${path}`, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(ARCHIVE_TIMEOUT_MS),
      });
      status = response.status;
      text = await response.text();
    } catch {
      // Not reached, or too slow: remembered a minute, so the next pages
      // do not wait for it too.
      keep(down, new Response("", { headers: { "Cache-Control": `public, max-age=${ARCHIVE_DOWN_S}` } }));
      return null;
    }
    if (archiveBusy(status)) return null;
    const answer = apiAnswer(status, text);
    // Only a day, a list or a 404 is kept; anything else is asked again.
    if (status === 404 || (status === 200 && answer.body !== undefined)) {
      keep(key, new Response(status === 200 ? text : null, {
        status,
        headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${keepSeconds(answer)}` },
      }));
    }
    return answer;
  };
}

/**
 * archive.html, the shell every archive page is written into, asked for whole:
 * without the reader's conditional headers, since the asset's own validators
 * say nothing about the day written into it.
 */
async function archiveShell(url: URL, env: Env): Promise<Response> {
  const shell = await env.ASSETS.fetch(new Request(new URL("/archive.html", url).toString()));
  const page = new Response(shell.body, shell);
  page.headers.delete("ETag");
  page.headers.delete("Last-Modified");
  return page;
}

/** A page with its status and headers set, the rest kept. */
function withHeaders(response: Response, status: number, headers: Record<string, string>): Response {
  const page = new Response(response.body, { status, statusText: "", headers: response.headers });
  for (const [name, value] of Object.entries(headers)) page.headers.set(name, value);
  return page;
}

/**
 * A static file, or a 404 nobody keeps. The caching rules of `public/_headers`
 * go by path, so a missing file under `/assets/` came with a year of
 * `immutable` too: a browser that asked for a new build's chunk while the
 * deploy was still spreading kept the 404, and the page needing it never
 * loaded again.
 */
async function staticFile(request: Request, env: Env): Promise<Response> {
  const response = await env.ASSETS.fetch(request);
  return response.status === 404 ? withHeaders(response, 404, { "Cache-Control": "no-store" }) : response;
}

const NOINDEX = { "X-Robots-Tag": "noindex" };

/**
 * `/chase`, the path a chase team's links name (src/lib/chase/link.ts): the
 * map's own page, which reads the team and its key from the fragment. The
 * fragment never comes here, so there is nothing of a team to write into the
 * page, and no card: a link unfurled in a messenger says nothing about it.
 * Never indexed, on any hostname, and not kept by a shared cache.
 */
async function chasePage(request: Request, env: Env): Promise<Response> {
  const assetUrl = new URL(request.url);
  assetUrl.pathname = "/index.html";
  assetUrl.search = "";
  const response = await env.ASSETS.fetch(new Request(assetUrl, request));
  return withHeaders(response, response.status, { ...NOINDEX, "Cache-Control": "private, no-cache", "Referrer-Policy": "no-referrer" });
}

/**
 * `/archive`: the shell, indexed, with a list of the most recent storm days
 * written into its words, so a crawler reaches the day pages without script.
 * Without the archive the static words stay.
 */
async function archiveHub(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const [shell, calendar] = await Promise.all([
    archiveShell(url, env),
    env.API_ORIGIN ? loadCalendar(archiveApi(env.API_ORIGIN, url.origin, ctx)) : Promise.resolve(null),
  ]);
  const recent = calendar ? recentDaysHtml(calendar) : "";
  if (!recent || !shell.ok) return forSearch(shell, url, env);
  const page = new HTMLRewriter()
    .on("#archive-ssr", { element: (element) => { element.append(recent, { html: true }); } })
    .transform(shell);
  return forSearch(withHeaders(page, page.status, { "Cache-Control": "public, max-age=300" }), url, env);
}

/** The head's own tags a day's page replaces, so none is there twice. */
const REPLACED_HEAD = [
  "title", "meta[name=\"description\"]", "meta[property^=\"og:\"]", "meta[name^=\"twitter:\"]", "link[rel=\"canonical\"]",
];

/**
 * `/archive/YYYY-MM-DD`: the shell with the day written into it
 * (archivePage.ts), indexed when the day is worth it. A malformed or future
 * day is a 404, and so is a day the archive has no summary of: the bare
 * shell, whose script finds there is nothing. A day the archive could not be
 * asked about, or failed to answer, is a 503 with the shell, unindexed and
 * uncached, which a crawler takes
 * as "come back later" rather than as an empty page; one it answered
 * something unreadable about is the bare shell, unindexed, whose script asks
 * the archive itself, since asking again later would not mend it.
 */
async function archiveDay(url: URL, env: Env, ctx: ExecutionContext, date: string | null): Promise<Response> {
  const now = new Date();
  if (date === null) {
    return withHeaders(await archiveShell(url, env), 404, { ...NOINDEX, "Cache-Control": "public, max-age=300" });
  }
  if (!env.API_ORIGIN) {
    // No archive to ask (a local Worker): the page asks it itself.
    return withHeaders(await archiveShell(url, env), 200, { ...NOINDEX, "Cache-Control": "no-store" });
  }
  const [shell, data] = await Promise.all([
    archiveShell(url, env), loadDay(archiveApi(env.API_ORIGIN, url.origin, ctx), date),
  ]);
  if (!shell.ok) return shell;
  if (data === "unavailable") {
    return withHeaders(shell, 503, { ...NOINDEX, "Cache-Control": "no-store", "Retry-After": "300" });
  }
  if (data === "unreadable") return withHeaders(shell, 200, { ...NOINDEX, "Cache-Control": "no-store" });
  const page = dayPage(data, {
    origin: url.origin,
    canonicalOrigin: env.CANONICAL_ORIGIN,
    previewOrigin: env.PREVIEW_ORIGIN ?? DEFAULT_PREVIEW_ORIGIN,
    region: pageRegion(url.searchParams),
    today: dayOf(now.getTime() / 1000),
  });
  if (!page) {
    // Nothing kept of this day: the bare shell, whose script asks the archive
    // and is told so, as a 404 (an empty page under 200 is what search engines
    // call a soft 404). Nothing written into it, so the page titles itself.
    return withHeaders(shell, 404, { ...NOINDEX, "Cache-Control": "public, max-age=300" });
  }
  let rewriter = new HTMLRewriter();
  for (const selector of REPLACED_HEAD) rewriter = rewriter.on(selector, { element: (element) => { element.remove(); } });
  const written = rewriter
    .on("head", { element: (element) => { element.append(page.head, { html: true }); } })
    .on("#archive-ssr", {
      element: (element) => {
        element.setInnerContent(page.ssr, { html: true });
        element.after(page.data, { html: true });
      },
    })
    .transform(shell);
  return withHeaders(written, 200, { "Cache-Control": page.cacheControl, ...(page.indexed ? {} : NOINDEX) });
}

/**
 * The sitemap, which lists the archive's storm days too: asked of the archive
 * and kept an hour. While the archive cannot say, it lists the pages alone,
 * and is not kept, so the days are back at the next ask.
 */
async function sitemap(url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const key = new Request(new URL(SITEMAP_PATH, url.origin).toString());
  if (isIndexedOrigin(url.origin, env.CANONICAL_ORIGIN)) {
    const kept = await caches.default.match(key).catch(() => undefined);
    if (kept) return kept;
  }
  let listed = false;
  const response = await seoFileResponse(url, env.CANONICAL_ORIGIN, async () => {
    const days = env.API_ORIGIN ? await sitemapDays(archiveApi(env.API_ORIGIN, url.origin, ctx)) : null;
    listed = days !== null;
    return days;
  });
  if (!response) return new Response("Not Found", { status: 404 });
  if (listed && response.ok) ctx.waitUntil(caches.default.put(key, response.clone()).catch(() => undefined));
  return response;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { searchParams, pathname } = url;

    const appLinks = appLinksResponse(url.hostname, pathname);
    if (appLinks) return appLinks;
    if (pathname === SITEMAP_PATH) return sitemap(url, env, ctx);
    const seoFile = await seoFileResponse(url, env.CANONICAL_ORIGIN);
    if (seoFile) return seoFile;
    if (request.method === "GET" || request.method === "HEAD") {
      const redirect = aliasRedirect(url);
      if (redirect) return redirect;
    }

    if (env.API_ORIGIN && (isAppApiPath(pathname) || isAppApiRead(request.method, pathname) || isApiAsk(request.method, pathname))) {
      return fetch(appApiRequest(request, env.API_ORIGIN));
    }
    if (env.PREVIEW && env.PREVIEW_ORIGIN && isPreviewRead(request.method, pathname)) {
      return env.PREVIEW.fetch(appApiRequest(request, env.PREVIEW_ORIGIN));
    }
    if (env.DATA_ORIGIN && isAppDataPath(pathname)) {
      return fetch(appApiRequest(request, env.DATA_ORIGIN));
    }
    if (env.ASSET_ORIGIN && isVolumePath(pathname)) {
      return volumeRedirect(request, env.ASSET_ORIGIN);
    }

    if (request.method === "GET" || request.method === "HEAD") {
      if (pathname === ARCHIVE_PATH) return archiveHub(url, env, ctx);
      const day = archiveDayRequest(pathname, new Date());
      if (day) return archiveDay(url, env, ctx, "date" in day ? day.date : null);
    }

    if (isStreamedPath(pathname)) {
      // Asked for whole: the static assets ignore `Range`, which is cut here instead.
      const whole = new Request(request);
      whole.headers.delete("Range");
      return withByteRange(request, await staticFile(whole, env));
    }
    if (pathname === FLIGHT_PAGE_PATH) {
      return searchParams.has("fly") ? flightLinkPage(request, url, env) : forSearch(await staticFile(request, env), url, env, flightPageCard(url));
    }
    if (pathname === CHASE_PATH && (request.method === "GET" || request.method === "HEAD")) return chasePage(request, env);
    if (pathname !== "/") {
      return forSearch(await staticFile(request, env), url, env);
    }

    // `htmlHandling: "none"` in cloudflare.config.ts keeps /ios.html and
    // /android.html resolving as themselves, which the native wrappers need
    // (the default would 307 them to /ios and /android). The cost is that "/" no
    // longer maps to index.html on its own, so do it here.
    const assetUrl = new URL(request.url);
    assetUrl.pathname = "/index.html";
    const response = await env.ASSETS.fetch(new Request(assetUrl, request));
    const tags = metaTags(
      request.url,
      searchParams,
      searchParams.get("share_lang"),
      env.PREVIEW_ORIGIN ?? DEFAULT_PREVIEW_ORIGIN,
    );
    return forSearch(response, url, env, tags);
  },
};
