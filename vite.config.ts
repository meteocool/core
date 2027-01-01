import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, transformWithEsbuild } from "vite";
import type { Plugin, ProxyOptions } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { VitePWA } from "vite-plugin-pwa";
import { cloudflare } from "@cloudflare/vite-plugin";
import { matchHtmlEntrypoint, transformResourceHints } from "./src/lib/resourceHints";
import { LOCALES } from "./src/locale/choose";

const here = (file: string) => fileURLToPath(new URL(file, import.meta.url));
// The oldest browsers `src/browserCheck.js` lets in: what it asks after came in these.
const BROWSER_TARGET = ["chrome98", "edge98", "firefox94", "safari15.4", "ios15.4"];

/**
 * A proxied request as the browser sent it: without the visitor's address
 * that the Workers plugin's dev middleware has put on it by then
 * (`CF-Connecting-IP`), which the staging hosts, behind Cloudflare, answer
 * with a 403 ("DNS points to prohibited IP") when it comes from outside.
 */
const asBrowser: NonNullable<ProxyOptions["configure"]> = (proxy) => {
  proxy.on("proxyReq", (request) => request.removeHeader("cf-connecting-ip"));
  proxy.on("proxyReqWs", (request) => request.removeHeader("cf-connecting-ip"));
};

/**
 * Where the dev server proxies to.
 *
 * Everything the page talks to goes through the dev server's own origin, so
 * the browser only ever makes same-origin requests and there is no CORS to
 * configure. src/urls.ts emits relative bases for every dev run to match.
 * The proxy is required: api.meteocool.com stalls on any cross-origin browser
 * request (it answers a plain curl in 65ms and times out once an `Origin`
 * header is present), so a dev server talking to it directly cannot load
 * radar at all.
 *
 * `npm run dev` proxies to the staging cluster. `npm run dev-local`
 * (`--mode localstack`) proxies to a backend stack running on 127.0.0.1.
 * Either default can be overridden per-origin:
 *   MC_API=https://api.meteocool.com MC_SOCKET=https://api.meteocool.com \
 *   MC_DATA=https://data.meteocool.com MC_TILES=https://assets.meteocool.com \
 *   npm run dev
 *
 * The meteoair board API (`/v3/air`, its socket included) goes where the
 * rest of the API does, or to MC_AIR: a board running locally, say, which
 * alone takes the dev server's Turnstile test key.
 */
function proxyTargets(mode: string) {
  const localStack = mode === "localstack";
  const API = process.env.MC_API
    ?? (localStack ? "http://127.0.0.1:5001" : "https://api-next.meteocool.com");
  return {
    API,
    SOCKET: process.env.MC_SOCKET ?? API,
    AIR: process.env.MC_AIR ?? API,
    DATA: process.env.MC_DATA
      ?? (localStack ? "http://127.0.0.1:5002" : "https://data-staging.meteocool.com"),
    // The stack's tile server; its object store, on 9000, cannot answer for a tile.
    TILES: process.env.MC_TILES
      ?? (localStack ? "http://127.0.0.1:9002" : "https://assets-staging.meteocool.com"),
    // A local geocoder listens on 8080; it holds Monaco and nothing else, so the staging
    // instance is usually the more useful target even for a local stack.
    GEOCODING: process.env.MC_GEOCODING
      ?? (localStack ? "http://127.0.0.1:8080" : "https://geocoding-staging.meteocool.com"),
  };
}

/**
 * src/browserCheck.js, inline at the top of each app page's body, where it runs
 * before the bundle is even fetched: it is there for the browsers that cannot
 * parse the bundle. Minified to ES5, which also fails the build if anything
 * newer slips into it.
 */
function browserCheck(): Plugin {
  const pages = new Set(["index.html", "3d.html", "ios.html", "android.html", "meteoair.html"]);
  return {
    name: "meteocool:browser-check",
    async transformIndexHtml(_html, ctx) {
      const name = path.basename(ctx.path);
      if (!pages.has(name) || (ctx.path !== `/${name}` && ctx.path !== here(name))) return undefined;
      const source = readFileSync(here("src/browserCheck.js"), "utf8");
      const { code } = await transformWithEsbuild(source, "browserCheck.js", { minify: true, target: "es5" });
      return [{ tag: "script", children: code.trim(), injectTo: "body-prepend" as const }];
    },
  };
}

/**
 * Emit mode-specific preconnect / dns-prefetch hints for each HTML entrypoint
 * (`production` vs `next`), matching `src/urls.ts`.
 */
function resourceHints(mode: string): Plugin {
  const rootDir = here(".");
  return {
    name: "meteocool:resource-hints",
    transformIndexHtml(html, ctx) {
      const page = matchHtmlEntrypoint(ctx, rootDir);
      if (!page) return undefined;
      return transformResourceHints(html, page, mode);
    },
  };
}

