import type { Page } from "@playwright/test";
import { RECORDED_STEP, linkTime, serveArchive } from "./archive";
import { RADAR_VIEW, flatPixel, noGeocoder, onPhone, openRadar, productControl, productMenu } from "./app";
import { recordedStorms } from "./storms";
import { expect, test } from "./test";

/**
 * A tap on plain map asks what is falling there: the point's precipitation in
 * the tray, its marker on the map, and beside it "More", which opens the point
 * menu a long press opens. The next tap elsewhere lets the point go again, as
 * the menu's "Close" does. What is under the finger goes first, a tap that
 * puts something away only does that, and moving the map asks nothing.
 */

/* Open country in the recording: no storm, tag, station or radar's mark near either. */
const A: [number, number] = [8.8, 50.2];
const B: [number, number] = [10.4, 50.9];
/** OpenLayers' double-click window, and a little more: a tap is only one once it has passed. */
const TAP_MS = 400;

const more = (page: Page) => page.getByRole("button", { name: "More for this place" });
const menu = (page: Page) => page.getByRole("menu");

/** The inspected point, [lon, lat], from its marker on the radar map. */
const marked = (page: Page): Promise<[number, number] | null> => page.evaluate(() => {
  const geometry = (window as any).lm.inspectFeatures[0].getGeometry();
  if (!geometry) return null;
  const [x, y] = geometry.getCoordinates();
  const r = 6378137;
  return [(x / r) * (180 / Math.PI), (2 * Math.atan(Math.exp(y / r)) - Math.PI / 2) * (180 / Math.PI)];
});

async function expectMarked(page: Page, [lon, lat]: [number, number]): Promise<void> {
  await expect.poll(async () => {
    const at = await marked(page);
    return at !== null && Math.abs(at[0] - lon) < 0.05 && Math.abs(at[1] - lat) < 0.05;
  }).toBe(true);
}

/** A finger on a phone, the mouse on a desktop. */
async function tap(page: Page, x: number, y: number): Promise<void> {
  if (onPhone(page)) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

async function tapAt(page: Page, point: [number, number]): Promise<void> {
  const at = await flatPixel(page, ...point);
  await tap(page, at.x, at.y);
}

async function hold(page: Page, point: [number, number]): Promise<void> {
  const at = await flatPixel(page, ...point);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await expect(menu(page)).toBeVisible();
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await noGeocoder(page);
});

test("a tap opens the point's strip, another lets it go, the next asks again, and the tray lets it go too", async ({ page }) => {
  await openRadar(page);
  await tapAt(page, A);
  await expectMarked(page, A);
  await expect(page.locator(".timeslider .title")).toBeVisible();
  await expect(more(page)).toBeVisible();
  await expect(menu(page)).toBeHidden();
  await expect(page).toHaveURL(/point=50\.\d+,8\.\d+/);

  await page.waitForTimeout(TAP_MS);
  await tapAt(page, B);
  await expect.poll(() => marked(page)).toBeNull();
  await expect(more(page)).toBeHidden();
  await expect(page).not.toHaveURL(/point=/);

  await page.waitForTimeout(TAP_MS);
  await tapAt(page, B);
  await expectMarked(page, B);
  await expect(more(page)).toBeVisible();
  await expect(page).toHaveURL(/point=50\.\d+,10\.\d+/);

  await page.locator(".timeslider").getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => marked(page)).toBeNull();
  await expect(more(page)).toBeHidden();
  await expect(page).not.toHaveURL(/point=/);
});

test("\"More\" and a tap on the marker open the point menu, and the tap that closes it asks nothing", async ({ page }) => {
  await openRadar(page);
  await tapAt(page, A);
  await more(page).click();
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).getByRole("menuitem", { name: /Forecast/ })).toBeVisible();
  await expect(more(page)).toBeHidden();

  // Put away by a tap elsewhere, clear of the menu over the point, which leaves the point where it was.
  const at = await flatPixel(page, ...A);
  await tap(page, at.x, at.y + 70);
  await expect(menu(page)).toBeHidden();
  await page.waitForTimeout(TAP_MS);
  await expectMarked(page, A);

  await tapAt(page, A);
  await expect(menu(page)).toBeVisible();
  // "Radar" for the point the strip already has leaves it as it is, not loading.
  await menu(page).getByRole("menuitem", { name: /Radar/ }).click();
  await expect(menu(page)).toBeHidden();
  await expectMarked(page, A);
  await expect(page.locator(".timeslider .skeleton")).toBeHidden();
});

test("the point menu's \"Close\" puts it away, and the tapped point with its \"More\"", async ({ page }) => {
  await openRadar(page);
  await tapAt(page, A);
  await more(page).click();
  const close = menu(page).getByRole("menuitem", { name: "Close" });
  await expect(close).toBeInViewport({ ratio: 1 });
  await close.click();
  await expect(menu(page)).toBeHidden();
  await expect(more(page)).toBeHidden();
  await expect.poll(() => marked(page)).toBeNull();

  // Held open where nothing was tapped, it leaves nothing behind either.
  await hold(page, B);
  await close.click();
  await expect(menu(page)).toBeHidden();
  expect(await marked(page)).toBeNull();
});

