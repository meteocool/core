import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

const COMPATIBILITY_DATE = "2026-09-20";

/**
 * `htmlHandling: "none"`: by default Cloudflare 307s /ios.html to /ios. The
 * iOS and Android wrappers load ios.html and android.html by name, so those
 * URLs have to keep resolving directly.
 *
 * `runWorkerFirst: true`: what makes the OpenGraph injection possible at all:
 * without it Cloudflare serves index.html straight from the asset store and
 * the Worker never sees the request.
 *
 * No `notFoundHandling`: this is a multi-page build (index, ios, android,
 * meteoair, imprint, privacy), not an SPA, so a missing asset should 404
 * rather than be rewritten to index.html.
 */
const assets = { htmlHandling: "none", runWorkerFirst: true } as const;

const observability = {
  enabled: true,
  logs: { enabled: true },
  traces: { enabled: true },
} as const;

// Two deployed environments, one per Worker and Vite mode: `production` from
// `main`, `next` from `develop` (.github/workflows). `production` is also Vite's
// default build mode, so it only activates when `MC_DEPLOY_ENV=production` is
// set (`npm run build:production` / `deploy-production.yml`): a bare `cf build`
// or `cf deploy` falls through to `meteocool-web` below instead of targeting
// live `meteocool.com` and `app.meteocool.com`.
//
// A custom domain belongs to one Worker at a time, and a deploy from CI takes it
// over without asking. Never list a hostname in two environments, or each
// deploy steals it back from the other.
export default defineConfig(({ mode }) => {
  if (mode === "production" && process.env.MC_DEPLOY_ENV === "production") {
    return {
      worker: {
        // meteocool.com and app.meteocool.com, where the native apps load their
        // map and send their push registrations. Its backend is production's,
        // the Flanders cluster (meteocool/ng, doc/flanders.md).
        name: "meteocool-production",
        entrypoint,
        compatibilityDate: COMPATIBILITY_DATE,
        logpush: true,
        workersDev: false,
        domains: ["meteocool.com", "app.meteocool.com"],
        observability,
        assets,
        env: {
          ASSETS: bindings.assets(),
          // Production's own preview-edge Worker (ng infra/terraform/cloudflare/flanders.tf),
          // which renders meteocool.com.
          PREVIEW: bindings.worker({ worker: "meteocool-preview-flanders" }),
          // The only environment search engines index (worker/seo.ts); next
          // sets none and is noindexed.
          CANONICAL_ORIGIN: bindings.text("https://meteocool.com"),
          PREVIEW_ORIGIN: bindings.text("https://api.meteocool.com"),
          API_ORIGIN: bindings.text("https://api.meteocool.com"),
          DATA_ORIGIN: bindings.text("https://data.meteocool.com"),
          ASSET_ORIGIN: bindings.text("https://assets.meteocool.com"),
        },
      },
    };
  }

  if (mode === "next") {
    return {
      worker: {
        // next.meteocool.com: what develop holds, on the staging cluster.
        name: "meteocool-next",
        entrypoint,
        compatibilityDate: COMPATIBILITY_DATE,
        logpush: true,
        workersDev: false,
        previewUrls: false,
        domains: ["next.meteocool.com"],
        observability,
        assets,
        env: {
          ASSETS: bindings.assets(),
          PREVIEW: bindings.worker({ worker: "meteocool-preview" }),
          PREVIEW_ORIGIN: bindings.text("https://api-next.meteocool.com"),
          API_ORIGIN: bindings.text("https://api-next.meteocool.com"),
          DATA_ORIGIN: bindings.text("https://data-staging.meteocool.com"),
          ASSET_ORIGIN: bindings.text("https://assets-staging.meteocool.com"),
        },
      },
    };
  }

  return {
    worker: {
      // Fallback for dev modes and bare `cf build` / `cf deploy` without
      // `MC_DEPLOY_ENV=production` or `--mode next` (and never `meteocool`).
      name: "meteocool-web",
      entrypoint,
      compatibilityDate: COMPATIBILITY_DATE,
      assets,
      env: {
        ASSETS: bindings.assets(),
      },
    },
  };
});
