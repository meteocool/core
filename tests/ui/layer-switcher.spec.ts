import { expect, test } from "./test";
import { openRadar } from "./app";

/**
 * The layer switcher's tiles are the layers' own maps (src/caps/Capability.ts,
 * `preview`): each fetches what it draws as the switcher opens, whether its
 * layer has been opened before or not, and none does as the app loads.
 */

const TILE_DATA = ["/v3/lightning/layer", "/v3/radar/classification", "/v3/radar/cloudcover"];

test("the switcher's tiles fetch what they draw as it opens, not with the app", async ({ page }) => {
  // Not in the recording; a tile without strikes does as well here.
  await page.route("**/v3/lightning/layer", (route) => (
    route.fulfill({ status: 404, contentType: "application/json", body: "{\"detail\":\"Not Found\"}" })));
  const asked: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (TILE_DATA.includes(pathname)) asked.push(pathname);
  });
  await openRadar(page);
  expect(asked).toEqual([]);

  await page.locator(".lsToggle").click();
  await expect.poll(() => [...asked].sort()).toEqual(TILE_DATA);
});
