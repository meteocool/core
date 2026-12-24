import type { Page } from "@playwright/test";
import { SECTION_MAX_M, distanceM } from "../../src/lib/section";
import { expect, test } from "./test";
import { RADAR_VIEW, flatPixel, noGeocoder, openRadar, overlaps, settled, timeline } from "./app";
import { RECORDED_STEP, linkTime, serveArchive } from "./archive";

/**
 * The cross-section (lib/SectionManager.ts): "Cross-section" in the point
 * menu places A where the map was held, the next tap places B, and the
 * section along the line opens in a panel; a handle dragged asks again, and
 * neither gets the line past the longest section. In a
 * past window the backend keeps the radars' sweeps a day, so an older window
 * offers none and the panel's player starts where they do.
 *
 * The panel plays by itself: its own button and scrubber, over the observed
 * steps, with the map's player left where it is.
 *
 * `/sections` is answered from fixtures/api/GET_sections.json, a real
 * section of two French radars, whatever line is drawn.
 */
/* Clear of the strikes a past window draws (archive.ts), whose marks would take a tap. */
const A: [number, number] = [8.8, 50.2];
const B: [number, number] = [10.4, 50.9];
/** Some 450 km north of A, over open map on a phone and a desktop: further than a section goes. */
const TOO_FAR: [number, number] = [8.8, 54.2];
const HOUR_S = 3600;
/** OpenLayers' double-click window, and a little more: a second click inside it is a zoom, not a tap. */
const DOUBLE_CLICK_MS = 300;

const menuItem = (page: Page) => page.getByRole("menuitem", { name: /Cross-section/ });
const placingHint = (page: Page) => page.getByRole("status").filter({ hasText: "Tap where the cross-section should end" });
const panel = (page: Page) => page.getByRole("region", { name: "Cross-section" });
const plot = (page: Page) => page.getByLabel("Reflectivity against height along the line");
/** The panel's close: its own on a desktop, the sheet's on a phone. */
const closeButton = (page: Page) => page.getByRole("button", { name: "Close", exact: true }).first();

/** Hold the flat map at a point until the point menu opens. */
async function hold(page: Page, [lon, lat]: [number, number]): Promise<void> {
  const at = await flatPixel(page, lon, lat);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.mouse.up();
}

/** Every `/sections` request the page makes, as URLs. */
function sectionRequests(page: Page): URL[] {
  const asked: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/sections") asked.push(url);
  });
  return asked;
}

/** The `[lon, lat]` a query names. */
const point = (text: string | null): number[] => (text ?? "").split(",").map(Number);

/** Whether both ends of the line are clear of the panel, by a handle's reach. */
async function lineInSight(page: Page): Promise<boolean> {
  const sheet = await panel(page).boundingBox();
  if (!sheet) return false;
  const ends = [await flatPixel(page, ...A), await flatPixel(page, ...B)];
  return ends.every(({ x, y }) => y < sheet.y - 22 || x < sheet.x - 22);
}

/** Draw the line from A to B through the point menu, and wait for it to be clear of the panel. */
async function drawLine(page: Page): Promise<void> {
  await hold(page, A);
  await menuItem(page).click();
  await expect(placingHint(page)).toBeVisible();
  // Past the map's double-click window: the hold's release was a click on it too.
  await page.waitForTimeout(DOUBLE_CLICK_MS);
  const end = await flatPixel(page, ...B);
  await page.mouse.click(end.x, end.y);
  await expect(placingHint(page)).toBeHidden();
  await expect(panel(page)).toBeVisible();
  await expect.poll(() => lineInSight(page)).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await noGeocoder(page);
});

