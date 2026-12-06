import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import worker from "../../worker/index.ts";

/**
 * The Worker's archive routes end to end: `/archive`, a day's page and the
 * sitemap, with the archive's API, the cache and the HTML rewriter of the
 * Workers runtime stood in for. What a crawler is told (status, noindex,
 * canonical, how long to keep it), that the day's head tags replace the
 * shell's, and how the pages behave while the archive is down or answers
 * nonsense.
 */

/* ---- the runtime, stood in for -------------------------------------------- */

interface Handler { element(element: FakeElement): void }
interface FakeElement {
  append(content: string, options?: { html: boolean }): void;
  after(content: string, options?: { html: boolean }): void;
  setInnerContent(content: string, options?: { html: boolean }): void;
  remove(): void;
}

/** A tag in the page: where it starts, where its contents run and where it ends. */
interface Tag { name: string; attrs: Record<string, string>; start: number; inner: number; close: number; end: number }

const VOID = new Set(["meta", "link", "br", "img", "input", "hr", "base"]);

/** The page's elements, in document order; comments and scripts' and styles' contents skipped. */
function tagsOf(html: string): Tag[] {
  const tags: Tag[] = [];
  const open: Tag[] = [];
  const token = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)([^>]*?)\/?>/g;
  for (let match = token.exec(html); match; match = token.exec(html)) {
    if (!match[2]) continue;
    const name = match[2].toLowerCase();
    const end = match.index + match[0].length;
    if (match[1]) {
      const at = open.map((tag) => tag.name).lastIndexOf(name);
      if (at < 0) continue;
      for (const tag of open.splice(at)) Object.assign(tag, { close: match.index, end });
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const attr of match[3].matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) attrs[attr[1]] = attr[2] ?? "";
    const tag = { name, attrs, start: match.index, inner: end, close: end, end };
    tags.push(tag);
    if (VOID.has(name)) continue;
    if (name === "script" || name === "style") {
      const closing = html.indexOf(`</${name}>`, end);
      Object.assign(tag, { close: closing, end: closing + name.length + 3 });
      token.lastIndex = tag.end;
      continue;
    }
    open.push(tag);
  }
  return tags;
}

