import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { curtainUp, emptyAircraft, noGeocoder } from "./app";
import { serveArchive } from "./archive";

/**
 * The flight's own page: meteoair.html, and the web app opened at
 * `#meteoair`. The radar map with nothing of the app's over it, the page's
 * words, and the way into the flight's plan and back: on a phone as on a
 * desktop, where the flight is flown by touch.
 */
const VIEW = "latLonZ=50.50000,9.50000,6.00";

// The plan lists the days the archive keeps, so it asks `/v3/archive`, which is never recorded.
test.beforeEach(async ({ page }) => { await serveArchive(page); });

const landing = (page: Page) => page.locator(".landing");
const board = (page: Page) => page.getByRole("button", { name: "Plan a flight" });
const appChrome = (page: Page) =>
  page.locator(".top-left, .bottomToolbar, .lsToggle, .live-wrapper, .ol-zoom, .ol-geolocate, .ol-share").filter({ visible: true });

for (const path of [`/meteoair.html?${VIEW}`, `/?${VIEW}#meteoair`]) {
  test(`${path.split("?")[0]}${path.includes("#") ? "#meteoair" : ""} is the flight's page, over a map without the app's chrome`,
    async ({ page }) => {
      await page.goto(path);
      await expect(landing(page)).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("heading", { level: 1 })).toContainText("See live storms like never before");
      await expect(page.locator("#map canvas").first()).toBeVisible();
      await expect(appChrome(page)).toHaveCount(0);
      await expect(page.locator(".ol-attribution")).toContainText("OpenStreetMap");
      // The address stays the page's own: nothing of the map is written into it.
      expect(new URL(page.url()).search).toBe(`?${VIEW}`);
      // The flight is offered on a phone too.
      await expect(board(page)).toBeVisible();
    });
}

test("the button opens the flight's plan, and the plan put away is meteocool's radar map", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the 3D map's first bring-up is tried on a desktop");
  // The 3D map's first bring-up and Studio's chunk, both under this one test.
  test.setTimeout(240_000);
  await noGeocoder(page);
  await page.goto(`/meteoair.html?${VIEW}`);
  await board(page).click();
  const plan = page.getByRole("region", { name: "Flight plan" });
  await expect(plan).toBeVisible({ timeout: 120_000 });
  await expect(landing(page)).toHaveCount(0);
  // Studio's own tools are not this page's.
  await expect(page.getByRole("button", { name: "Take off" })).toBeVisible();
  // The radar map's radar is on its chart: the frame layer's canvas, there once it has a radar in view to draw.
  await expect.poll(() => plan.locator(".ol-viewport canvas").evaluateAll((all) => (
    all.filter((canvas) => (canvas as HTMLCanvasElement).getContext("webgl2") !== null).length
  )), { timeout: 30_000 }).toBe(1);
  // Escape, the ✕, Back to meteocool: off the flight's page altogether, to the map's rain and thunderstorms.
  await page.keyboard.press("Escape");
  await page.waitForURL((url) => !url.pathname.endsWith("meteoair.html"), { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => (window as any).lm?.currentCap), { timeout: 30_000 }).toBe("radar");
  await expect(landing(page)).toHaveCount(0);
});

test("the plan credits its chart, its weather and its aircraft in one place, on a window too short for the briefing too", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the 3D map's first bring-up is tried on a desktop");
  test.setTimeout(240_000);
  await noGeocoder(page);
  await emptyAircraft(page);
  await page.setViewportSize({ width: 1280, height: 660 });
  await page.goto(`/meteoair.html?${VIEW}`);
  await board(page).click();
  const plan = page.getByRole("region", { name: "Flight plan" });
  await expect(plan).toBeVisible({ timeout: 120_000 });
  const credits = plan.getByRole("region", { name: "Licences" });
  for (const owed of ["OpenStreetMap", "Protomaps", "VersaTiles", "DWD", "Météo-France", "NOAA/NWS", "Blitzortung.org", "by izcyk, CC BY 4.0"]) {
    await expect(credits).toContainText(owed);
  }
  await expect(credits).toBeInViewport({ ratio: 1 });
  await expect(plan.getByText("by izcyk")).toHaveCount(1);
  // Read beside the plan, never in its place.
  for (const link of await credits.getByRole("link").all()) await expect(link).toHaveAttribute("target", "_blank");
});

