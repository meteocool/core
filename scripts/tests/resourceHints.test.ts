import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build, loadConfigFromFile } from "vite";
import type { IndexHtmlTransformContext, Plugin } from "vite";
import {
  HINT_PAGES,
  getResourceHintOrigins,
  matchHtmlEntrypoint,
  renderResourceHints,
  transformResourceHints,
  type HintPage,
  type ResourceHintMode,
} from "../../src/lib/resourceHints";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const MAP_PAGES: readonly HintPage[] = ["index.html", "3d.html", "ios.html", "android.html", "meteoair.html"];
const ALL_PAGES: readonly HintPage[] = [...MAP_PAGES, "archive.html"];

interface LinkHint {
  rel: string;
  href: string;
  crossorigin: boolean;
}

function extractHintLinks(html: string): LinkHint[] {
  const tags = html.match(/<link\b[^>]*>/gi) ?? [];
  const hints: LinkHint[] = [];
  for (const tag of tags) {
    const relMatch = /\brel=["']([^"']+)["']/i.exec(tag);
    if (!relMatch) continue;
    const rel = relMatch[1].toLowerCase();
    if (rel !== "preconnect" && rel !== "dns-prefetch") continue;
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(tag);
    assert.ok(hrefMatch, `Expected href attribute on ${tag}`);
    hints.push({
      rel,
      href: hrefMatch[1],
      crossorigin: /\bcrossorigin(?:=["'][^"']*["'])?/i.test(tag),
    });
  }
  return hints;
}

