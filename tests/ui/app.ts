import { expect, type Locator, type Page } from "@playwright/test";
import { loadEnv } from "vite";

/** Whether the app under test offers a feature (src/features.ts), by its flag: some are built and held back everywhere. */
export const offers = (flag: string): boolean => loadEnv("development", process.cwd(), "VITE_FEATURE_")[flag] === "1";

/** Central Germany: the radar map, at a country's zoom. */
export const RADAR_VIEW = "/?layer=radar&latLonZ=50.50000,9.50000,6.00";

/** Open the radar map and wait for the player, which opens by itself on it. */
export async function openRadar(page: Page, path = RADAR_VIEW): Promise<void> {
  await page.goto(path);
  await settled(timeline(page));
  // The map's first frame too, which a slow machine draws later: it counts as the map moving, and cancels a hold.
  await page.waitForFunction(() => Boolean((window as any).lm.maps[0].getPixelFromCoordinate([0, 0])), null, { timeout: 30_000 });
}

/**
 * Visible, and done moving. The tray flies in for 400 ms after it appears,
 * and a drag measured from where it was mid-flight starts on whatever has
 * since slid under that point.
 */
export async function settled(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => {
    const before = JSON.stringify(await locator.boundingBox());
    await new Promise((resolve) => setTimeout(resolve, 150));
    return before === JSON.stringify(await locator.boundingBox());
  }, { timeout: 10_000 }).toBe(true);
}

export const timeline = (page: Page): Locator => page.getByRole("slider", { name: "Radar timeline" });

/** The radar product control: a pill on a phone, the legend's caption on a desktop. */
export const productControl = (page: Page): Locator =>
  page.locator("button[aria-haspopup='dialog'][title='Choose the radar product']:visible").first();

export const productMenu = (page: Page): Locator => page.getByRole("dialog", { name: "Radar product" });

export const backToNow = (page: Page): Locator => page.getByRole("button", { name: "Back to now" });

export const playButton = (page: Page): Locator => page.locator("button.controlButton.play");

/** Whether two boxes overlap, by more than a hairline. */
export function overlaps(a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
}

/** Where a [lon, lat] is on the flat map, in page pixels, once it is drawn. */
export async function flatPixel(page: Page, lon: number, lat: number): Promise<{ x: number; y: number }> {
  // No pixels before the map's first frame, nor before the next one once its view is replaced.
  const at = await page.waitForFunction(([lng, lt]) => {
    const map = (window as any).lm.maps[0];
    const x = (lng * Math.PI * 6378137) / 180;
    const y = Math.log(Math.tan(Math.PI / 4 + (lt * Math.PI) / 360)) * 6378137;
    const pixel = map.getPixelFromCoordinate([x, y]);
    if (!pixel) return null;
    const box = map.getViewport().getBoundingClientRect();
    return { x: box.left + pixel[0], y: box.top + pixel[1] };
  }, [lon, lat], { timeout: 20_000 });
  return (await at.jsonValue())!;
}

export const flightPlan = (page: Page) => page.getByRole("region", { name: "Flight plan" });
export const deck = (page: Page) => page.getByRole("region", { name: "Flight deck" });

export async function noStormVolumes(page: Page): Promise<void> {
  await page.route("**/cells/volumes**", (route) => route.fulfill({ json: { volumes: [], reference_time: null } }));
}

/** No place names offline: what asks for one (a storm's panel, the 3D map) goes without. */
export async function noGeocoder(page: Page): Promise<void> {
  await page.route("**/geocoding/**", (route) => route.fulfill({ status: 404, json: {} }));
}

/**
 * The black between scenes lifted (lib/curtain.ts). Asked before keys that
 * change the scene: one is not started under the black, so its key is dropped.
 */
export async function curtainUp(page: Page, timeout = 60_000): Promise<void> {
  await expect.poll(() => page.evaluate(() => (document.querySelector(".mc-curtain") as HTMLElement | null)?.style.opacity ?? "0"),
    { timeout }).toBe("0");
}

/**
 * The flight's aircraft with nothing in it: a model file with no meshes and
 * no textures. A software renderer draws the real one a frame every few
 * seconds, and the flight waits for a model before it takes off, so the
 * flight's tests are handed this one; after `until`, where one is given.
 */