test("a flight's link takes off at once from where it says, and once it is over the page is its own again", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the 3D map's first bring-up is tried on a desktop");
  test.setTimeout(240_000);
  await noGeocoder(page);
  // An empty aircraft: a software renderer draws the real one a frame every few seconds.
  await emptyAircraft(page);
  await page.goto(`/meteoair.html?${VIEW}&fly=50.4000,9.6000&hdg=090&alt=FL120&spd=280kt&view=outside`);
  const deck = page.getByRole("region", { name: "Flight deck" });
  // The storms waited for, with a word meanwhile; then in the air.
  await expect(page.getByRole("status").filter({ hasText: "Finding the storms" })).toBeVisible({ timeout: 120_000 });
  await expect(deck).toBeVisible({ timeout: 30_000 });
  // Neither the page's words nor the plan on the way.
  await expect(landing(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Flight plan" })).toHaveCount(0);
  await expect(deck).toHaveClass(/view-outside/);
  const plan = await page.evaluate(() => {
    const { flightPlan } = (window as any).flightPilot;
    return { lat: flightPlan.lat, lon: flightPlan.lon, heading: flightPlan.heading, feet: flightPlan.altitude * 3.28084, aimed: flightPlan.aimed };
  });
  expect(plan.lat).toBeCloseTo(50.4, 6);
  expect(plan.lon).toBeCloseTo(9.6, 6);
  expect(plan.heading).toBe(90);
  expect(plan.aimed).toBe(false);
  expect(Math.round(plan.feet)).toBe(12_000);
  // The link stays while it flies: a reload is the same flight.
  expect(new URL(page.url()).searchParams.get("fly")).toBe("50.4000,9.6000");
  // Over, it comes down on the page's plan, and the address is the page's own again; asked once take-off's black has lifted.
  await curtainUp(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog", { name: "End the flight?" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: "Flight plan" })).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).search).toBe(`?${VIEW}`);
  // And the plan on screen has a link of its own to give.
  await expect(page.getByRole("button", { name: "Share" })).toBeVisible();
});

test("seen from outside and from the seat, the aircraft, its glass and the weather round it are drawn without a shader failing", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the 3D map's first bring-up is tried on a desktop");
  test.setTimeout(240_000);
  await noGeocoder(page);
  await emptyAircraft(page);
  // A shader that does not compile or link is thrown from the frame that first wants it, or said by the browser.
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /shader|program|GLSL|WebGL/i.test(message.text())) failures.push(message.text());
    // The sky's own shaders are tried apart, and one that fails is a warning: the flight goes on with the map's cloud.
    if (message.type() === "warning" && /would not (compile|link)/.test(message.text())) failures.push(message.text());
  });
  await page.goto(`/meteoair.html?${VIEW}&fly=50.4000,9.6000&hdg=090&alt=FL120&spd=280kt&view=outside`);
  const deck = page.getByRole("region", { name: "Flight deck" });
  await expect(deck).toBeVisible({ timeout: 150_000 });
  await expect(deck).toHaveClass(/view-outside/);
  await curtainUp(page);
  // The hull's painted, giving skin is the outside view's; the glass and what is on it, the seat's. A few frames of each.
  const flown = () => page.evaluate(() => (window as any).flightPilot.telemetry.time as number);
  const from = await flown();
  await expect.poll(flown, { timeout: 60_000 }).toBeGreaterThan(from + 0.3);
  await page.keyboard.press("KeyV");
  await expect(deck).toHaveClass(/view-cockpit/);
  const seated = await flown();
  await expect.poll(flown, { timeout: 60_000 }).toBeGreaterThan(seated + 0.3);
  expect(failures).toEqual([]);
});

