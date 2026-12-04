import assert from "node:assert/strict";
import test from "node:test";
import { aliasRedirect, canonicalUrl, INDEXED_PATHS, robotsTxt, seoFileResponse } from "../../worker/seo.ts";

/**
 * Production's pages are indexed under one URL each; next's, and the
 * apps' wrappers, are not, and only production lists a sitemap.
 */

const PRODUCTION = "https://meteocool.com";

test("a page's other names redirect to its one URL, keeping the query", () => {
  const cases: Array<[string, string]> = [
    ["/index.html?latLonZ=48,11,8", "/?latLonZ=48,11,8"],
    ["/meteoair", "/meteoair.html"],
    ["/imprint/", "/imprint.html"],
    ["/privacy", "/privacy.html"],
    ["/3d", "/3d.html"],
    ["/3d/", "/3d.html"],
    ["/archive.html", "/archive"],
    ["/archive/", "/archive"],
    ["/archive.html?region=na", "/archive?region=na"],
    ["/archive/2026-11-25/", "/archive/2026-11-25"],
    ["/archive/2026-11-25/?region=na", "/archive/2026-11-25?region=na"],
  ];
  for (const [from, to] of cases) {
    const response = aliasRedirect(new URL(`${PRODUCTION}${from}`));
    assert.ok(response, from);
    assert.equal(response.status, 301);
    assert.equal(response.headers.get("Location"), to);
  }
  for (const path of [
    "/", "/3d.html", "/ios.html", "/android.html", "/meteoair.html", "/v3/preview/og.png",
    "/archive", "/archive/2026-11-25", "/archive/2026-11-25/storms/",
  ]) {
    assert.equal(aliasRedirect(new URL(`${PRODUCTION}${path}`)), null, path);
  }
});

test("indexed pages name production's URL as canonical; the apps' wrappers and the legal pages name none", () => {
  for (const path of INDEXED_PATHS) assert.equal(canonicalUrl(path, PRODUCTION), `${PRODUCTION}${path}`);
  assert.equal(canonicalUrl("/index.html", PRODUCTION), `${PRODUCTION}/`);
  assert.equal(canonicalUrl("/3d.html", PRODUCTION), `${PRODUCTION}/3d.html`);
  assert.equal(canonicalUrl("/archive", PRODUCTION), `${PRODUCTION}/archive`);
  assert.equal(canonicalUrl("/archive.html", PRODUCTION), `${PRODUCTION}/archive`);
  assert.equal(canonicalUrl("/archive/", PRODUCTION), `${PRODUCTION}/archive`);
  // A day's page is indexed by its numbers, which only it knows (archivePage.test.ts).
  assert.equal(canonicalUrl("/archive/2026-11-25", PRODUCTION), null);
  for (const path of ["/ios.html", "/android.html", "/imprint.html", "/privacy.html"]) {
    assert.equal(canonicalUrl(path, PRODUCTION), null, path);
  }
});

test("robots.txt lets every host be crawled, and only production names its sitemap", () => {
  assert.match(robotsTxt(PRODUCTION, PRODUCTION), /^Sitemap: https:\/\/meteocool\.com\/sitemap\.xml$/m);
  assert.doesNotMatch(robotsTxt("https://app.meteocool.com", PRODUCTION), /Sitemap/);
  assert.doesNotMatch(robotsTxt("https://next.meteocool.com", undefined), /Sitemap/);
  for (const robots of [robotsTxt(PRODUCTION, PRODUCTION), robotsTxt("https://next.meteocool.com", undefined)]) {
    assert.doesNotMatch(robots, /Disallow/);
  }
});

test("the sitemap is production's alone and lists every indexed page", async () => {
  const sitemap = await seoFileResponse(new URL(`${PRODUCTION}/sitemap.xml`), PRODUCTION);
  assert.ok(sitemap);
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get("Content-Type") ?? "", /^application\/xml/);
  const body = await sitemap.text();
  for (const path of INDEXED_PATHS) assert.ok(body.includes(`<loc>${PRODUCTION}${path}</loc>`), path);
  assert.ok(body.includes(`<loc>${PRODUCTION}/archive</loc>`));
  for (const path of ["/imprint.html", "/privacy.html", "/archive.html"]) assert.ok(!body.includes(path), path);

  assert.equal((await seoFileResponse(new URL("https://next.meteocool.com/sitemap.xml"), undefined))?.status, 404);
  assert.equal((await seoFileResponse(new URL("https://app.meteocool.com/sitemap.xml"), PRODUCTION))?.status, 404);
  assert.equal(await seoFileResponse(new URL(`${PRODUCTION}/`), PRODUCTION), null);
});

test("the sitemap lists the archive's storm days, as the archive names them, and is kept an hour", async () => {
  let asked = 0;
  const days = async () => {
    asked += 1;
    return ["2026-12-04", "2026-11-25", "2026-02-30", "<script>", "2026-11-24"];
  };
  const sitemap = await seoFileResponse(new URL(`${PRODUCTION}/sitemap.xml`), PRODUCTION, days);
  assert.ok(sitemap);
  assert.equal(sitemap.headers.get("Cache-Control"), "public, max-age=3600");
  const body = await sitemap.text();
  const locs = [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  assert.deepEqual(locs.slice(INDEXED_PATHS.length), [
    `${PRODUCTION}/archive/2026-12-04`, `${PRODUCTION}/archive/2026-11-25`, `${PRODUCTION}/archive/2026-11-24`,
  ]);
  assert.doesNotMatch(body, /lastmod/);
  assert.equal(asked, 1);

  // Only the sitemap asks the archive.
  await seoFileResponse(new URL(`${PRODUCTION}/robots.txt`), PRODUCTION, days);
  await seoFileResponse(new URL("https://next.meteocool.com/sitemap.xml"), undefined, days);
  assert.equal(asked, 1);
});

test("while the archive cannot say, the sitemap lists the pages alone, for less long", async () => {
  for (const days of [async () => null, async () => { throw new Error("unreachable"); }]) {
    const sitemap = await seoFileResponse(new URL(`${PRODUCTION}/sitemap.xml`), PRODUCTION, days);
    assert.ok(sitemap);
    assert.equal(sitemap.status, 200);
    assert.equal(sitemap.headers.get("Cache-Control"), "public, max-age=300");
    const body = await sitemap.text();
    assert.equal([...body.matchAll(/<loc>/g)].length, INDEXED_PATHS.length);
  }
});
