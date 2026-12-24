import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { openRadar, RADAR_VIEW, timeline } from "./app";
import { echoPng } from "./offline";

/**
 * The radar in a browser that hands out no WebGL: an iPhone in Lockdown Mode,
 * a blocked GPU, or the headless browser the map's pictures (the apps'
 * widgets and notifications, a link's card) are taken with. Its tiles are
 * painted on the page instead (layers/paintedTiles.ts), in the same colours.
 */

/** Rain at 42.5 dBZ, as a value tile's byte. */
const RAIN = 150;

const PICTURE = `${RADAR_VIEW}&logo=false&layerswitcher=no&toolbar=no&screenshot=yes`;

/**
 * Take WebGL away from the page, as such a browser does: asked for it, a
 * canvas answers with nothing. By its old names too: WebKit still answers to
 * `webkit-3d`, and OpenLayers asks for that.
 */
async function withoutWebgl(page: Page): Promise<void> {
  await page.addInitScript(() => {
    for (const canvas of [HTMLCanvasElement, window.OffscreenCanvas]) {
      if (!canvas) continue;
      const { getContext } = canvas.prototype as { getContext: (...args: unknown[]) => unknown };
      (canvas.prototype as { getContext: unknown }).getContext = function context(this: unknown, kind: string, ...rest: unknown[]) {
        return /webgl|-3d$/.test(kind) ? null : getContext.call(this, kind, ...rest);
      };
    }
  });
}

/** Rain over all of DWD's and the networks' ground. */
async function rainEverywhere(page: Page): Promise<void> {
  const body = echoPng(RAIN);
  await page.route("**/tiles/meteoradar/**", (route) => route.fulfill({ contentType: "image/png", body }));
}

/** The colour the middle of the map is drawn in: the radar over the basemap, as a reader sees it. */
async function middle(page: Page): Promise<number[]> {
  const { width, height } = page.viewportSize()!;
  // Off the labels and the marks: a block of the map, and its commonest colour.
  const png = await page.screenshot({ clip: { x: width / 2 - 40, y: height / 2 - 40, width: 80, height: 80 } });
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const context = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height }).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data: pixels } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const counts = new Map<string, number>();
    for (let i = 0; i < pixels.length; i += 4) {
      const colour = pixels.slice(i, i + 3).join();
      counts.set(colour, (counts.get(colour) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
  }, png.toString("base64"));
}

/** How far apart two colours are, in their furthest channel. */
const apart = (a: number[], b: number[]): number => Math.max(...a.map((channel, i) => Math.abs(channel - b[i])));

/** Open the map as a picture, wait until it says it is drawn, and return the colour of its middle. */
async function picture(page: Page, look = ""): Promise<number[]> {
  await page.goto(PICTURE + look);
  await expect(page.locator("html")).toHaveAttribute("data-screenshot-ready", "rendered", { timeout: 20_000 });
  return middle(page);
}

/** The bare light basemap, blank tiles and no rain. */
const GROUND = [246, 244, 240];

/**
 * The same of a browser with WebGL, for its colour. The map is drawn again
 * while the rain is not in it: WebKit on Linux leaves that canvas's last frame
 * off the screen in one picture of five (December 2026), until the next one.
 */
async function pictureWithWebgl(page: Page, look = ""): Promise<number[]> {
  let colour = await picture(page, look);
  await expect.poll(async () => {
    await page.evaluate(() => (window as any).lm.maps[0].render());
    colour = await middle(page);
    return apart(colour, GROUND);
  }).toBeGreaterThan(40);
  return colour;
}

test("a picture taken without WebGL has the rain in it, in the colours it has with WebGL", async ({ page, freshPage }) => {
  const dry = await freshPage();
  await withoutWebgl(dry);
  const ground = await picture(dry);

  const gpu = await freshPage();
  await rainEverywhere(gpu);
  const expected = await pictureWithWebgl(gpu);
  expect(apart(expected, ground)).toBeGreaterThan(40);

  await withoutWebgl(page);
  await rainEverywhere(page);
  expect(apart(await picture(page), expected)).toBeLessThanOrEqual(2);
});

test("a picture taken without WebGL is in the palette it is asked for", async ({ page, freshPage }) => {
  const gpu = await freshPage();
  await rainEverywhere(gpu);
  const expected = await pictureWithWebgl(gpu, "&colormap=viridis");

  await withoutWebgl(page);
  await rainEverywhere(page);
  expect(apart(await picture(page, "&colormap=viridis"), expected)).toBeLessThanOrEqual(2);
  expect(apart(await picture(page), expected)).toBeGreaterThan(40);
});

test("a reader without WebGL has the rain, on earlier steps too and in another palette", async ({ page }) => {
  await withoutWebgl(page);
  await rainEverywhere(page);
  await openRadar(page);
  await expect.poll(async () => apart(await middle(page), GROUND), { timeout: 20_000 }).toBeGreaterThan(40);
  const live = await middle(page);

  await timeline(page).focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => apart(await middle(page), live), { timeout: 20_000 }).toBeLessThanOrEqual(2);

  await page.evaluate(() => (window as any).settings.set("radarColorMapping", "viridis"));
  await expect.poll(async () => apart(await middle(page), live), { timeout: 20_000 }).toBeGreaterThan(40);
});
