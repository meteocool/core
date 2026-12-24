import { readFileSync } from "node:fs";
import type { Page, Route } from "@playwright/test";
import { expect, test } from "./test";
import { noGeocoder, openRadar, settled, timeline } from "./app";
import { fixtureFile, readRecording, type RecordedResponse } from "./offline";
import { serveStorms, stormIdOf } from "./storms";

/**
 * The line of words at the top of the player: what the rain does next at the
 * reader's position, or at a tapped point. The recorded timeseries, with the
 * readings at the point replaced by each case's.
 */

/** Central Germany, inside the radar's reach. */
const HOME = { latitude: 50.5, longitude: 10 };
/** A point to ask about, elsewhere in it. */
const ELSEWHERE = { lat: 51.5, lon: 11 };

test.use({ geolocation: HOME, permissions: ["geolocation"] });

/** The reading at a point `minutes` from the clock's five-minute step; null for none. */
type Rain = (minutes: number) => number | null;
const between = (from: number, to: number, dbz = 25): Rain => (minutes) => (minutes >= from && minutes < to ? dbz : 0);

/** Serve the recorded timeseries with `rain` at the point asked for, by its latitude. */
async function serve(page: Page, rain: (lat: number) => Rain): Promise<void> {
  const now = Math.floor(readRecording().recordedAt / 300_000) * 300;
  await page.route("**/v3/radar/timeseries**", async (route: Route) => {
    const url = new URL(route.request().url());
    const recorded = JSON.parse(readFileSync(fixtureFile("GET", url), "utf8")) as RecordedResponse;
    const json = recorded.json as { frames: Record<string, Record<string, unknown> | null> };
    const lat = url.searchParams.get("lat");
    const at = lat === null ? () => null : rain(Number(lat));
    for (const [step, frame] of Object.entries(json.frames)) if (frame) frame.dbz = at((Number(step) - now) / 60);
    await route.fulfill({ status: 200, json });
  });
}

const headline = (page: Page) => page.locator(".timeslider .headline");

async function open(page: Page, rain: (lat: number) => Rain, query = ""): Promise<void> {
  await noGeocoder(page);
  await page.route("https://api.open-meteo.com/**", (route) => route.abort());
  await serve(page, rain);
  await openRadar(page, `/?layer=radar&latLonZ=50.50000,10.00000,8.00${query}`);
}

