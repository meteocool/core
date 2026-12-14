import type { Page } from "@playwright/test";
import { expect, test } from "./test";

/**
 * The precipitation types are DWD's alone, so the grey wash that says "no
 * data here" leaves only DWD's reach clear on their map, while the radar's
 * leaves every network's.
 */

/** Which of these places the map on screen washes grey; null before it has its wash. */
const washed = (page: Page) => page.evaluate(() => {
  const places = { berlin: [13.4, 52.5], paris: [2.35, 48.86], warsaw: [21, 52.2], kyiv: [30.5, 50.45] };
  const mercator = ([lon, lat]: number[]) => [
    (lon * 20037508.34) / 180, (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 20037508.34) / Math.PI,
  ];
  const map = (window as any).lm?.getCurrentMap();
  const features = map?.getLayers().getArray().flatMap((layer: any) => layer.getSource?.()?.getFeatures?.() ?? []) ?? [];
  const wash = features.find((feature: { get: (key: string) => unknown }) => feature.get("name") === "DarkOverlay");
  if (!wash) return null;
  return Object.entries(places).filter(([, at]) => wash.getGeometry().intersectsCoordinate(mercator(at))).map(([name]) => name);
});

test("the precipitation types' map is grey outside DWD's reach", async ({ page }) => {
  // None measured yet: the wash does not wait for a frame.
  await page.route("**/v3/radar/classification*", (route) => (
    route.fulfill({ status: 404, contentType: "application/json", body: "{\"detail\":\"Not Found\"}" })));
  await page.goto("/?layer=precipTypes&latLonZ=51.00000,10.00000,5.00");
  await expect.poll(() => washed(page), { timeout: 30_000 }).toEqual(["paris", "warsaw", "kyiv"]);
});

test("the radar map is clear over every network", async ({ page }) => {
  await page.goto("/?layer=radar&latLonZ=51.00000,10.00000,5.00");
  await expect.poll(() => washed(page), { timeout: 30_000 }).toEqual(["kyiv"]);
});
