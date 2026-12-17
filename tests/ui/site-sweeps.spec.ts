import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, test } from "./test";
import { flatPixel, noGeocoder, openRadar, playButton, radarMark, settled, timeline } from "./app";
import type { Page } from "@playwright/test";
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
    // Nothing drawn over them, so nothing to dim them for.
    await expect(tray.getByText("Couldn't load this sweep", { exact: true })).toBeVisible();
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
    await tray.getByRole("button", { name: "About this radar" }).click();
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
    await noGeocoder(page);
    await openRadar(page, CENTRAL_GERMANY);
    let tray = await openOffenthal(page);
    await tray.getByRole("radio", { name: "Storm-relative", exact: true }).click();

    // Nothing set yet: standing still, so nothing is taken out, and the badge says so.
    let motion = tray.getByRole("button", { name: /^Motion: / });
    await expect(motion).toHaveText("Motion: manual · 0 km/h NE");
    await expect(tray.getByText("No motion set", { exact: true })).toBeVisible();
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
    await expect(tray.getByText("No motion set", { exact: true })).toBeHidden();

    // Kept in the settings, and there again after a reload.
    await expect.poll(() => page.evaluate(() => localStorage.getItem("srvMotion"))).toBe("75,30");
    await openRadar(page, CENTRAL_GERMANY);
    tray = await openOffenthal(page);
    await tray.getByRole("radio", { name: "Storm-relative", exact: true }).click();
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
    await expect(tray.getByText("Dealiased", { exact: true })).toBeVisible({ timeout: 15_000 });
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
    for (const name of ["Reflectivity", "Velocity", "Storm-relative", "CC", "ZDR", "Shear", "Divergence"]) {
      await expect(tray.getByRole("radio", { name, exact: true })).toHaveCount(1);
    }

    // The reader is on the third tilt.
    const tilt = tray.getByRole("combobox", { name: "Tilt" });
    await tilt.selectOption({ index: 2 });
    await expect(tilt).toHaveValue("2.499");

    // CC takes them to the lowest, said rather than offered, and says it is unfiltered.
    await tray.getByRole("radio", { name: "CC", exact: true }).click();
    await expect(tray.getByRole("radio", { name: "CC", exact: true })).toBeChecked();
    await expect(tilt).toHaveCount(0);
    await expect(tray.getByText(/^0\.5°/)).toBeVisible();
    await expect(tray.getByText("Unfiltered", { exact: true })).toBeVisible({ timeout: 15_000 });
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
    await tray.getByRole("radio", { name: "ZDR", exact: true }).click();
    await expect(tilt).toHaveCount(0);
    await tray.getByRole("radio", { name: "Velocity", exact: true }).click();
    await expect(tilt).toHaveValue("2.499");

    // Shear keeps the tilt, and its legend is its own.
    await tray.getByRole("radio", { name: "Shear", exact: true }).click();
    await expect(tray.getByRole("radio", { name: "Shear", exact: true })).toBeChecked();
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
    expect(new URL(page.url()).searchParams.get("latLonZ")).toMatch(/^53\.5\d+,6\.7\d+,/);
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
      const note = () => {
        const step = slider.getAttribute("aria-valuetext");
        const time = pill.getAttribute("title")?.match(/^Scanned (.+)$/)?.[1];
        if (step && seen.played[seen.played.length - 1] !== step) seen.played.push(step);
        if (step && !seen.steps.includes(step)) seen.steps.push(step);
        if (time && !seen.scans.includes(time)) seen.scans.push(time);
        if (step && element.textContent?.includes("No sweep at this time")) seen.none.push(step);
      };
      new MutationObserver(note).observe(element, { subtree: true, childList: true, characterData: true });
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
});