test("a moment shared with a storm cut open opens on that storm cut open, the cut where it stood", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the 3D map's first bring-up is tried on a desktop");
  // Two flights, each with the 3D map's first bring-up.
  test.setTimeout(420_000);
  await noGeocoder(page);
  await emptyAircraft(page);
  const deck = page.getByRole("region", { name: "Flight deck" });
  const inspecting = deck.getByRole("group", { name: "Look into the storm" });
  const depth = inspecting.getByRole("group", { name: "Where the cut stands" }).locator("output");
  const looked = () => page.evaluate(() => {
    const pilot = (window as any).flightPilot;
    return pilot.inspected && { lon: pilot.inspected.mark.lon, lat: pilot.inspected.mark.lat, mode: pilot.inspected.mode, cut: pilot.cutSetting };
  });

  // East towards the recorded storms over Provence.
  await page.goto("/meteoair.html?latLonZ=43.60000,5.20000,7.00&fly=43.6000,5.0000&hdg=060&alt=FL120&spd=280kt&view=outside");
  await expect(deck).toBeVisible({ timeout: 150_000 });
  await curtainUp(page);
  // A storm marked in the view, looked into (I), cut open (I again), turned and pushed deeper.
  await expect.poll(() => page.evaluate(() => (window as any).flightPilot.telemetry.marks.length), { timeout: 60_000 }).toBeGreaterThan(0);
  await page.keyboard.press("KeyI");
  await expect(inspecting.getByRole("radio", { name: "X-ray" })).toBeChecked();
  await page.keyboard.press("KeyI");
  await expect(inspecting.getByRole("radio", { name: "Cut open" })).toBeChecked();
  await page.keyboard.press("Period");
  for (let step = 0; step < 3; step += 1) await page.keyboard.press("BracketRight");
  await expect(depth).toHaveText("+3.0 km");
  const sent = await looked();

  await deck.getByRole("button", { name: "Share this moment" }).first().click();
  const url = new URL(await page.getByRole("textbox", { name: "Link" }).inputValue());
  await page.goto(`${url.pathname}${url.search}`);
  await expect(deck).toBeVisible({ timeout: 150_000 });
  // The same storm, cut open where the sender's cut stood, once the radar's storms are in.
  await expect(inspecting.getByRole("radio", { name: "Cut open" })).toBeChecked({ timeout: 60_000 });
  await expect(depth).toHaveText("+3.0 km");
  const received = await looked();
  expect(received.mode).toBe("cut");
  expect(received.lon).toBeCloseTo(sent.lon, 3);
  expect(received.lat).toBeCloseTo(sent.lat, 3);
  // A link says it to a tenth of a degree (lib/studio/packedSnapshot.ts).
  expect(received.cut.facingDeg).toBeCloseTo(sent.cut.facingDeg, 1);
  expect(received.cut.pushKm).toBe(3);
});