/** The selectors the Worker uses: `head`, `#id`, `tag[attr="value"]` and `tag[attr^="prefix"]`. */
function matcher(selector: string): (tag: Tag) => boolean {
  const parts = /^([a-z]+)?(?:#([\w-]+))?(?:\[(\w+)(\^?=)"([^"]*)"\])?$/.exec(selector);
  assert.ok(parts, `a selector the fake rewriter knows: ${selector}`);
  const [, name, id, attr, op, value] = parts;
  return (tag) => (!name || tag.name === name)
    && (!id || tag.attrs.id === id)
    && (!attr || (attr in tag.attrs && (op === "=" ? tag.attrs[attr] === value : tag.attrs[attr].startsWith(value))));
}

/**
 * HTMLRewriter as far as the Worker uses it: each element a selector matches
 * gets its handler, and the edits apply to the page as it came, so content
 * one handler inserts is never matched again, as in the runtime.
 */
class FakeRewriter {
  private readonly handlers: Array<[(tag: Tag) => boolean, Handler]> = [];

  on(selector: string, handler: Handler): this {
    this.handlers.push([matcher(selector), handler]);
    return this;
  }

  transform(response: Response): Response {
    const handlers = this.handlers;
    const body = new ReadableStream({
      async start(controller) {
        const html = await response.text();
        const edits: Array<{ from: number; to: number; text: string; order: number }> = [];
        const edit = (from: number, to: number, text: string) => edits.push({ from, to, text, order: edits.length });
        for (const tag of tagsOf(html)) {
          for (const [matches, handler] of handlers) {
            if (!matches(tag)) continue;
            handler.element({
              append: (content) => edit(tag.close, tag.close, content),
              after: (content) => edit(tag.end, tag.end, content),
              setInnerContent: (content) => edit(tag.inner, tag.close, content),
              remove: () => edit(tag.start, tag.end, ""),
            });
          }
        }
        let out = html;
        for (const { from, to, text } of edits.sort((a, b) => b.from - a.from || b.order - a.order)) {
          out = out.slice(0, from) + text + out.slice(to);
        }
        controller.enqueue(new TextEncoder().encode(out));
        controller.close();
      },
    });
    return new Response(body, response);
  }
}

/** One data centre's cache: what was kept, by URL, with the Cache-Control it was kept under. */
class FakeCache {
  readonly kept = new Map<string, { body: ArrayBuffer; status: number; headers: Headers }>();

  async match(request: Request): Promise<Response | undefined> {
    const entry = this.kept.get(request.url);
    return entry ? new Response(entry.body.byteLength ? entry.body : null, entry) : undefined;
  }

  async put(request: Request, response: Response): Promise<void> {
    this.kept.set(request.url, { body: await response.arrayBuffer(), status: response.status, headers: response.headers });
  }
}

Object.assign(globalThis, { HTMLRewriter: FakeRewriter });

/* ---- the archive, stood in for -------------------------------------------- */

const API = "https://api.test";
const SHELL = readFileSync(new URL("../../archive.html", import.meta.url), "utf8");

/** 25 November 2026 00:00 and 26 November 00:00 UTC. */
const DAY_START = 1795564800;
const NEXT_DAY = DAY_START + 86_400;

const STORM = {
  id: "01M88YBGP0WYAXPN4QK1T07YWB", born_at: DAY_START + 31800, last_seen: DAY_START + 49800, peak_at: DAY_START + 44100,
  lon: 5.2015, lat: 43.5474, severity: 3, peak_dbz: 69.0, strikes: 802,
  path: [[4.7186, 43.2471], [5.2015, 43.5474]], place: { name: "La Fare-les-Oliviers", country_code: "fr" },
};
/** Born at 23:10, at its strongest at 00:20 the next morning. */
const LATE_STORM = {
  ...STORM, id: "01M8AGPV60G6VG7TKTQ3ZYPAR2", born_at: NEXT_DAY - 3000, peak_at: NEXT_DAY + 1200, last_seen: NEXT_DAY + 3900,
  severity: 2, peak_dbz: 61.5, strikes: 140, place: { name: "Bastia", country_code: "fr" },
};

const EU_25 = {
  date: "2026-11-25", final: true, partial: false, strikes: 13497, hours: new Array(24).fill(500),
  storms: 1099, thunderstorms: 160, strong: 28, severe: 4,
  peak: { at: STORM.peak_at, lon: STORM.lon, lat: STORM.lat }, place: STORM.place,
  grid_degrees: 0.25, cells: [[5.0, 43.5, 40]], top_storms: [STORM, LATE_STORM],
};

function quiet(date: string, strikes = 120) {
  return {
    date, final: true, partial: false, strikes, hours: new Array(24).fill(0), storms: 3, thunderstorms: 0, strong: 0,
    severe: 0, peak: null, place: null, grid_degrees: 0.25, cells: [], top_storms: [],
  };
}

const COVERAGE = { since: 1795413600, until: 1796405100, step_seconds: 300, volumes_since: 1795411800 };

/** A day as the calendar lists it: without its cells and storms. */
function row(day: Record<string, unknown>) {
  const summary = { ...day };
  for (const key of ["cells", "top_storms", "grid_degrees"]) delete summary[key];
  return summary;
}

const DAYS = {
  eu: [quiet("2026-11-24", 30), EU_25, quiet("2026-11-26", 900)].map(row),
  na: [quiet("2026-11-24", 20), quiet("2026-11-25", 40)].map(row),
};

/** What the fake archive does for a path: answer it, or fail to be reached. */
type Reply = { status: number; body?: unknown; text?: string } | "unreachable";

const DEFAULT_REPLIES: Record<string, Reply> = {
  "/v3/archive": { status: 200, body: COVERAGE },
  "/v3/archive/days/2026-11-25?region=eu": { status: 200, body: EU_25 },
  "/v3/archive/days/2026-11-25?region=na": { status: 404, body: { detail: "no summary" } },
  "/v3/archive/days/2026-11-24?region=eu": { status: 200, body: quiet("2026-11-24", 30) },
  "/v3/archive/days/2026-11-24?region=na": { status: 200, body: quiet("2026-11-24", 20) },
  "/v3/archive/days?region=eu": { status: 200, body: { region: "eu", days: DAYS.eu } },
  "/v3/archive/days?region=na": { status: 200, body: { region: "na", days: DAYS.na } },
};

const PRODUCTION = { API_ORIGIN: API, CANONICAL_ORIGIN: "https://meteocool.com", PREVIEW_ORIGIN: "https://api.meteocool.com" };
const NEXT = { API_ORIGIN: API, PREVIEW_ORIGIN: "https://api-next.test" };

/**
 * A Worker with a fresh cache and the archive answering `replies` (anything
 * else 404); every path asked of the archive is counted, and every
 * `waitUntil` awaited before a request's response is handed back.
 */
function setUp(replies: Record<string, Reply> = {}, vars: Record<string, string> = PRODUCTION) {
  const answers = { ...DEFAULT_REPLIES, ...replies };
  const cache = new FakeCache();
  const asked: string[] = [];
  const signals: unknown[] = [];
  Object.assign(globalThis, {
    caches: { default: cache },
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      assert.equal(url.origin, API, "only the archive is asked");
      const path = `${url.pathname}${url.search}`;
      asked.push(path);
      signals.push(init?.signal);
      const reply = answers[path] ?? { status: 404, body: { detail: "Not Found" } };
      if (reply === "unreachable") throw new TypeError("fetch failed");
      return new Response(reply.text ?? JSON.stringify(reply.body ?? null), {
        status: reply.status,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      });
    },
  });
  const env = {
    ...vars,
    ASSETS: {
      fetch: async (request: Request) => {
        assert.equal(request.headers.get("If-None-Match"), null, "the shell is asked for whole");
        return new URL(request.url).pathname === "/archive.html"
          ? new Response(SHELL, {
            headers: {
              "Content-Type": "text/html; charset=utf-8", ETag: "\"shell\"", "Last-Modified": "Wed, 02 Dec 2026 10:00:00 GMT",
              "Cache-Control": "public, max-age=0, must-revalidate",
            },
          })
          : new Response("Not Found", { status: 404 });
      },
    },
  };
  const get = async (url: string, init: RequestInit = {}) => {
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil: (promise: Promise<unknown>) => pending.push(promise), passThroughOnException: () => undefined };
    const response = await worker.fetch(new Request(url, init), env as never, ctx as never);
    const text = await response.text();
    await Promise.all(pending);
    return { response, text };
  };
  return { get, cache, asked, signals };
}

