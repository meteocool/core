import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { openRadar } from "./app";

/**
 * The satellites' lightning flashes: a switch in the storm key, off by
 * default, that draws them over the radar map. Their answer was written by
 * hand (`fixtures/api/GET_v3_lightning_flashes_layer.json`): one flash in the
 * middle of the view and one south of Corsica, beside a tile set that is
 * blank, as every tile is here.
 */

const TILE_SET = "7e41c0d2-3b6a-4f7e-8c15-flashes00001";
const LAYER = "/v3/lightning/flashes/layer";

const flashSwitch = (page: Page) => page.getByRole("switch", { name: /Satellite lightning/ });

async function openKey(page: Page) {
  await page.getByRole("button", { name: "Storms", exact: true }).click();
}

function requests(page: Page): string[] {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  return asked;
}

test("satellite lightning is off and not asked for until the storm key turns it on, and is remembered", async ({ page }) => {
  const asked = requests(page);
  await openRadar(page);
  await openKey(page);
  await expect(flashSwitch(page)).not.toBeChecked();
  expect(asked).not.toContain(LAYER);

  await flashSwitch(page).check();

  await expect.poll(() => asked.filter((path) => path === LAYER).length).toBe(1);
  await expect.poll(() => asked.some((path) => path.startsWith(`/tiles/meteoradar/${TILE_SET}/`) && path.endsWith(".pbf"))).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem("layerFlashes"))).toBe("true");
  await page.reload();
  await openKey(page);
  await expect(flashSwitch(page)).toBeChecked();
});

test("the satellites are credited while their flashes are drawn, and not after", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("layerFlashes", "true"));
  await openRadar(page);
  const credits = page.locator(".ol-attribution");
  await expect(credits).toContainText("Contains modified EUMETSAT Meteosat data 2026");
  await expect(credits).toContainText("NOAA GOES");

  await openKey(page);
  await flashSwitch(page).uncheck();

  await expect(credits).not.toContainText("EUMETSAT Meteosat");
});

test("the strikes stay as they are, whatever the flashes' switch says", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("layerFlashes", "true"));
  await openRadar(page);
  await openKey(page);
  const strikes = page.getByRole("switch", { name: /: Lightning$|^Lightning|Show.* Lightning/ }).first();
  await expect(strikes).toBeChecked();
  await flashSwitch(page).uncheck();
  await expect(strikes).toBeChecked();
});