async function loadUrlsOrigins(mode: ResourceHintMode) {
  const result = await build({
    configFile: false,
    mode,
    logLevel: "silent",
    build: {
      write: false,
      lib: { entry: path.join(ROOT, "src/urls.ts"), formats: ["es"] },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const chunk = outputs.flatMap((output) => ("output" in output ? output.output : []))
    .find((output) => output.type === "chunk");
  assert.ok(chunk && chunk.type === "chunk");
  const urls = await import(`data:text/javascript;base64,${Buffer.from(chunk.code).toString("base64")}`);
  return {
    assets: new URL(urls.tileBaseUrl).origin,
    api: new URL(urls.v3APIBaseUrl).origin,
    ws: new URL(urls.websocketBaseUrl).origin,
    data: new URL(urls.dataUrl).origin,
  };
}

function expectedHints(origins: readonly string[]): LinkHint[] {
  return origins.flatMap((href) => [
    { rel: "preconnect", href, crossorigin: true },
    { rel: "dns-prefetch", href, crossorigin: false },
  ]);
}

test("HINT_PAGES covers all 6 HTML entrypoints", () => {
  assert.deepEqual([...HINT_PAGES].sort(), [...ALL_PAGES].sort());
});

for (const mode of ["production", "next"] as const) {
  test(`${mode} resource hint origins match src/urls.ts`, async () => {
    const urls = await loadUrlsOrigins(mode);
    assert.equal(urls.ws, urls.api);

    for (const page of MAP_PAGES) {
      assert.deepEqual(getResourceHintOrigins(page, mode), [
        "https://map.meteocool.com",
        urls.assets,
        urls.api,
        urls.data,
      ]);
    }

    assert.deepEqual(getResourceHintOrigins("archive.html", mode), [urls.api]);
  });

  test(`${mode} renderResourceHints emits preconnect with crossorigin and dns-prefetch`, async () => {
    const urls = await loadUrlsOrigins(mode);
    for (const page of ALL_PAGES) {
      const html = renderResourceHints(page, mode);
      const origins = page === "archive.html"
        ? [urls.api]
        : ["https://map.meteocool.com", urls.assets, urls.api, urls.data];
      assert.deepEqual(extractHintLinks(html), expectedHints(origins));
    }
  });
}

test("all 6 source HTML entrypoints have production hints and no obsolete hosts", async () => {
  const prod = await loadUrlsOrigins("production");
  for (const page of ALL_PAGES) {
    const html = readFileSync(path.join(ROOT, page), "utf8");
    assert.ok(!html.includes("tiles-a.meteocool.com"), `${page} still mentions tiles-a.meteocool.com`);
    assert.ok(!html.includes("api.ng.meteocool.com"), `${page} still mentions api.ng.meteocool.com`);
    assert.ok(!html.includes("-staging.meteocool.com"), `${page} should use production hosts in source`);
    assert.ok(!html.includes("api-next.meteocool.com"), `${page} should use production hosts in source`);

    const origins = page === "archive.html"
      ? [prod.api]
      : ["https://map.meteocool.com", prod.assets, prod.api, prod.data];
    assert.deepEqual(extractHintLinks(html), expectedHints(origins), `${page} hints mismatch`);
  }
});

test("transformResourceHints transforms all 6 entrypoints cleanly for production and next", async () => {
  const nextUrls = await loadUrlsOrigins("next");
  const prodUrls = await loadUrlsOrigins("production");

  for (const page of ALL_PAGES) {
    const sourceHtml = readFileSync(path.join(ROOT, page), "utf8");

    const nextHtml = transformResourceHints(sourceHtml, page, "next");
    const nextOrigins = page === "archive.html"
      ? [nextUrls.api]
      : ["https://map.meteocool.com", nextUrls.assets, nextUrls.api, nextUrls.data];
    assert.deepEqual(extractHintLinks(nextHtml), expectedHints(nextOrigins), `${page} next hints mismatch`);
    // Ensure idempotency
    assert.equal(transformResourceHints(nextHtml, page, "next"), nextHtml);

    const prodHtml = transformResourceHints(nextHtml, page, "production");
    const prodOrigins = page === "archive.html"
      ? [prodUrls.api]
      : ["https://map.meteocool.com", prodUrls.assets, prodUrls.api, prodUrls.data];
    assert.deepEqual(extractHintLinks(prodHtml), expectedHints(prodOrigins), `${page} prod round-trip mismatch`);
  }
});

test("transformResourceHints strips obsolete hosts and inserts hints if missing", () => {
  const legacyHtml = [
    "<!DOCTYPE html>",
    "<html>",
    "  <head>",
    "    <title>Test</title>",
    "    <link rel=\"preconnect\" href=\"https://tiles-a.meteocool.com\" />",
    "    <link rel=\"dns-prefetch\" href=\"https://api.ng.meteocool.com\" />",
    "  </head>",
    "  <body></body>",
    "</html>",
  ].join("\n");

  const transformed = transformResourceHints(legacyHtml, "index.html", "next");
  assert.ok(!transformed.includes("tiles-a.meteocool.com"));
  assert.ok(!transformed.includes("api.ng.meteocool.com"));
  assert.deepEqual(
    extractHintLinks(transformed),
    expectedHints([
      "https://map.meteocool.com",
      "https://assets-staging.meteocool.com",
      "https://api-next.meteocool.com",
      "https://data-staging.meteocool.com",
    ]),
  );

  const bareHtml = "<html><head><title>Bare</title></head><body></body></html>";
  const withHints = transformResourceHints(bareHtml, "archive.html", "next");
  assert.deepEqual(extractHintLinks(withHints), expectedHints(["https://api-next.meteocool.com"]));
  assert.ok(withHints.includes("</head>"));
});

test("matchHtmlEntrypoint matches app entrypoints including archive query rewrites, ignores static pages", () => {
  for (const page of ALL_PAGES) {
    assert.equal(matchHtmlEntrypoint({ path: `/${page}`, filename: path.join(ROOT, page) }, ROOT), page);
  }
  assert.equal(
    matchHtmlEntrypoint({ path: "/archive.html?region=na", filename: path.join(ROOT, "archive.html") }, ROOT),
    "archive.html",
  );
  assert.equal(matchHtmlEntrypoint({ path: "/imprint.html", filename: path.join(ROOT, "imprint.html") }, ROOT), null);
  assert.equal(matchHtmlEntrypoint({ path: "/privacy.html", filename: path.join(ROOT, "privacy.html") }, ROOT), null);
  assert.equal(matchHtmlEntrypoint({ path: "/nested/index.html", filename: path.join(ROOT, "nested/index.html") }, ROOT), null);
});

async function runViteHintHook(mode: ResourceHintMode, page: string, html: string, ctxPath = `/${page}`) {
  const loaded = await loadConfigFromFile(
    { mode, command: "build" },
    path.join(ROOT, "vite.config.ts"),
    ROOT,
    "silent",
  );
  assert.ok(loaded, "Expected vite.config.ts to load");
  const plugins = (loaded.config.plugins ?? []).flat().filter((p): p is Plugin => Boolean(p && typeof p === "object" && "name" in p));
  const plugin = plugins.find((p) => p.name === "meteocool:resource-hints");
  assert.ok(plugin, "Expected meteocool:resource-hints plugin in vite.config.ts");
  const hook = plugin.transformIndexHtml;
  const handler = typeof hook === "function" ? hook : hook?.handler;
  assert.ok(handler, "Expected transformIndexHtml handler on meteocool:resource-hints");
  const ctx: IndexHtmlTransformContext = {
    path: ctxPath,
    filename: path.join(ROOT, page),
  };
  return await handler.call({} as never, html, ctx);
}

test("vite.config.ts meteocool:resource-hints transforms entrypoints for production and next", async () => {
  for (const mode of ["production", "next"] as const) {
    const urls = await loadUrlsOrigins(mode);
    for (const page of ALL_PAGES) {
      const sourceHtml = readFileSync(path.join(ROOT, page), "utf8");
      const ctxPath = page === "archive.html" ? "/archive.html?region=na" : `/${page}`;
      const result = await runViteHintHook(mode, page, sourceHtml, ctxPath);
      assert.equal(typeof result, "string");
      const origins = page === "archive.html"
        ? [urls.api]
        : ["https://map.meteocool.com", urls.assets, urls.api, urls.data];
      assert.deepEqual(extractHintLinks(result as string), expectedHints(origins));
    }

    const imprintHtml = readFileSync(path.join(ROOT, "imprint.html"), "utf8");
    assert.equal(await runViteHintHook(mode, "imprint.html", imprintHtml), undefined);
  }
});
