import { readFileSync } from "node:fs";
import type { Page, Request } from "@playwright/test";
import { expect, test } from "./test";
import { RADAR_VIEW, openRadar, productControl, productMenu } from "./app";
import { fixtureFile } from "./offline";

/**
 * The reflectivity at a height: one row in the radar menu with the heights
 * under it, each height drawn whole in reflectivity's own legend, and asked
 * for by name in the timeseries. The recording has none of their frames, so
 * each height is answered with the recorded column maximum's frame under a
 * tile set of its own: the same pass, the same grid and stamp.
 */

const HEIGHTS = [2, 3, 5, 8];
const tileSet = (km: number) => `cappi-${km}km-tiles`;

async function heightFrames(page: Page): Promise<void> {
  const colmax = JSON.parse(readFileSync(fixtureFile("GET", new URL("http://localhost/v3/radar/colmax")), "utf8")).json;
  for (const km of HEIGHTS) {
    await page.route(`**/v3/radar/cappi${km}km`, (answer) => answer.fulfill({
      status: 200,
      contentType: "application/json",
      json: { ...colmax, tile_id: tileSet(km), values: { ...colmax.values, tile_id: tileSet(km) } },
    }));
  }
}

const group = (page: Page) => productMenu(page).getByRole("group", { name: "Reflectivity at a Height" });
const heights = (page: Page) => productMenu(page).getByRole("radiogroup", { name: "Height above sea level" });
/** What the control says with the menu open: on a phone it is hidden under its twin, drawn over the blur. */
const openControl = (page: Page) => productControl(page).or(page.locator("button.twin"));
/** Reflectivity's strip, the one legend that switches between pictograms and dBZ. */
const dbzLegend = (page: Page) => page.locator(".legend button.scale");

/** The timeseries asked for with `products=` naming this product. */
const timeseriesFor = (product: string) => (request: Request) => {
  const url = new URL(request.url());
  return url.pathname === "/v3/radar/timeseries" && url.searchParams.getAll("products").includes(product);
};
/** A tile of this tile set. */
const tileOf = (km: number) => (request: Request) => request.url().includes(`/${tileSet(km)}/`);

test.beforeEach(async ({ page }) => {
  await heightFrames(page);
});

test("the menu lists the heights as one row, with every height under it", async ({ page }) => {
  await openRadar(page);
  await productControl(page).click();
  await expect(group(page).getByRole("menuitemradio")).toHaveCount(1);
  await expect(group(page).getByRole("menuitemradio")).toContainText("CAPPI");
  await expect(heights(page).getByRole("radio")).toHaveText(["2 km", "3 km", "5 km", "8 km"]);
  await expect(group(page).getByRole("menuitemradio")).toHaveAttribute("aria-checked", "false");
});

test("the row draws 3 km at first, in reflectivity's legend, and asks for its past", async ({ page }) => {
  await openRadar(page);
  await productControl(page).click();
  const past = page.waitForRequest(timeseriesFor("cappi3km"));
  const tiles = page.waitForRequest(tileOf(3));
  await group(page).getByRole("menuitemradio").click();
  await expect(productMenu(page)).toBeHidden();
  await past;
  await tiles;
  await expect(productControl(page)).toContainText(/Reflectivity at 3 km|CAPPI 3 km/);
  await expect(dbzLegend(page)).toBeVisible();
});

test("a height changes the drawn tile set and the timeseries, and the row stays chosen", async ({ page }) => {
  await openRadar(page);
  await productControl(page).click();
  await group(page).getByRole("menuitemradio").click();
  await expect(productControl(page)).toContainText(/3 km/);

  await productControl(page).click();
  const past = page.waitForRequest(timeseriesFor("cappi5km"));
  const tiles = page.waitForRequest(tileOf(5));
  await heights(page).getByRole("radio", { name: "5 km" }).click();
  await past;
  await tiles;
  await expect(openControl(page)).toContainText(/Reflectivity at 5 km|CAPPI 5 km/);

  // Still open: the heights are gone through one after another.
  await expect(productMenu(page)).toBeVisible();
  const eight = page.waitForRequest(tileOf(8));
  await heights(page).getByRole("radio", { name: "8 km" }).click();
  await eight;
  await expect(openControl(page)).toContainText(/Reflectivity at 8 km|CAPPI 8 km/);
  await heights(page).getByRole("radio", { name: "5 km" }).click();
  await expect(openControl(page)).toContainText(/Reflectivity at 5 km|CAPPI 5 km/);
  await expect(productMenu(page)).toBeVisible();
  await expect(group(page).getByRole("menuitemradio")).toHaveAttribute("aria-checked", "true");
  await expect(heights(page).getByRole("radio", { name: "5 km" })).toHaveAttribute("aria-checked", "true");
  // The row picks the height last picked, not the first one again.
  await group(page).getByRole("menuitemradio").click();
  await expect(productControl(page)).toContainText(/5 km/);
});

test("a link to a height opens the map at that height", async ({ page }) => {
  const tiles = page.waitForRequest(tileOf(8));
  await openRadar(page, `${RADAR_VIEW}&product=cappi8km`);
  await tiles;
  await expect(productControl(page)).toContainText(/Reflectivity at 8 km|CAPPI 8 km/);
  await productControl(page).click();
  await expect(heights(page).getByRole("radio", { name: "8 km" })).toHaveAttribute("aria-checked", "true");
});

test("a link to the 1 km height, which is no longer offered, opens the map at 2 km", async ({ page }) => {
  const tiles = page.waitForRequest(tileOf(2));
  await openRadar(page, `${RADAR_VIEW}&product=cappi1km`);
  await tiles;
  await expect(productControl(page)).toContainText(/Reflectivity at 2 km|CAPPI 2 km/);
});