/** How often `needle` is in `html`. */
const times = (html: string, needle: string) => html.split(needle).length - 1;

function headOf(html: string): string {
  return html.slice(0, html.indexOf("</head>"));
}

function dayScript(html: string): unknown {
  const match = /<script type="application\/json" id="archive-day">(.*?)<\/script>/s.exec(html);
  return match ? JSON.parse(match[1]) : undefined;
}

/* ---- a day's page ---------------------------------------------------------- */

test("a storm day is served indexed, with its own head in place of the shell's", async () => {
  const { get } = setUp();
  const { response, text } = await get("https://meteocool.com/archive/2026-11-25");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Robots-Tag"), null);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=86400");
  // The asset's validators say nothing about the day written into it.
  assert.equal(response.headers.get("ETag"), null);
  assert.equal(response.headers.get("Last-Modified"), null);

  const head = headOf(text);
  assert.equal(times(head, "<link rel=\"canonical\" href=\"https://meteocool.com/archive/2026-11-25\" />"), 1);
  for (const tag of ["<title>", "name=\"description\"", "og:title", "og:description", "og:url", "og:image\"", "og:site_name", "twitter:card", "rel=\"canonical\""]) {
    assert.equal(times(head, tag), 1, tag);
  }
  assert.match(head, /<title>Thunderstorms on 25 November 2026 – Storm Archive \| meteocool<\/title>/);
  assert.doesNotMatch(head, /Past Thunderstorms &amp; Lightning by Day/);
  assert.match(head, /<meta name="twitter:card" content="summary_large_image" \/>/);
  // The rest of the shell's head is kept.
  assert.match(head, /<meta name="theme-color"/);
  assert.match(head, /<link rel="icon"/);

  // The day's words in place of the shell's, and its data after them.
  assert.match(text, /<main id="archive-ssr"><nav aria-label="Breadcrumb">/);
  assert.match(text, /<h1>Thunderstorms on 25 November 2026<\/h1>/);
  assert.doesNotMatch(text, /Storm Archive – free, open radar and lightning data, day by day/);
  assert.ok(text.indexOf("id=\"archive-day\"") > text.indexOf("</main>"));
  assert.deepEqual(dayScript(text), { eu: EU_25, na: null });
  assert.match(text, /<div id="archive-app"><\/div>/);
});

