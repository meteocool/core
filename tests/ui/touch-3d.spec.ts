import { devices, type Page } from "@playwright/test";
import { expect, test } from "./test";
import { open3d } from "./app";

/**
 * Two fingers on the 3D map on an Android phone: they tilt it only when they
 * shove it straight up or down, as in Google Maps; a pan that leans, or a
 * pinch drifting up the screen, moves the map instead. Chromium only, for the
 * DevTools protocol's multi-touch.
 */

const { defaultBrowserType: _, ...pixel } = devices["Pixel 7"];
// Its fingers are the test, not its pixels, which a software renderer draws slowly.
test.use({ ...pixel, deviceScaleFactor: 1 });
test.skip(({ browserName }) => browserName !== "chromium", "two fingers need the DevTools protocol");

const MAP_3D = "/?layer=cells3d&latLonZ=50.50000,9.50000,7.00&pitch=30&bearing=0";

const camera = (page: Page) => page.evaluate(() => {
  const gl = (window as any).lm.getCapability("cells3d").gl;
  const { lng, lat } = gl.getCenter();
  return { lng, lat, zoom: gl.getZoom(), pitch: gl.getPitch() };
});

/** Two fingers 100 px apart side by side in the middle, each moved by (dx, dy), spreading by `spread` px each. */
async function twoFingers(page: Page, dx: number, dy: number, spread = 0): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const { width, height } = page.viewportSize()!;
  const at = (t: number) => [
    { id: 0, x: width / 2 - 50 + dx * t - spread * t, y: height / 2 + dy * t },
    { id: 1, x: width / 2 + 50 + dx * t + spread * t, y: height / 2 + dy * t },
  ];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let step = 1; step <= 20; step += 1) {
    await page.waitForTimeout(16);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(step / 20) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function openMap(page: Page) {
  await open3d(page, MAP_3D);
  await expect.poll(() => page.evaluate(() => Boolean((window as any).lm.getCapability("cells3d").gl?.loaded())),
    { timeout: 30_000 }).toBe(true);
  return camera(page);
}

test("a two-finger shove up tilts the map", async ({ page }) => {
  const before = await openMap(page);
  await twoFingers(page, 0, -150);
  await expect.poll(async () => (await camera(page)).pitch).toBeGreaterThan(before.pitch + 20);
});

test("a two-finger pan that leans moves the map and leaves the tilt", async ({ page }) => {
  const before = await openMap(page);
  await twoFingers(page, 90, -150);
  await expect.poll(async () => before.lat - (await camera(page)).lat).toBeGreaterThan(0.5);
  expect((await camera(page)).pitch).toBeCloseTo(before.pitch, 1);
});

test("a pinch drifting up zooms and moves the map, and leaves the tilt", async ({ page }) => {
  const before = await openMap(page);
  await twoFingers(page, 0, -150, 60);
  await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(before.zoom + 0.5);
  const after = await camera(page);
  expect(before.lat - after.lat).toBeGreaterThan(0.2);
  expect(after.pitch).toBeCloseTo(before.pitch, 1);
});
