import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import {
  RADAR_VIEW, emptyAircraft, flatPixel, noGeocoder, openRadar, productControl, productMenu, radarMark, servePreviewCard,
  settled, statusPill, statusSheet,
} from "./app";
import { recordedStorms } from "./storms";

const CENTRAL_GERMANY = "/?layer=radar&latLonZ=50.20000,9.20000,7.20";
const liveStorms = recordedStorms().map(({ storm }) => storm).filter((storm) => storm.properties.status === "active");
const isolatedStorm = liveStorms.reduce((best, storm) => {
  const nearest = (s: typeof storm) => Math.min(
    ...liveStorms.filter((o) => o !== s).map((o) => Math.hypot(
      o.geometry.coordinates[0] - s.geometry.coordinates[0],
      o.geometry.coordinates[1] - s.geometry.coordinates[1],
    )),
  );
  return nearest(storm) > nearest(best) ? storm : best;
});

async function expectFocusInside(locator: Locator) {
  await expect.poll(() => locator.evaluate((el) => el === document.activeElement || el.contains(document.activeElement))).toBe(true);
}

async function expectFocusInsideDescendant(locator: Locator) {
  await expect.poll(() => locator.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== el)).toBe(true);
}

async function openSettingsByKeyboard(page: Page) {
  const settingsButton = page.getByRole("button", { name: "Settings" });
  await settingsButton.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  return { settingsButton, dialog };
}

test("Settings opened via Enter contains Shift+Tab and restores focus on Escape", async ({ page }) => {
  await openRadar(page);
  const { settingsButton, dialog } = await openSettingsByKeyboard(page);

  await expectFocusInside(dialog);
  await page.keyboard.press("Shift+Tab");
  await expectFocusInsideDescendant(dialog);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(settingsButton).toBeFocused();
});

test("Settings -> About keeps focus inside About and restores focus to Settings trigger on Escape and Close", async ({ page }) => {
  await openRadar(page);
  const { settingsButton } = await openSettingsByKeyboard(page);

  await page.getByRole("button", { name: "About meteocool" }).click();
  const about = page.getByRole("dialog", { name: "About meteocool" });
  await expect(about).toBeVisible();
  await expectFocusInside(about);

  await page.keyboard.press("Shift+Tab");
  await expectFocusInsideDescendant(about);

  await page.keyboard.press("Escape");
  await expect(about).toBeHidden();
  await expect(settingsButton).toBeFocused();

  // Re-open Settings -> About and dismiss via Close button
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await page.getByRole("button", { name: "About meteocool" }).click();
  await expect(about).toBeVisible();
  await expectFocusInside(about);

  await about.getByRole("button", { name: "Close", exact: true }).click();
  await expect(about).toBeHidden();
  await expect(settingsButton).toBeFocused();
});

test("Share dialog manages focus and restores opener on Escape", async ({ page }) => {
  await servePreviewCard(page);
  await openRadar(page, RADAR_VIEW);

  const shareButton = page.getByRole("button", { name: "Share" });
  await shareButton.focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Share" });
  await expect(dialog).toBeVisible();
  await expectFocusInside(dialog);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(shareButton).toBeFocused();
});

test("Radar explainer (?) traps focus, closes on Escape, and restores focus to radar picker", async ({ page }) => {
  await openRadar(page);
  await productControl(page).click();
  await expect(productMenu(page)).toBeVisible();

  await productMenu(page).getByRole("button", { name: "How the radar works" }).click();
  const explainer = page.getByRole("dialog", { name: "How the radar works" });
  await expect(explainer).toBeVisible();
  await expectFocusInside(explainer);

  await page.keyboard.press("Shift+Tab");
  await expectFocusInsideDescendant(explainer);

  await page.keyboard.press("Escape");
  await expect(explainer).toBeHidden();
  await expect(productControl(page)).toBeFocused();
});

