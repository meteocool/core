import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, test } from "./test";
import {
  aboutRadar, flatPixel, noGeocoder, onPhone, openRadar, playButton, radarMark, radarSheet, radarSheetOpener, settled, stationToggle,
  timeline,
} from "./app";
import type { Locator, Page } from "@playwright/test";
import { fixtureFile, readRecording, type RecordedResponse } from "./offline";

/** The player's product pill, which names an open radar and says when its sweep was scanned. */
const productPill = (page: Page) => page.getByRole("button", { name: /Choose the radar product$/ });

/**
 * Site mode: a radar's mark on the flat map opens that radar's own sweep,
 * with a tray to choose what and which tilt, over the composites dimmed.
 *
 * `/sweeps` is answered from staging's listing (fixtures/api/GET_sweeps.json),
 * Offenthal's six tilts and Borkum's among it. The sweeps themselves are
 * tiles, answered blank, so the tray says the sweep could not be loaded;
 * the tilts are the listing's.
 */
const CENTRAL_GERMANY = "/?layer=radar&latLonZ=50.20000,9.20000,7.20";

const recordedJson = (path: string) => (JSON.parse(
  readFileSync(fixtureFile("GET", new URL(`http://localhost${path}`)), "utf8"),
) as RecordedResponse).json as Record<string, any>;

/** The timeline's "Now": the five-minute step the recording's clock is in. */
const NOW_S = Math.floor(readRecording().recordedAt / 300_000) * 300;

/** A step's name on the timeline, as its readout says it: "Now", "-5m", "-1h", "-1h10m". */
function stepName(atS: number): string {
  const minutes = Math.round((NOW_S - atS) / 60);
  if (minutes === 0) return "Now";
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return `-${hours ? `${hours}h` : ""}${rest || !hours ? `${rest}m` : ""}`;
}

/** The live step, the newest observation's: "Now", or "-5m" while the composite is a step behind the clock. */
const LIVE_S = Math.max(...Object.entries(recordedJson("/v3/radar/timeseries").frames as Record<string, any>)
  .filter(([, frame]) => frame?.source === "observation").map(([at]) => Number(at)));
const LIVE = stepName(LIVE_S);
/** Borkum's oldest 0.5 degree scan in the listing: the first step it has a sweep for. */
const OLDEST = stepName(Math.min(...(recordedJson("/sweeps").sites as Record<string, any>[])
  .find((site) => site.site === "deasb")!.reflectivity[0].scans.map((scan: any) => Date.parse(scan.scanned_at) / 1000)));


/** The page pixel of a radar's mark, once the marks are drawn. */
const markOf = radarMark;

/** How strongly DWD's composite is drawn. */
const compositeOpacity = (page: Page) => page.evaluate(() => (window as any).radar?.layer?.getOpacity() ?? null);

/** Whether DWD's composite is drawn in grey: in an ink rather than its palette (layers/radarDrawing.ts). */
const compositeGrey = (page: Page) => page.evaluate(() => (window as any).radar?.layer?.getLook().ink !== null);

/** The quantities a phone's pill has segments for; the rest are in the sheet its last segment opens. */
const PHONE_SEGMENTS = ["Reflectivity", "Velocity"];

/** Every quantity by the name the pill gives it, and the whole name the sheet gives it. */
const SHEET_NAMES: Record<string, string> = {
  Reflectivity: "Reflectivity",
  Velocity: "Velocity",
  "Storm-relative": "Storm-relative velocity",
  CC: "Correlation coefficient (CC)",
  ZDR: "Differential reflectivity (ZDR)",
  Shear: "Azimuthal shear",
  Divergence: "Radial divergence",
};

/** The sheet of an open radar's tray. */
const sheetOf = async (page: Page, tray: Locator) => radarSheet(page, (await tray.getAttribute("aria-label"))!);

/**
 * Choose what an open radar shows, by the name its pill gives it: its
 * segment, or on a phone, where the pill has none for it, its row in the
 * sheet, which goes with the choice.
 */
async function choose(page: Page, tray: Locator, name: string): Promise<void> {
  if (!onPhone(page) || PHONE_SEGMENTS.includes(name)) {
    await tray.getByRole("radio", { name, exact: true }).click();
    return;
  }
  await radarSheetOpener(tray).click();
  const sheet = await sheetOf(page, tray);
  await sheet.getByRole("radio", { name: SHEET_NAMES[name], exact: true }).click();
  await expect(sheet).toBeHidden();
}

/** That a quantity is the one drawn: its segment checked, or on a phone the last segment naming it. */
async function expectChosen(page: Page, tray: Locator, name: string): Promise<void> {
  if (!onPhone(page) || PHONE_SEGMENTS.includes(name)) await expect(tray.getByRole("radio", { name, exact: true })).toBeChecked();
  else await expect(radarSheetOpener(tray)).toHaveAccessibleName(`${name}: more to show`);
}

/**
 * That the tray says something about its sweep, or (`said` false) does not:
 * a badge on a wide screen; on a phone, whose pill shows only what must be
 * known, a sentence under the chosen row of the sheet, which is opened to
 * read it and put away again.
 */
async function expectNote(page: Page, tray: Locator, badge: string, sentence: string | RegExp, said = true): Promise<void> {
  if (!onPhone(page)) {
    const shown = tray.getByText(badge, { exact: true });
    await (said ? expect(shown).toBeVisible({ timeout: 15_000 }) : expect(shown).toBeHidden());
    return;
  }
  await radarSheetOpener(tray).click();
  const sheet = await sheetOf(page, tray);
  const written = sheet.getByRole("radio", { checked: true }).getByText(sentence);
  await (said ? expect(written).toBeVisible({ timeout: 15_000 }) : expect(written).toHaveCount(0));
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
}

/**
 * That the radar is still open. Its tray alone does not say so: closed, it
 * is still in view for the moment it takes to fly out. The page's root does,
 * which says a radar is open (`site-open`) only while one is.
 */
async function stillOpen(page: Page, tray: Locator): Promise<void> {
  await expect(page.locator("html")).toHaveClass(/\bsite-open\b/);
  await expect(tray).toBeVisible();
}

test("the radars' marks are on by default", async ({ page }) => {
  await noGeocoder(page);
  await openRadar(page, CENTRAL_GERMANY);
  await expect.poll(() => markOf(page, "deoft"), { timeout: 20_000 }).not.toBeNull();
});

test("the radars' marks stay off once turned off in Settings", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("layerSites", "false"));
  await noGeocoder(page);
  await openRadar(page, CENTRAL_GERMANY);
  await expect.poll(() => compositeOpacity(page), { timeout: 20_000 }).not.toBeNull();
  expect(await markOf(page, "deoft")).toBeNull();
});

