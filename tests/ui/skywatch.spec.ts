import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { curtainUp, noGeocoder } from "./app";
import { serveArchive } from "./archive";
import { inWindow } from "./pinned";

/**
 * The view from the ground: asked for at a point of the map, it stands
 * there and looks round the sky with the recorded storms over Provence in
 * it, the keys turn it, and leaving it is the map again as it was. And the
 * 3D map's own way in, at the reader's place, where the browser will not say
 * where that is.
 */

// West of the recorded storms, which stand over Provence to its east.
const VIEW = "43.60000,5.20000,8.00";
const sky = (page: Page) => page.getByRole("region", { name: "Sky view" });
const looking = (page: Page) => page.evaluate(() => (window as any).skywatch.snapshot().look as { heading: number; pitch: number });
const status = (page: Page) => page.evaluate(() => {
  let now: any;
  (window as any).skywatch.status.subscribe((value: unknown) => { now = value; })();
  return now as { standing: boolean; over: number; past: boolean; nearest: { km: number; bearing: number; elevation: number } | null };
});

test.skip(({ isMobile }) => isMobile, "the 3D map's first bring-up is tried on a desktop");
// No larger than it has to be: every frame is drawn by a software renderer.
test.use({ viewport: { width: 1024, height: 640 } });

test.beforeEach(async ({ page }) => {
  test.setTimeout(240_000);
  await noGeocoder(page);
  await serveArchive(page);
  // The relief at the eye's feet is asked for finer than the suite's tiles go: none there, as where the world has none.
  await page.route("https://tiles.mapterhorn.com/**", (route) => route.fulfill({ status: 404, body: "" }));
});

test("Sky from here on the map's menu stands at that place, the keys look round, and leaving is that map again", async ({ page }) => {
  await page.goto(inWindow(`/?layer=radar&latLonZ=${VIEW}`));
  const map = page.locator("#map");
  await expect(map.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
  const box = (await map.boundingBox())!;
  const entry = page.getByRole("menuitem", { name: /Sky from here/ });
  // Again until the map takes it: on a busy machine its first seconds go to bringing it up.
  await expect(async () => {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
    await expect(entry).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await entry.click();

  await expect(sky(page)).toBeVisible({ timeout: 150_000 });
  await expect.poll(async () => (await status(page)).standing, { timeout: 60_000 }).toBe(true);
  await curtainUp(page);
  // No aircraft, no flight deck, none of Studio's tools, and the map's own controls put away.
  await expect(page.getByRole("region", { name: "Flight deck" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Studio" })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).flightPilot === undefined)).toBe(true);

  // The eye is at the point that was held, to a few pixels of the map.
  const eye = await page.evaluate(() => (window as any).skywatch.standpoint() as { lat: number; lon: number; altitude: number });
  expect(Math.abs(eye.lat - 43.6)).toBeLessThan(0.01);
  expect(Math.abs(eye.lon - 5.2)).toBeLessThan(0.01);
  // The address says the middle of the tenth of a degree the place is in, and not the place.
  const middle = (degrees: number) => ((Math.floor(degrees * 10) + 0.5) / 10).toFixed(5);
  await expect.poll(() => new URL(page.url()).searchParams.get("latLonZ")).toBe(`${middle(eye.lat)},${middle(eye.lon)},9.00`);
  expect(page.url()).not.toContain(eye.lat.toFixed(3));
  expect(page.url()).not.toContain(eye.lon.toFixed(3));
  // A person's height over the ground there, which is hills and not the sea.
  expect(eye.altitude).toBeGreaterThan(1.6);
  expect(eye.altitude).toBeLessThan(900);

  // The recorded storms stand over the horizon, the nearest named with a way to turn to it; and when the radar saw them is said.
  await expect.poll(async () => (await status(page)).over, { timeout: 90_000 }).toBeGreaterThan(0);
  const seen = await status(page);
  expect(seen.past).toBe(true);
  expect(seen.nearest!.km).toBeLessThan(280);
  expect(seen.nearest!.elevation).toBeGreaterThan(0.3);
  await expect(sky(page).getByRole("button", { name: /Nearest storm \d/ })).toBeVisible();
  await expect(sky(page).getByRole("status")).toContainText(/Radar .*2026/);
  // What it is, said plainly.
  await sky(page).getByRole("button", { name: "About this view" }).click();
  await expect(sky(page).getByRole("dialog")).toContainText("Don’t use this to judge whether you are safe");
  await page.keyboard.press("Escape");
  await expect(sky(page).getByRole("dialog")).toHaveCount(0);
  await expect(sky(page)).toBeVisible();

  // The arrow keys turn the look, and the compass says where to.
  await page.keyboard.press("Home");
  expect(await looking(page)).toEqual({ heading: 0, pitch: 18 });
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowUp");
  expect(await looking(page)).toEqual({ heading: 10, pitch: 23 });
  await expect(sky(page).locator(".readout")).toHaveText("N 010°");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(sky(page).locator(".readout")).toHaveText("NE 030°");
  // And once it rests there, a screen reader is told so.
  await expect(sky(page).locator(".spoken")).toContainText("Looking northeast, 30°");

  // Left: the flat map, where it was looking.
  await page.keyboard.press("Escape");
  await expect(sky(page)).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => (window as any).lm.currentCap)).toBe("radar");
  await expect.poll(() => new URL(page.url()).searchParams.get("latLonZ")).toBe(VIEW);
  expect(await page.evaluate(() => document.documentElement.classList.contains("mc-flying"))).toBe(false);
});

test("the 3D map's Sky button, where the browser will not say where the reader is, says how to pick a place", async ({ page }) => {
  await page.goto(`/?layer=cells3d&latLonZ=${VIEW}`);
  const button = page.getByRole("button", { name: "Sky", exact: true });
  await expect(button).toBeVisible({ timeout: 90_000 });
  await button.click();
  await expect(page.getByText(/hold a point on the main map and pick “Sky from here”/)).toBeVisible({ timeout: 20_000 });
  await expect(sky(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).lm.currentCap)).toBe("cells3d");
});