export async function emptyAircraft(page: Page, until?: Promise<unknown>): Promise<void> {
  const header = Buffer.from(JSON.stringify({ title: "", author: "", licence: "", source: "", materials: [], chunks: [] }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(header.length);
  const body = Buffer.concat([Buffer.from("MCM1"), length, header]);
  await page.route("**/models/a320/**", async (route) => {
    // The light model other aircraft are drawn as is small: served as it is.
    if (route.request().url().endsWith("/a320-light.bin")) return route.fallback();
    if (!route.request().url().endsWith(".bin")) return route.abort();
    await until;
    return route.fulfill({ body, contentType: "application/octet-stream" }).catch(() => undefined);
  });
}

/**
 * How full each step's slot on the timeline is with tiles fetched ahead, 0 to
 * 1, oldest first, the unpublished tail included. Drawn, not announced: read
 * off the fill's scale.
 */
export const preloadedShares = (page: Page): Promise<number[]> => page.locator(".strip .preloaded")
  .evaluateAll((rects) => rects.map((rect) => Number(/scaleY\(([\d.]+)\)/.exec((rect as SVGElement).style.transform)?.[1] ?? 0)));

/** The fetched-ahead band drawn as one piece of glass, once every frame is in. */
export const wholePreloadBand = (page: Page): Locator => page.locator(".strip .preload-glass.whole");

/** Open the 3D map at `path` and wait for its canvas. */
export async function open3d(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator(".maplibre-host canvas").first()).toBeVisible({ timeout: 30_000 });
}

/** The player's pill that turns the weather stations on and off. */
export const stationToggle = (page: Page): Locator => page.getByRole("button", { name: "Stations", exact: true });

/** The stations' parameter, a radio per choice, while they are on. */
export const stationPicker = (page: Page): Locator => page.getByRole("radiogroup", { name: "Station parameter" });

/** The page pixel of a radar's mark, once the marks are drawn; null while they are not. */
export const radarMark = (page: Page, site: string): Promise<{ x: number; y: number } | null> => page.evaluate((code) => {
  const map = (window as any).lm.getCurrentMap();
  const marks = map?.getAllLayers().find((layer: any) => layer.getSource?.()?.getFeatures?.()
    ?.some((feature: any) => feature.get("radarSite")));
  if (!marks?.getVisible()) return null;
  const feature = marks.getSource().getFeatures().find((candidate: any) => candidate.get("radarSite") === code);
  if (!feature) return null;
  const [x, y] = map.getPixelFromCoordinate(feature.getGeometry().getCoordinates());
  const rect = map.getViewport().getBoundingClientRect();
  const at = { x: rect.left + x, y: rect.top + y };
  const top = document.elementFromPoint(at.x, at.y);
  return top && map.getViewport().contains(top) ? at : null;
}, site);

/**
 * Whether the page is laid out for a phone (the app's `smallScreen`): an open
 * radar's tray is one row there, with a sheet for everything it can show.
 */
export const onPhone = (page: Page): boolean => (page.viewportSize()?.width ?? Infinity) <= 620;

/** What opens an open radar's sheet on a phone: its pill's last segment, "More" or the chosen quantity's name. */
export const radarSheetOpener = (tray: Locator): Locator => tray.getByRole("button", { name: /more to show$/i });

/**
 * An open radar's sheet, named for the radar as its tray is ("Offenthal
 * radar"). So is the radar's own page, which the sheet opens: the sheet is
 * the one with the quantities in it.
 */
export const radarSheet = (page: Page, radar: string): Locator => page.getByRole("dialog", { name: radar, exact: true })
  .filter({ has: page.getByRole("radiogroup", { name: "What to show" }) });

/** Open the radar's own page from its tray: the "i" on a wide screen, "About this radar" in the sheet on a phone. */
export async function aboutRadar(page: Page, tray: Locator): Promise<void> {
  if (!onPhone(page)) {
    await tray.getByRole("button", { name: "About this radar" }).click();
    return;
  }
  await radarSheetOpener(tray).click();
  const sheet = radarSheet(page, (await tray.getAttribute("aria-label"))!);
  await sheet.getByRole("button", { name: "About this radar" }).click();
  await expect(sheet).toBeHidden();
}

/** "meet you cool", the radars' dating screen. */
export const meetYouCool = (page: Page): Locator => page.getByRole("dialog", { name: "meet you cool" });

/** The profile on top of its stack: the only card a reader can reach. */
export const topCard = (page: Page): Locator => meetYouCool(page).getByRole("article");

/** The radar whose profile is on top, by its card's name. */
export async function topRadar(page: Page): Promise<string> {
  const label = await topCard(page).getAttribute("aria-label");
  return /^(.*)'s profile$/.exec(label ?? "")?.[1] ?? "";
}

/** The status pill on the top line: "Latest", "Out of date", "Delayed" and the rest. */
export const statusPill = (page: Page): Locator => page.locator(".live-wrapper button");

/** What the status pill opens: what is late on screen, in sentences. */
export const statusSheet = (page: Page): Locator => page.getByRole("dialog", { name: "Status" });

/** A stand-in for a link's preview card: one pixel, as the image the card endpoint answers with. */
export const PREVIEW_CARD = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

/** The share dialog's preview card, answered at once: nothing renders one offline. */
export async function servePreviewCard(page: Page): Promise<void> {
  await page.route("**/v3/preview/**", (route) => route.fulfill({ contentType: "image/png", body: PREVIEW_CARD }));
}

/** The share dialog's link field. */
export const shareField = (page: Page): Locator => page.getByRole("textbox", { name: "Link" });

/** Press the map's share button, and return the link the share dialog offers. */
export async function shareFromMap(page: Page): Promise<string> {
  await page.locator(".ol-share button").click();
  await expect(shareField(page)).toBeVisible();
  return shareField(page).inputValue();
}
