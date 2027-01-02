import type { Page } from "@playwright/test";
import { offers } from "./app";
import { expect, test } from "./test";

/**
 * The page about the weather satellites, opened from the "i" in the clouds'
 * legend. The clouds themselves are not in the recording, and the page needs
 * none of them.
 *
 * Held back in every build for now: run with VITE_FEATURE_SATELLITE_INFO=1, or
 * it in a .env.local, to test the page itself.
 */

const EUROPE = "49.00000,11.00000,5.00";
const UNITED_STATES = "38.00000,-95.00000,4.00";

async function openPage(page: Page, view: string) {
  await page.route("**/v3/radar/cloudcover**", (route) => (
    route.fulfill({ status: 404, contentType: "application/json", body: "{\"detail\":\"Not Found\"}" })));
  await page.goto(`/?layer=clouds&latLonZ=${view}`);
  await page.getByRole("button", { name: "About the satellites" }).click();
  await expect(page.getByRole("heading", { name: "Weather satellites" })).toBeVisible();
}

test("the clouds' legend has no way in while the page is held back", async ({ page }) => {
  test.skip(offers("VITE_FEATURE_SATELLITE_INFO"), "this build offers the page");
  await page.goto(`/?layer=clouds&latLonZ=${EUROPE}`);
  await expect(page.getByRole("radio", { name: "Type" })).toBeVisible();
  await expect(page.getByRole("button", { name: "About the satellites" })).toHaveCount(0);
});

test.describe("where the page is offered", () => {
  test.beforeEach(() => {
    test.skip(!offers("VITE_FEATURE_SATELLITE_INFO"), "no build offers the page for now");
  });

  test("the clouds' legend opens the page on the satellite over the map", async ({ page }) => {
    await openPage(page, EUROPE);
    await expect(page.getByRole("radio", { name: "Meteosat-12" })).toBeChecked();
    await expect(page.getByText("EUMETSAT", { exact: true })).toBeVisible();
  });

  test("over the United States it opens on GOES-19, and the other is a tap away", async ({ page }) => {
    await openPage(page, UNITED_STATES);
    await expect(page.getByRole("radio", { name: "GOES-19" })).toBeChecked();
    await expect(page.getByText("Lockheed Martin")).toBeVisible();
    await page.getByRole("radio", { name: "Meteosat-12" }).click();
    await expect(page.getByText("Lockheed Martin")).toBeHidden();
    await expect(page.getByText("Thales Alenia Space, OHB")).toBeVisible();
  });

  test("closing the page leaves the clouds' legend as it was", async ({ page }) => {
    await openPage(page, EUROPE);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "Weather satellites" })).toBeHidden();
    await expect(page.getByRole("radio", { name: "Type" })).toBeChecked();
  });
});
