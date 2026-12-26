import { expect, test } from "./test";
import type { Page } from "@playwright/test";
import { RADAR_VIEW, openRadar, productControl, productMenu, statusPill } from "./app";

/**
 * What the page tells the iOS app, on the page the app loads (ios.html),
 * with the app's message handler stood in for by one that records.
 */

test.skip(({ isMobile }) => !isMobile, "the app runs on phones");

declare global {
  interface Window { sentToNative: string[] }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.sentToNative = [];
    Object.defineProperty(window, "webkit", {
      value: { messageHandlers: { scriptHandler: { postMessage: (m: string) => window.sentToNative.push(m) } } },
    });
  });
  await openRadar(page, `/ios.html${RADAR_VIEW.slice(1)}`);
});

const sent = (page: Page) => page.evaluate(() => window.sentToNative);

test("the page reports in for its settings", async ({ page }) => {
  expect(await sent(page)).toContain("requestSettings");
});

test("the radar menu hides the app's buttons while it is open", async ({ page }) => {
  await productControl(page).click();
  await expect(productMenu(page)).toBeVisible();
  expect(await sent(page)).toContain("hideControls");
  expect(await sent(page)).not.toContain("showControls");

  await productMenu(page).getByRole("button", { name: "Close" }).click();
  await expect(productMenu(page)).toBeHidden();
  const messages = await sent(page);
  expect(messages.lastIndexOf("showControls")).toBeGreaterThan(messages.lastIndexOf("hideControls"));
});

test("the app's layers button wears the new bubble until the flight's page and the clouds have been up", async ({ page }) => {
  await expect.poll(() => sent(page)).toContain("layerSwitcherNew");
  expect(await sent(page)).not.toContain("layerSwitcherNotNew");

  await page.evaluate(() => {
    for (const key of ["meteoairPageSeen", "cloudsLayerSeen"]) localStorage.setItem(key, new Date().toISOString());
  });
  await openRadar(page, `/ios.html${RADAR_VIEW.slice(1)}`);
  await expect.poll(() => sent(page)).toContain("layerSwitcherNotNew");
  expect(await sent(page)).not.toContain("layerSwitcherNew");
});

test("the status sheet hides the app's buttons while it is open", async ({ page }) => {
  await statusPill(page).click();
  await expect(statusPill(page)).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => sent(page)).toContain("hideControls");
  expect(await sent(page)).not.toContain("showControls");

  await statusPill(page).click();
  await expect(statusPill(page)).toHaveAttribute("aria-expanded", "false");
  const messages = await sent(page);
  expect(messages.lastIndexOf("showControls")).toBeGreaterThan(messages.lastIndexOf("hideControls"));
});