const CASES: [string, Rain, string][] = [
  ["raining, and over inside the nowcast", between(-30, 55), "Rain stops in about 55 min"],
  ["raining for as long as the nowcast goes", between(-30, 999), "Rain for at least the next 2 hours"],
  ["dry, with heavy rain on its way", between(20, 50, 45), "Rain starts in about 20 min · heavy for 30 min"],
  ["dry, with rain more than an hour off", between(90, 999, 32), "Rain likely in about 1½ hours"],
  ["dry now, after rain", between(-90, -30), "No rain in the next 2 hours"],
];
for (const [when, rain, says] of CASES) {
  test(`${when}, the player says so`, async ({ page }) => {
    await open(page, () => rain);
    await expect(headline(page)).toHaveText(says, { timeout: 20_000 });
    // The whole player is on the screen under it, on any screen.
    await settled(timeline(page));
    const box = (await page.locator(".timeslider").boundingBox())!;
    const strip = (await timeline(page).boundingBox())!;
    const line = (await headline(page).boundingBox())!;
    expect(line.y + line.height).toBeLessThanOrEqual(strip.y);
    expect(strip.y + strip.height).toBeLessThanOrEqual(box.y + box.height);
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    const what = page.locator(".timeslider .headline .what");
    expect(await what.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
}

test("with no forecast at the point, the player says nothing of it", async ({ page }) => {
  await open(page, () => (minutes) => (minutes > -5 ? null : 25));
  await expect(page.getByText("No forecast here").first()).toBeVisible({ timeout: 20_000 });
  await expect(headline(page)).toHaveCount(0);
});

test("the headline counts down with the clock", async ({ page }) => {
  await open(page, () => between(-30, 55));
  await expect(headline(page)).toHaveText("Rain stops in about 55 min", { timeout: 20_000 });
  await page.clock.fastForward(5 * 60_000);
  await expect(headline(page)).toHaveText("Rain stops in about 50 min", { timeout: 20_000 });
});

test("once no new scan has come for a while, the headline goes", async ({ page }) => {
  await open(page, () => between(-30, 999));
  await expect(headline(page)).toHaveText("Rain for at least the next 2 hours", { timeout: 20_000 });
  await page.clock.fastForward(30 * 60_000);
  await expect(headline(page)).toHaveCount(0, { timeout: 20_000 });
});

test("a point on the map has its own headline, and the reader's comes back after it", async ({ page }) => {
  await open(
    page,
    (lat) => (Math.abs(lat - ELSEWHERE.lat) < 0.01 ? between(20, 50) : between(-30, 55)),
    `&point=${ELSEWHERE.lat},${ELSEWHERE.lon}`,
  );
  await expect(headline(page)).toHaveText("Rain starts in about 20 min · light, for 30 min", { timeout: 20_000 });
  await page.getByRole("button", { name: "Show for my location" }).click();
  await expect(headline(page)).toHaveText("Rain stops in about 55 min", { timeout: 20_000 });
});

/**
 * A storm followed for half an hour, now `east` km east of the reader (west
 * where negative) and moving `speed` km a scan to the east, with lightning.
 */
async function serveStormAt(page: Page, east: number, speed: number): Promise<void> {
  const newest = Math.floor(readRecording().recordedAt / 300_000) * 300_000 - 300_000;
  const lon = (km: number) => HOME.longitude + km / (111.32 * Math.cos((HOME.latitude * Math.PI) / 180));
  const lat = HOME.latitude;
  const track = "meteocool/tracker/de/stand-in/core/coming";
  const id = stormIdOf("coming");
  const features = [6, 5, 4, 3, 2, 1, 0].map((back) => {
    const at = east - back * speed;
    return {
      id: `${track}@${back}`,
      kind: "core",
      valid_at: new Date(newest - back * 300_000).toISOString(),
      centroid: { type: "Point", coordinates: [lon(at), lat] },
      peak: { type: "Point", coordinates: [lon(at), lat] },
      peak_dbz: 55,
      area_km2: 36,
      outline: {
        type: "Polygon",
        coordinates: [[[-3, -0.03], [3, -0.03], [3, 0.03], [-3, 0.03], [-3, -0.03]].map(([km, up]) => [lon(at + km), lat + up])],
      },
    };
  });
  const coordinates = features.map((one) => one.centroid.coordinates);
  const path = { type: "LineString", coordinates };
  const bbox = { west: coordinates[0][0], south: lat, east: coordinates[6][0], north: lat };
  const seen = { first_seen: features[0].valid_at, last_seen: features[6].valid_at };
  const storm = {
    type: "Feature",
    id,
    geometry: features[6].centroid,
    properties: {
      id, born_at: seen.first_seen, last_seen: seen.last_seen, status: "active", merged_into: null,
      primary_track: track, primary_product: "meteocool/tracker", primary_domain: "de",
      heading_deg: 90, speed_kmh: speed * 12, severity: 2, peak_dbz: 55, hail: false, meso: false, placement: null,
      bbox, path, tracks: [{ product: "meteocool/tracker", domain: "de", track }],
    },
  };
  await serveStorms(page, [{
    storm,
    detail: {
      storm,
      konrad3d: [],
      tracks: [{
        id: track, product: "meteocool/tracker", domain: "de", kind: "core", ...seen, active: true, max_peak_dbz: 55,
        bbox, path, n_features: 7, features,
      }],
    },
  }]);
  await page.route("**/v3/lightning/stats**", (route) => route.fulfill({
    json: { bins: Array<number>(30).fill(2), bin_size_min: 1 },
  }));
}

/**
 * The storm's line fits its row whole: a part that does not is on a second
 * line, which is cut off. Set in a font about as wide as a phone's own: the
 * one a Linux machine has in its place is a good deal wider.
 */
async function whole(page: Page): Promise<void> {
  await page.addStyleTag({ content: ":root { --mc-font: Arial, 'Liberation Sans', sans-serif !important; }" });
  const line = (await headline(page).boundingBox())!;
  const when = (await headline(page).locator(".detail").boundingBox())!;
  expect(when.y + when.height).toBeLessThanOrEqual(line.y + line.height + 1);
  expect(when.x + when.width).toBeLessThanOrEqual(line.x + line.width);
}

test("a thunderstorm on its way is said before its rain is", async ({ page }) => {
  await serveStormAt(page, -23, 5);
  await open(page, () => between(10, 40, 50));
  await expect(headline(page)).toHaveText(/^Thunderstorm 20 km W · here around \d\d:\d[05]$/, { timeout: 20_000 });
  await whole(page);
});

test("one further off is given a span of time, which a small phone has room for", async ({ page }, info) => {
  if (info.project.name === "iphone") await page.setViewportSize({ width: 360, height: 700 });
  await serveStormAt(page, -35, 5);
  await open(page, () => between(20, 50, 50));
  await expect(headline(page)).toHaveText(/^Thunderstorm 32 km W · due \d\d:\d[05]–\d\d:\d[05]$/, { timeout: 20_000 });
  await whole(page);
});

/** Long enough for a line that should not come up to have done so. */
const SETTLE_MS = 1000;

test("nothing is said of a thunderstorm on its way out", async ({ page }) => {
  await serveStormAt(page, 50, 5);
  const listed = page.waitForResponse(/\/storms\?/);
  await open(page, () => between(-30, 55));
  await listed;
  await expect(headline(page)).toHaveText("Rain stops in about 55 min", { timeout: 20_000 });
  await page.waitForTimeout(SETTLE_MS);
  await expect(headline(page)).toHaveText("Rain stops in about 55 min");
});

test("nor of one on its way that the forecast has no rain of", async ({ page }) => {
  await serveStormAt(page, -23, 5);
  const looked = Promise.all([
    page.waitForResponse("**/v3/lightning/stats**"), page.waitForResponse(/\/storms\/01K/),
  ]);
  await open(page, () => between(90, 999, 32));
  await looked;
  await expect(headline(page)).toHaveText("Rain likely in about 1½ hours", { timeout: 20_000 });
  await page.waitForTimeout(SETTLE_MS);
  await expect(headline(page)).toHaveText("Rain likely in about 1½ hours");
});