test("Escape closes Settings over SiteSweepTray without closing the underlying radar tray", async ({ page }) => {
  await noGeocoder(page);
  await page.addInitScript(() => localStorage.setItem("layerSites", "true"));
  await openRadar(page, CENTRAL_GERMANY);

  await expect.poll(() => radarMark(page, "deoft"), { timeout: 20_000 }).not.toBeNull();
  const mark = (await radarMark(page, "deoft"))!;
  await page.mouse.click(mark.x, mark.y);

  const tray = page.getByRole("group", { name: "Offenthal radar" });
  await settled(tray);

  const { settingsButton, dialog } = await openSettingsByKeyboard(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(tray).toBeVisible();
  await expect(settingsButton).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(tray).toBeHidden();
});

test("Escape closes Settings over StormPanel without closing the underlying storm panel", async ({ page, isMobile }) => {
  await noGeocoder(page);
  const [lon, lat] = isolatedStorm.geometry.coordinates as number[];
  await openRadar(page, `/?layer=radar&latLonZ=${lat.toFixed(5)},${lon.toFixed(5)},9.00`);
  await expect.poll(() => page.evaluate((id) => Boolean((window as any).lm.maps[0].getLayers().getArray()
    .some((layer: any) => layer.getSource?.()?.getFeatureById?.(id))), isolatedStorm.id), { timeout: 15_000 }).toBe(true);
  const at = await flatPixel(page, lon, lat);
  await page.mouse.click(at.x, at.y);
  if (isMobile) {
    const details = page.getByRole("button", { name: /^Details/ });
    await expect(details).toBeVisible();
    await details.click();
  }

  const storm = page.getByRole("region", { name: /storm$/i });
  await expect(storm).toBeVisible({ timeout: 30_000 });

  const { settingsButton, dialog } = await openSettingsByKeyboard(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(storm).toBeVisible();
  await expect(settingsButton).toBeFocused();
});

test("mobile Settings sheet dismisses on swipe down", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile sheet swipe dismissal only applies on phone screens");
  await openRadar(page);
  await page.getByRole("button", { name: "Settings" }).click();

  const dialog = page.getByRole("dialog", { name: "Settings" });
  await settled(dialog);

  const grip = dialog.getByRole("button", { name: "Resize or close details" });
  const box = (await grip.boundingBox())!;
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX, startY + 140, { steps: 10 });
  await page.mouse.up();

  await expect(dialog).toBeHidden();
});

test("fallback modal behavior works when HTMLDialogElement.prototype.showModal is unavailable", async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal;
  });
  await openRadar(page);

  const { settingsButton, dialog } = await openSettingsByKeyboard(page);
  await expect(dialog).toHaveAttribute("open", "");
  await expect(dialog).toHaveAttribute("role", "dialog");
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await expect(dialog).toHaveClass(/fallback-modal/);
  await expectFocusInside(dialog);

  // Shift+Tab wraps inside fallback dialog; Tab from last wraps back inside
  await page.keyboard.press("Shift+Tab");
  await expectFocusInsideDescendant(dialog);
  await page.keyboard.press("Tab");
  await expectFocusInsideDescendant(dialog);

  if (!isMobile) {
    // Clicking outside the desktop fallback dialog dismisses it
    const box = (await dialog.boundingBox())!;
    const outsideX = Math.max(10, box.x - 40);
    await page.mouse.click(outsideX, box.y + 40);
    await expect(dialog).toBeHidden();

    // Re-open and test Escape + focus restoration
    await settingsButton.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(settingsButton).toBeFocused();
});

test("Escape closes Settings over StatusSheet without closing the underlying status sheet", async ({ page }) => {
  await openRadar(page);
  await statusPill(page).click();
  await expect(statusSheet(page)).toBeVisible();

  const { settingsButton, dialog } = await openSettingsByKeyboard(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(statusSheet(page)).toBeVisible();
  await expect(settingsButton).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(statusSheet(page)).toBeHidden();
});

test("Escape closes Share dialog opened from FlightDeck without ending flight", async ({ page, isMobile }) => {
  test.skip(isMobile, "Studio flight deck is desktop-only");
  test.slow();
  await emptyAircraft(page);
  await noGeocoder(page);
  await page.addInitScript(() => localStorage.setItem("studioEnabled", "true"));
  await page.goto("/?layer=cells3d&latLonZ=50.50000,9.50000,7.00&pitch=0&bearing=0");

  await page.getByRole("button", { name: "Studio", exact: true }).click({ timeout: 90_000 });
  const studio = page.getByRole("region", { name: "meteocool Studio" });
  await expect(studio).toBeVisible({ timeout: 20_000 });
  await studio.getByRole("button", { name: "Fly", exact: true }).click();

  const flightPlan = page.getByRole("region", { name: "Flight plan" });
  await expect(flightPlan).toBeVisible();
  await flightPlan.getByRole("button", { name: "Take off" }).click();

  const deck = page.getByRole("region", { name: "Flight deck" });
  await expect(deck).toBeVisible({ timeout: 30_000 });

  await deck.getByRole("button", { name: "Share this moment" }).click();
  const share = page.getByRole("dialog", { name: "Share" });
  await expect(share).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(share).toBeHidden();
  await expect(page.getByRole("alertdialog", { name: "End the flight?" })).toHaveCount(0);
  await expect(deck).toBeVisible();
});
