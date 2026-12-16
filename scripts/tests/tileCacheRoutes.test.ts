import assert from "node:assert/strict";
import test from "node:test";
import { WEATHER_TILE_ROUTE } from "../../src/lib/tileCacheRoutes.ts";

/**
 * The service worker's weather-tile route must match production, staging and
 * legacy radar PNG hosts explicitly while keeping unrelated origins and live
 * timeseries endpoints out of the tile cache.
 */
test("matches production, staging and legacy radar PNG tile URLs", () => {
  for (const url of [
    "https://assets.meteocool.com/meteoradar/00000000-0000-0000-0000-000000000000/8/1/1.png",
    "https://assets.meteocool.com/bucket/00000000-0000-0000-0000-000000000000/8/1/1.png",
    "https://assets-staging.meteocool.com/meteoradar/00000000-0000-0000-0000-000000000000/8/1/1.png",
    "https://tiles-a.meteocool.com/meteoradar/00000000-0000-0000-0000-000000000000/8/1/1.png",
  ]) {
    assert.equal(WEATHER_TILE_ROUTE.test(url), true, `expected match for ${url}`);
  }
});

test("rejects non-HTTPS, unintended subdomains, unrelated origins and non-tile endpoints", () => {
  for (const url of [
    "http://assets.meteocool.com/meteoradar/id/8/1/1.png",
    "https://assets-other.meteocool.com/meteoradar/id/8/1/1.png",
    "https://assets.meteocool.com.example.com/meteoradar/id/8/1/1.png",
    "https://example.com/meteoradar/id/8/1/1.png",
    "https://api.meteocool.com/v3/radar/timeseries",
    "https://assets.meteocool.com/v3/radar/timeseries",
    "https://assets.meteocool.com/meteoradar/id/8/1/1.pbf",
    "https://assets.meteocool.com/meteoradar/id/8/1/1.png?fresh=1",
  ]) {
    assert.equal(WEATHER_TILE_ROUTE.test(url), false, `expected no match for ${url}`);
  }
});