test("a storm that peaks after midnight is told and linked at its own moment", async () => {
  const { get } = setUp();
  const { text } = await get("https://meteocool.com/archive/2026-11-25");
  assert.match(text, /<strong>Near Bastia, France<\/strong>, 23:10 – 26 Nov 01:05 UTC: peak 62 dBZ at 00:20 UTC on 26 Nov · 140 strikes · strong\./);
  assert.match(text, /from=20261125T2220Z&amp;to=20261126T0120Z&amp;t=20261126T0020Z&amp;storm=01M8AGPV60G6VG7TKTQ3ZYPAR2/);
  assert.match(text, /peak 69 dBZ at 12:15 UTC · 802 strikes/);
});

test("the archive is asked once per answer, and kept under the Worker's own origin", async () => {
  const { get, cache, asked, signals } = setUp();
  await get("https://meteocool.com/archive/2026-11-25");
  assert.deepEqual([...asked].sort(), [
    "/v3/archive", "/v3/archive/days/2026-11-25?region=eu", "/v3/archive/days/2026-11-25?region=na",
  ]);
  assert.ok(signals.every((signal) => signal instanceof AbortSignal), "every ask has a timeout");
  // Never under the API's own URLs, which the page's script fetches itself.
  const keys = [...cache.kept.keys()].sort();
  assert.deepEqual(keys, [
    "https://meteocool.com/__archive-api/v3/archive",
    "https://meteocool.com/__archive-api/v3/archive/days/2026-11-25?region=eu",
    "https://meteocool.com/__archive-api/v3/archive/days/2026-11-25?region=na",
  ]);
  const kept = (path: string) => cache.kept.get(`https://meteocool.com/__archive-api${path}`)!.headers.get("Cache-Control");
  assert.equal(kept("/v3/archive/days/2026-11-25?region=eu"), "public, max-age=86400");
  assert.equal(kept("/v3/archive/days/2026-11-25?region=na"), "public, max-age=300");
  assert.equal(kept("/v3/archive"), "public, max-age=300");

  // The next view is the cache's alone, and the same page.
  const again = await get("https://meteocool.com/archive/2026-11-25");
  assert.equal(asked.length, 3);
  assert.equal(again.response.status, 200);
  assert.deepEqual(dayScript(again.text), { eu: EU_25, na: null });
});

