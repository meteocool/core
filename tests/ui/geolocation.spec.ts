import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { noGeocoder, openRadar, settled } from "./app";
import en from "../../src/locale/en.json" with { type: "json" };
import de from "../../src/locale/de.json" with { type: "json" };

const MUNICH = { latitude: 48.137, longitude: 11.576, accuracy: 5000 };

async function quietExternal(page: Page): Promise<void> {
  await noGeocoder(page);
  await page.route("https://api.open-meteo.com/**", (route) => route.fulfill({ status: 404, json: {} }));
}

async function readMapState(page: Page) {
  return page.evaluate(() => {
    const lm = window.lm;
    const map = lm.maps[0];
    const view = map.getView();
    const toDegrees = (coord: number[]) => ({
      lon: (coord[0] * 180) / (Math.PI * 6378137),
      lat: ((2 * Math.atan(Math.exp(coord[1] / 6378137)) - Math.PI / 2) * 180) / Math.PI,
    });
    const center3857 = view.getCenter() ?? [0, 0];
    const { lat, lon } = toDegrees(center3857);
    // Element middle accounts for view.padding (bottom tray), matching URL latLonZ.
    const [top = 0, right = 0, bottom = 0, left = 0] = view.padding ?? [0, 0, 0, 0];
    const resolution = view.getResolution() ?? 0;
    const element = toDegrees([
      center3857[0] + (resolution / 2) * (right - left),
      center3857[1] - (resolution / 2) * (bottom - top),
    ]);
    const accGeom = lm.accuracyFeatures[0]?.getGeometry() as {
      getExtent?: () => number[];
      getCoordinates?: () => number[][][];
    } | undefined;
    const posGeom = lm.positionFeatures[0]?.getGeometry() as {
      getCoordinates?: () => number[];
    } | undefined;
    const inspectGeom = lm.inspectFeatures[0]?.getGeometry() as {
      getCoordinates?: () => number[];
    } | undefined;
    return {
      lat,
      lon,
      elementLat: element.lat,
      elementLon: element.lon,
      zoom: view.getZoom() ?? 0,
      animating: view.getAnimating(),
      hasPosition: Boolean(posGeom?.getCoordinates?.()),
      hasInspect: Boolean(inspectGeom?.getCoordinates?.()),
      accuracyExtent: accGeom?.getExtent?.() ?? null,
      accuracyRings: accGeom?.getCoordinates?.() ?? null,
    };
  });
}

async function waitForViewSettled(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => window.lm.maps[0].getView().getAnimating())).toBe(false);
}

test("startup and Locate me render the same 5,000 m accuracy radius while startup preserves initial zoom", async ({ page }) => {
  await quietExternal(page);
  await page.addInitScript((coords) => {
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: "granted" }) },
    });
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition(success: (pos: { coords: typeof coords }) => void) {
          success({ coords });
        },
      },
    });
  }, MUNICH);

  await openRadar(page, "/");
  await expect.poll(async () => (await readMapState(page)).accuracyRings !== null).toBe(true);
  await waitForViewSettled(page);

  const afterStartup = await readMapState(page);
  expect(afterStartup.hasPosition).toBe(true);
  // Startup pans to Munich either before or after the bottom tray applies view padding.
  expect(
    Math.min(
      Math.abs(afterStartup.lat - MUNICH.latitude),
      Math.abs(afterStartup.elementLat - MUNICH.latitude),
    ),
  ).toBeLessThan(0.05);
  expect(
    Math.min(
      Math.abs(afterStartup.lon - MUNICH.longitude),
      Math.abs(afterStartup.elementLon - MUNICH.longitude),
    ),
  ).toBeLessThan(0.05);
  // Startup preserves the default zoom (6) rather than zooming in like Locate me.
  expect(afterStartup.zoom).toBeCloseTo(6, 2);

  // Measure the rendered circle's ground radius from its EPSG:3857 east-west span.
  const [minX, , maxX] = afterStartup.accuracyExtent!;
  const groundRadiusMetres = ((maxX - minX) / 2) * Math.cos((MUNICH.latitude * Math.PI) / 180);
  expect(groundRadiusMetres).toBeGreaterThan(4900);
  expect(groundRadiusMetres).toBeLessThan(5100);

  // Explicit Locate me zooms in according to the 5,000 m accuracy (zoom 8) and
  // draws the exact same accuracy circle geometry as startup.
  await page.getByRole("button", { name: "Locate me" }).click();
  await expect.poll(async () => (await readMapState(page)).zoom).toBeCloseTo(8, 2);
  await waitForViewSettled(page);

  const afterLocate = await readMapState(page);
  expect(afterLocate.accuracyRings).toEqual(afterStartup.accuracyRings);
});