test.describe("with the radars' marks on", () => {
  // On by default; every test below turns it on all the same, so none depends on it.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("layerSites", "true"));
  });

  test("a radar's mark opens its sweep and lists its tilts, and one that cannot be loaded leaves the composites whole", async ({ page }) => {
    await noGeocoder(page);
    await openRadar(page, CENTRAL_GERMANY);
    await expect.poll(() => markOf(page, "deoft"), { timeout: 20_000 }).not.toBeNull();
    await expect.poll(() => compositeOpacity(page), { timeout: 20_000 }).not.toBeNull();
    const before = (await compositeOpacity(page))!;

    const at = (await markOf(page, "deoft"))!;
    await page.mouse.click(at.x, at.y);

    const tray = page.getByRole("group", { name: "Offenthal radar" });
    await settled(tray);
    // One pill, over the player rather than in it: the player keeps its
    // height and its play button.
    expect((await tray.boundingBox())!.height).toBeLessThanOrEqual(40);
    const player = page.locator(".timeslider");
    const trayBox = (await tray.boundingBox())!;
    expect(trayBox.y + trayBox.height).toBeLessThanOrEqual((await player.boundingBox())!.y);
    expect(await player.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
    const [play, box] = [(await playButton(page).boundingBox())!, (await player.boundingBox())!];
    expect(play.y + play.height).toBeLessThanOrEqual(box.y + box.height);
    const tilts = tray.getByRole("combobox", { name: "Tilt" });
    await expect(tilts.locator("option")).toHaveCount(6);
    await expect(tilts.locator("option").first()).toHaveText(/^0\.5° · /);
    // Nothing drawn over them, so nothing to dim them for. The pill says so:
    // a badge, or on a phone the disc for what must be known.
    await expect(onPhone(page)
      ? tray.getByRole("button", { name: "Couldn't load this sweep", exact: true })
      : tray.getByText("Couldn't load this sweep", { exact: true })).toBeVisible();
    expect(await compositeOpacity(page)).toBeCloseTo(before, 5);

    // Velocity is offered, the site having published it.
    await tray.getByRole("radio", { name: "Velocity", exact: true }).click();
    await expect(tray.getByRole("radio", { name: "Velocity", exact: true })).toBeChecked();
    await expect(tray.getByRole("combobox", { name: "Tilt" }).locator("option")).toHaveCount(6);

    await tray.getByRole("button", { name: "Close the radar" }).click();
    await expect(tray).toBeHidden();
    await expect.poll(() => compositeOpacity(page)).toBeCloseTo(before, 5);
  });

  test("a radar the listing does not name is greyed, and opens its page saying it can't be opened", async ({ page }) => {
    await noGeocoder(page);
    // Dublin's radar, which the listing never names; on a desktop to the
    // left of the panel its page opens in, so its mark can be clicked again.
    const desktop = test.info().project.name === "desktop";
    await openRadar(page, `/?layer=radar&latLonZ=53.10000,${desktop ? "-3.00000" : "-6.20000"},7.20`);
    await expect.poll(() => markOf(page, "iedub"), { timeout: 20_000 }).not.toBeNull();
    const looks = await page.evaluate(() => Object.fromEntries((window as any).lm.getCurrentMap().getAllLayers()
      .flatMap((layer: any) => layer.getSource?.()?.getFeatures?.() ?? [])
      .filter((feature: any) => feature.get("radarSite"))
      .map((feature: any) => [feature.get("radarSite"), feature.get("unavailable") === true])));
    expect(looks.iedub).toBe(true);
    // A radar the listing names is drawn as ever.
    expect(looks.deoft).toBe(false);

    const at = (await markOf(page, "iedub"))!;
    await page.mouse.click(at.x, at.y);
    const info = page.getByRole("dialog", { name: "Dublin radar" });
    await expect(info).toBeVisible();
    await expect(info.getByText("This radar can't be opened", { exact: true })).toBeVisible();
    await expect(info.getByText(/doesn't offer this radar's own scans/)).toBeVisible();
    // Nothing opened in site mode: no tray, the composites as they were.
    await expect(page.getByRole("group", { name: "Dublin radar" })).toHaveCount(0);
    await info.getByRole("button", { name: "Close", exact: true }).click();
    await expect(info).toBeHidden();

    // Its mark clicked again closes the page: on a desktop the mark is
    // beside the panel; a phone's sheet covers it.
    if (desktop) {
      await page.mouse.click(at.x, at.y);
      await expect(info).toBeVisible();
      await page.mouse.click(at.x, at.y);
      await expect(info).toBeHidden();
    }
  });

  test("the open radar's mark clicked again closes it, as its tray's close does", async ({ page }) => {
    await noGeocoder(page);
    await openRadar(page, CENTRAL_GERMANY);
    const tray = await openOffenthal(page);
    const at = (await markOf(page, "deoft"))!;
    await page.mouse.click(at.x, at.y);
    await expect(tray).toBeHidden();
    await expect.poll(() => page.evaluate(() => new URL(location.href).searchParams.get("radar"))).toBeNull();
    // And again, open.
    await page.mouse.click(at.x, at.y);
    await settled(tray);
  });

  test("a listed radar's page does not say it can't be opened", async ({ page }) => {
    await noGeocoder(page);
    await openRadar(page, CENTRAL_GERMANY);
    const tray = await openOffenthal(page);
    await aboutRadar(page, tray);
    const info = page.getByRole("dialog", { name: "Offenthal radar" });
    await expect(info.getByRole("heading", { name: "Sources" })).toBeVisible();
    await expect(info.getByText("This radar can't be opened")).toHaveCount(0);
  });

  /** Open Offenthal's radar from its mark, and wait for its tray. */
  async function openOffenthal(page: Page) {
    await expect.poll(() => markOf(page, "deoft"), { timeout: 20_000 }).not.toBeNull();
    const at = (await markOf(page, "deoft"))!;
    await page.mouse.click(at.x, at.y);
    const tray = page.getByRole("group", { name: "Offenthal radar" });
    await settled(tray);
    return tray;
  }

  test("with no storm selected, SRV takes a motion set by hand on the dial, says so, and keeps it", async ({ page }) => {
    // The map is loaded twice, and on a phone the sheet is gone through four times.
    test.slow();
    await noGeocoder(page);
    await openRadar(page, CENTRAL_GERMANY);
    let tray = await openOffenthal(page);
    await choose(page, tray, "Storm-relative");

    // Nothing set yet: standing still, so nothing is taken out, and the badge says so.
    let motion = tray.getByRole("button", { name: /^Motion: / });
    await expect(motion).toHaveText("Motion: manual · 0 km/h NE");
    await expectNote(page, tray, "No motion set", "Select a storm, or set its motion by hand");
    // A pill more over it, and still nothing in the player.
    await settled(tray);
    expect((await tray.boundingBox())!.height).toBeLessThanOrEqual(86);
    const player = page.locator(".timeslider");
    const trayBox = (await tray.boundingBox())!;
    expect(trayBox.y + trayBox.height).toBeLessThanOrEqual((await player.boundingBox())!.y);
    expect(await player.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(true);
    const [play, box] = [(await playButton(page).boundingBox())!, (await player.boundingBox())!];
    expect(play.y + play.height).toBeLessThanOrEqual(box.y + box.height);

    // The row opens the dial. A thumb on its south-west points the arrow
    // there; dragged round past the dial's edge to the east, it follows.
    await motion.click();
    const controls = page.getByRole("dialog", { name: "Storm motion" });
    const dial = controls.getByRole("slider", { name: "Heading" });
    await expect(dial).toBeVisible();
    const face = (await dial.boundingBox())!;
    const centre = { x: face.x + face.width / 2, y: face.y + face.height / 2 };
    await page.mouse.move(centre.x - 30, centre.y + 30);
    await page.mouse.down();
    await expect(dial).toHaveAttribute("aria-valuenow", "225");
    await page.mouse.move(centre.x + 120, centre.y, { steps: 6 });
    await page.mouse.up();
    await expect(dial).toHaveAttribute("aria-valuenow", "90");

    // Three clicks back with the keys, and six steps of speed.
    await dial.press("ArrowLeft");
    await dial.press("ArrowLeft");
    await dial.press("ArrowLeft");
    const faster = controls.getByRole("button", { name: "Faster" });
    for (let i = 0; i < 6; i++) await faster.click();
    await expect(controls.getByRole("spinbutton", { name: "Speed in km/h" })).toHaveValue("30");
    await expect(dial).toHaveAttribute("aria-valuenow", "75");

    // The tray says whose motion it is and what, with the dial put away.
    // Escape puts the dial away and leaves the radar open.
    await dial.press("Escape");
    await expect(controls).toBeHidden();
    await expect(tray).toBeVisible();
    await expect(motion).toHaveText("Motion: manual · 30 km/h ENE");
    await expectNote(page, tray, "No motion set", "Select a storm, or set its motion by hand", false);

    // Kept in the settings, and there again after a reload.
    await expect.poll(() => page.evaluate(() => localStorage.getItem("srvMotion"))).toBe("75,30");
    await openRadar(page, CENTRAL_GERMANY);
    tray = await openOffenthal(page);
    await choose(page, tray, "Storm-relative");
    motion = tray.getByRole("button", { name: /^Motion: / });
    await expect(motion).toHaveText("Motion: manual · 30 km/h ENE");
  });

  /**
   * The same with real sweeps behind the listing: Borkum's (deasb) 0.5 degree tilt of
   * 2026-10-09 18:20, from staging's archive
   * (fixtures/sweeps). Whatever the listing names, these two objects answer.
   */
  const EMDEN = "/?layer=radar&latLonZ=53.70000,6.90000,8.20";

  test("a real sweep is drawn, says when it was scanned and that it was dealiased, and the hold reads it", async ({ page }) => {
    await noGeocoder(page);
    await page.route("**/meteoradar/sweeps/**", (route) => {
      const quantity = route.request().url().endsWith("VRADH.mcsw") ? "VRADH" : "DBZH";
      // Unwrapped here: a fulfilled route skips the browser's own gunzip,
      // which is what `Content-Encoding: gzip` buys from the bucket.
      const body = gunzipSync(readFileSync(`tests/ui/fixtures/sweeps/${quantity}.mcsw`));
      return route.fulfill({ status: 200, contentType: "application/octet-stream", body });
    });
    await openRadar(page, EMDEN);
    await expect.poll(() => markOf(page, "deasb"), { timeout: 20_000 }).not.toBeNull();
    const at = (await markOf(page, "deasb"))!;
    await page.mouse.click(at.x, at.y);

    const tray = page.getByRole("group", { name: "Borkum radar" });
    await settled(tray);
    // The radar's name and its sweep's age on the product pill, the scan time to the second in its title.
    await expect(productPill(page)).toContainText("Borkum");
    await expect(productPill(page)).toHaveAttribute("title", /^Scanned \d\d?:\d\d:\d\d/, { timeout: 15_000 });
    const drawn = () => page.evaluate(() => {
      const map = (window as any).lm.getCurrentMap();
      const layer = map.getAllLayers().find((candidate: any) => candidate.getZIndex() === 85);
      return layer?.getVisible() ?? false;
    });
    await expect.poll(drawn).toBe(true);

    await tray.getByRole("radio", { name: "Velocity", exact: true }).click();
    await expectNote(page, tray, "Dealiased", /^Dealiased/);
    // The legend's labels each have room of their own, on a phone too.
    const labels = await page.locator(".timeslider .scale-tick")
      .evaluateAll((ticks) => ticks.map((tick) => tick.getBoundingClientRect()).map(({ left, right }) => ({ left, right })));
    expect(labels.length).toBeGreaterThan(2);
    labels.slice(1).forEach((label, i) => expect(label.left).toBeGreaterThan(labels[i].right));

    // Hold 20 km north-east of the radar, inside the sweep: the menu reads the bin.
    const box = await page.locator("#map").boundingBox();
    const target = await page.evaluate(() => {
      const map = (window as any).lm.getCurrentMap();
      const x = (6.95 * Math.PI * 6378137) / 180;
      const y = Math.log(Math.tan(Math.PI / 4 + (53.72 * Math.PI) / 360)) * 6378137;
      const [px, py] = map.getPixelFromCoordinate([x, y]);
      const rect = map.getViewport().getBoundingClientRect();
      return { x: rect.left + px, y: rect.top + py };
    });
    expect(box).not.toBeNull();
    await page.mouse.move(target.x, target.y);
    await page.mouse.down();
    await page.waitForTimeout(900);
    await page.mouse.up();
    await expect(page.locator(".site-reading .where")).toHaveText(/° · \d+\.\d km · beam \d+\.\d km$/, { timeout: 10_000 });
  });

  test("a radar whose own listing cannot be had draws its mark's sweep, says so of the steps it cannot, and is asked for again", async ({ page }) => {
    await noGeocoder(page);
    await page.route("**/meteoradar/sweeps/**", (route) => route.fulfill({
      status: 200, contentType: "application/octet-stream", body: sweepScannedAs(new URL(route.request().url()).pathname),
    }));
    let offline = true;
    let held: Promise<void> | null = null;
    const views: boolean[] = [];
    await page.route(/\/sweeps\?/, async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.has("site")) await held;
      if (query.has("bbox")) views.push(query.get("brief") === "true");
      return query.has("site") && offline ? route.abort("connectionreset") : route.fallback();
    });
    await openRadar(page, EMDEN);
    await expect.poll(() => markOf(page, "deasb"), { timeout: 20_000 }).not.toBeNull();
    expect(views).not.toEqual([]);
    expect(views, "the marks ask for no more than they need").not.toContain(false);
    const at = (await markOf(page, "deasb"))!;
    await page.mouse.click(at.x, at.y);
    const tray = page.getByRole("group", { name: "Borkum radar" });
    await settled(tray);
    await expect(productPill(page)).toHaveAttribute("title", /^Scanned /, { timeout: 15_000 });

    // A step back is not said to have no sweep, nor hatched: only not to be had.
    await expect(page.locator(".timeslider rect.no-sweep")).toHaveCount(0);
    await expect.poll(() => compositeGrey(page), "the live sweep is on the map").toBe(true);
    let answer = () => {};
    held = new Promise((resolve) => { answer = resolve; });
    await timeline(page).focus();
    await page.keyboard.press("ArrowLeft");
    // Nor does the live sweep stay under it while the listing is asked for again.
    await expect.poll(() => compositeGrey(page), "no sweep is on the map").toBe(false);
    await expect(productPill(page)).not.toHaveAttribute("title", /^Scanned /);
    answer();
    const failed = onPhone(page)
      ? tray.getByRole("button", { name: "Couldn't load this sweep", exact: true })
      : tray.getByText("Couldn't load this sweep", { exact: true });
    await expect(failed).toBeVisible();

    // The connection back, the next step asks again.
    offline = false;
    await page.keyboard.press("ArrowLeft");
    await expect(failed).toBeHidden();
    await expect(tray.getByRole("combobox", { name: "Tilt" }).locator("option")).toHaveCount(6);
    await expect(productPill(page)).toHaveAttribute("title", /^Scanned /);
  });

  /**
   * The quantities a dual-polarisation radar adds, each from its own real
   * object of Borkum's lowest tilt (fixtures/sweeps), whatever the listing
   * names. The listing's `rhohv`, `zdr`, `shear` and `divergence` are written
   * by hand (fixtures/api/GET_sweeps.json).
   */
  test("the coefficient and ZDR show the lowest tilt alone and give the open tilt back, and shear keeps it", async ({ page }) => {
    await noGeocoder(page);
    await page.route("**/meteoradar/sweeps/**", (route) => {
      const quantity = /\/([A-Z]+)\.mcsw$/.exec(new URL(route.request().url()).pathname)![1];
      const body = gunzipSync(readFileSync(`tests/ui/fixtures/sweeps/${quantity}.mcsw`));
      return route.fulfill({ status: 200, contentType: "application/octet-stream", body });
    });
    await openRadar(page, EMDEN);
    await expect.poll(() => markOf(page, "deasb"), { timeout: 20_000 }).not.toBeNull();
    const at = (await markOf(page, "deasb"))!;
    await page.mouse.click(at.x, at.y);
    const tray = page.getByRole("group", { name: "Borkum radar" });
    await settled(tray);
    // Every one offered: in the pill, or on a phone the two it has segments
    // for there and every one in the sheet.
    if (onPhone(page)) {
      for (const name of PHONE_SEGMENTS) await expect(tray.getByRole("radio", { name, exact: true })).toHaveCount(1);
      await radarSheetOpener(tray).click();
      const sheet = await sheetOf(page, tray);
      for (const name of Object.values(SHEET_NAMES)) await expect(sheet.getByRole("radio", { name, exact: true })).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
    } else {
      for (const name of Object.keys(SHEET_NAMES)) await expect(tray.getByRole("radio", { name, exact: true })).toHaveCount(1);
    }

    // The reader is on the third tilt.
    const tilt = tray.getByRole("combobox", { name: "Tilt" });
    await tilt.selectOption({ index: 2 });
    await expect(tilt).toHaveValue("2.499");

    // CC takes them to the lowest, said rather than offered, and says it is unfiltered.
    await choose(page, tray, "CC");
    await expectChosen(page, tray, "CC");
    await expect(tilt).toHaveCount(0);
    await expect(tray.getByText(/^0\.5°/)).toBeVisible();
    await expectNote(page, tray, "Unfiltered", "Unfiltered correlation coefficient");
    await expect(page.locator(".timeslider .scale-tick").filter({ hasText: /^0\.95$|^0\.9$/ }).first()).toBeAttached();
    await expect.poll(() => new URL(page.url()).searchParams.get("sweep")).toBe("rhohv");

    // The hold reads the coefficient, or says it was too weak to read.
    const target = await page.evaluate(() => {
      const map = (window as any).lm.getCurrentMap();
      const x = (6.95 * Math.PI * 6378137) / 180;
      const y = Math.log(Math.tan(Math.PI / 4 + (53.72 * Math.PI) / 360)) * 6378137;
      const [px, py] = map.getPixelFromCoordinate([x, y]);
      const rect = map.getViewport().getBoundingClientRect();
      return { x: rect.left + px, y: rect.top + py };
    });
    await page.mouse.move(target.x, target.y);
    await page.mouse.down();
    await page.waitForTimeout(900);
    await page.mouse.up();
    await expect(page.locator(".site-reading .value")).toHaveText(/^(CC \d\.\d\d|Too weak to read)$/, { timeout: 10_000 });
    await page.keyboard.press("Escape");

    // ZDR is the same tilt, and leaving it gives the third back.
    await choose(page, tray, "ZDR");
    await expect(tilt).toHaveCount(0);
    await choose(page, tray, "Velocity");
    await expect(tilt).toHaveValue("2.499");

    // Shear keeps the tilt, and its legend is its own.
    await choose(page, tray, "Shear");
    await expectChosen(page, tray, "Shear");
    await expect(tilt).toHaveValue("2.499");
    await expect(page.locator(".timeslider .scale-tick").filter({ hasText: /^\+3$|^\+5$/ }).first()).toBeAttached();
  });

  /* Borkum's sweep reaches 180 km. Out at sea 230 km north of it there is
     no other radar's mark and no storm to hit. */
  const BORKUM = "/?layer=radar&latLonZ=53.56413,6.74832,6.20";

  test("the timeline stays with a radar open, and Escape or a click past its reach closes it", async ({ page }) => {
    await noGeocoder(page);
    await page.route("**/meteoradar/sweeps/**", (route) => {
      const body = gunzipSync(readFileSync("tests/ui/fixtures/sweeps/DBZH.mcsw"));
      return route.fulfill({ status: 200, contentType: "application/octet-stream", body });
    });
    await openRadar(page, BORKUM);
    await expect.poll(() => markOf(page, "deasb"), { timeout: 20_000 }).not.toBeNull();
    const open = async () => {
      const at = (await markOf(page, "deasb"))!;
      await page.mouse.click(at.x, at.y);
      const tray = page.getByRole("group", { name: "Borkum radar" });
      await settled(tray);
      // The radar's name and its sweep's age on the product pill, the scan time to the second in its title.
    await expect(productPill(page)).toContainText("Borkum");
    await expect(productPill(page)).toHaveAttribute("title", /^Scanned \d\d?:\d\d:\d\d/, { timeout: 15_000 });
      return tray;
    };

    // Its sweeps are scrubbed and played as the frames are.
    const tray = await open();
    await expect(timeline(page)).toBeVisible();
    await expect(page.locator("button.controlButton.play")).toBeVisible();

    // Inside its reach, 100 km east: still open.
    const inside = await flatPixel(page, 8.25, 53.56413);
    await page.mouse.click(inside.x, inside.y);
    await page.waitForTimeout(400);
    await expect(tray).toBeVisible();

    const outside = await flatPixel(page, 6.74832, 55.63);
    await page.mouse.click(outside.x, outside.y);
    await expect(tray).toBeHidden();
    await expect(timeline(page)).toBeVisible();

    await open();
    await page.keyboard.press("Escape");
    await expect(tray).toBeHidden();
    await expect(timeline(page)).toBeVisible();

    // An Escape aimed at the window, as iOS's web view sends some keys, closes
    // it too, and throws nothing.
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await open();
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    await expect(tray).toBeHidden();
    expect(errors).toEqual([]);

    // Opened again and again, it is drawn every time. Closing lets go of the
    // sweep's WebGL context, and the browser's word that it was lost, landing
    // after the next radar had built its own, left every other one blank.
    const draws = () => page.evaluate(() => (window as any).lm.getCurrentMap().getAllLayers()
      .find((layer: any) => layer.getZIndex() === 85 && layer.sweeps)?.sweeps.stats.draws ?? 0);
    for (let i = 0; i < 3; i += 1) {
      const before = await draws();
      await open();
      await expect.poll(draws).toBeGreaterThan(before);
      await page.keyboard.press("Escape");
      await expect(tray).toBeHidden();
      await page.waitForTimeout(300);
    }
  });

  test.describe("to a reader outside Germany", () => {
    test.use({ geolocation: { latitude: 48.21, longitude: 16.37 }, permissions: ["geolocation"] });

    test("Escape puts the stations' note away before the radar", async ({ page }) => {
      await noGeocoder(page);
      await openRadar(page, CENTRAL_GERMANY);
      await expect.poll(() => markOf(page, "deoft"), { timeout: 20_000 }).not.toBeNull();
      const at = (await markOf(page, "deoft"))!;
      await page.mouse.click(at.x, at.y);
      const tray = page.getByRole("group", { name: "Offenthal radar" });
      await settled(tray);

      // Greyed, as the stations are to this reader; pressed, it says why.
      await expect(stationToggle(page)).toHaveAttribute("aria-disabled", "true");
      await stationToggle(page).click({ force: true });
      const note = page.getByRole("alert").filter({ hasText: "only cover Germany" });
      await expect(note).toBeVisible();

      await page.keyboard.press("Escape");
      await expect(note).toHaveCount(0);
      await stillOpen(page, tray);
      await page.keyboard.press("Escape");
      await expect(tray).toBeHidden();
    });
  });

  test("a link opens a radar and its time; one the radar has moved past opens on its newest", async ({ page }) => {
    await noGeocoder(page);
    await page.route("**/meteoradar/sweeps/**", (route) => route.fulfill({
      status: 200, contentType: "application/octet-stream", body: gunzipSync(readFileSync("tests/ui/fixtures/sweeps/DBZH.mcsw")),
    }));
    // No view in the link: the map goes to the radar.
    await openRadar(page, "/?layer=radar&radar=deasb&tilt=0.5");
    const tray = page.getByRole("group", { name: "Borkum radar" });
    await settled(tray);
    await expect(timeline(page)).toHaveAttribute("aria-valuetext", LIVE);
    // What is open is written back, and a tilt turned with it.
    await expect.poll(() => new URL(page.url()).searchParams.get("radar")).toBe("deasb");
    // The view a moment later than the radar: not before the map has come to rest there.
    await expect.poll(() => new URL(page.url()).searchParams.get("latLonZ") ?? "").toMatch(/^53\.5\d+,6\.7\d+,/);
    await tray.getByRole("radio", { name: "Velocity", exact: true }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get("sweep")).toBe("velocity");

    // A step before the radar's hour, from a link sent a while ago: its newest instead.
    const early = new URL(page.url());
    await timeline(page).focus();
    for (let i = 0; i < 13; i += 1) await page.keyboard.press("ArrowLeft");
    await expect(timeline(page)).toHaveAttribute("aria-valuetext", OLDEST);
    await expect.poll(() => new URL(page.url()).searchParams.get("t")).not.toBeNull();
    const t = new URL(page.url()).searchParams.get("t")!;
    const before = new Date(Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8), +t.slice(9, 11), +t.slice(11, 13)) - 30 * 60_000);
    early.searchParams.set("t", `${before.toISOString().slice(0, 16).replace(/[-:]/g, "")}Z`);
    await openRadar(page, `${early.pathname}${early.search}`);
    await settled(page.getByRole("group", { name: "Borkum radar" }));
    await expect(timeline(page)).toHaveAttribute("aria-valuetext", LIVE);
  });

  /**
   * Borkum's real sweep as the scan a path names: its header's scan time set to
   * the path's, so each step's sweep says it is its own.
   */
  function sweepScannedAs(path: string): Buffer {
    const quantity = path.endsWith("VRADH.mcsw") ? "VRADH" : "DBZH";
    const object = gunzipSync(readFileSync(`tests/ui/fixtures/sweeps/${quantity}.mcsw`));
    const length = object.readUInt32LE(8);
    const header = JSON.parse(object.subarray(12, 12 + length).toString("utf8"));
    const [, d, t] = /\/(\d{8})T(\d{6})\//.exec(path)!;
    header.scanned_at = header.started_at =
      `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4)}Z`;
    const json = Buffer.from(JSON.stringify(header), "utf8");
    const head = Buffer.from(object.subarray(0, 12));
    head.writeUInt32LE(json.length, 8);
    return Buffer.concat([head, json, object.subarray(12 + length)]);
  }

  test("a velocity scanned every quarter of an hour has a sweep on every step from its first, none skipped or hatched", async ({ page }) => {
    await noGeocoder(page);
    // Borkum's velocity as Hungary's radars scan theirs: one in three of the
    // listing's scans, each a minute off the timeline's steps, so the step
    // before the next scan is fourteen minutes past the last.
    const listing = recordedJson("/sweeps");
    const borkum = (listing.sites as Record<string, any>[]).find((site) => site.site === "deasb")!;
    const atS = (scan: { scanned_at: string }) => Date.parse(scan.scanned_at) / 1000;
    for (const tilt of borkum.velocity) {
      tilt.scans = tilt.scans.filter((scan: any) => atS(scan) % 900 === 300)
        .map((scan: any) => ({ ...scan, scanned_at: new Date((atS(scan) + 60) * 1000).toISOString() }));
    }
    await page.route(/\/sweeps(\?|$)/, (route) => route.fulfill({ json: listing }));
    await page.route("**/meteoradar/sweeps/**", (route) => route.fulfill({
      status: 200, contentType: "application/octet-stream", body: sweepScannedAs(new URL(route.request().url()).pathname),
    }));
    await openRadar(page, EMDEN);
    await expect.poll(() => markOf(page, "deasb"), { timeout: 20_000 }).not.toBeNull();
    const at = (await markOf(page, "deasb"))!;
    await page.mouse.click(at.x, at.y);
    const tray = page.getByRole("group", { name: "Borkum radar" });
    await settled(tray);
    await choose(page, tray, "Velocity");
    await expectChosen(page, tray, "Velocity");

    // Hatched before its first scan and in the forecast, and nowhere between.
    await expect(page.locator(".timeslider rect.no-sweep")).toHaveCount(2);
    // The keys pass over steps with no sweep: here they stop on every one.
    await timeline(page).focus();
    const first = Math.ceil(Math.min(...borkum.velocity[0].scans.map(atS)) / 300) * 300;
    for (let step = LIVE_S - 300; step >= first; step -= 300) {
      await page.keyboard.press("ArrowLeft");
      await expect(timeline(page)).toHaveAttribute("aria-valuetext", stepName(step));
    }
  });

  test("playing over the past, each step's sweep is drawn the first time round, only steps with one are played or scrubbed to, and the composites dim and grey only under one", async ({ page }) => {
    // Playback waits for its frames, which a busy machine draws slowly.
    test.setTimeout(90_000);
    await noGeocoder(page);
    // A second a sweep, more than a step of playback (450 ms): the next steps'
    // must already be on their way when their step comes.
    await page.route("**/meteoradar/sweeps/**", async (route) => {
      const body = sweepScannedAs(new URL(route.request().url()).pathname);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return route.fulfill({ status: 200, contentType: "application/octet-stream", body });
    });
    await openRadar(page, EMDEN);
    await expect.poll(() => compositeOpacity(page), { timeout: 20_000 }).not.toBeNull();
    const before = (await compositeOpacity(page))!;

    // Back to before the listing's hour, where it has no
    // sweep: opened there, the player moves on to its newest.
    await timeline(page).focus();
    for (let i = 0; i < 13; i += 1) await page.keyboard.press("ArrowLeft");
    await expect(timeline(page)).toHaveAttribute("aria-valuetext", stepName(LIVE_S - 13 * 300));
    expect(await compositeGrey(page)).toBe(false);
    await expect.poll(() => markOf(page, "deasb"), { timeout: 20_000 }).not.toBeNull();
    const at = (await markOf(page, "deasb"))!;
    await page.mouse.click(at.x, at.y);
    const tray = page.getByRole("group", { name: "Borkum radar" });
    await settled(tray);
    await expect(timeline(page)).toHaveAttribute("aria-valuetext", LIVE);
    // The steps it has none for are hatched: before its hour, and the forecast after it.
    await expect(page.locator(".timeslider rect.no-sweep")).toHaveCount(2);

    // Play through the hour once and round again, the page noting every step
    // played and every scan time the tray shows: each is a sweep drawn.
    await tray.evaluate((element) => {
      const slider = document.querySelector("[role=slider][aria-label='Radar timeline']")!;
      const seen = { steps: [] as string[], played: [] as string[], scans: [] as string[], none: [] as string[] };
      (window as any).seen = seen;
      const pill = document.querySelector("button[aria-haspopup=dialog][aria-label$='Choose the radar product']")!;
      // Said in a badge, or on a phone by the disc's label.
      const none = () => element.textContent?.includes("No sweep at this time") || element.querySelector("[aria-label='No sweep at this time']");
      const note = () => {
        const step = slider.getAttribute("aria-valuetext");
        const time = pill.getAttribute("title")?.match(/^Scanned (.+)$/)?.[1];
        if (step && seen.played[seen.played.length - 1] !== step) seen.played.push(step);
        if (step && !seen.steps.includes(step)) seen.steps.push(step);
        if (time && !seen.scans.includes(time)) seen.scans.push(time);
        if (step && none()) seen.none.push(step);
      };
      new MutationObserver(note).observe(element, {
        subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["aria-label"],
      });
      new MutationObserver(note).observe(slider, { attributes: true, attributeFilter: ["aria-valuetext"] });
      new MutationObserver(note).observe(pill, { attributes: true, attributeFilter: ["title"] });
    });
    await playButton(page).click();
    // Round again: a step played a second time.
    await expect.poll(() => page.evaluate(() => (window as any).seen.played.length > (window as any).seen.steps.length), { timeout: 60_000 }).toBe(true);
    const shown: string[] = await page.evaluate(() => (window as any).seen.scans);
    // Twelve scans in the hour; the first has no step ahead of it to be
    // fetched from.
    expect(shown.length, shown.join(", ")).toBeGreaterThanOrEqual(8);
    await expect.poll(() => compositeOpacity(page)).toBeCloseTo(before * 0.6, 5);
    expect(await compositeGrey(page)).toBe(true);

    // Only the steps it has a sweep for: from its first, an hour back, to the
    // newest observation, and round to the first again, never on past it
    // into the forecast.
    const played: string[] = await page.evaluate(() => (window as any).seen.played);
    // Played from its newest, round to its first. The tray may note the
    // step it opened on first, as its sweep comes in.
    expect(played.filter((step, i) => i > 0 || step !== LIVE)[0], played.join(", ")).toBe(OLDEST);
    expect(played.slice(played.indexOf(LIVE) + 1)[0], played.join(", ")).toBe(OLDEST);
    const pastLive = (step: string) => step.startsWith("+") || (LIVE !== "Now" && step === "Now");
    expect(played.filter(pastLive), played.join(", ")).toEqual([]);
    expect(await page.evaluate(() => (window as any).seen.none)).toEqual([]);

    // Scrubbed by hand, the needle keeps to the same steps.
    await playButton(page).click();
    await timeline(page).focus();
    await page.keyboard.press("End");
    await expect(timeline(page)).toHaveAttribute("aria-valuetext", LIVE);
    await page.keyboard.press("ArrowRight");
    await expect(timeline(page)).toHaveAttribute("aria-valuetext", LIVE);
    for (let i = 0; i < 3; i += 1) await page.keyboard.press("Shift+ArrowLeft");
    await expect(timeline(page)).toHaveAttribute("aria-valuetext", OLDEST);
    // A tap on the forecast rests on its last sweep.
    const strip = (await timeline(page).boundingBox())!;
    await page.mouse.click(strip.x + strip.width * 0.9, strip.y + strip.height / 2);
    await expect(timeline(page)).toHaveAttribute("aria-valuetext", LIVE);

    // Closed, the composites come back whole.
    await tray.getByRole("button", { name: "Close the radar" }).click();
    await expect(tray).toBeHidden();
    await expect.poll(() => compositeOpacity(page)).toBeCloseTo(before, 5);
    expect(await compositeGrey(page)).toBe(false);
  });

  /*
   * A phone's pill is one row that never scrolls: segments for reflectivity
   * and velocity, a last one that opens a sheet of everything the radar
   * shows, the tilt, a disc for a note that must be known, and the way out.
   */
  test.describe("on a phone", () => {
    test.beforeEach(async ({ page }) => {
      test.skip(!onPhone(page), "A phone's pill and its sheet");
    });

    test("the pill is one row from 320 to 430 wide, its names whole or short and never cut, and its way out in reach", async ({ page }) => {
      await noGeocoder(page);
      await openRadar(page, CENTRAL_GERMANY);
      const tray = await openOffenthal(page);
      // Its sweep could not be loaded (the tiles are blank): a note's disc is on the pill too.
      await expect(tray.getByRole("button", { name: "Couldn't load this sweep", exact: true })).toBeVisible();
      const height = page.viewportSize()!.height;
      for (const width of [320, 360, 375, 390, 430]) {
        await page.setViewportSize({ width, height });
        await settled(tray);
        const out = (await tray.getByRole("button", { name: "Close the radar" }).boundingBox())!;
        expect(out.x + out.width, `the way out at ${width}px`).toBeLessThanOrEqual(width);
        expect((await tray.boundingBox())!.height, `one row at ${width}px`).toBeLessThanOrEqual(40);
        const cut = await tray.evaluate((element) => [...element.querySelectorAll<HTMLElement>("[role='radio'], [aria-haspopup='dialog'] > span")]
          .filter((node) => !node.closest("[aria-hidden='true']") && node.scrollWidth > node.clientWidth + 1)
          .map((node) => node.textContent));
        expect(cut, `names cut at ${width}px`).toEqual([]);
      }
      // The narrowest says the names short, and each is called by its short
      // name and its whole one.
      await page.setViewportSize({ width: 320, height });
      await expect(tray.getByRole("radio", { name: "Refl.: Reflectivity", exact: true })).toHaveText("Refl.");
      await expect(tray.getByRole("radio", { name: "Vel.: Velocity", exact: true })).toHaveText("Vel.");

      // A name too long for the room even said short, as a language of
      // longer words has them, is cut on the last segment alone: the two
      // before it stay whole, and the way out where it was.
      await radarSheetOpener(tray).locator("span").first().evaluate((label) => { label.firstChild!.nodeValue = "Storm-relative velocity"; });
      const cut = await tray.evaluate((element) => [...element.querySelectorAll<HTMLElement>("[role='radio'], [aria-haspopup='dialog'] > span")]
        .filter((node) => !node.closest("[aria-hidden='true']"))
        .map((node) => node.scrollWidth > node.clientWidth + 1));
      expect(cut).toEqual([false, false, true]);
      const reach = (await tray.getByRole("button", { name: "Close the radar" }).boundingBox())!;
      expect(reach.x + reach.width).toBeLessThanOrEqual(320);

      // A pill wider than its controls, as storm-relative's row over them
      // makes it in a language of longer words, keeps the way out at its
      // right edge.
      const pill = tray.locator(".float");
      await pill.evaluate((element) => { element.style.minWidth = "100%"; });
      const [edge, out] = [(await pill.boundingBox())!, (await tray.getByRole("button", { name: "Close the radar" }).boundingBox())!];
      expect(edge.width).toBeGreaterThan(300);
      expect(edge.x + edge.width - (out.x + out.width)).toBeLessThanOrEqual(6);
    });

    test("turned on its side, with less room over the player than its header takes, the sheet still shows its rows, and they scroll", async ({ page }) => {
      await noGeocoder(page);
      await openRadar(page, CENTRAL_GERMANY);
      const tray = await openOffenthal(page);
      // The smallest phone on its side: a phone's layout still.
      await page.setViewportSize({ width: 568, height: 320 });
      await settled(tray);
      await radarSheetOpener(tray).click();
      const sheet = radarSheet(page, "Offenthal radar");
      await settled(sheet);
      const box = (await sheet.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(320);
      // The row drawn is in view whole, under a header that kept its place,
      // and the last one is a scroll away inside the sheet. Whole to within
      // a hairline: a scroller rests on whole pixels, and its rows do not.
      const whole = { ratio: 0.95 };
      await expect(sheet.getByRole("radio", { checked: true })).toBeInViewport(whole);
      await expect(sheet.getByRole("button", { name: "Close", exact: true })).toBeInViewport(whole);
      const rows = sheet.getByRole("radiogroup", { name: "What to show" });
      expect(await rows.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
      const last = sheet.getByRole("radio", { name: "Radial divergence", exact: true });
      await expect(last).not.toBeInViewport();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport(whole);
      await expect(sheet.getByRole("button", { name: "Close", exact: true })).toBeInViewport(whole);
      await last.click();
      await expect(sheet).toBeHidden();
      await expectChosen(page, tray, "Divergence");
    });

    test("its last segment opens a sheet of everything the radar shows, gone through with the keys, and a row chooses and puts it away", async ({ page }) => {
      await noGeocoder(page);
      await openRadar(page, CENTRAL_GERMANY);
      const tray = await openOffenthal(page);
      const opener = radarSheetOpener(tray);
      await expect(opener).toHaveAccessibleName("More to show");
      await expect(opener).toHaveAttribute("aria-expanded", "false");

      await opener.click();
      const sheet = radarSheet(page, "Offenthal radar");
      // In the pill's place, over the player and inside the screen, once it has risen there.
      await settled(sheet);
      const [box, player] = [(await sheet.boundingBox())!, (await page.locator(".timeslider").boundingBox())!];
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(box.y + box.height).toBeLessThanOrEqual(player.y);
      // Every quantity by its whole name, the one drawn checked and with the
      // focus, and what could not be loaded written out under it.
      for (const name of Object.values(SHEET_NAMES)) await expect(sheet.getByRole("radio", { name, exact: true })).toHaveCount(1);
      const reflectivity = sheet.getByRole("radio", { name: "Reflectivity", exact: true });
      await expect(reflectivity).toBeChecked();
      await expect(reflectivity).toBeFocused();
      await expect(reflectivity).toHaveAccessibleDescription(/Couldn't load this sweep/);
      await expect(sheet.getByRole("radio", { name: "Correlation coefficient (CC)", exact: true })).toHaveAccessibleDescription(/Lowest tilt only/);

      // The arrows go from row to row without choosing; Tab goes round the sheet and stays in it.
      const velocity = sheet.getByRole("radio", { name: "Velocity", exact: true });
      await page.keyboard.press("ArrowDown");
      await expect(velocity).toBeFocused();
      await expect(reflectivity).toBeChecked();
      await page.keyboard.press("Tab");
      await expect(sheet.getByRole("button", { name: "About this radar" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(sheet.getByRole("button", { name: "Close", exact: true })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(velocity).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(sheet.getByRole("button", { name: "Close", exact: true })).toBeFocused();
      // With the focus lost to the page, as when the row that had it is no
      // longer offered, Tab comes back into the sheet, to the row drawn.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("Tab");
      await expect(reflectivity).toBeFocused();

      // A row chooses: drawn, the sheet put away, and the last segment naming it with the focus back on it.
      await sheet.getByRole("radio", { name: "Storm-relative velocity", exact: true }).click();
      await expect(sheet).toBeHidden();
      await expect.poll(() => new URL(page.url()).searchParams.get("sweep")).toBe("srv");
      await expect(opener).toHaveAccessibleName("Storm-relative: more to show");
      await expect(opener).toHaveAttribute("aria-expanded", "false");
      await expect(opener).toBeFocused();

      // Enter chooses the row the arrows went to.
      await opener.click();
      await expect(sheet.getByRole("radio", { name: "Storm-relative velocity", exact: true })).toBeFocused();
      await page.keyboard.press("Home");
      await page.keyboard.press("Enter");
      await expect(sheet).toBeHidden();
      await expectChosen(page, tray, "Reflectivity");
      await expect(opener).toHaveAccessibleName("More to show");

      // The note's disc opens the sheet as well, and has the focus back after it.
      const disc = tray.getByRole("button", { name: "Couldn't load this sweep", exact: true });
      await disc.click();
      await expect(sheet).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(disc).toBeFocused();
    });

    test("Escape, its close disc or a tap around it put the sheet away and leave the radar open, and its header opens the radar's page", async ({ page }) => {
      await noGeocoder(page);
      await page.route("**/meteoradar/sweeps/**", (route) => route.fulfill({
        status: 200, contentType: "application/octet-stream", body: gunzipSync(readFileSync("tests/ui/fixtures/sweeps/DBZH.mcsw")),
      }));
      await openRadar(page, BORKUM);
      await expect.poll(() => markOf(page, "deasb"), { timeout: 20_000 }).not.toBeNull();
      const tray = page.getByRole("group", { name: "Borkum radar" });
      const open = async () => {
        const at = (await markOf(page, "deasb"))!;
        await page.mouse.click(at.x, at.y);
        await settled(tray);
      };
      const sheet = radarSheet(page, "Borkum radar");
      const opener = radarSheetOpener(tray);

      // Escape puts the sheet away first, with the focus back on what opened
      // it, and leaves the radar open; the next one closes the radar.
      await open();
      await opener.click();
      await expect(sheet).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await stillOpen(page, tray);
      await expect(opener).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(tray).toBeHidden();

      // A tap on the map past the radar's reach, in the gap between the sheet
      // and the player, puts the sheet away and does nothing more; the next
      // one there closes the radar, as it would have.
      await open();
      await opener.click();
      await settled(sheet);
      const [box, player] = [(await sheet.boundingBox())!, (await page.locator(".timeslider").boundingBox())!];
      expect(player.y - (box.y + box.height)).toBeGreaterThanOrEqual(4);
      const gap = { x: box.x + box.width / 2, y: (box.y + box.height + player.y) / 2 };
      await page.mouse.click(gap.x, gap.y);
      await expect(sheet).toBeHidden();
      // A tap the map got would close the radar only once the map had waited
      // out a second one, so there is nothing to wait for but that long.
      await page.waitForTimeout(400);
      await stillOpen(page, tray);
      await page.mouse.click(gap.x, gap.y);
      await expect(tray).toBeHidden();

      // Its close disc puts it away and leaves the radar open.
      await open();
      await opener.click();
      await sheet.getByRole("button", { name: "Close", exact: true }).click();
      await expect(sheet).toBeHidden();
      await stillOpen(page, tray);

      // "About this radar" in its header: the radar's page takes its place,
      // and Escape closes that before the radar.
      await opener.click();
      await sheet.getByRole("button", { name: "About this radar" }).click();
      await expect(sheet).toBeHidden();
      const how = page.getByRole("button", { name: /^How the radar works/ });
      await expect(how).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(how).toBeHidden();
      await stillOpen(page, tray);
    });

    // The sheet is in <body>, not in the tray: nothing of it may stay behind.
    test("a radar closed under its sheet by the browser's Back takes the sheet with it, and the next one opens without it", async ({ page }) => {
      await noGeocoder(page);
      await openRadar(page, CENTRAL_GERMANY);
      let tray = await openOffenthal(page);
      // Opening it was a step in the browser's history, once the link says so.
      await expect.poll(() => new URL(page.url()).searchParams.get("radar")).toBe("deoft");
      await radarSheetOpener(tray).click();
      const sheet = radarSheet(page, "Offenthal radar");
      await expect(sheet).toBeVisible();

      await page.goBack();
      await expect(tray).toBeHidden();
      await expect(sheet).toBeHidden();

      tray = await openOffenthal(page);
      await expect(radarSheetOpener(tray)).toBeVisible();
      await expect(sheet).toBeHidden();
    });
  });
});