test("a line drawn from the point menu opens its section, of the step on screen", async ({ page }) => {
  const asked = sectionRequests(page);
  await openRadar(page);
  await hold(page, A);
  await menuItem(page).click();

  // Placing: the bar says what the next tap does, above the player, not on it.
  await expect(placingHint(page)).toBeVisible();
  await settled(placingHint(page));
  expect(overlaps((await placingHint(page).boundingBox())!, (await timeline(page).boundingBox())!)).toBe(false);

  await page.waitForTimeout(DOUBLE_CLICK_MS);
  const end = await flatPixel(page, ...B);
  await page.mouse.click(end.x, end.y);
  await expect(placingHint(page)).toBeHidden();
  await expect(panel(page)).toBeVisible();
  await expect(plot(page)).toBeVisible();
  await expect(panel(page)).toContainText("Radars: Plabennec, Treillières");
  await expect(panel(page)).toContainText(/Latest scan \d\d:\d\d\./);
  // The scrubber between the first step's time and the one it is at.
  const times = await panel(page).locator(".player time").evaluateAll((all) => all.map((time) => Date.parse((time as HTMLTimeElement).dateTime)));
  expect(times[1] - times[0]).toBe(2 * HOUR_S * 1000);
  // Asked for the line as drawn, at the newest step: a moment of the recording's.
  const line = asked.at(-1)!;
  expect(point(line.searchParams.get("from"))[0]).toBeCloseTo(A[0], 1);
  expect(point(line.searchParams.get("from"))[1]).toBeCloseTo(A[1], 1);
  expect(point(line.searchParams.get("to"))[0]).toBeCloseTo(B[0], 1);
  expect(point(line.searchParams.get("to"))[1]).toBeCloseTo(B[1], 1);
  const at = Date.parse(line.searchParams.get("at")!) / 1000;
  expect(at).toBeLessThanOrEqual(RECORDED_STEP);
  expect(at).toBeGreaterThan(RECORDED_STEP - HOUR_S);

  // The line is moved clear of the panel: above the sheet on a phone, beside the drawer on a desktop.
  await expect.poll(() => lineInSight(page)).toBe(true);

  await closeButton(page).click();
  await expect(panel(page)).toBeHidden();
});

test("the panel names the places the line runs between, and follows a handle", async ({ page }) => {
  // South of 50.5 is Hanau, the rest Eisenach.
  await page.route("**/geocoding/reverse**", (route) => {
    const lat = Number(new URL(route.request().url()).searchParams.get("lat"));
    return route.fulfill({ json: { address: { town: lat < 50.5 ? "Hanau" : "Eisenach" } } });
  });
  await openRadar(page);
  await drawLine(page);
  // The length is the recorded section's, whatever line is drawn.
  await expect(panel(page)).toContainText("Hanau (A) to Eisenach (B), 41 km");
  const from = await flatPixel(page, ...B);
  const south = await flatPixel(page, B[0] - 0.4, 50.3);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(south.x, south.y, { steps: 6 });
  await page.mouse.up();
  await expect(panel(page)).toContainText("Hanau (A) to Hanau (B)");
});

test("without a place the ends are their letters", async ({ page }) => {
  await openRadar(page);
  await drawLine(page);
  await expect(panel(page)).toContainText("A to B, 41 km");
});