test("startup preserves a shared link's center and zoom while still marking the 5,000 m accuracy circle", async ({ page }) => {
  await quietExternal(page);
  await page.addInitScript((coords) => {
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: "granted" }) },
    });
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition(success: (pos: { coords: typeof coords }) => void) {
          success({ coords });
        },
      },
    });
  }, MUNICH);

  await openRadar(page, "/?layer=radar&latLonZ=50.20000,9.20000,7.20");
  await expect.poll(async () => (await readMapState(page)).accuracyRings !== null).toBe(true);
  await waitForViewSettled(page);

  const state = await readMapState(page);
  expect(state.hasPosition).toBe(true);
  expect(state.elementLat).toBeCloseTo(50.2, 2);
  expect(state.elementLon).toBeCloseTo(9.2, 2);
  expect(state.zoom).toBeCloseTo(7.2, 2);
});

test("explicit Locate me shows localized English recovery guidance and preserves inspectLatLon and manual view on failure", async ({ page }) => {
  await quietExternal(page);
  await page.addInitScript(() => {
    (window as unknown as { __geoErrorCode: number }).__geoErrorCode = 1;
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: "prompt" }) },
    });
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition(_success: unknown, error?: (err: { code: number }) => void) {
          error?.({ code: (window as unknown as { __geoErrorCode: number }).__geoErrorCode });
        },
      },
    });
  });

  await openRadar(page, "/?layer=radar&latLonZ=50.50000,9.50000,6.50&point=50.60000,9.60000");
  await expect.poll(async () => (await readMapState(page)).hasInspect).toBe(true);

  const locateButton = page.getByRole("button", { name: "Locate me" });

  for (const [code, expectedMessage] of [
    [1, en.chrome.locate_error.permission_denied],
    [2, en.chrome.locate_error.position_unavailable],
    [3, en.chrome.locate_error.timeout],
  ] as const) {
    await page.evaluate((nextCode) => {
      (window as unknown as { __geoErrorCode: number }).__geoErrorCode = nextCode;
      document.querySelectorAll("sl-alert").forEach((el) => el.remove());
    }, code);

    await locateButton.click();
    const alert = page.locator("sl-alert[open]").filter({ hasText: expectedMessage }).last();
    await expect(alert).toBeVisible();
    await expect(alert.getByRole("alert")).toBeVisible();

    const state = await readMapState(page);
    expect(state.hasInspect).toBe(true);
    expect(state.elementLat).toBeCloseTo(50.5, 2);
    expect(state.elementLon).toBeCloseTo(9.5, 2);
    expect(state.zoom).toBeCloseTo(6.5, 2);
    expect(new URL(page.url()).searchParams.get("point")).toBe("50.60000,9.60000");
  }

  // Missing/unsupported geolocation keeps the button actionable and surfaces guidance.
  await page.evaluate(() => {
    document.querySelectorAll("sl-alert").forEach((el) => el.remove());
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: undefined });
  });
  await locateButton.click();
  const unsupportedAlert = page.locator("sl-alert[open]").filter({ hasText: en.chrome.locate_error.unsupported }).last();
  await expect(unsupportedAlert).toBeVisible();
  await expect(unsupportedAlert.getByRole("alert")).toBeVisible();
  expect((await readMapState(page)).hasInspect).toBe(true);
});

test("explicit Locate me shows localized German recovery guidance when permission is denied", async ({ page }) => {
  await quietExternal(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: "denied" }) },
    });
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition() {
          throw new Error("should not prompt when denied");
        },
      },
    });
  });

  await page.goto("/?lang=de&layer=radar&latLonZ=50.50000,9.50000,6.50&point=50.60000,9.60000");
  await settled(page.getByRole("slider", { name: de.chrome.playback.timeline }));
  await expect.poll(async () => (await readMapState(page)).hasInspect).toBe(true);

  await page.getByRole("button", { name: de.chrome.locate_me }).click();
  const alert = page.locator("sl-alert[open]").filter({ hasText: de.chrome.locate_error.permission_denied }).last();
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("alert")).toBeVisible();

  const state = await readMapState(page);
  expect(state.hasInspect).toBe(true);
  expect(state.elementLat).toBeCloseTo(50.5, 2);
  expect(state.elementLon).toBeCloseTo(9.5, 2);
});

test("concurrent startup and Locate me clicks deduplicate browser geolocation requests", async ({ page }) => {
  await quietExternal(page);
  await page.addInitScript((coords) => {
    const win = window as unknown as {
      __geoCalls: number;
      __finishGeo: (() => void) | null;
    };
    win.__geoCalls = 0;
    win.__finishGeo = null;
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: "prompt" }) },
    });
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition(success: (pos: { coords: typeof coords }) => void) {
          win.__geoCalls += 1;
          win.__finishGeo = () => success({ coords });
        },
      },
    });
  }, MUNICH);

  await openRadar(page, "/");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls)).toBe(1);

  const locateButton = page.getByRole("button", { name: "Locate me" });
  await locateButton.click();
  await locateButton.click();
  expect(await page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls)).toBe(1);

  await page.evaluate(() => (window as unknown as { __finishGeo: (() => void) | null }).__finishGeo?.());
  await expect.poll(async () => (await readMapState(page)).zoom).toBeCloseTo(8, 2);
  await waitForViewSettled(page);
  expect(await page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls)).toBe(1);
});