test("a long press and a right-click open the point menu, and letting go asks nothing", async ({ page }) => {
  await openRadar(page);
  await hold(page, A);
  await page.waitForTimeout(TAP_MS);
  await expect(menu(page)).toBeVisible();
  expect(await marked(page)).toBeNull();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();

  const at = await flatPixel(page, ...B);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(menu(page)).toBeVisible();
  await page.waitForTimeout(TAP_MS);
  expect(await marked(page)).toBeNull();
});

test("a pan and a double-tap zoom ask nothing", async ({ page }) => {
  await openRadar(page);
  const at = await flatPixel(page, ...A);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y + 40, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(TAP_MS);
  expect(await marked(page)).toBeNull();

  const zoom = () => page.evaluate(() => (window as any).lm.getCurrentMap().getView().getZoom());
  const before = await zoom();
  await page.mouse.dblclick(at.x, at.y);
  await expect.poll(zoom).toBeGreaterThan(before + 0.5);
  await page.waitForTimeout(TAP_MS);
  expect(await marked(page)).toBeNull();
});

test("a tap that stops a gliding map asks nothing, and the next one does", async ({ page }) => {
  await openRadar(page);
  // A glide as a flick leaves one, long enough to be caught.
  await page.evaluate(() => {
    const view = (window as any).lm.getCurrentMap().getView();
    const [x, y] = view.getCenter();
    view.animate({ center: [x + 200_000, y], duration: 3000 });
  });
  const { width, height } = page.viewportSize()!;
  await tap(page, width / 2, height * 0.35);
  await page.waitForTimeout(TAP_MS);
  expect(await marked(page)).toBeNull();
  await page.evaluate(() => (window as any).lm.getCurrentMap().getView().cancelAnimations());
  await tapAt(page, A);
  await expectMarked(page, A);
});

test("a tap that puts a popup away asks nothing", async ({ page }) => {
  await openRadar(page);
  await productControl(page).click();
  await expect(productMenu(page)).toBeVisible();
  await tap(page, 60, 200);
  await expect(productMenu(page)).toBeHidden();
  await page.waitForTimeout(TAP_MS);
  expect(await marked(page)).toBeNull();
});

test("a storm goes before the place it is at, and a tap beside it only lets it go", async ({ page }) => {
  const live = recordedStorms().map(({ storm }) => storm).filter((storm) => storm.properties.status === "active");
  const apart = (storm: Record<string, any>) => Math.min(...live.filter((other) => other !== storm)
    .map((other) => Math.hypot(...[0, 1].map((i) => other.geometry.coordinates[i] - storm.geometry.coordinates[i]))));
  const storm = live.reduce((best, one) => (apart(one) > apart(best) ? one : best));
  const [lon, lat] = storm.geometry.coordinates as [number, number];
  await openRadar(page, `/?layer=radar&latLonZ=${lat.toFixed(5)},${lon.toFixed(5)},9.00`);
  await expect.poll(() => page.evaluate((id) => Boolean((window as any).lm.maps[0].getLayers().getArray()
    .some((layer: any) => layer.getSource?.()?.getFeatureById?.(id))), storm.id), { timeout: 15_000 }).toBe(true);

  // Held, the menu opens over it and stays once the finger lifts.
  await hold(page, [lon, lat]);
  await page.waitForTimeout(TAP_MS);
  await expect(menu(page)).toBeVisible();
  await expect(page).not.toHaveURL(/storm=/);
  await page.keyboard.press("Escape");

  await tapAt(page, [lon, lat]);
  await expect(page).toHaveURL(new RegExp(`storm=${storm.id}`));
  expect(await marked(page)).toBeNull();

  const clear = onPhone(page) ? { x: 60, y: 200 } : { x: 300, y: 250 };
  await tap(page, clear.x, clear.y);
  await expect(page).not.toHaveURL(/storm=/);
  await page.waitForTimeout(TAP_MS);
  expect(await marked(page)).toBeNull();
});

test("a past window has no strip for a point, so a tap there asks nothing", async ({ page }) => {
  await serveArchive(page);
  const end = RECORDED_STEP - 6 * 3600;
  await openRadar(page, `${RADAR_VIEW}&from=${linkTime(end - 7200)}&to=${linkTime(end)}`);
  await tapAt(page, A);
  await page.waitForTimeout(TAP_MS);
  expect(await marked(page)).toBeNull();
});

test("a hold that began before the map's second frame opens the menu too", async ({ page }) => {
  // OpenLayers' first `movestart` comes with that frame, though nothing moved.
  await page.addInitScript(() => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      const map = (window as any).lm?.maps[0];
      if (!map) { port2.postMessage(null); return; }
      const said: string[] = (window as any).said = [];
      map.once("movestart", () => said.push("movestart"));
      map.once("postrender", () => {
        const viewport = map.getViewport();
        const { x, y, width, height } = viewport.getBoundingClientRect();
        said.push("press");
        viewport.dispatchEvent(new PointerEvent("pointerdown", { isPrimary: true, bubbles: true, clientX: x + width / 2, clientY: y + height / 2 }));
      });
    };
    port2.postMessage(null);
  });
  await openRadar(page);
  await expect(menu(page)).toBeVisible();
  expect(await page.evaluate(() => (window as any).said)).toEqual(["press", "movestart"]);
});
