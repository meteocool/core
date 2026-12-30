import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { flatPixel, noGeocoder, offers, onPhone, openRadar, overlaps, playButton, settled, timeline } from "./app";
import { fixtureFile } from "./offline";

/**
 * Two radar maps side by side, from the tool rail (components/BesideMap.svelte):
 * one place and one time, the second drawing another product. The recording
 * has no echo tops, so each is answered with the recorded column maximum's
 * frame in their encoding, as column-products.spec.ts does.
 *
 * Held back in every build for now: run with VITE_FEATURE_SIDE_BY_SIDE=1, or
 * with the flag on in .env.
 */

const rail = (page: Page) => page.getByRole("group", { name: "Radar tools" });
const tool = (page: Page, name: string) => rail(page).getByRole("button", { name: new RegExp(`^${name}`) });
const second = (page: Page) => page.getByRole("region", { name: "Second radar map" });
/** The second map's product, which opens the others to choose from. */
const secondProduct = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const secondProducts = (page: Page) => page.getByRole("radiogroup", { name: "Product for this map" });
const readouts = (page: Page) => page.getByRole("status", { name: "Read values" });
/** OpenLayers' own button, which is called "+". */
const zoomIn = (page: Page) => page.locator("#map .ol-zoom-in");
/** OpenLayers' double-click window, and a little more: a second click inside it is a zoom, not a tap. */
const DOUBLE_CLICK_MS = 300;

async function echoTops(page: Page): Promise<void> {
  const colmax = JSON.parse(readFileSync(fixtureFile("GET", new URL("http://localhost/v3/radar/colmax")), "utf8")).json;
  await page.route("**/v3/radar/echotop18", (answer) => answer.fulfill({
    status: 200, contentType: "application/json", json: { ...colmax, values: { ...colmax.values, encoding: "height-250m-u8" } },
  }));
}

/** What the two maps look at and how large they are; null with one map. */
const both = (page: Page) => page.evaluate(() => {
  const { lm } = window as any;
  const [first, other] = [lm.maps[0], lm.getCapability("radar").beside?.radar.map];
  const look = (map: any) => ({ size: map.getSize(), centre: map.getView().getCenter(), zoom: map.getView().getZoom() });
  return other ? { first: look(first), second: look(other) } : null;
});

/** The WebGL contexts there are and have not been let go. */
const contexts = (page: Page) => page.evaluate(() => (window as any).glContexts.filter((gl: WebGL2RenderingContext) => !gl.isContextLost()).length);

async function openBeside(page: Page): Promise<void> {
  await openRadar(page);
  await settled(rail(page));
  await tool(page, "Side by side").click();
  await expect(second(page)).toBeVisible();
  await expect.poll(() => both(page)).not.toBeNull();
}

test("a phone, and a tablet held upright, have no second map to open", async ({ page }) => {
  if (!onPhone(page)) await page.setViewportSize({ width: 820, height: 1180 });
  await noGeocoder(page);
  await openRadar(page);
  await expect(page.getByRole("button", { name: /^Side by side/ })).toHaveCount(0);
});

