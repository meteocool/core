import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import { curtainUp, emptyAircraft, noGeocoder } from "./app";
import { serveArchive } from "./archive";

/**
 * The flight under a finger, on a tablet and on a phone held sideways: the
 * readouts clear of each other, the next storm and the next view in every
 * view, and all the ways of looking into a storm on its bar.
 */

// East towards the recorded storms over Provence.
const FLIGHT = "/meteoair.html?latLonZ=43.60000,5.20000,7.00&fly=43.6000,5.0000&hdg=060&alt=FL200&spd=280kt&view=outside";
const deck = (page: Page) => page.getByRole("region", { name: "Flight deck" });
const quick = (page: Page) => deck(page).locator(".quick");

/** Whether one is over the other, by more than a rounding. */
async function covers(one: Locator, other: Locator): Promise<boolean> {
  const [a, b] = [await one.boundingBox(), await other.boundingBox()];
  if (!a || !b) return false;
  return Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;
}

test.skip(({ browserName }) => browserName !== "chromium", "the screens are Chromium's, at sizes of their own");

for (const [name, viewport] of [["a tablet", { width: 1024, height: 768 }], ["a phone on its side", { width: 844, height: 390 }]] as const) {
  test.describe(name, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test("the next storm and the next view are in every view, and the bubble is among the ways into a storm", async ({ page }) => {
      test.setTimeout(240_000);
      await noGeocoder(page);
      await emptyAircraft(page);
      await serveArchive(page);
      await page.goto(FLIGHT);
      await expect(deck(page)).toBeVisible({ timeout: 150_000 });
      await curtainUp(page);

      // The speed and the score, wide as they get with a long score, beside the heading and not over it.
      await deck(page).locator(".corner-nw dd.score").evaluate((score) => { score.append(" 1,234,567 #12"); });
      await expect.poll(() => covers(deck(page).locator(".corner-nw"), deck(page).locator(".corner-sw"))).toBe(false);
      await expect.poll(() => covers(quick(page), deck(page).locator(".touch .strip"))).toBe(false);

      // On through the views: the bar stays where it is over the controls, says where it goes next, and goes to the foot of the clean view.
      const at = (await quick(page).boundingBox())!.y;
      for (const [view, next] of [["outside", "Cockpit view"], ["cockpit", "Clean view"], ["clean", "Outside view"]]) {
        await expect(deck(page)).toHaveClass(new RegExp(`view-${view}`));
        await expect(quick(page).getByRole("button", { name: "Next storm" })).toBeVisible();
        const { y, height } = (await quick(page).boundingBox())!;
        if (view === "clean") expect(viewport.height - y - height).toBeLessThan(16);
        else expect(Math.abs(y - at)).toBeLessThan(2);
        await quick(page).getByRole("button", { name: next }).tap();
      }
      await expect(deck(page)).toHaveClass(/view-outside/);

      // A thumb may not mean it: the next storm is asked about first.
      await quick(page).getByRole("button", { name: "Next storm" }).tap();
      const asked = page.getByRole("alertdialog", { name: "Fly to the next storm?" });
      await expect(asked).toBeVisible();
      await asked.getByRole("button", { name: /Keep flying/ }).tap();
      await expect(asked).toBeHidden();

      // A storm looked into: the bubble is on its bar, sized there, and the bar is clear of the map.
      await expect.poll(() => page.evaluate(() => (window as any).flightPilot.telemetry.marks.length), { timeout: 60_000 }).toBeGreaterThan(0);
      await deck(page).locator(".mark:not(.cloud)").first().dispatchEvent("click");
      const ways = deck(page).getByRole("group", { name: "Look into the storm" });
      await ways.getByRole("radio", { name: "Bubble" }).click({ force: true });
      await expect(ways.getByRole("radio", { name: "Bubble" })).toBeChecked();
      await expect(ways.getByRole("group", { name: "Bubble" }).getByRole("slider")).toBeVisible();
      await expect.poll(() => covers(ways, deck(page).locator(".flight-minimap"))).toBe(false);
    });
  });
}
