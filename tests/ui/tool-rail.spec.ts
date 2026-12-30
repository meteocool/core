import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import {
  flatPixel, noGeocoder, offers, onPhone, openRadar, overlaps, productControl, radarMark, settled, timeline,
} from "./app";
import { recordedStorms, serveStorms, stormGoingEast } from "./storms";

/**
 * The tool rail (components/ToolRail.svelte): the radar's tools down the left
 * of a wide screen. A phone has none.
 */

const rail = (page: Page) => page.getByRole("group", { name: "Radar tools" });
const products = (page: Page) => rail(page).getByRole("radiogroup", { name: "Radar product" });
const tool = (page: Page, name: string) => rail(page).getByRole("button", { name: new RegExp(`^${name}`) });
const sectionPanel = (page: Page) => page.getByRole("region", { name: "Cross-section" });
const hint = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

/** Two points of central Germany, clear of the rail and of the player. */
const A: [number, number] = [8.8, 50.2];
const B: [number, number] = [10.4, 50.9];
const readout = (page: Page) => page.getByRole("status", { name: "Read values" });
/** How the frame layer draws the sources on screen. */
const drawn = (page: Page) => page.evaluate(() => {
  const layer = (window as any).lm.maps[0].getLayers().getArray().find((candidate: any) => candidate.slots);
  return layer.slots.filter((slot: any) => slot.visible)
    .map(({ opacity, floor }: any) => ({ opacity, floor })) as { opacity: number; floor: number | null }[];
});

/** OpenLayers' double-click window, and a little more: a second click inside it is a zoom, not a tap. */
const DOUBLE_CLICK_MS = 300;

test("a phone has no tool rail, and no speed beside Play", async ({ page }) => {
  test.skip(!onPhone(page), "a wide screen has one");
  await openRadar(page);
  await expect(rail(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Playback speed/ })).toHaveCount(0);
});

test("on a touch screen the values are read at the middle of the map", async ({ page, hasTouch }) => {
  test.skip(!hasTouch, "a mouse is followed instead");
  await page.setViewportSize({ width: 820, height: 1180 });
  await noGeocoder(page);
  await openRadar(page);
  await tool(page, "Read values").click();
  await expect(readout(page)).toHaveText(/^(-?\d+\.\d dBZ|No echo)$/);
});

