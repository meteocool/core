import assert from "node:assert/strict";
import test from "node:test";
import {
  appApiRequest,
  isApiAsk,
  isAppApiPath,
  isAppApiRead,
  isAppDataPath,
  isPreviewRead,
  isVolumePath,
  volumeRedirect,
} from "../../worker/api.ts";

/**
 * The Worker behind app.meteocool.com forwards the apps' API calls to its own
 * backend. Forwarding too little loses push registrations; forwarding too much
 * would send the map's own pages and assets to the API.
 */

test("the apps' API routes are forwarded", () => {
  for (const path of [
    "/post_location",
    "/clear_notification",
    "/unregister",
    "/v3/mobile/location",
    "/v3/telemetry/pressure",
    "/v4/storm-log",
    "/v4/ground-reports",
  ]) {
    assert.ok(isAppApiPath(path), path);
  }
});

test("a storm's pass is passed on by POST alone", () => {
  assert.ok(isApiAsk("POST", "/v4/storm-pass"));
  for (const [method, path] of [["GET", "/v4/storm-pass"], ["POST", "/v4/storm-pass/x"], ["POST", "/v4/storm"], ["DELETE", "/v4/storm-pass"]]) {
    assert.ok(!isApiAsk(method, path), `${method} ${path}`);
  }
  assert.ok(!isAppApiPath("/v4/storm-pass"));
});

test("the map's pages and assets are not", () => {
  for (const path of [
    "/",
    "/ios.html",
    "/assets/index.js",
    "/v3/radar",
    "/v3/mobile",
    "/post_location/x",
    "/v4/storm-log/x",
    "/v4/ground-reports/x",
    "/sw.js",
  ]) {
    assert.ok(!isAppApiPath(path), path);
  }
});

test("a forwarded request keeps its method, body, headers and query", async () => {
  const original = new Request("https://app.meteocool.com/post_location?x=1", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: "t" }),
  });
  const forwarded = appApiRequest(original, "https://api-next.meteocool.com");
  assert.equal(forwarded.url, "https://api-next.meteocool.com/post_location?x=1");
  assert.equal(forwarded.method, "POST");
  assert.equal(forwarded.headers.get("Content-Type"), "application/json");
  assert.equal(forwarded.redirect, "manual");
  assert.deepEqual(await forwarded.json(), { token: "t" });
});

test("a report keeps its token in its header and its position in its body", async () => {
  const report = { lat: 48.1, lon: 11.5, accuracy: 10, falling: "hail", hail_mm: 20 };
  const forwarded = appApiRequest(
    new Request("https://app.meteocool.com/v4/ground-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Push-Token": "t" },
      body: JSON.stringify(report),
    }),
    "https://api-next.meteocool.com",
  );
  assert.equal(forwarded.url, "https://api-next.meteocool.com/v4/ground-reports");
  assert.equal(forwarded.headers.get("X-Push-Token"), "t");
  assert.deepEqual(await forwarded.json(), report);
});

test("the path cannot escape the API origin", () => {
  const forwarded = appApiRequest(
    new Request("https://app.meteocool.com//evil.example/post_location"),
    "https://api-next.meteocool.com",
  );
  assert.equal(new URL(forwarded.url).host, "api-next.meteocool.com");
});

test("the Live Activity's reads are forwarded, for GET only", () => {
  assert.ok(isAppApiRead("GET", "/v3/radar/timeseries"));
  assert.ok(isPreviewRead("GET", "/v3/preview/og.png"));
  for (const method of ["POST", "PUT", "DELETE", "HEAD"]) {
    assert.ok(!isAppApiRead(method, "/v3/radar/timeseries"), method);
    assert.ok(!isPreviewRead(method, "/v3/preview/og.png"), method);
  }
  for (const path of [
    "/v3/radar",
    "/v3/radar/timeseries/x",
    "/v3/radar/frames",
    "/v3/preview",
    "/v3/previews/og.png",
  ]) {
    assert.ok(!isAppApiRead("GET", path), path);
    assert.ok(!isPreviewRead("GET", path), path);
  }
});