// Cloudflare Pages sets COMMIT_REF; GitHub Actions sets GITHUB_SHA. Shown in
// the connection diagnostics (components/ConnectionInfo.svelte).
const commit = process.env.COMMIT_REF ?? process.env.GITHUB_SHA ?? process.env.GIT_COMMIT_HASH ?? "";

/*
 * Pages must keep serving the frontend used by the installed legacy apps.
 *
 * Cloudflare Pages project `core` serves app.ng.meteocool.com. Publishing
 * this frontend there would replace the legacy app's map. A failed Pages
 * build leaves its live deployment alone. The public website and new apps
 * deploy as Workers from .github/workflows, which never set CF_PAGES.
 */
if (process.env.CF_PAGES && !process.env.MC_ALLOW_PAGES_BUILD) {
  throw new Error(
    "Refusing to build under Cloudflare Pages: app.ng.meteocool.com serves "
    + "the legacy store apps. See vite.config.ts.",
  );
}

/**
 * `@cloudflare/vite-plugin` attaches an `upgrade` listener that forwards every
 * non-Vite WebSocket straight into Miniflare, even for paths handled by Vite's
 * `server.proxy` (`/socket.io`, `/v3/air`, `/v3/chase`), which then crashes Miniflare on
 * `env.ASSETS.fetch` and conflicts with Vite's own WS proxy. Skip the Worker
 * upgrade handler for those proxied paths so Vite proxies them normally.
 */
function cloudflareWithWsProxy(): Plugin[] {
  let beforeUpgrade: Set<(...args: any[]) => void> | undefined;
  return [
    {
      name: "meteocool:ws-proxy-guard-before",
      configureServer(server) {
        if (server.httpServer) beforeUpgrade = new Set(server.httpServer.listeners("upgrade"));
      },
    },
    ...cloudflare({ viteEnvironment: { name: "worker" } }),
    {
      name: "meteocool:ws-proxy-guard-after",
      configureServer(server) {
        const httpServer = server.httpServer;
        if (!httpServer || !beforeUpgrade) return;
        for (const listener of httpServer.listeners("upgrade")) {
          if (beforeUpgrade.has(listener)) continue;
          httpServer.off("upgrade", listener);
          httpServer.on("upgrade", (req, socket, head) => {
            if (req.url && ["/socket.io", "/v3/air", "/v3/chase"].some((path) => req.url!.startsWith(path))) return;
            (listener as (...args: unknown[]) => void)(req, socket, head);
          });
        }
      },
    },
  ];
}

/**
 * The archive's page is archive.html, served at /archive and, for one day,
 * at /archive/YYYY-MM-DD (the Worker does that when deployed). The dev and
 * preview servers do it here, so the page and its day links work there too.
 */
const ARCHIVE_PAGE = /^\/archive(\/\d{4}-\d{2}-\d{2})?\/?(\?.*)?$/;
function archivePages(): Plugin {
  const rewrite = (req: { url?: string }, _res: unknown, next: () => void) => {
    const match = req.url ? ARCHIVE_PAGE.exec(req.url) : null;
    if (match) req.url = `/archive.html${match[2] ?? ""}`;
    next();
  };
  return {
    name: "meteocool:archive-pages",
    configureServer(server) { server.middlewares.use(rewrite); },
    configurePreviewServer(server) { server.middlewares.use(rewrite); },
  };
}

