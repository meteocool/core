/**
 * The URL patterns the service worker caches tiles for.
 *
 * Shared with the diagnostics panel, which reports whether the tiles this build
 * requests are covered by these routes. A panel with its own copy of the
 * patterns would go on saying "cached" long after the worker stopped matching.
 *
 * Kept free of workbox imports so the app bundle can read it without pulling
 * the worker's dependencies in.
 */

/** Versioned basemap vectors: immutable per URL, so cache-first. */
export const BASEMAP_ROUTE = /^https:\/\/map\.meteocool\.com\/.*\.mvt$/;

/**
 * Versioned terrain, from the same host: immutable per URL as well. Its own
 * cache, because a terrain tile is a 120-200 kB image where a basemap tile is
 * a few kB of vectors, and sharing one entry cap would let the 3D map's relief
 * push the flat map's streets out. Mapterhorn's own tiles past our copy's
 * zooms (layers/terrain.ts) share it: they change only when a survey does.
 */
export const TERRAIN_ROUTE = /^https:\/\/(map\.meteocool\.com\/mapterhorn-[^/]+|tiles\.mapterhorn\.com)\/.*\.webp$/;

/**
 * Radar frames: cache-first.
 *
 * Every frame's tiles live under a `tile_id` that names that one rendering,
 * so a URL never changes content: the timeseries decides which frame is
 * current, without asking for the tile again. Explicitly matches the three
 * tile hosts used by production (`assets.meteocool.com`), staging
 * (`assets-staging.meteocool.com`) and legacy clients (`tiles-a.meteocool.com`).
 */
export const WEATHER_TILE_ROUTE = /^https:\/\/(?:assets|assets-staging|tiles-a)\.meteocool\.com\/.+\.png$/;

export const BASEMAP_CACHE = "basemap-cache";
export const TERRAIN_CACHE = "terrain-cache";
export const WEATHER_TILE_CACHE = "weather-tile-cache";