test("North America first, when asked, under the same canonical URL", async () => {
  const { get } = setUp({ "/v3/archive/days/2026-11-25?region=na": { status: 200, body: { ...quiet("2026-11-25", 4000) } } });
  const { response, text } = await get("https://meteocool.com/archive/2026-11-25?region=na");
  assert.equal(response.status, 200);
  assert.ok(text.indexOf("<h2>North America</h2>") < text.indexOf("<h2>Europe</h2>"));
  assert.match(text, /<link rel="canonical" href="https:\/\/meteocool.com\/archive\/2026-11-25" \/>/);
  assert.match(text, /og:url" content="https:\/\/meteocool.com\/archive\/2026-11-25\?region=na"/);
});

test("a quiet day is served, never indexed", async () => {
  const { get } = setUp();
  const { response, text } = await get("https://meteocool.com/archive/2026-11-24");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
  assert.doesNotMatch(text, /rel="canonical"/);
  assert.match(text, /<h1>Lightning on 24 November 2026<\/h1>/);
});

test("next indexes no day and names itself in the social tags", async () => {
  const { get } = setUp({}, NEXT);
  const { response, text } = await get("https://next.meteocool.test/archive/2026-11-25");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
  assert.doesNotMatch(text, /rel="canonical"/);
  assert.match(text, /og:url" content="https:\/\/next.meteocool.test\/archive\/2026-11-25"/);
  assert.match(text, /og:image" content="https:\/\/api-next.test\/v3\/preview\/og.png\?/);
});

test("a day the archive has no summary of is a 404 with the bare shell", async () => {
  const { get } = setUp();
  const { response, text } = await get("https://meteocool.com/archive/1990-01-01");
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=300");
  assert.doesNotMatch(text, /rel="canonical"/);
  assert.match(text, /Storm Archive – free, open radar and lightning data, day by day/);
  // Nothing written in: the page asks the archive itself and titles itself after the day.
  assert.equal(dayScript(text), undefined);
});

test("a day that is not one, or still to come, is a 404 without asking the archive", async () => {
  const { get, asked } = setUp();
  for (const path of ["/archive/2026-02-30", "/archive/2099-01-01", "/archive/yesterday", "/archive/2026-11-25/storms"]) {
    const { response } = await get(`https://meteocool.com${path}`);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("X-Robots-Tag"), "noindex", path);
  }
  assert.deepEqual(asked, []);
});

test("a day's other names redirect to its one URL", async () => {
  const { get } = setUp();
  for (const [from, to] of [["/archive/2026-11-25/?region=na", "/archive/2026-11-25?region=na"], ["/archive.html", "/archive"], ["/archive/", "/archive"]]) {
    const { response } = await get(`https://meteocool.com${from}`);
    assert.equal(response.status, 301, from);
    assert.equal(response.headers.get("Location"), to, from);
  }
});

test("while the archive cannot be reached, a day is a 503, and the outage is remembered a minute", async () => {
  const { get, cache, asked } = setUp({ "/v3/archive/days/2026-11-25?region=na": "unreachable" });
  const { response, text } = await get("https://meteocool.com/archive/2026-11-25");
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("Retry-After"), "300");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
  assert.doesNotMatch(text, /rel="canonical"/);
  assert.equal(dayScript(text), undefined, "the page asks the archive itself");
  assert.equal(cache.kept.get("https://meteocool.com/__archive-api/down")?.headers.get("Cache-Control"), "public, max-age=60");

  // Meanwhile nothing is asked that is not kept already.
  const before = asked.length;
  assert.equal((await get("https://meteocool.com/archive/2026-11-24")).response.status, 503);
  assert.equal(asked.length, before);
  // And the archive's page keeps its static words, still indexed.
  const hub = await get("https://meteocool.com/archive");
  assert.equal(hub.response.status, 200);
  assert.equal(asked.length, before);
  assert.doesNotMatch(hub.text, /archive-recent/);
  assert.match(hub.text, /<link rel="canonical" href="https:\/\/meteocool.com\/archive" \/>/);
});

test("a busy or failing archive gives a 503 too, but is asked again at the next view", async () => {
  for (const status of [500, 502, 503, 504, 520, 522, 530, 429, 403]) {
    const { get, cache, asked } = setUp({ "/v3/archive/days/2026-11-25?region=eu": { status, body: { detail: "busy" } } });
    const { response, text } = await get("https://meteocool.com/archive/2026-11-25");
    assert.equal(response.status, 503, `${status}`);
    assert.equal(response.headers.get("Retry-After"), "300", `${status}`);
    assert.equal(response.headers.get("Cache-Control"), "no-store", `${status}`);
    assert.equal(dayScript(text), undefined, `${status}`);
    assert.equal(cache.kept.has("https://meteocool.com/__archive-api/down"), false, `${status}`);
    assert.equal(cache.kept.has("https://meteocool.com/__archive-api/v3/archive/days/2026-11-25?region=eu"), false, `${status}`);
    await get("https://meteocool.com/archive/2026-11-25");
    assert.equal(asked.filter((path) => path === "/v3/archive/days/2026-11-25?region=eu").length, 2, `${status}`);
  }
});

test("an answer that is not the day is the bare shell, unindexed and uncached, never a 503", async () => {
  const replies: Reply[] = [
    { status: 200, text: "<html>oops</html>" },
    { status: 200, body: { ...EU_25, date: "2026-11-24" } },
    { status: 200, body: { ...EU_25, strikes: -1 } },
    { status: 422, body: { detail: "bad date" } },
  ];
  for (const reply of replies) {
    const { get, cache } = setUp({ "/v3/archive/days/2026-11-25?region=eu": reply });
    const { response, text } = await get("https://meteocool.com/archive/2026-11-25");
    const label = JSON.stringify(reply).slice(0, 60);
    assert.equal(response.status, 200, label);
    assert.equal(response.headers.get("X-Robots-Tag"), "noindex", label);
    assert.equal(response.headers.get("Cache-Control"), "no-store", label);
    assert.doesNotMatch(text, /rel="canonical"/, label);
    assert.equal(dayScript(text), undefined, label);
    if (reply.status !== 200 || reply.text) {
      assert.equal(cache.kept.has("https://meteocool.com/__archive-api/v3/archive/days/2026-11-25?region=eu"), false, label);
    }
  }
});

