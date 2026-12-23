import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { openRadar } from "./app";

/**
 * The "No radar here yet" notice, which the player shows when the screen
 * misses every network's grid. Oradea, in Romania, is in reach of Hungary's
 * and Slovakia's radars; Bucharest is in reach of none, and a wide screen
 * over it at zoom 10 would still meet the corner of Hungary's grid.
 */
const ORADEA_VIEW = "/?layer=radar&latLonZ=47.07000,21.93000,10.00";
const BUCHAREST_VIEW = "/?layer=radar&latLonZ=44.43000,26.10000,11.00";

const noRadarNotice = (page: Page) => page.getByText("No radar here yet");

test("where only a neighbour's radars reach, nothing says there is no radar", async ({ page }) => {
  await openRadar(page, ORADEA_VIEW);
  // Long enough for the notice to have come up if it were going to.
  await page.waitForTimeout(1000);
  await expect(noRadarNotice(page)).toBeHidden();
});

/** Dublin and Tromsø: past every grid but Ireland's and Norway's, which joined in the second wave. */
const DUBLIN_VIEW = "/?layer=radar&latLonZ=53.35000,-6.26000,10.00";
const TROMSO_VIEW = "/?layer=radar&latLonZ=69.65000,18.96000,10.00";

test("over Ireland and northern Norway, nothing says there is no radar", async ({ page }) => {
  for (const view of [DUBLIN_VIEW, TROMSO_VIEW]) {
    await openRadar(page, view);
    // Long enough for the notice to have come up if it were going to.
    await page.waitForTimeout(1000);
    await expect(noRadarNotice(page)).toBeHidden();
  }
});

const BUDAPEST_VIEW = "/?layer=radar&latLonZ=47.50000,19.04000,10.00";
const REYKJAVIK_VIEW = "/?layer=radar&latLonZ=64.15000,-21.94000,10.00";
const VALLETTA_VIEW = "/?layer=radar&latLonZ=35.90000,14.51000,10.00";

for (const [where, view] of [["Budapest", BUDAPEST_VIEW], ["Reykjavik", REYKJAVIK_VIEW], ["Valletta", VALLETTA_VIEW]] as const) {
  test(`over ${where}, nothing says there is no radar`, async ({ page }) => {
    await openRadar(page, view);
    // Long enough for the notice to have come up if it were going to.
    await page.waitForTimeout(1000);
    await expect(noRadarNotice(page)).toBeHidden();
  });
}

test("where no network reaches, the player says there is no radar", async ({ page }) => {
  await openRadar(page, BUCHAREST_VIEW);
  await expect(noRadarNotice(page)).toBeVisible();
});
