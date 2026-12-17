import path from "node:path";

/** HTML entrypoints that receive preconnect and dns-prefetch resource hints. */
export const HINT_PAGES = [
  "index.html",
  "3d.html",
  "ios.html",
  "android.html",
  "meteoair.html",
  "archive.html",
] as const;

export type HintPage = (typeof HINT_PAGES)[number];
export type ResourceHintMode = "production" | "next";

const HINT_PAGE_SET = new Set<string>(HINT_PAGES);
const BASEMAP_ORIGIN = "https://map.meteocool.com";
const HINT_LINK_RE = /([ \t]*)<link\b[^>]*\brel=["'](?:preconnect|dns-prefetch)["'][^>]*>[ \t]*(\r?\n)?/gi;

/** Normalize a Vite mode name to `"production"` or `"next"` (matching `src/urls.ts`). */
export function normalizeHintMode(mode: string): ResourceHintMode {
  return mode === "next" ? "next" : "production";
}

/** Whether `name` is one of the hinted HTML entrypoints. */
export function isHintPage(name: string): name is HintPage {
  return HINT_PAGE_SET.has(name);
}

/**
 * Origins contacted on initial load by `page` in `mode`, matching `src/urls.ts`
 * plus the versioned basemap host `map.meteocool.com` for map entrypoints.
 */
export function getResourceHintOrigins(page: HintPage, mode: string): string[] {
  const next = normalizeHintMode(mode) === "next";
  const api = `https://api${next ? "-next" : ""}.meteocool.com`;
  if (page === "archive.html") return [api];

  const store = next ? "-staging" : "";
  return [
    BASEMAP_ORIGIN,
    `https://assets${store}.meteocool.com`,
    api,
    `https://data${store}.meteocool.com`,
  ];
}

/**
 * Render `<link rel="preconnect">` (with `crossorigin`, matching CORS fetches)
 * and `<link rel="dns-prefetch">` tags for `page` in `mode`.
 */
export function renderResourceHints(page: HintPage, mode: string, indent = ""): string {
  return getResourceHintOrigins(page, mode)
    .flatMap((origin) => [
      `${indent}<link rel="preconnect" href="${origin}" crossorigin />`,
      `${indent}<link rel="dns-prefetch" href="${origin}" />`,
    ])
    .join("\n");
}

/**
 * Rewrite preconnect and dns-prefetch resource hints in `html` for `page` and
 * `mode`, stripping any previous or obsolete hint tags.
 */
export function transformResourceHints(html: string, page: HintPage, mode: string): string {
  let firstIndex: number | null = null;
  let indent = "    ";
  let trailingNewline = "";
  const chunks: string[] = [];
  let cursor = 0;

  HINT_LINK_RE.lastIndex = 0;
  for (let match = HINT_LINK_RE.exec(html); match !== null; match = HINT_LINK_RE.exec(html)) {
    if (firstIndex === null) {
      firstIndex = match.index;
      indent = match[1] || "    ";
    }
    trailingNewline = match[2] ?? "";
    chunks.push(html.slice(cursor, match.index));
    cursor = match.index + match[0].length;
  }
  chunks.push(html.slice(cursor));
  const stripped = chunks.join("");

  const rendered = renderResourceHints(page, mode, indent);
  if (firstIndex !== null) {
    return `${stripped.slice(0, firstIndex)}${rendered}${trailingNewline}${stripped.slice(firstIndex)}`;
  }

  const headClose = /<\/head>/i.exec(stripped);
  if (!headClose) return stripped;
  return `${stripped.slice(0, headClose.index)}${rendered}\n${stripped.slice(headClose.index)}`;
}

/**
 * Resolve which hinted HTML entrypoint a Vite `transformIndexHtml` context
 * refers to, handling both build paths and `archivePages` dev query rewrites.
 */
export function matchHtmlEntrypoint(ctx: { path: string; filename?: string }, rootDir: string): HintPage | null {
  const cleanPath = ctx.path.split(/[?#]/, 1)[0];
  const name = path.basename(ctx.filename || cleanPath);
  if (!isHintPage(name)) return null;
  const expectedFile = path.resolve(rootDir, name);
  if (ctx.filename) return path.resolve(ctx.filename) === expectedFile ? name : null;
  if (cleanPath === `/${name}` || path.resolve(cleanPath) === expectedFile) return name;
  return null;
}