test("without the archive's coverage a final day has no map links and is kept five minutes only", async () => {
  for (const reply of ["unreachable", { status: 500, body: null }] as Reply[]) {
    const { get } = setUp({ "/v3/archive": reply });
    const { response, text } = await get("https://meteocool.com/archive/2026-11-25");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "public, max-age=300");
    assert.doesNotMatch(text, /Open on the map/);
    assert.match(text, /og:image" content="https:\/\/meteocool.com\/assets\/logo.png"/);
  }
});

test("a local Worker without an archive serves the shell for the page to fill", async () => {
  const { get, asked } = setUp({}, {});
  const { response, text } = await get("http://localhost:8787/archive/2026-11-25");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(dayScript(text), undefined);
  assert.deepEqual(asked, []);
});

/* ---- the archive's own page ------------------------------------------------ */

test("/archive is indexed, with the recent storm days written in for crawlers", async () => {
  const { get, cache } = setUp();
  const { response, text } = await get("https://meteocool.com/archive?region=na");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Robots-Tag"), null);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=300");
  assert.equal(times(text, "rel=\"canonical\""), 1);
  assert.match(text, /<link rel="canonical" href="https:\/\/meteocool.com\/archive" \/>/);
  // The shell's own title stays: the hub is the shell.
  assert.match(text, /<title>Storm Archive – Free, Open Radar &amp; Lightning Data by Day \| meteocool<\/title>/);
  const recent = /<section id="archive-recent">[\s\S]*?<\/section>/.exec(text);
  assert.ok(recent);
  assert.ok(text.indexOf(recent[0]) < text.indexOf("</main>"));
  assert.deepEqual([...recent[0].matchAll(/href="([^"]+)"/g)].map((match) => match[1]), ["/archive/2026-11-26", "/archive/2026-11-25"]);
  assert.ok(cache.kept.has("https://meteocool.com/__archive-api/v3/archive/days?region=eu"));
});

test("/archive on next is noindexed and names no canonical", async () => {
  const { get } = setUp({}, NEXT);
  const { response, text } = await get("https://next.meteocool.test/archive");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
  assert.doesNotMatch(text, /rel="canonical"/);
  assert.match(text, /archive-recent/);
});

/* ---- the sitemap ----------------------------------------------------------- */

test("the sitemap lists the storm days, and is kept an hour", async () => {
  const { get, asked, cache } = setUp();
  const { response, text } = await get("https://meteocool.com/sitemap.xml");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=3600");
  assert.match(text, /<loc>https:\/\/meteocool.com\/archive\/2026-11-26<\/loc><\/url>\n {2}<url><loc>https:\/\/meteocool.com\/archive\/2026-11-25<\/loc>/);
  assert.doesNotMatch(text, /2026-11-24/);
  assert.ok(cache.kept.has("https://meteocool.com/sitemap.xml"));

  const before = asked.length;
  const again = await get("https://meteocool.com/sitemap.xml");
  assert.equal(again.text, text);
  assert.equal(asked.length, before);
});

test("while the archive cannot say, the sitemap lists the pages alone and is not kept", async () => {
  const { get, cache } = setUp({ "/v3/archive/days?region=na": "unreachable" });
  const { response, text } = await get("https://meteocool.com/sitemap.xml");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=300");
  assert.doesNotMatch(text, /\/archive\/2026/);
  assert.match(text, /<loc>https:\/\/meteocool.com\/archive<\/loc>/);
  assert.equal(cache.kept.has("https://meteocool.com/sitemap.xml"), false);
});

test("only the canonical origin has a sitemap", async () => {
  for (const [url, vars] of [["https://app.meteocool.com/sitemap.xml", PRODUCTION], ["https://next.meteocool.test/sitemap.xml", NEXT]] as const) {
    const { get, asked } = setUp({}, vars);
    assert.equal((await get(url)).response.status, 404, url);
    assert.deepEqual(asked, [], url);
  }
});