export default defineConfig(({ mode }) => {
  const { API, SOCKET, AIR, DATA, TILES, GEOCODING } = proxyTargets(mode);

  return {
    plugins: [
      svelte(),
      browserCheck(),
      resourceHints(mode),
      archivePages(),
      viteStaticCopy({
        // Shoelace loads its icons at runtime from the base path set in
        // src/layers/ui.js, so they cannot be bundled.
        targets: [
          {
            src: "node_modules/@shoelace-style/shoelace/dist/assets/*",
            dest: "shoelace/assets",
          },
        ],
      }),
      VitePWA({
        strategies: "injectManifest",
        srcDir: "src",
        filename: "sw.ts",
        // The entrypoints register the worker themselves, via workbox-window.
        injectRegister: false,
        // The app ships its own manifest at public/assets/manifest.json, which is
        // what the HTML links to; generating a second one would only confuse.
        manifest: false,
        injectManifest: {
          maximumFileSizeToCacheInBytes: 50000000,
          globIgnores: [
            // MapLibre is imported on demand by the 3D map; precaching it
            // handed every visitor 445 KB they might never use. The service
            // worker caches it on first use instead (src/sw.ts).
            "**/maplibre-gl*",
            "**/imprint.html",
            "privacy/**",
            // scripts/licences.mjs writes it for the apps; the page never reads it.
            "third-party-licences.json",
            "**/_headers",
            "**/_redirects",
            "**/*.map",
            "shoelace/assets/icons/**",
            // A radar's page, its country's texts and its photo are fetched
            // when it is opened (src/lib/radarInfo.ts): few readers ever open
            // one, and they would be most of the precache's text. The service
            // worker caches the chunks on first use, as MapLibre's.
            "**/RadarInfo-*",
            "**/radar-info-*",
            "**/radar-text-*",
            // Studio's and the flight's strings (src/locale/studio.ts), left to first use.
            "**/studio-text-*",
            "radars/**",
            // The page about the clouds' satellites, likewise.
            "**/SatelliteInfo-*",
            // "meet you cool", the radars' dating screen (App.svelte), opened
            // by few and only from #meetyoucool; it brings
            // every country's texts above, also left to first use.
            "**/MeetYouCool-*",
            // meteoair's board and its card, loaded when a flight goes on the
            // board (components/studio/Studio.svelte): left to first use.
            "**/meteoairBoard-*",
            // What draws the other aircraft of the board's airspace, fetched
            // once the first is heard (board/trafficDraw.ts): left to first
            // use, as their model is (models are never precached).
            "**/trafficDraw-*",
            // The archive's page (archive.html), a page for search visitors more
            // than for the app's readers, and the Worker writes each day's words
            // into it: a precached copy would be served without them. Its own
            // chunks are left to first use with it.
            "**/archive.html",
            "**/ArchivePage-*",
            "**/archive-text-*",
          ],
        },
      }),
      cloudflareWithWsProxy(),
    ],
    publicDir: "public",
    build: {
      sourcemap: true,
      target: BROWSER_TARGET,
    },
    environments: {
      client: {
        build: {
          target: BROWSER_TARGET,
          rollupOptions: {
            output: {
              // The libraries in chunks of their own, so a deploy that touches
              // only the app leaves them cached: they are most of the bytes and
              // change least often.
              manualChunks(id) {
                // Vite's helper for every dynamic import. Left to Rollup it went
                // into the ol chunk, so a page with no map (archive.html) loaded
                // all of OpenLayers to import its first chunk.
                if (id.includes("vite/preload-helper")) return "preload";
                if (!id.includes("node_modules")) return undefined;
                if (id.includes("/node_modules/ol/")) return "ol";
                if (id.includes("@shoelace-style") || id.includes("/node_modules/lit") || id.includes("@lit/")) return "shoelace";
                if (id.includes("/node_modules/chart.js/") || id.includes("@kurkle/")) return "chartjs";
                return undefined;
              },
            },
            input: {
              index: here("index.html"),
              "3d": here("3d.html"),
              ios: here("ios.html"),
              android: here("android.html"),
              meteoair: here("meteoair.html"),
              archive: here("archive.html"),
              imprint: here("imprint.html"),
              privacy: here("privacy.html"),
              ...Object.fromEntries(LOCALES.filter((l) => l !== "en").map((l) => [`privacy-${l}`, here(`privacy/${l}.html`)])),
            },
          },
        },
      },
    },
    define: {
      __GIT_COMMIT_HASH__: JSON.stringify(commit),
    },
    // MapLibre loads its worker with `{ type: "module" }`, so the bundle Vite
    // emits for it has to be an ES module too.
    worker: {
      format: "es",
    },
    server: {
      host: "127.0.0.1",
      port: 8080,
      proxy: {
        "/socket.io": { target: SOCKET, ws: true, changeOrigin: true, configure: asBrowser },
        // Before /v3, which would take it otherwise.
        "/v3/air": { target: AIR, ws: true, changeOrigin: true, configure: asBrowser },
        // The chase API's sockets, on the API's own origin; also before /v3.
        "/v3/chase": { target: API, ws: true, changeOrigin: true, configure: asBrowser },
        "/v3": { target: API, changeOrigin: true, configure: asBrowser },
        // What the site passes on to the API in production: a storm's pass.
        "/v4/storm-pass": { target: API, changeOrigin: true, configure: asBrowser },
        "/lightning_cache": { target: DATA, changeOrigin: true, configure: asBrowser },
        "/cells": { target: DATA, changeOrigin: true, configure: asBrowser },
        "/storms": { target: DATA, changeOrigin: true, configure: asBrowser },
        "/sweeps": { target: DATA, changeOrigin: true, configure: asBrowser },
        "/sections": { target: DATA, changeOrigin: true, configure: asBrowser },
        "/stations": { target: DATA, changeOrigin: true, configure: asBrowser },
        "/mesocyclones": { target: DATA, changeOrigin: true, configure: asBrowser },
        // The tile CDN, or the local stack's tile server.
        "/tiles": { target: TILES, changeOrigin: true, configure: asBrowser, rewrite: (path) => path.replace(/^\/tiles/, "") },
        "/geocoding": {
          target: GEOCODING,
          changeOrigin: true, configure: asBrowser,
          rewrite: (path) => path.replace(/^\/geocoding/, ""),
        },
      },
    },
  };
});