test.describe("on a wide screen", () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!offers("VITE_FEATURE_SIDE_BY_SIDE"), "no build offers the second map for now");
    test.skip(onPhone(page), "a phone has no room for two maps");
    await page.addInitScript(() => {
      const made: RenderingContext[] = [];
      (window as any).glContexts = made;
      const { getContext } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.getContext = function contextKept(this: HTMLCanvasElement, ...asked: any[]) {
        const context = (getContext as any).apply(this, asked);
        if (context && /webgl/.test(asked[0]) && !made.includes(context)) made.push(context);
        return context;
      } as typeof getContext;
    });
    await noGeocoder(page);
    await echoTops(page);
  });

  test("Side by side halves the map and draws an echo top of the same place in the other half", async ({ page }) => {
    await openBeside(page);

    await expect(tool(page, "Side by side")).toHaveAttribute("aria-pressed", "true");
    await expect(secondProduct(page, "18 dBZ echo top")).toBeVisible();
    // In kilometres beside it, the player's own legend being the first map's.
    await expect(page.locator(".scale-unit")).toHaveText("km");
    const width = page.viewportSize()!.width;
    await expect.poll(async () => (await both(page))!.first.size[0]).toBe(width / 2);
    const maps = (await both(page))!;
    expect(maps.second).toEqual(maps.first);
  });

  test("dragging or zooming either map moves both", async ({ page }) => {
    await openBeside(page);
    const box = (await second(page).boundingBox())!;
    const before = (await both(page))!;

    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.4, { steps: 5 });
    await page.mouse.up();

    await expect.poll(async () => (await both(page))!.first.centre[0]).toBeGreaterThan(before.first.centre[0]);
    let maps = (await both(page))!;
    expect(maps.second).toEqual(maps.first);

    await zoomIn(page).click();
    await expect.poll(async () => (await both(page))!.second.zoom).toBeGreaterThan(before.second.zoom);
    maps = (await both(page))!;
    expect(maps.second).toEqual(maps.first);
  });

  test("another product is picked on the second map, and the first keeps its own", async ({ page }) => {
    await openBeside(page);
    await secondProduct(page, "18 dBZ echo top").click();
    await expect(secondProducts(page).getByRole("radio", { checked: true })).toBeFocused();

    await secondProducts(page).getByRole("radio", { name: "EU composite" }).last().click();

    await expect(secondProducts(page)).toBeHidden();
    await expect(secondProduct(page, "EU column max")).toBeVisible();
    await expect(rail(page).getByRole("radio", { checked: true })).toHaveText("National composites");
    // Both in dBZ now, which the player's legend says for the two.
    await expect(page.locator(".scale-unit")).toHaveCount(0);
  });

  test("on a forecast step the second map says its product has no forecast", async ({ page }) => {
    await openBeside(page);
    const none = page.getByRole("status").filter({ hasText: "This product has no forecast." });
    await expect(none).toBeHidden();
    const strip = (await timeline(page).boundingBox())!;
    await page.mouse.click(strip.x + strip.width * 0.8, strip.y + strip.height / 2);
    await expect(none).toBeVisible();
    await page.getByRole("button", { name: "Back to now" }).click();
    await expect(none).toBeHidden();
  });

  test("Play beside an echo top takes in the past, which both maps have", async ({ page }) => {
    await openBeside(page);
    const now = Number(await timeline(page).getAttribute("aria-valuenow"));
    await playButton(page).click();
    await expect.poll(async () => Number(await timeline(page).getAttribute("aria-valuenow")), { timeout: 20_000 }).toBeLessThan(now);
  });

  test("a mouse over one map puts a crosshair on the other, and both read their value", async ({ page }) => {
    await openBeside(page);
    await tool(page, "Read values").click();
    const at = await flatPixel(page, 9.5, 50.5);
    const box = (await second(page).boundingBox())!;

    await page.mouse.move(at.x, at.y);
    await expect(readouts(page)).toHaveCount(2);
    const cross = page.locator(".across");
    await expect.poll(async () => Math.round((await cross.boundingBox())!.x)).toBe(Math.round(at.x + box.x));

    await page.mouse.move(at.x + box.x, at.y);
    await expect.poll(async () => Math.round((await cross.boundingBox())!.x)).toBe(Math.round(at.x));
    await expect(readouts(page)).toHaveCount(2);
  });

  test("Show from and Radar opacity are for both maps", async ({ page }) => {
    await openBeside(page);
    await secondProduct(page, "18 dBZ echo top").click();
    await secondProducts(page).getByRole("radio", { name: "EU composite" }).last().click();
    await rail(page).getByRole("group", { name: "Show from" }).getByRole("button", { name: "35 dBZ" }).click();
    await rail(page).getByRole("slider", { name: "Radar opacity" }).fill("50");

    await expect.poll(() => page.evaluate(() => {
      const { map } = (window as any).lm.getCapability("radar").beside.radar;
      const slot = map.getLayers().getArray().find((layer: any) => layer.slots).slots.find((one: any) => one.visible);
      return slot && { floor: slot.floor, faint: slot.opacity < 0.6 };
    })).toEqual({ floor: 35, faint: true });
  });

  test("a tap on the second map asks nothing, and Measure still works on the first", async ({ page }) => {
    await openBeside(page);
    const box = (await second(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await tool(page, "Measure").click();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(tool(page, "Measure")).toContainText("Tap the first point");
    await page.waitForTimeout(DOUBLE_CLICK_MS);

    const at = await flatPixel(page, 9.5, 50.5);
    await page.mouse.click(at.x, at.y);
    await expect(tool(page, "Measure")).toContainText("Tap the second point");

    // Escape is the line's first, and then the second map's.
    await page.keyboard.press("Escape");
    await expect(tool(page, "Measure")).toHaveAttribute("aria-pressed", "false");
    await expect(second(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(second(page)).toBeHidden();
  });

  test("the second map is put away by its tool, its own button and a narrow window, and leaves one map and one context", async ({ page }) => {
    await openRadar(page);
    await settled(rail(page));
    await expect.poll(() => contexts(page)).toBe(1);
    const [width, height] = [page.viewportSize()!.width, page.viewportSize()!.height];
    const ways = [
      () => tool(page, "Side by side").click(),
      () => page.getByRole("button", { name: "Close the second map" }).click(),
      () => page.setViewportSize({ width: 900, height }),
    ];
    for (const putAway of ways) {
      await tool(page, "Side by side").click();
      await expect.poll(() => contexts(page)).toBe(2);
      await putAway();
      await expect(second(page)).toBeHidden();
      await expect.poll(() => contexts(page)).toBe(1);
      await page.setViewportSize({ width, height });
      await expect.poll(() => page.evaluate(() => (window as any).lm.maps[0].getSize()[0])).toBe(width);
    }
    await expect(tool(page, "Side by side")).toHaveAttribute("aria-pressed", "false");
  });

  test("nothing of a second map is fetched before it is opened", async ({ page }) => {
    const asked: string[] = [];
    page.on("request", (request) => asked.push(request.url()));
    await openRadar(page);
    await settled(rail(page));
    expect(asked.filter((url) => /BesideMap|products=echotop18/.test(url))).toEqual([]);
    await tool(page, "Side by side").click();
    await expect.poll(() => asked.some((url) => /products=echotop18/.test(url))).toBe(true);
  });

  test("the halves' names stand clear of the rail, the buttons and each other", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await openBeside(page);
    const boxes = await Promise.all([
      rail(page), page.locator(".name.first"), page.locator(".name.second"), zoomIn(page),
    ].map(async (locator) => (await locator.boundingBox())!));
    for (const [at, box] of boxes.entries()) {
      for (const other of boxes.slice(at + 1)) expect(overlaps(box, other)).toBe(false);
    }
  });
});