test("a storm looked into has beams from the radars that saw it, which go when they are switched off in the settings, and when it is let go",
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "the 3D map's first bring-up is tried on a desktop");
    test.setTimeout(300_000);
    await noGeocoder(page);
    await emptyAircraft(page);
    const deck = page.getByRole("region", { name: "Flight deck" });
    const settings = page.getByRole("region", { name: "Settings" });
    const beams = () => page.evaluate(() => {
      const rays = (window as any).flightPilot.telemetry.rays;
      return rays ? rays.beams.map((beam: any) => beam.from.name) : null;
    });
    // The radars' names at the beams' far ends: shown, as the deck shows them, for those on the screen.
    const shownRadars = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".flight-deck .radar")]
      .filter((label) => Number(getComputedStyle(label).opacity) > 0)
      .map((label) => label.querySelector("span")?.textContent ?? ""));

    // East towards the recorded storms over Provence, which several of France's radars saw.
    await page.goto("/meteoair.html?latLonZ=43.60000,5.20000,7.00&fly=43.6000,5.0000&hdg=060&alt=FL120&spd=280kt&view=outside");
    await expect(deck).toBeVisible({ timeout: 150_000 });
    await curtainUp(page);
    await expect.poll(() => page.evaluate(() => (window as any).flightPilot.telemetry.marks.length), { timeout: 60_000 }).toBeGreaterThan(0);

    // None until a storm is looked into, which then has them.
    expect(await beams()).toBeNull();
    await page.keyboard.press("KeyI");
    await expect.poll(() => page.evaluate(() => Boolean((window as any).flightPilot.inspected))).toBe(true);
    await expect.poll(async () => (await beams())?.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(1);
    const names = (await beams())!;
    expect(names.every((name: string) => name.length > 0 && name === name.trim())).toBe(true);
    await expect.poll(async () => (await shownRadars()).length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect((await shownRadars()).every((name) => names.includes(name))).toBe(true);

    // Switched off in the settings, they go from the storm still looked into, and are kept off for the next flight.
    await deck.getByRole("button", { name: "Settings" }).click();
    const beamsSwitch = settings.getByRole("switch", { name: /Radar beams/ });
    await expect(beamsSwitch).toBeChecked();
    await beamsSwitch.click();
    await expect(beamsSwitch).not.toBeChecked();
    await expect.poll(beams).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("meteoairSettings"))).toContain("\"radarBeams\":false");
    // And on again, they are back.
    await beamsSwitch.click();
    await expect.poll(async () => (await beams())?.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(1);
    await settings.getByRole("button", { name: "Close the settings" }).click();
    await expect(settings).toBeHidden();

    // Through cut open, peeled and coloured by its wind, and let go of: the beams go with it.
    for (let press = 0; press < 4; press += 1) await page.keyboard.press("KeyI");
    await expect.poll(beams).toBeNull();
    await expect.poll(async () => (await shownRadars()).length).toBe(0);
  });

test("the page loads nothing of the flight but its menu music, the plan only the aircraft it shows: the rest comes at take-off, with the loading card",
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "the 3D map's first bring-up is tried on a desktop");
    test.setTimeout(240_000);
    await noGeocoder(page);
    const asked: string[] = [];
    page.on("request", (request) => {
      if (/\/(models\/a320\/|audio\/(theme|tension))/.test(request.url())) asked.push(request.url());
    });
    let release = () => {};
    await emptyAircraft(page, new Promise<void>((resolve) => { release = resolve; }));
    await page.goto(`/meteoair.html?${VIEW}`);
    await expect(board(page)).toBeVisible({ timeout: 30_000 });
    // Read for a while: nothing large comes.
    await page.waitForTimeout(3_000);
    expect(asked).toEqual([]);
    // The tech demo is said, and a desktop's connection is not warned of.
    await expect(landing(page)).toContainText("Tech demo");
    await expect(landing(page).locator(".note.data")).toHaveCount(0);
    // Pressed: on to the plan at once, which fetches the aircraft its preview turns, and nothing else large.
    await board(page).click();
    const plan = page.getByRole("region", { name: "Flight plan" });
    await expect(plan).toBeVisible({ timeout: 120_000 });
    await expect(plan.getByRole("button", { name: /^Music (on|off)$/ })).toBeVisible();
    await page.waitForTimeout(3_000);
    expect(asked.filter((url) => !url.includes("/models/a320/"))).toEqual([]);
    await expect(plan.getByRole("button", { name: "Take off" })).not.toHaveAttribute("title", /\d+%/);
    // Taking off loads it, the loading card counting, and the flight starts once it is in.
    await plan.getByRole("button", { name: "Take off" }).click();
    await expect(page.getByRole("dialog", { name: "Preparing the flight" })).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => asked.some((url) => url.includes("/models/a320/"))).toBe(true);
    release();
    await expect(page.getByRole("region", { name: "Flight deck" })).toBeVisible({ timeout: 90_000 });
  });