test("a forwarded read keeps its path and query", () => {
  const timeseries = appApiRequest(
    new Request("https://app.meteocool.com/v3/radar/timeseries?lat=48.137&lon=11.575"),
    "https://api-next.meteocool.com",
  );
  assert.equal(
    timeseries.url,
    "https://api-next.meteocool.com/v3/radar/timeseries?lat=48.137&lon=11.575",
  );
  // The preview Worker picks the frontend by this hostname, and the card by the
  // query, commas and all.
  const preview = appApiRequest(
    new Request(
      "https://app.meteocool.com/v3/preview/og.png?latLonZ=48.137,11.575,9.5&aspectRatio=square&logo=false",
    ),
    "https://api.meteocool.com",
  );
  assert.equal(
    preview.url,
    "https://api.meteocool.com/v3/preview/og.png?latLonZ=48.137,11.575,9.5&aspectRatio=square&logo=false",
  );
  assert.equal(preview.method, "GET");
});

test("the AR view's data routes are forwarded, and nothing else of the data service", () => {
  for (const path of [
    "/cells/volumes",
    "/cells/current",
    "/cells/tracks",
    "/cells/tracks/2026100402050000012345",
    "/lightning_cache",
    "/mesocyclones/all/",
  ]) {
    assert.ok(isAppDataPath(path), path);
  }
  for (const path of [
    "/cells",
    "/cells/tracks/abc",
    "/cells/volumes/x",
    "/mesocyclones/7",
    "/ios.html",
    "/sw.js",
  ]) {
    assert.ok(!isAppDataPath(path), path);
  }
});

test("only storm volumes are redirected to the asset host", () => {
  assert.ok(isVolumePath("/meteoradar/volumes/20261004T020500/de-G1374918628.mcvx"));
  assert.ok(isVolumePath("/meteoradar/volumes/20260922T011500/R12345.mcvx"));
  // Tiles: zoom-10, a zoom-11 core tile and a coarse zoom-9 one.
  assert.ok(isVolumePath("/meteoradar/volumes/20261005T015000/de-T100053300344.mcvx"));
  assert.ok(isVolumePath("/meteoradar/volumes/20261005T015000/fr-T110106600689.mcvx"));
  assert.ok(isVolumePath("/meteoradar/volumes/20261005T015000/de-T090026600172.mcvx"));
  for (const path of [
    "/meteoradar/abc/1/2/3.png",
    "/meteoradar/volumes/20261004T020500/../x.mcvx",
    "/meteoradar/volumes/20261004T020500/de-G1374918628.mcvx/x",
    "/meteonowcast/volumes/20261004T020500/de-G1374918628.mcvx",
    "/meteoradar/volumes/20261005T015000/de-T1000533003.mcvx",
    "/meteoradar/volumes/20261005T015000/de-T10005330034412.mcvx",
  ]) {
    assert.ok(!isVolumePath(path), path);
  }
  const response = volumeRedirect(
    new Request(
      "https://app.meteocool.com/meteoradar/volumes/20261004T020500/de-G1374918628.mcvx?x=1",
    ),
    "https://assets-staging.meteocool.com",
  );
  assert.equal(response.status, 302);
  assert.equal(
    response.headers.get("Location"),
    "https://assets-staging.meteocool.com/meteoradar/volumes/20261004T020500/de-G1374918628.mcvx",
  );
});

test("a volumes list reaches the data service with its whole query, fill tiles and all", () => {
  // meteoair's sky asks for the fill tiles as well; the 3D map does not.
  // Forwarded as they were asked, they stay two requests with two answers.
  const sky = appApiRequest(
    new Request("https://app.meteocool.com/cells/volumes?coarse=true&fill=true&at=2026-11-25T12:00:00Z"),
    "https://data-next.meteocool.com",
  );
  assert.equal(sky.url, "https://data-next.meteocool.com/cells/volumes?coarse=true&fill=true&at=2026-11-25T12:00:00Z");
  const map = appApiRequest(
    new Request("https://app.meteocool.com/cells/volumes?coarse=true&at=2026-11-25T12:00:00Z"),
    "https://data-next.meteocool.com",
  );
  assert.equal(map.url, "https://data-next.meteocool.com/cells/volumes?coarse=true&at=2026-11-25T12:00:00Z");
  // The Worker sets no cache key of its own, which could leave the query
  // out: the two are cached apart, by URL, wherever they are cached.
  assert.notEqual(sky.url, map.url);
  assert.ok(isAppDataPath(new URL(sky.url).pathname));
});
