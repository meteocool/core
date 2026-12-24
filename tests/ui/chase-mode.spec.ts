import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { RADAR_VIEW, flatPixel, noGeocoder, openRadar } from "./app";

/**
 * Storm chasing mode on the radar map: off by default, when the locate button
 * is the one-shot it always was and nothing of the mode is drawn; on, the
 * button follows the reader, heading up, until a pan pauses that, with range
 * rings round them and a ruler from the point menu.
 */

const MUNICH = { latitude: 48.137, longitude: 11.576, accuracy: 20 };

/**
 * A browser whose positions the test hands out: `window.__position(coords)`
 * reports one to every watcher. Its wake locks are counted (`__awake`).
 */
async function positionsByHand(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const watchers = new Map<number, (position: { coords: unknown }) => void>();
    let next = 0;
    let awake = 0;
    Object.assign(window, {
      __position: (coords: unknown) => watchers.forEach((report) => report({ coords })),
      __watchers: () => watchers.size,
      __awake: () => awake,
    });
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        async request() {
          awake += 1;
          return { release: async () => { awake -= 1; } };
        },
      },
    });
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: "granted" }) },
    });
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition(_success: unknown, failure?: (error: { code: number }) => void) {
          failure?.({ code: 2 });
        },
        watchPosition(success: (position: { coords: unknown }) => void) {
          next += 1;
          watchers.set(next, success);
          return next;
        },
        clearWatch(id: number) {
          watchers.delete(id);
        },
      },
    });
  });
}

const report = (page: Page, coords: Record<string, number>) => page.evaluate((c) => (window as any).__position(c), coords);

/** The view, what the chase layers draw, and what is asked of the browser. */
const state = (page: Page) => page.evaluate(() => {
  const lm = (window as any).lm;
  const map = lm.maps[0];
  const view = map.getView();
  const [x, y] = view.getCenter();
  const drawn = (kind: string) => map.getLayers().getArray()
    .filter((layer: any) => layer.get("kind") === kind && layer.getVisible())
    .reduce((count: number, layer: any) => count + layer.getSource().getFeatures().length, 0);
  return {
    lon: (x * 180) / (Math.PI * 6378137),
    lat: ((2 * Math.atan(Math.exp(y / 6378137)) - Math.PI / 2) * 180) / Math.PI,
    rotation: view.getRotation(),
    zoom: view.getZoom(),
    rings: drawn("chaseRings"),
    ruler: drawn("chaseRuler"),
    watchers: (window as any).__watchers?.() ?? 0,
    awake: (window as any).__awake?.() ?? 0,
  };
});

const still = (page: Page) => expect.poll(() => page.evaluate(() => (window as any).lm.maps[0].getView().getAnimating())).toBe(false);

test("out of storm chasing mode the locate button locates once and nothing of the mode is drawn", async ({ page }) => {
  await noGeocoder(page);
  await positionsByHand(page);
  await openRadar(page);
  const locate = page.getByRole("button", { name: "Locate me" });
  await expect(locate).toBeVisible();
  await expect(locate).not.toHaveAttribute("aria-pressed");
  await locate.click();
  await page.evaluate(() => (window as any).lm.updateLocation(48.137, 11.576, 20, false, false));
  const now = await state(page);
  expect(now.watchers).toBe(0);
  expect(now.awake).toBe(0);
  expect(now.rings).toBe(0);
  expect(now.ruler).toBe(0);
});

test("the locate button follows the reader, heading up, until a pan pauses it", async ({ page }) => {
  await noGeocoder(page);
  await positionsByHand(page);
  await page.addInitScript(() => localStorage.setItem("chaseMode", "true"));
  await openRadar(page);

  await page.getByRole("button", { name: "Follow my location", exact: true }).click();
  const stop = page.getByRole("button", { name: "Stop following" });
  await expect(stop).toHaveAttribute("aria-pressed", "true");
  expect((await state(page)).watchers).toBe(1);
  // The screen is kept on while the map follows.
  await expect.poll(async () => (await state(page)).awake).toBe(1);

  // Driving east: the reader in the middle, east at the top, near enough to drive by.
  await report(page, { ...MUNICH, heading: 90, speed: 20 });
  await expect.poll(async () => (await state(page)).rotation).toBeCloseTo(-Math.PI / 2, 2);
  await still(page);
  const first = await state(page);
  const at = await flatPixel(page, MUNICH.longitude, MUNICH.latitude);
  const middle = await flatPixel(page, first.lon, first.lat);
  expect(Math.hypot(at.x - middle.x, at.y - middle.y)).toBeLessThan(2);
  expect(first.zoom).toBeGreaterThanOrEqual(10);
  // Rings round them: three, each a line and its label.
  expect(first.rings).toBe(6);

  // On they go, and the map with them.
  await report(page, { ...MUNICH, longitude: 11.6, heading: 90, speed: 20 });
  await expect.poll(async () => (await state(page)).lon).toBeCloseTo(11.6, 2);
  await still(page);

  // A pan by hand: the map is left where it was put, and the button offers to pick up again.
  const box = (await page.locator("#map").boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 3 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 4 });
  await page.mouse.move(from.x + 160, from.y + 90, { steps: 4 });
  await page.mouse.up();
  const resume = page.getByRole("button", { name: "Follow my location again" });
  await expect(resume).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await state(page)).awake).toBe(0);
  await still(page);
  const parked = await state(page);
  await report(page, { ...MUNICH, longitude: 11.65, heading: 90, speed: 20 });
  await page.waitForTimeout(900);
  expect((await state(page)).lon).toBeCloseTo(parked.lon, 4);

  await resume.click();
  await report(page, { ...MUNICH, longitude: 11.7, heading: 90, speed: 20 });
  await expect.poll(async () => (await state(page)).lon).toBeCloseTo(11.7, 2);

  // Stopped: no more positions asked for, and north at the top again.
  await stop.click();
  await expect(page.getByRole("button", { name: "Follow my location", exact: true })).toHaveAttribute("aria-pressed", "false");
  const after = await state(page);
  expect(after.watchers).toBe(0);
  expect(after.rotation).toBe(0);
  expect(after.awake).toBe(0);
});

test("the point menu measures from the reader and lays a ruler", async ({ page }) => {
  await noGeocoder(page);
  await positionsByHand(page);
  await page.addInitScript(() => localStorage.setItem("chaseMode", "true"));
  await openRadar(page, RADAR_VIEW);
  await page.evaluate(() => (window as any).lm.updateLocation(50.5, 9.5, 20, false, false));

  const open = async () => {
    const at = await flatPixel(page, 10.5, 50.5);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.mouse.up();
  };
  await open();
  // Due east at this latitude, 71 km a degree.
  const measure = page.getByRole("menuitem", { name: /Measure from my location/ });
  await expect(measure).toContainText("71 km E");
  await expect(page.getByRole("menuitem", { name: "Remove ruler" })).toHaveCount(0);
  await measure.click();
  await expect.poll(async () => (await state(page)).ruler).toBe(2);

  await open();
  await page.getByRole("menuitem", { name: /Remove ruler/ }).click();
  await expect.poll(async () => (await state(page)).ruler).toBe(0);
});