test("the deck's sound button is the plan's switch", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the 3D map's first bring-up is tried on a desktop");
  test.setTimeout(240_000);
  await noGeocoder(page);
  await emptyAircraft(page);
  await page.goto(`/meteoair.html?${VIEW}`);
  await board(page).click();
  const plan = page.getByRole("region", { name: "Flight plan" });
  await expect(plan).toBeVisible({ timeout: 120_000 });
  // Off in the plan, off in the flight, and remembered.
  await plan.getByRole("button", { name: /^Music (on|off)$/ }).click();
  await plan.getByRole("button", { name: "Take off" }).click();
  await expect(page.getByRole("region", { name: "Flight deck" })).toBeVisible({ timeout: 90_000 });
  const sound = page.getByRole("region", { name: "Flight deck" }).getByRole("button", { name: "Music on" });
  const muted = await page.evaluate(() => localStorage.getItem("studioFlightMuted"));
  await expect(sound).toHaveAttribute("aria-pressed", muted === "1" ? "false" : "true");
  await sound.click();
  await expect(sound).toHaveAttribute("aria-pressed", muted === "1" ? "true" : "false");
});

test("on a phone held sideways, the page is a phone's: one that scrolls, the map in among its words", async ({ page }) => {
  await page.setViewportSize({ width: 874, height: 402 });
  await page.goto(`/meteoair.html?${VIEW}`);
  await expect(landing(page)).toBeVisible({ timeout: 30_000 });
  // The map under the way in, in its place on the page, and the page taller than the screen, scrolled from anywhere.
  await expect(landing(page).locator(".window #map")).toBeVisible();
  await expect(landing(page)).toHaveCSS("pointer-events", "auto");
  const [map, button] = await Promise.all([
    landing(page).locator(".window").boundingBox(), board(page).boundingBox(),
  ]);
  expect(map!.y).toBeGreaterThan(button!.y + button!.height);
  // Two columns on a phone's side: the map on the right, the words beside it.
  const words = await landing(page).locator(".mission p").first().boundingBox();
  expect(map!.x + map!.width).toBeGreaterThanOrEqual(874 - 1);
  expect(words!.x + words!.width).toBeLessThanOrEqual(map!.x);
  expect(words!.y).toBeLessThan(map!.y + map!.height);
  expect(await landing(page).evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await landing(page).evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(landing(page).locator(".brief .note.small")).toBeInViewport();
  // On a wide window the map is the whole screen behind the words again.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(() => page.evaluate(() => document.getElementById("map")?.parentElement === document.body)).toBe(true);
});

test.describe("on a phone held sideways", () => {
  test.use({ viewport: { width: 734, height: 343 }, isMobile: true, hasTouch: true });

  test("each of the plan's fields is there to be pressed, none of it under the next one", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "the 3D map's first bring-up is tried on a desktop");
    test.setTimeout(240_000);
    await noGeocoder(page);
    await emptyAircraft(page);
    await page.goto(`/meteoair.html?${VIEW}`);
    await board(page).tap();
    const plan = page.getByRole("region", { name: "Flight plan" });
    await expect(plan).toBeVisible({ timeout: 120_000 });
    // The history has a storm to offer: its button goes under the days, which makes the field two rows.
    await page.evaluate(`import("/src/lib/studio/flight/stormOfHistory.ts").then(({ historyStorm }) => (
      historyStorm.set({ lon: 9.5, lat: 50.5, at: Math.floor(Date.now() / 1000) - 86400 })
    ))`);
    const storm = plan.getByRole("button", { name: "Recorded storm" });
    await expect(storm).toBeVisible();
    // Pressed for trial: brought into view, and nothing over it.
    const takeOff = plan.getByRole("button", { name: "Take off" });
    for (const control of [storm, plan.getByLabel("When"), plan.getByLabel("Multiplayer"), plan.getByLabel("Level"), takeOff]) {
      await control.tap({ trial: true, timeout: 10_000 });
    }
    // What a taller screen has at the plan's foot is in its head, which leaves the plan the rest; the ✕ is the one way back.
    await expect(plan.locator("header").getByRole("button", { name: "Take off" })).toHaveCount(1);
    await expect(plan.locator("footer")).toHaveCount(0);
    await expect(plan.getByRole("button", { name: "Back to meteocool" })).toHaveCount(1);
  });
});

