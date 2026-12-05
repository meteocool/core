import { expect, test } from "./test";
import { openRadar } from "./app";

/**
 * The flat map's controls and credits wear the app's glass, never OpenLayers'
 * own white buttons and grey box: src/app.css puts OpenLayers' stylesheet
 * under ours. (The dev server keeps the import order on its own; a production
 * build only keeps it because the stylesheets are one file.)
 */
test("the zoom buttons are glass, not OpenLayers' white squares", async ({ page }) => {
  await openRadar(page);
  const zoom = page.locator(".ol-zoom");
  await expect(zoom).toBeVisible();
  await expect(zoom).not.toHaveCSS("border-radius", "4px");
  const buttons = zoom.getByRole("button");
  await expect(buttons).toHaveCount(2);
  for (const button of await buttons.all()) await expect(button).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

test("the map's credits are not on OpenLayers' white backing", async ({ page }) => {
  await openRadar(page);
  const credits = page.locator(".ol-attribution");
  await expect(credits).toContainText("OpenStreetMap");
  await expect(credits).not.toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(credits.locator("ul")).not.toHaveCSS("text-shadow", /rgb\(255, 255, 255\)/);
});