test.describe("on a wide screen", () => {
  test.beforeEach(async ({ page }) => {
    test.skip(onPhone(page), "a phone has no rail");
    await noGeocoder(page);
  });

  test("the rail stands clear of the logo and the player, with every tool in it", async ({ page }) => {
    await openRadar(page);
    await settled(rail(page));
    const box = (await rail(page).boundingBox())!;
    for (const other of [page.getByRole("button", { name: "Settings" }), timeline(page)]) {
      expect(overlaps(box, (await other.boundingBox())!)).toBe(false);
    }
    for (const name of ["Cross-section", "Measure", "Read values", "Single radar", "Lightning", "Rain motion"]) {
      await expect(tool(page, name)).toBeVisible();
    }
  });

  test("until they are reworked, the rail has no products to pick and no second map", async ({ page }) => {
    test.skip(offers("VITE_FEATURE_RAIL_PRODUCTS") || offers("VITE_FEATURE_SIDE_BY_SIDE"), "this build offers them");
    await openRadar(page);
    await settled(rail(page));
    await expect(products(page)).toHaveCount(0);
    await expect(tool(page, "Side by side")).toHaveCount(0);
    // A product is picked from the player, as on a phone.
    await expect(productControl(page)).toBeVisible();
  });

  test("a short window keeps the tools in sight, over the player", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await openRadar(page);
    await settled(rail(page));
    expect(overlaps((await rail(page).boundingBox())!, (await timeline(page).boundingBox())!)).toBe(false);
    await expect(tool(page, "Rain motion")).toBeInViewport({ ratio: 1 });
  });

  test("a product pressed in the rail is the map's, and the player's control names it", async ({ page }) => {
    test.skip(!offers("VITE_FEATURE_RAIL_PRODUCTS"), "the rail has no products for now");
    await openRadar(page);
    await expect(products(page).getByRole("radio", { checked: true })).toHaveText("National composites");

    await products(page).getByRole("radio", { name: "DMAX" }).click();

    await expect(products(page).getByRole("radio", { checked: true })).toContainText("DMAX");
    await expect(productControl(page)).toContainText("DMAX");
    await expect(page).toHaveURL(/product=dmax/);
  });

  test("the arrows go through the products and pick none", async ({ page }) => {
    test.skip(!offers("VITE_FEATURE_RAIL_PRODUCTS"), "the rail has no products for now");
    await openRadar(page);
    const all = products(page).getByRole("radio");
    await all.first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(all.nth(1)).toBeFocused();
    await expect(all.first()).toBeChecked();
    await page.keyboard.press("Enter");
    await expect(all.nth(1)).toBeChecked();
  });

  test("Cross-section takes two taps, and says what each one does", async ({ page }) => {
    await openRadar(page);
    await tool(page, "Cross-section").click();
    const start = hint(page, "Tap where the cross-section should start");
    await expect(start).toBeVisible();
    await settled(start);
    // As tall as its words: another hint's height once left it none.
    expect((await start.boundingBox())!.height).toBeGreaterThan(40);

    const from = await flatPixel(page, ...A);
    await page.mouse.click(from.x, from.y);
    await expect(hint(page, "Tap where the cross-section should end")).toBeVisible();
    await page.waitForTimeout(DOUBLE_CLICK_MS);
    const to = await flatPixel(page, ...B);
    await page.mouse.click(to.x, to.y);

    await expect(sectionPanel(page)).toBeVisible();
    await expect(tool(page, "Cross-section")).toHaveAttribute("aria-pressed", "true");
    await tool(page, "Cross-section").click();
    await expect(sectionPanel(page)).toBeHidden();
  });

  test("Escape calls a cross-section off before its first tap", async ({ page }) => {
    await openRadar(page);
    await tool(page, "Cross-section").click();
    await expect(hint(page, "Tap where the cross-section should start")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(hint(page, "Tap where the cross-section should start")).toBeHidden();
    await expect(tool(page, "Cross-section")).toHaveAttribute("aria-pressed", "false");
  });

  test("with a storm selected, Cross-section goes straight through it", async ({ page }) => {
    const { storm } = recordedStorms().find(({ storm: { properties } }) => properties.status === "active")!;
    const [lon, lat] = storm.geometry.coordinates as number[];
    await page.goto(`/?layer=radar&latLonZ=${lat.toFixed(5)},${lon.toFixed(5)},8.00&storm=${storm.id}`);
    await expect(page.getByRole("region", { name: /storm$/i })).toBeVisible({ timeout: 30_000 });
    const asked = page.waitForRequest((request) => new URL(request.url()).pathname === "/sections");

    await tool(page, "Cross-section").click();

    const query = new URL((await asked).url()).searchParams;
    const [from, to] = ["from", "to"].map((end) => query.get(end)!.split(",").map(Number));
    expect((from[0] + to[0]) / 2).toBeCloseTo(lon, 1);
    expect((from[1] + to[1]) / 2).toBeCloseTo(lat, 1);
    await expect(sectionPanel(page)).toBeVisible();
  });

  test("Single radar opens the one nearest the map's middle, and pressed again closes it", async ({ page }) => {
    // Offenthal, south of Frankfurt.
    await openRadar(page, "/?layer=radar&latLonZ=50.05000,8.80000,7.20");
    await expect.poll(() => radarMark(page, "deoft")).not.toBeNull();
    await tool(page, "Single radar").click();
    await expect(tool(page, "Single radar")).toHaveAttribute("aria-pressed", "true");
    await expect(tool(page, "Single radar")).toContainText("Offenthal");
    await expect(page).toHaveURL(/radar=deoft/);
    await tool(page, "Single radar").click();
    await expect(tool(page, "Single radar")).toHaveAttribute("aria-pressed", "false");
    await expect(page).not.toHaveURL(/radar=deoft/);
  });

  test("Lightning takes the map to the nearest strikes", async ({ page }) => {
    await openRadar(page);
    await expect(tool(page, "Lightning")).toHaveAttribute("aria-disabled", "false");
    const centre = () => page.evaluate(() => (window as any).lm.maps[0].getView().getCenter() as number[]);
    const before = await centre();
    await tool(page, "Lightning").click();
    await expect.poll(async () => {
      const now = await centre();
      return Math.hypot(now[0] - before[0], now[1] - before[1]);
    }).toBeGreaterThan(50_000);
  });

  test("with no strike near, Lightning is greyed and goes nowhere", async ({ page }) => {
    await page.route("**/lightning_cache**", (route) => route.fulfill({ json: [] }));
    await openRadar(page);
    await expect(tool(page, "Lightning")).toHaveAttribute("aria-disabled", "true");
    await expect(tool(page, "Lightning")).toContainText("None nearby");
  });

  test("Rain motion is turned on and off here as in the settings", async ({ page }) => {
    await openRadar(page);
    await tool(page, "Rain motion").click();
    await expect(tool(page, "Rain motion")).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => localStorage.getItem("layerMotion"))).toBe("true");
    await tool(page, "Rain motion").click();
    await expect(tool(page, "Rain motion")).toHaveAttribute("aria-pressed", "false");
  });

  test("Show from leaves the weak echoes off the map, and the folded rail says so", async ({ page }) => {
    await openRadar(page);
    const from = rail(page).getByRole("group", { name: "Show from" });
    await expect(from.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
    await from.getByRole("button", { name: "35 dBZ" }).click();
    await expect.poll(async () => (await drawn(page)).every(({ floor }) => floor === 35)).toBe(true);
    await rail(page).getByRole("button", { name: /^Radar tools/ }).click();
    await expect(rail(page)).toContainText("≥ 35 dBZ");

    // Not kept: a map that opened with its rain left out would look dry.
    await page.reload();
    await settled(timeline(page));
    await expect.poll(async () => (await drawn(page)).every(({ floor }) => floor === null)).toBe(true);
  });

  test("Show from is greyed under a single radar, whose sweep it does not reach", async ({ page }) => {
    await openRadar(page, "/?layer=radar&latLonZ=50.05000,8.80000,7.20");
    await expect.poll(() => radarMark(page, "deoft")).not.toBeNull();
    const heavy = rail(page).getByRole("group", { name: "Show from" }).getByRole("button", { name: "45 dBZ" });
    await heavy.click();
    await tool(page, "Single radar").click();
    await expect(page).toHaveURL(/radar=deoft/);
    await expect(heavy).toHaveAttribute("aria-disabled", "true");
    await expect.poll(async () => (await drawn(page)).every(({ floor }) => floor === null)).toBe(true);
  });

  test("the radar's opacity follows its slider", async ({ page }) => {
    await openRadar(page);
    const strongest = async () => Math.max(...(await drawn(page)).map(({ opacity }) => opacity));
    await expect.poll(strongest).toBeGreaterThan(0);
    const whole = await strongest();
    await rail(page).getByRole("slider", { name: "Radar opacity" }).fill("50");
    await expect.poll(strongest).toBeCloseTo(whole / 2, 5);
  });

  test("Measure takes two taps, writes the length on the line, and pressed again puts it away", async ({ page }) => {
    await openRadar(page);
    const caption = () => page.evaluate(() => (window as any).lm.maps[0].getLayers().getArray()
      .flatMap((layer: any) => (layer.getZIndex() === 210 ? layer.getSource().getFeatures() : []))
      .filter((feature: any) => feature.get("caption")).length as number);
    await tool(page, "Measure").click();
    await expect(tool(page, "Measure")).toContainText("Tap the first point");
    const from = await flatPixel(page, ...A);
    await page.mouse.click(from.x, from.y);
    await expect(tool(page, "Measure")).toContainText("Tap the second point");
    await page.waitForTimeout(DOUBLE_CLICK_MS);
    const to = await flatPixel(page, ...B);
    await page.mouse.click(to.x, to.y);
    await expect(tool(page, "Measure")).not.toContainText("Tap the");
    expect(await caption()).toBe(1);
    // Neither tap asked about the rain there.
    await expect(page).not.toHaveURL(/point=/);

    await tool(page, "Measure").click();
    await expect(tool(page, "Measure")).toHaveAttribute("aria-pressed", "false");
    expect(await caption()).toBe(0);
  });

  test("a line measured from a storm says when the storm is at its other end, and one from beside it does not", async ({ page }) => {
    // 5 km a scan to the east, a kilometre a minute, and 3 km of storm before its middle.
    await serveStorms(page, [stormGoingEast({ longitude: A[0], latitude: A[1] }, 0, 5)]);
    await openRadar(page);
    const kmEast = (km: number): [number, number] => [A[0] + km / (111.32 * Math.cos((A[1] * Math.PI) / 180)), A[1]];
    const measure = async (from: [number, number], to: [number, number]) => {
      await tool(page, "Measure").click();
      for (const end of [from, to]) {
        const at = await flatPixel(page, ...end);
        await page.mouse.click(at.x, at.y);
        await page.waitForTimeout(DOUBLE_CLICK_MS);
      }
    };
    await measure(A, kmEast(80));
    await expect(tool(page, "Measure")).toContainText(/Storm there \d\d:\d[05]–\d\d:\d[05]/);

    // The other end taken behind it.
    const end = await flatPixel(page, ...kmEast(80));
    const behind = await flatPixel(page, ...kmEast(-70));
    await page.mouse.move(end.x, end.y);
    await page.mouse.down();
    await page.mouse.move(behind.x, behind.y, { steps: 4 });
    await page.mouse.up();
    await expect(tool(page, "Measure")).toContainText("Storm is not headed there");

    await tool(page, "Measure").click();
    await measure([A[0], A[1] + 0.6], kmEast(80));
    await expect(tool(page, "Measure")).toHaveAttribute("aria-pressed", "true");
    await expect(tool(page, "Measure")).not.toContainText("Storm");
  });

  test("measuring and a cross-section put each other away, and Escape calls a line off", async ({ page }) => {
    await openRadar(page);
    await tool(page, "Measure").click();
    await tool(page, "Cross-section").click();
    await expect(tool(page, "Measure")).toHaveAttribute("aria-pressed", "false");
    await tool(page, "Measure").click();
    await expect(tool(page, "Cross-section")).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Escape");
    await expect(tool(page, "Measure")).toHaveAttribute("aria-pressed", "false");
  });

  test("Read values says what the radar has under the mouse, and goes with it", async ({ page }) => {
    await openRadar(page);
    await tool(page, "Read values").click();
    const at = await flatPixel(page, ...A);
    await page.mouse.move(at.x, at.y);
    await expect(readout(page)).toHaveText(/^(-?\d+\.\d dBZ|No echo)$/);
    const box = (await readout(page).boundingBox())!;
    expect(Math.abs(box.x - at.x)).toBeLessThan(40);
    await tool(page, "Read values").click();
    await expect(readout(page)).toHaveCount(0);
  });

  test("the speed button beside Play goes through its speeds, and a step fades as long as it is shown", async ({ page }) => {
    await openRadar(page);
    const speed = page.getByRole("button", { name: /^Playback speed/ });
    const fade = () => page.evaluate(() => (window as any).lm.maps[0].getLayers().getArray()
      .find((layer: any) => layer.slots).fadeMs as number);
    await expect(speed).toHaveText("1×");
    const usual = await fade();
    await speed.click();
    await expect(speed).toHaveText("2×");
    expect(await fade()).toBe(usual / 2);
    await speed.click();
    await expect(speed).toHaveText("0.5×");
    await speed.click();
    await expect(speed).toHaveText("1×");
  });

  test("folded, the rail is a pill with its name, and stays one", async ({ page }) => {
    await openRadar(page);
    await rail(page).getByRole("button", { name: /^Radar tools/ }).click();
    await expect(tool(page, "Measure")).toHaveCount(0);
    await page.reload();
    await settled(timeline(page));
    await expect(rail(page).getByRole("button", { name: /^Radar tools/ })).toHaveAttribute("aria-expanded", "false");
    await expect(tool(page, "Measure")).toHaveCount(0);
  });
});
