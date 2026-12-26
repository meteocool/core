import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { openRadar } from "./app";

/**
 * The "new" bubble (src/lib/whatsNew.ts): meteoair and the clouds layer, each
 * announced on its tile until the reader has been to it, and on the layer
 * switcher's button until both are.
 */

const toggle = (page: Page) => page.locator(".lsToggle");
const flightTile = (page: Page) => page.locator("#ls .cell.flight");
const cloudsTile = (page: Page) => page.locator("#ls .cell", { hasText: "Clouds" });
const seen = (page: Page, key: string) => page.addInitScript((k) => localStorage.setItem(k, "2026-12-26T00:00:00.000Z"), key);

// The switcher's lightning tile asks for a set the recording has not got.
test.beforeEach(({ page }) => page.route("**/v3/lightning/layer", (route) => (
  route.fulfill({ status: 404, contentType: "application/json", body: "{\"detail\":\"Not Found\"}" }))));

test("the bubble stays on the switcher and its tile until the flight's page has been up", async ({ page }) => {
  await seen(page, "cloudsLayerSeen");
  await openRadar(page);
  await expect(toggle(page)).toHaveAccessibleName("Map layers, New");
  await expect(toggle(page).locator(".newBubble")).toHaveText("New");
  await toggle(page).click();
  await expect(flightTile(page).locator(".newBubble")).toBeVisible();
  // Opening the switcher is not a visit.
  await openRadar(page);
  await expect(toggle(page).locator(".newBubble")).toBeVisible();

  await page.goto("/meteoair.html?latLonZ=50.50000,9.50000,6.00");
  await expect(page.locator(".landing")).toBeVisible({ timeout: 30_000 });

  await openRadar(page);
  await expect(toggle(page)).toHaveAccessibleName("Map layers");
  await expect(toggle(page).locator(".newBubble")).toHaveCount(0);
  await toggle(page).click();
  await expect(flightTile(page)).toBeVisible();
  await expect(flightTile(page).locator(".newBubble")).toHaveCount(0);
});

test("the flight's page open in another tab puts the map's bubble away", async ({ page, context }) => {
  await seen(page, "cloudsLayerSeen");
  await openRadar(page);
  await expect(toggle(page).locator(".newBubble")).toBeVisible();
  const other = await context.newPage();
  await other.goto("/meteoair.html?latLonZ=50.50000,9.50000,6.00");
  await expect(other.locator(".landing")).toBeVisible({ timeout: 30_000 });
  await expect(toggle(page).locator(".newBubble")).toHaveCount(0);
});

test("the clouds' bubble stays on the switcher and their tile until their map has been up", async ({ page }) => {
  await seen(page, "meteoairPageSeen");
  await openRadar(page);
  await expect(toggle(page)).toHaveAccessibleName("Map layers, New");
  await toggle(page).click();
  await expect(cloudsTile(page).locator(".newBubble")).toHaveText("New");
  await expect(flightTile(page).locator(".newBubble")).toHaveCount(0);

  // The bubble is no obstacle: a tap on it opens the layer.
  const bubble = (await cloudsTile(page).locator(".newBubble").boundingBox())!;
  await page.mouse.click(bubble.x + bubble.width / 2, bubble.y + bubble.height / 2);
  await expect(toggle(page)).toHaveAccessibleName("Map layers");
  await toggle(page).click();
  await expect(cloudsTile(page)).toBeVisible();
  await expect(cloudsTile(page).locator(".newBubble")).toHaveCount(0);

  await openRadar(page);
  await expect(toggle(page).locator(".newBubble")).toHaveCount(0);
});

test("the switcher's button keeps the bubble while either is new", async ({ page }) => {
  await page.goto("/?layer=clouds&latLonZ=50.50000,9.50000,6.00");
  await expect(toggle(page).locator(".newBubble")).toBeVisible({ timeout: 30_000 });
  await toggle(page).click();
  await expect(flightTile(page).locator(".newBubble")).toBeVisible();
  await expect(cloudsTile(page).locator(".newBubble")).toHaveCount(0);
});
