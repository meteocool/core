import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { openRadar } from "./app";

/**
 * The "new" bubble (src/lib/whatsNew.ts): meteoair announced on the layer
 * switcher's button and on its tile, until the flight's page has been up.
 */

const toggle = (page: Page) => page.locator(".lsToggle");
const flightTile = (page: Page) => page.locator("#ls .cell.flight");

test("the bubble stays on the switcher and its tile until the flight's page has been up", async ({ page }) => {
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
  await openRadar(page);
  await expect(toggle(page).locator(".newBubble")).toBeVisible();
  const other = await context.newPage();
  await other.goto("/meteoair.html?latLonZ=50.50000,9.50000,6.00");
  await expect(other.locator(".landing")).toBeVisible({ timeout: 30_000 });
  await expect(toggle(page).locator(".newBubble")).toHaveCount(0);
});