test.describe("on a phone, the map set into the page", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("one finger scrolls the page over the map as anywhere, two move the map", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "the phone is Chromium's, for its touches");
    const cdp = await page.context().newCDPSession(page);
    await page.goto(`/meteoair.html?${VIEW}`);
    await expect(landing(page).locator(".window #map")).toBeVisible({ timeout: 30_000 });
    await landing(page).locator(".window").evaluate((element) => element.scrollIntoView({ block: "center" }));
    // The page's own look at the rain over, and the map drawn.
    await page.waitForTimeout(1_500);
    await expect.poll(() => page.evaluate(() => (window as any).lm.maps[0].getView().getAnimating()), { timeout: 15_000 }).toBe(false);
    const box = (await landing(page).locator(".window").boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const center = () => page.evaluate(() => (window as any).lm.maps[0].getView().getCenter() as number[]);
    const scrolled = () => landing(page).evaluate((element) => element.scrollTop);
    const settle = () => page.waitForTimeout(700);
    const touch = async (moves: Array<Array<[number, number]>>) => {
      const points = (at: Array<[number, number]>) => at.map(([px, py], id) => ({ x: px, y: py, id }));
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(moves[0]) });
      for (const at of moves.slice(1)) {
        await page.waitForTimeout(30);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(at) });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const steps = (from: number, to: number) => Array.from({ length: 7 }, (_, i) => from + ((to - from) * i) / 6);

    // One finger up across the map: the page scrolls, the map stays where it is, and says how it moves.
    let [before, top] = [await center(), await scrolled()];
    await touch(steps(y, y - 140).map((at) => [[x, at]]));
    await expect(landing(page).locator(".two-fingers")).toBeVisible();
    await settle();
    expect(await scrolled()).toBeGreaterThan(top + 60);
    expect(await center()).toEqual(before);

    // Two fingers sideways across it: the map moves, the page does not.
    [before, top] = [await center(), await scrolled()];
    const now = (await landing(page).locator(".window").boundingBox())!;
    const mid = now.y + now.height / 2;
    await touch(steps(x - 40, x + 80).map((at) => [[at - 50, mid - 30], [at + 50, mid + 30]]));
    await settle();
    expect(await scrolled()).toBe(top);
    expect((await center())[0]).toBeLessThan(before[0]);
  });
});

test("the music is played by Web Audio, by no media element, so the page is not the system's player", async ({ page }) => {
  await page.addInitScript(() => {
    const counted = window as unknown as { mediaPlays: number };
    counted.mediaPlays = 0;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      counted.mediaPlays += 1;
      return play.call(this);
    };
  });
  await page.goto(`/meteoair.html?${VIEW}`);
  await expect(board(page)).toBeVisible({ timeout: 30_000 });
  const decodes = await page.evaluate(async () => typeof AudioDecoder !== "undefined"
    && Boolean((await AudioDecoder.isConfigSupported({ codec: "mp3", sampleRate: 48000, numberOfChannels: 2 })).supported));
  test.skip(!decodes, "this browser decodes no MP3 by WebCodecs, so a media element plays it as before");
  // The first click lets the page play: the menus' piece streams and plays.
  const music = page.waitForRequest(/\/audio\/menu\.mp3/, { timeout: 20_000 });
  await page.getByRole("heading", { level: 1 }).click();
  await music;
  await page.waitForTimeout(2_000);
  expect(await page.evaluate(() => (window as unknown as { mediaPlays: number }).mediaPlays)).toBe(0);
});

test("a link that asks for no flight anyone can fly is the page as ever", async ({ page }) => {
  await page.goto(`/meteoair.html?${VIEW}&fly=here`);
  await expect(landing(page)).toBeVisible({ timeout: 30_000 });
  await expect(board(page)).toBeVisible();
});

test("a hash that starts asking for the flight's page loads it", async ({ page }) => {
  await page.goto(`/?${VIEW}`);
  await expect(page.locator("#map canvas").first()).toBeVisible({ timeout: 30_000 });
  await expect(landing(page)).toHaveCount(0);
  await page.evaluate(() => { window.location.hash = "#meteoair"; });
  await expect(landing(page)).toBeVisible({ timeout: 30_000 });
});
