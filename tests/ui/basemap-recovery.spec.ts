import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { flatPixel, openRadar } from "./app";

/**
 * The ground under the radar comes back after the network lost it.
 *
 * OpenLayers never asks again for a tile that failed, so a connection that
 * dropped for a second while the map opened left it without its base map
 * until a reload.
 */

/** A vector tile with one square of `earth` over the whole of it (tag, length, value; geometry zigzagged). */
const EARTH = Buffer.from([
  0x1a, 0x20, // a layer, 32 bytes
  0x0a, 0x05, ...Buffer.from("earth"),
  0x12, 0x12, // a feature, 18 bytes
  0x18, 0x03, // a polygon
  0x22, 0x0e, // its geometry, 14 bytes: move to 0,0; three lines of 4096; close
  0x09, 0x00, 0x00, 0x1a, 0x80, 0x40, 0x00, 0x00, 0x80, 0x40, 0xff, 0x3f, 0x00, 0x0f,
  0x28, 0x80, 0x20, // 4096 across
  0x78, 0x02, // version 2
]);

type Network = "up" | "cut" | "stalled" | "missing";

/** Answer the base map's tiles as the network has it now; how often each was asked for. */
async function baseMap(page: Page, network: Network) {
  const line = { network, asked: new Map<string, number>() };
  await page.route("https://map.meteocool.com/**/*.mvt", (route) => {
    const url = route.request().url();
    line.asked.set(url, (line.asked.get(url) ?? 0) + 1);
    if (line.network === "cut") return route.abort("connectionrefused");
    if (line.network === "stalled") return undefined;
    if (line.network === "missing") return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: "application/x-protobuf", body: EARTH });
  });
  return line;
}

/** Whether the map has ground drawn at [lon, lat]. */
const ground = async (page: Page, lon = 9.5, lat = 50.5): Promise<boolean> => {
  await flatPixel(page, lon, lat);
  return page.evaluate(async ([lng, lt]) => {
    const map = window.lm.getCurrentMap()!;
    const at = map.getPixelFromCoordinate([
      (lng * Math.PI * 6378137) / 180, Math.log(Math.tan(Math.PI / 4 + (lt * Math.PI) / 360)) * 6378137,
    ]);
    const found = await Promise.all(map.getAllLayers().map((layer) => {
      const tiles = layer as unknown as { getFeatures?: (pixel: number[]) => Promise<Array<{ get(key: string): unknown }>> };
      return layer.getZIndex() === 1 && tiles.getFeatures ? tiles.getFeatures(at) : [];
    }));
    return found.flat().some((feature) => feature.get("layer") === "earth");
  }, [lon, lat]);
};

/** Let `ms` pass, in steps too short to look like the page having slept (CLOCK_JUMP_MS in lib/wakeup.ts). */
async function pass(page: Page, ms: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += 5_000) {
    await page.clock.fastForward(5_000);
    await page.waitForTimeout(100);
  }
}

test("a cut while the map opens leaves no hole in the ground", async ({ page }) => {
  const line = await baseMap(page, "cut");
  await openRadar(page);
  await expect.poll(() => line.asked.size).toBeGreaterThan(0);
  expect(await ground(page)).toBe(false);

  line.network = "up";
  await expect.poll(() => ground(page), { timeout: 20_000 }).toBe(true);
});

test("a connection that died quietly is given up on", async ({ page }) => {
  const line = await baseMap(page, "stalled");
  await openRadar(page);
  await expect.poll(() => line.asked.size).toBeGreaterThan(0);
  line.network = "up";
  expect(await ground(page)).toBe(false);

  // The stall timeout, then the first retry's wait.
  await pass(page, 20_000);
  await expect.poll(() => ground(page), { timeout: 20_000 }).toBe(true);
});

test("an outage longer than the retries is over when the page wakes", async ({ page }) => {
  const line = await baseMap(page, "cut");
  await openRadar(page);
  await expect.poll(() => line.asked.size).toBeGreaterThan(0);
  await pass(page, 90_000);
  // Four times each for the ground with its lines and for the place names, however long it lasts.
  const most = Math.max(...line.asked.values());
  expect(most).toBeGreaterThan(1);
  expect(most).toBeLessThanOrEqual(8);

  line.network = "up";
  expect(await ground(page)).toBe(false);
  await page.evaluate(() => window.enterForeground!());
  await expect.poll(() => ground(page), { timeout: 20_000 }).toBe(true);
});

test("a tile the map has moved off is asked for only once it is back in view", async ({ page }) => {
  const line = await baseMap(page, "cut");
  await openRadar(page);
  await expect.poll(() => line.asked.size).toBeGreaterThan(0);
  const lost = [...line.asked.keys()];
  // Moved at a moment when no tile is waiting its turn: one that is gets asked for after the move all the same, for the
  // first time and not again, and on a busy machine the place names' still are.
  await page.evaluate(() => new Promise<void>((resolve) => {
    const map = window.lm.getCurrentMap()!;
    map.once("rendercomplete", () => {
      map.getView().setCenter([-8_000_000, 5_000_000]);
      resolve();
    });
    map.render();
  }));
  const asked = new Map(line.asked);
  // Where the map is now they are lost too, and asked for again: past all three of the retries' waits.
  await expect.poll(() => [...line.asked.keys()].some((url) => !lost.includes(url))).toBe(true);
  line.network = "up";
  await pass(page, 20_000);
  await expect.poll(() => ground(page, -71.9, 40.9)).toBe(true);
  expect(lost.filter((url) => line.asked.get(url) !== asked.get(url))).toEqual([]);

  await page.evaluate(() => window.lm.getCurrentMap()!.getView().setCenter([1_057_000, 6_528_000]));
  await expect.poll(() => ground(page), { timeout: 20_000 }).toBe(true);
});

test("a tile that is not there is not asked for again", async ({ page }) => {
  const line = await baseMap(page, "missing");
  await openRadar(page);
  await expect.poll(() => line.asked.size).toBeGreaterThan(0);
  await pass(page, 30_000);
  await page.evaluate(() => window.enterForeground!());
  await page.waitForTimeout(500);
  // Once for the ground and its lines, once for the place names.
  expect(Math.max(...line.asked.values())).toBeLessThanOrEqual(2);
});
