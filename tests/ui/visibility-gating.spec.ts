import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { curtainUp, openRadar, statusPill, statusSheet } from "./app";
import { socketActivity } from "./offline";

/**
 * Hiding the page pauses `/v3/status` polling immediately and disconnects the
 * live socket after MIN_HIDDEN_MS (60 s) without marking the connection down;
 * returning visible reconnects the socket and resumes status polling.
 */

const GERMANY_VIEW = "/?layer=radar&latLonZ=50.50000,10.00000,8.00";

declare global {
  interface Window {
    __setVisibility?: (next: DocumentVisibilityState) => void;
  }
}

const setVisibility = (page: Page, state: DocumentVisibilityState) => (
  page.evaluate((next) => window.__setVisibility?.(next), state)
);

test("hiding pauses status polling and disconnects the socket after 60 s without marking it down", async ({ page }) => {
  await page.addInitScript(() => {
    let state: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => state === "hidden",
    });
    window.__setVisibility = (next) => {
      state = next;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });

  let statusRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/v3/status") statusRequests += 1;
  });

  await openRadar(page, GERMANY_VIEW);
  await curtainUp(page);
  await expect(statusPill(page)).toHaveText("Latest");
  await expect.poll(() => statusRequests).toBeGreaterThanOrEqual(1);
  await expect.poll(() => socketActivity(page).opened).toBe(1);
  await expect.poll(() => socketActivity(page).open).toBe(1);

  // Brief hide (< 60 s): socket stays open.
  await setVisibility(page, "hidden");
  await page.clock.fastForward(30_000);
  expect(socketActivity(page).closed).toBe(0);
  await setVisibility(page, "visible");
  expect(socketActivity(page).opened).toBe(1);

  // Long hide (>= 60 s and past POLL_MS): status polling stops and socket disconnects cleanly.
  const requestsBeforeHide = statusRequests;
  await setVisibility(page, "hidden");
  await page.clock.fastForward(61_000);
  await expect.poll(() => socketActivity(page).closed).toBe(1);
  expect(socketActivity(page).open).toBe(0);

  await page.clock.fastForward(280_000);
  expect(statusRequests).toBe(requestsBeforeHide);

  // Returning visible reconnects the socket, resumes status polling, and never blames the live connection.
  await setVisibility(page, "visible");
  await expect.poll(() => socketActivity(page).opened).toBe(2);
  await expect.poll(() => socketActivity(page).open).toBe(1);
  await expect.poll(() => statusRequests).toBeGreaterThan(requestsBeforeHide);

  await statusPill(page).click();
  await expect(statusSheet(page)).toContainText("Everything on this map is arriving");
  await expect(statusSheet(page)).not.toContainText("The live connection to meteocool is down");
});