test("the i slides a page in over the panel, and back or Escape slides it out again", async ({ page }) => {
  await openRadar(page);
  await drawLine(page);
  await expect(plot(page)).toBeVisible();
  const opener = panel(page).getByRole("button", { name: "About cross-sections" });
  const about = page.getByRole("region", { name: "About cross-sections" });
  const back = about.getByRole("button", { name: "Back" });
  await opener.click();
  await expect(about).toBeVisible();
  await expect(about).toContainText("A line can be up to 400 km long.");
  await expect(back).toBeFocused();
  // In the panel's place, not over it; and all of it on the screen.
  await expect(plot(page)).toBeHidden();
  await settled(about);
  const box = (await about.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);

  await back.click();
  await expect(about).toBeHidden();
  await expect(plot(page)).toBeVisible();
  // Safari gives a tapped button no focus to come back to.
  if (test.info().project.name !== "iphone") await expect(opener).toBeFocused();

  // Escape goes back first, and closes the panel only from its own page.
  await opener.click();
  await expect(about).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(about).toBeHidden();
  await expect(plot(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
});

test("a radar the panel names opens its page inside the panel", async ({ page }) => {
  await openRadar(page);
  await drawLine(page);
  await panel(page).getByRole("button", { name: "Treillières" }).click();
  const radar = page.getByRole("region", { name: "Treillières radar" });
  await expect(radar).toBeVisible();
  await expect(radar.getByText("Antenna")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Longer than its room on a phone: it scrolls to its last row, with the sheet where it was.
  const last = radar.getByRole("button", { name: /How the radar works/ });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await expect(radar.getByRole("button", { name: "Back" })).toBeInViewport();
  await radar.getByRole("button", { name: "Back" }).click();
  await expect(radar).toBeHidden();
  await expect(plot(page)).toBeVisible();
  // The way out closes all of it from a page too.
  await panel(page).getByRole("button", { name: "Treillières" }).click();
  await settled(radar);
  await closeButton(page).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(radar).toHaveCount(0);
});

test("the menu's entries are all within reach, held in the middle of the map", async ({ page }) => {
  await openRadar(page);
  const box = (await page.locator("#map").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.mouse.up();
  for (const entry of await page.getByRole("menuitem").all()) await entry.click({ trial: true, timeout: 20_000 });
});

test("a handle dragged asks for the section along the new line", async ({ page }) => {
  const asked = sectionRequests(page);
  await openRadar(page);
  await drawLine(page);
  await expect(plot(page)).toBeVisible();
  const before = asked.length;

  const from = await flatPixel(page, ...B);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 30, from.y - 40, { steps: 6 });
  await page.mouse.up();

  await expect.poll(() => asked.length).toBeGreaterThan(before);
  const moved = point(asked.at(-1)!.searchParams.get("to"));
  expect(moved[1]).toBeGreaterThan(B[1]);
  expect(moved[0]).toBeLessThan(B[0]);
  // A as it was: the drag took the handle, not the map.
  expect(point(asked.at(-1)!.searchParams.get("from"))[0]).toBeCloseTo(A[0], 1);
  await expect(panel(page)).toBeVisible();
});

test("a second point too far from the first is refused, and says why", async ({ page }) => {
  const asked = sectionRequests(page);
  await openRadar(page);
  await hold(page, A);
  await menuItem(page).click();
  await expect(placingHint(page)).toBeVisible();
  await page.waitForTimeout(DOUBLE_CLICK_MS);

  const far = await flatPixel(page, ...TOO_FAR);
  await page.mouse.click(far.x, far.y);
  const refused = page.getByRole("status").filter({ hasText: "Too far from A" });
  await expect(refused).toBeVisible();
  await expect(refused).toContainText("up to 400 km long");
  await expect(panel(page)).toBeHidden();

  // Still placing: the next tap within reach ends the line.
  await page.waitForTimeout(DOUBLE_CLICK_MS);
  const end = await flatPixel(page, ...B);
  await page.mouse.click(end.x, end.y);
  await expect(refused).toBeHidden();
  await expect(panel(page)).toBeVisible();
  await expect(plot(page)).toBeVisible();
  for (const url of asked) expect(point(url.searchParams.get("to"))[1]).toBeLessThan(51);
});

test("a handle pulled past the longest section stops there", async ({ page }) => {
  const asked = sectionRequests(page);
  await openRadar(page);
  await drawLine(page);
  await expect(plot(page)).toBeVisible();
  // The map has come to rest beside the panel: both places are measured on it.
  await page.waitForTimeout(400);
  const before = asked.length;

  const from = await flatPixel(page, ...B);
  const far = await flatPixel(page, ...TOO_FAR);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(far.x, far.y, { steps: 12 });
  await page.mouse.up();

  await expect.poll(() => asked.length).toBeGreaterThan(before);
  await expect(plot(page)).toBeVisible();
  // Pulled 450 km from A, and held at the longest a section goes, the way it was pulled.
  const ends = ["from", "to"].map((end) => point(asked.at(-1)!.searchParams.get(end)) as [number, number]);
  expect(distanceM(ends[0], ends[1])).toBeLessThanOrEqual(SECTION_MAX_M);
  expect(distanceM(ends[0], ends[1])).toBeGreaterThan(SECTION_MAX_M - 1000);
  expect(Math.abs(ends[1][0] - A[0])).toBeLessThan(0.1);
});

test("a past window older than a day offers no cross-section", async ({ page }) => {
  await serveArchive(page);
  const end = RECORDED_STEP - 48 * HOUR_S;
  await openRadar(page, `${RADAR_VIEW}&from=${linkTime(end - HOUR_S)}&to=${linkTime(end)}`);
  await hold(page, A);
  await expect(page.getByRole("menuitem", { name: /Forecast/ })).toBeVisible();
  await expect(menuItem(page)).toHaveCount(0);
});

const playSection = (page: Page) => panel(page).getByRole("button", { name: "Play the cross-section" });
const pauseSection = (page: Page) => panel(page).getByRole("button", { name: "Pause" });
const scrubber = (page: Page) => panel(page).getByRole("slider", { name: "Time of the cross-section" });
const askedAt = (url: URL) => Date.parse(url.searchParams.get("at")!) / 1000;

test("the panel plays its own two hours, and the map stays where it is", async ({ page }) => {
  const asked = sectionRequests(page);
  await openRadar(page);
  const step = await timeline(page).getAttribute("aria-valuenow");
  await drawLine(page);
  await expect(plot(page)).toBeVisible();
  const before = asked.length;
  await expect(scrubber(page)).toHaveValue("24");

  // Within reach on a phone too, where the sheet covers the map's player.
  await playSection(page).click();
  await expect(pauseSection(page)).toBeVisible();
  await expect.poll(() => new Set(asked.slice(before).map(askedAt)).size, { timeout: 20_000 }).toBe(24);
  const times = asked.slice(before).map(askedAt);
  const newest = askedAt(asked[before - 1]);
  expect(Math.min(...times)).toBe(newest - 2 * HOUR_S);
  expect(Math.max(...times), "no forecast step").toBeLessThan(newest);
  await expect.poll(async () => Number(await scrubber(page).inputValue()), { timeout: 20_000 }).toBeGreaterThan(3);

  await pauseSection(page).click();
  const at = await scrubber(page).inputValue();
  await page.waitForTimeout(1500);
  await expect(scrubber(page)).toHaveValue(at);
  // All of it is here: played again, nothing is asked for twice.
  const count = asked.length;
  await playSection(page).click();
  await page.waitForTimeout(1500);
  expect(asked.length).toBe(count);
  await closeButton(page).click();
  await expect(timeline(page)).toHaveAttribute("aria-valuenow", step!);
});

test("the panel's scrubber asks for its step, and the map's player leaves the section alone", async ({ page }) => {
  const asked = sectionRequests(page);
  await openRadar(page);
  await drawLine(page);
  await expect(plot(page)).toBeVisible();
  const newest = askedAt(asked.at(-1)!);
  await scrubber(page).focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => askedAt(asked.at(-1)!)).toBe(newest - 600);
  await expect(scrubber(page)).toHaveValue("22");

  // On a phone the sheet covers the map's player: there is nothing to move.
  if (test.info().project.name === "iphone") return;
  const count = asked.length;
  await timeline(page).focus();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(600);
  expect(asked.length).toBe(count);
  await expect(scrubber(page)).toHaveValue("22");
});

test("in a past window the panel has the window's steps, from where the sweeps are kept", async ({ page }) => {
  const asked = sectionRequests(page);
  await serveArchive(page);
  // Two hours, from 25 to 23 before the recording: the day the sweeps are kept starts inside it.
  const end = RECORDED_STEP - 23 * HOUR_S;
  await openRadar(page, `${RADAR_VIEW}&from=${linkTime(end - 2 * HOUR_S)}&to=${linkTime(end)}`);
  await drawLine(page);
  await expect(plot(page)).toBeVisible();
  await expect(panel(page)).toContainText("Radars: Plabennec");
  expect(askedAt(asked.at(-1)!)).toBe(end);
  await scrubber(page).focus();
  await page.keyboard.press("Home");
  await expect.poll(() => askedAt(asked.at(-1)!)).toBeLessThan(end - 50 * 60);
  for (const url of asked) expect(askedAt(url)).toBeGreaterThanOrEqual(RECORDED_STEP - 24 * HOUR_S);
  await expect(panel(page)).toContainText("Radars: Plabennec");
});

const syncSwitch = (page: Page) => panel(page).getByRole("switch", { name: "Sync playback with map" });
const mapStep = async (page: Page) => Number(await timeline(page).getAttribute("aria-valuenow"));
const mapPlay = (page: Page) => page.locator(".timeslider button.play");

test("beside the map, the two players can be tied together", async ({ page }) => {
  await openRadar(page);
  await drawLine(page);
  await expect(plot(page)).toBeVisible();
  // Over the map on a phone: nothing to see moving behind it.
  if (test.info().project.name === "iphone") {
    await expect(syncSwitch(page)).toHaveCount(0);
    return;
  }
  const newest = await mapStep(page);
  await syncSwitch(page).click();
  await expect(syncSwitch(page)).toBeChecked();

  // Scrubbed here, the map is there; scrubbed there, the section is.
  await scrubber(page).focus();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowLeft");
  await expect(scrubber(page)).toHaveValue("21");
  await expect.poll(() => mapStep(page)).not.toBe(newest);
  const back = await mapStep(page);
  await timeline(page).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(scrubber(page)).toHaveValue("20");
  await page.keyboard.press("ArrowRight");
  await expect(scrubber(page)).toHaveValue("21");
  expect(await mapStep(page)).toBe(back);

  // Played from here the map plays too, round the past and never past now.
  await playSection(page).click();
  await expect(pauseSection(page)).toBeVisible();
  await expect(mapPlay(page)).toHaveClass(/playing/);
  const seen = new Set<number>();
  const start = Date.now();
  while (Date.now() - start < 14_000) {
    seen.add(await mapStep(page));
    await page.waitForTimeout(100);
  }
  expect(seen.size).toBeGreaterThan(8);
  expect(Math.max(...seen)).toBeLessThanOrEqual(newest);

  // Stopped on the map, both stand still at one step.
  await mapPlay(page).click();
  await expect(playSection(page)).toBeVisible();
  await expect(mapPlay(page)).not.toHaveClass(/playing/);
  const stopped = [await scrubber(page).inputValue(), await mapStep(page)];
  await page.waitForTimeout(1500);
  expect([await scrubber(page).inputValue(), await mapStep(page)]).toEqual(stopped);
});

test("played from the map, it runs into the forecast as ever and the section waits at now", async ({ page }) => {
  test.skip(test.info().project.name === "iphone", "no sync over the map");
  await openRadar(page);
  await drawLine(page);
  await expect(plot(page)).toBeVisible();
  const newest = await mapStep(page);
  await syncSwitch(page).click();
  await mapPlay(page).click();
  await expect(pauseSection(page)).toBeVisible();
  await expect.poll(() => mapStep(page), { timeout: 15_000 }).toBeGreaterThan(newest);
  await expect(scrubber(page)).toHaveValue("24");
  // The panel's button stops the one that plays.
  await pauseSection(page).click();
  await expect(mapPlay(page)).not.toHaveClass(/playing/);
  // Untied, the map goes its own way again.
  await syncSwitch(page).click();
  await timeline(page).focus();
  for (let i = 0; i < 12; i += 1) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(400);
  await expect(scrubber(page)).toHaveValue("24");
});
