import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { curtainUp, emptyAircraft, noGeocoder } from "./app";
import { serveArchive } from "./archive";
import { serveLayeredStorms } from "./layeredStorms";
import { valuePng } from "./offline";

/**
 * The flight's view with nothing of the aircraft and none of its
 * instruments: what little is on it, and that the storms and the satellite's
 * clouds are there to be picked as anywhere. And the settings, docked at the
 * side with the view left to be seen beside them.
 */

// East towards the recorded storms over Provence, over the stand-in's clouds.
const FLIGHT = "/meteoair.html?latLonZ=43.60000,5.20000,7.00&fly=43.6000,5.0000&hdg=060&alt=FL200&spd=280kt&view=outside";
const deck = (page: Page) => page.getByRole("region", { name: "Flight deck" });
const telemetry = (page: Page, of: string) => page.evaluate((name) => (window as any).flightPilot.telemetry[name], of);

async function flyClean(page: Page): Promise<void> {
  await page.goto(FLIGHT);
  await expect(deck(page)).toBeVisible({ timeout: 150_000 });
  await curtainUp(page);
  // By way of the seat.
  await page.keyboard.press("KeyV");
  await page.keyboard.press("KeyV");
  await expect(deck(page)).toHaveClass(/view-clean/);
}

test.skip(({ isMobile }) => isMobile, "the 3D map's first bring-up is tried on a desktop");
// No larger than it has to be: every frame is drawn by a software renderer.
test.use({ viewport: { width: 1024, height: 640 } });

test.beforeEach(async ({ page }) => {
  test.setTimeout(240_000);
  await noGeocoder(page);
  await emptyAircraft(page);
  await serveArchive(page);
});

test("the clean view has the storms' marks, the ways to look into one, and next to nothing else", async ({ page }) => {
  await flyClean(page);
  await expect(deck(page).locator(".readouts")).toHaveCount(0);
  await expect(deck(page).locator(".brand")).toHaveText("meteocool");
  const faint = (selector: string) => deck(page).locator(selector).evaluate((element) => Number(getComputedStyle(element).opacity));
  expect(await faint(".brand")).toBeLessThan(0.5);
  expect(await faint(".to-settings")).toBeLessThan(0.5);
  // The next storm's and the next view's buttons can be put away here.
  await deck(page).locator(".quick").getByRole("button", { name: "Hide" }).click();
  await expect(deck(page).locator(".quick")).toHaveCount(0);

  // A storm's mark is a button; the storm moves across the view, so it is pressed where it is.
  const inspecting = deck(page).getByRole("group", { name: "Look into the storm" });
  await expect(inspecting).toHaveCount(0);
  await expect.poll(async () => (await telemetry(page, "marks")).length, { timeout: 60_000 }).toBeGreaterThan(0);
  await deck(page).locator(".mark:not(.cloud)").first().dispatchEvent("click");
  await expect(inspecting.getByRole("radio", { name: "X-ray" })).toBeChecked();
  for (const way of ["Peeled", "Wind", "Cut open"]) {
    await inspecting.getByRole("radio", { name: way }).click({ force: true });
    await expect(inspecting.getByRole("radio", { name: way })).toBeChecked();
    // Coloured by its wind, the chooser says whose wind the colours are: the recorded storms have no radar's.
    await expect(inspecting.getByText("No radar's wind reaches this storm")).toHaveCount(way === "Wind" ? 1 : 0);
  }

  // The settings leave most of the view to be seen, and can be closed however far they are scrolled.
  await deck(page).getByRole("button", { name: "Settings" }).click();
  const settings = page.getByRole("region", { name: "Settings" });
  await expect(settings).toBeVisible();
  const box = (await settings.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.width).toBeLessThan(view.width * 0.4);
  expect(Math.min(box.x, view.width - box.x - box.width)).toBeLessThan(40);
  const close = settings.getByRole("button", { name: "Close the settings" });
  const before = (await close.boundingBox())!;
  const scrolled = await settings.locator(".body").evaluate((body) => { body.scrollTop = body.scrollHeight; return body.scrollTop; });
  expect(scrolled).toBeGreaterThan(100);
  await expect(close).toBeInViewport({ ratio: 1 });
  expect((await close.boundingBox())!.y).toBeCloseTo(before.y, 0);
  await close.click();
  await expect(settings).toBeHidden();
});

test("two sorts of the satellite's cloud have a pin each; picked, a beam goes up to the satellite that saw it", async ({ page }) => {
  // Low cloud and cloud at 4,500 m in bands side by side, everywhere.
  const SET = "11111111-2222-4333-8444-555555555555";
  await page.route("**/v3/radar/cloudcover**", (route) => route.fulfill({
    json: {
      frames: [{
        domain: "europe", upstream_time: Math.floor(Date.UTC(2026, 10, 25, 12, 0) / 1000), source: "eumetsat-fci-ct", credit: "EUMETSAT",
        top: { tile_id: SET, values: { tile_id: SET, encoding: "height-64m-u8" }, tiles: null }, cover: null, kind: null,
      }],
    },
  }));
  const bands = valuePng((x) => (x % 40 < 20 ? 24 : 70));
  await page.route(`**/tiles/meteoradar/${SET}/**`, (route) => route.fulfill({ contentType: "image/png", body: bands }));
  await flyClean(page);

  const pins = async () => (await telemetry(page, "cloudMarks")).map((one: any) => one.mark.cloud.sort as string);
  await expect.poll(async () => new Set(await pins()).size, { timeout: 60_000 }).toBe(2);
  expect((await pins()).length).toBe(2);

  await deck(page).locator(".mark.cloud").first().dispatchEvent("click");
  const card = deck(page).locator(".cloud-card");
  await expect(card).toContainText("Seen by Meteosat-12 at 12:00 UTC");
  // The card is there with the press, the beam with the next frame drawn.
  await expect.poll(() => telemetry(page, "rays")).not.toBeNull();
  const rays = await telemetry(page, "rays");
  expect(rays.to).toBe("cloud");
  expect(rays.beams.map((beam: any) => beam.from.name)).toEqual(["Meteosat-12"]);
  // Where a geostationary satellite over 0° stands from Provence.
  expect(rays.beams[0].from.elevation).toBeCloseTo(39.5, 0);

  // Pressed again it is let go of, and the beam goes with it.
  await deck(page).locator(".mark.cloud.inspected").dispatchEvent("click");
  await expect.poll(() => telemetry(page, "rays")).toBeNull();
  await expect(card).toHaveText("");
});

test("E puts a bubble of clear air round the aircraft: its size is set from its bar, and the flight earns no more score", async ({ page }) => {
  await page.goto(FLIGHT);
  await expect(deck(page)).toBeVisible({ timeout: 150_000 });
  await curtainUp(page);
  const bubble = deck(page).getByRole("group", { name: "Bubble" });
  await expect(bubble).toHaveCount(0);
  expect(await telemetry(page, "bubble")).toEqual({ radius: 0, used: false });

  await page.keyboard.press("KeyE");
  await expect(bubble).toBeVisible();
  await expect(bubble.locator("output")).toHaveText("⌀ 3 km");
  await expect(bubble.getByText("No score this flight")).toBeVisible();
  // It grows to its size, and is the flight's from then on.
  await expect.poll(async () => (await telemetry(page, "bubble")).radius, { timeout: 30_000 }).toBeGreaterThanOrEqual(1500);
  expect((await telemetry(page, "bubble")).used).toBe(true);

  // Larger by the key, and to its largest by the slider.
  await page.keyboard.press("Equal");
  await expect(bubble.locator("output")).toHaveText("⌀ 3.8 km");
  await bubble.getByRole("slider", { name: "Bubble size" }).fill("1");
  await expect(bubble.locator("output")).toHaveText("⌀ 24 km");
  // And to its smallest, which is the aircraft's own size.
  await bubble.getByRole("slider", { name: "Bubble size" }).fill("0");
  await expect(bubble.locator("output")).toHaveText("⌀ 44 m");
  await expect.poll(async () => (await telemetry(page, "bubble")).radius, { timeout: 30_000 }).toBe(22);

  // The clean view, by way of the seat, has the bubble and its bar, as it has a storm's.
  await page.keyboard.press("KeyV");
  await page.keyboard.press("KeyV");
  await expect(deck(page)).toHaveClass(/view-clean/);
  await expect(bubble).toBeVisible();
  expect((await telemetry(page, "bubble")).radius).toBeGreaterThan(0);

  // Another way of looking takes it down, and it takes that one's place again: one is on at a time.
  await page.keyboard.press("KeyI");
  await expect(deck(page).getByRole("radio", { name: "X-ray" })).toBeChecked();
  await expect(bubble).toHaveCount(0);
  await page.keyboard.press("KeyE");
  await expect(deck(page).getByRole("radio", { name: /^Bubble/ })).toBeChecked();
  await expect(bubble).toBeVisible();

  // Taken down, it is gone, and the flight is still one that had it.
  await deck(page).getByRole("button", { name: "Take the bubble down" }).click();
  await expect(bubble).toHaveCount(0);
  await expect.poll(async () => (await telemetry(page, "bubble")).radius, { timeout: 30_000 }).toBe(0);
  expect((await telemetry(page, "bubble")).used).toBe(true);
});

test("a storm cut open has a scale of heights beside it, with a flag at each of its echo tops and the freezing level; the settings take it away", async ({ page }) => {
  // The recorded storms have no echo in them, and a storm without echo has no top to flag: these have, the same in each
  // (layeredStorms.ts), 55 dBZ to 2500 m, 47 to 4000 and 25 to 5000, three and a half kilometres round.
  const volumes = await serveLayeredStorms(page);
  // The weather model's answer for the storm's place and hour: still air, at freezing 2000 m up.
  const asked: string[] = [];
  await page.route("**/v3/wind/aloft**", (route) => {
    asked.push(route.request().url());
    return route.fulfill({
      json: {
        latitude: 43.625, longitude: 5.125, time: "2026-11-25T16:00:00Z", freezing_level_m: 2000,
        levels: [{ pressure_hpa: 500, height_m: 5500, speed_ms: 0, from_deg: 0 }],
      },
    });
  });
  await page.goto(FLIGHT);
  await expect(deck(page)).toBeVisible({ timeout: 150_000 });
  await curtainUp(page);
  const canvas = deck(page).locator("canvas.storm-scale");
  const inspecting = deck(page).getByRole("group", { name: "Look into the storm" });
  await expect.poll(async () => (await telemetry(page, "marks")).length, { timeout: 60_000 }).toBeGreaterThan(0);

  // Seen through, a storm has no scale: there is no cut for it to stand in.
  await page.keyboard.press("KeyI");
  await expect(inspecting.getByRole("radio", { name: "X-ray" })).toBeChecked();
  expect(await telemetry(page, "scale")).toBeNull();
  await expect(canvas).toBeHidden();

  // Cut open, it stands in the cut once the storm's echo is held, a flag at each top the storm has.
  await page.keyboard.press("KeyI");
  await expect(inspecting.getByRole("radio", { name: "Cut open" })).toBeChecked();
  const stood = () => page.evaluate(() => (window as any).flightPilot.scale);
  await expect.poll(async () => (await stood())?.flags.length ?? 0, { timeout: 90_000 }).toBe(3);
  expect(volumes.length).toBeGreaterThan(0);
  // Beside the storm, in the cut: three kilometres past where its rain ends, which is three from its middle. (A
  // neighbour's echo can be held before the storm's own, and the scale then stands at its nearest for a moment.)
  await expect.poll(async () => (await stood())?.km ?? 0, { timeout: 60_000 }).toBe(6);
  const scale = await stood();
  const tops: Array<{ dbz: number; topM: number }> = scale.flags;
  // The weakest echo first, which reaches highest. Each top is read between the highest layer of the volume with echo
  // that strong and the layer over it: the cloud's half a layer up into clear air, the core's a little into the cloud
  // over it, the heaviest most of the way from 55 dBZ to the 47 over it.
  expect(tops.map((top) => top.dbz)).toEqual([18, 45, 50]);
  expect(tops[0].topM).toBeCloseTo(4750 + 250, 3);
  expect(tops[1].topM).toBeCloseTo(3750 + (500 * 2) / 22, 3);
  expect(tops[2].topM).toBeCloseTo(2250 + (500 * 5) / 8, 3);
  // From the ground to a round level over the storm's top, in true metres: no storm's scale is lower than 6000 m,
  // with a tick every 1000.
  expect(scale.footM).toBe(0);
  expect(scale.headM).toBe(6000);
  expect(scale.ticks.map((tick: { heightM: number }) => tick.heightM)).toEqual([1000, 2000, 3000, 4000, 5000, 6000]);
  // In the picture it is drawn; out of it, as the flight goes by, there is nothing to draw.
  await expect.poll(async () => (await canvas.isVisible()) === ((await telemetry(page, "scale")) !== null)).toBe(true);

  // The freezing level, asked for by the middle of the storm's quarter-degree cell and the whole hour, lies through the storm and is on the scale.
  await expect.poll(async () => (await stood())?.freezing?.heightM ?? null, { timeout: 30_000 }).toBe(2000);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((url) => /latitude=-?\d+\.(125|375|625|875)&longitude=-?\d+\.(125|375|625|875)&at=\d+$/.test(url))).toBe(true);
  expect(asked.every((url) => Number(new URL(url).searchParams.get("at")) % 3600 === 0)).toBe(true);
  const levelled = await stood();
  expect(levelled.headM).toBeGreaterThan(2000);
  expect(levelled.footM).toBeLessThan(2000);
  // Its sheet: rows of places from the cut's face back, each from the storm's far side to the scale itself.
  const rows: Array<Array<[number, number]>> = levelled.freezing.sheet;
  expect(rows.length).toBeGreaterThan(1);
  expect(rows[0].length).toBeGreaterThan(1);
  expect(rows[0][rows[0].length - 1][0]).toBeCloseTo(levelled.lon, 6);
  expect(rows[0][rows[0].length - 1][1]).toBeCloseTo(levelled.lat, 6);
  // The 50 dBZ top stands above the level, so the gap is said: the difference of the two as the scale writes them, to
  // 100 m, which is 2600 m less 2000.
  expect(levelled.gapM).toBe(600);
  // In the picture where its mark on the scale is: the mark, and never a gap without it. The scale may have left the
  // picture as the flight went on, and then there is neither.
  const seen = await telemetry(page, "scale");
  if (seen?.freezing) expect(seen.freezing.heightM).toBe(2000);
  else expect(seen?.gapM ?? null).toBeNull();

  // Switched off in the settings, it is gone at once, and stays gone for the next flight.
  await deck(page).getByRole("button", { name: "Settings" }).click();
  const settings = page.getByRole("region", { name: "Settings" });
  // This build offers the scale (src/features.ts): its switch is among the settings.
  const scaleSwitch = settings.getByRole("switch", { name: /Height scale/ });
  await expect(scaleSwitch).toBeChecked();
  await scaleSwitch.click();
  await expect(scaleSwitch).not.toBeChecked();
  await expect.poll(stood).toBeNull();
  await expect(canvas).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("meteoairSettings"))).toContain("\"stormScale\":false");
  await scaleSwitch.click();
  await expect.poll(async () => (await stood())?.flags.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
  await settings.getByRole("button", { name: "Close the settings" }).click();

  // Peeled, the storm has no cut, and no scale.
  await page.keyboard.press("KeyI");
  await expect(inspecting.getByRole("radio", { name: "Peeled" })).toBeChecked();
  await expect.poll(stood).toBeNull();
  await expect(canvas).toBeHidden();
});

test("Y takes the eye to one of the storm's radars: its beam is stepped tilt by tilt, the radars gone round, and the eye put back", async ({ page }) => {
  await flyClean(page);
  await expect.poll(async () => (await telemetry(page, "marks")).length, { timeout: 60_000 }).toBeGreaterThan(0);
  await deck(page).locator(".mark:not(.cloud)").first().dispatchEvent("click");
  const inspecting = deck(page).getByRole("group", { name: "Look into the storm" });
  await expect(inspecting).toBeVisible();
  const tour = deck(page).getByRole("group", { name: "Tilt by tilt" });
  await expect(tour).toHaveCount(0);
  // This build offers the tour (src/features.ts): its dish is on the chooser's bar.
  await expect(inspecting.getByRole("button", { name: "See the storm from one of its radars, its beam tilt by tilt (Y)" })).toBeVisible();
  expect(await telemetry(page, "tilts")).toBeNull();

  // The tour's bar takes the chooser's place, and names the radar and how far it is from the storm.
  await page.keyboard.press("KeyY");
  await expect(tour).toBeVisible();
  await expect(inspecting).toHaveCount(0);
  await expect(tour.locator(".from")).toContainText(/ radar · \d+ km from the storm/);
  // The recorded storms' radars have their tilts listed: the lowest first, and not the typical scan.
  const tilt = tour.locator("output");
  await expect(tilt).toHaveText(/^Tilt 1 of [5-9] · 0\.[3-8]°$/, { timeout: 30_000 });
  await expect(tour.getByText("typical scan")).toHaveCount(0);
  await expect(tour.locator(".step [role=status]")).toHaveText(/^(beam \d+\.\d–\d+\.\d km up at the storm|passes over the storm: .+)$/);
  // What the scan misses of it; and over tilts listed no higher than these, that the higher ones are not.
  await expect(tour.locator(".missed").first()).toHaveText(/^(No beam: .+|Every height of the storm is in a beam|above \d+\.\d km: its higher tilts are not listed)$/);
  // The eye is at the radar, with the beam and the ladder of its tilts drawn, one of them lit.
  await expect.poll(async () => (await telemetry(page, "tilts"))?.partial, { timeout: 30_000 }).toBe(true);
  const seen = await telemetry(page, "tilts");
  expect(seen.rungs.filter((rung: any) => rung.lit)).toHaveLength(1);
  expect(seen.rungs[0].lit).toBe(true);
  expect(await telemetry(page, "rays")).toBeNull();

  // Up a tilt by the key and down again by the bar, where the lowest stops.
  const lower = tour.getByRole("button", { name: "Tilt down ([)" });
  await expect(lower).toBeDisabled();
  await page.keyboard.press("BracketRight");
  await expect(tilt).toHaveText(/^Tilt 2 of /);
  await expect.poll(async () => (await telemetry(page, "tilts")).rungs.findIndex((rung: any) => rung.lit)).toBe(1);
  await lower.click();
  await expect(tilt).toHaveText(/^Tilt 1 of /);
  await tour.getByRole("button", { name: "Tilt up (])" }).click();
  await expect(tilt).toHaveText(/^Tilt 2 of /);

  // The storm's next radar, from its lowest tilt, and round to the first again: where more than one radar saw it.
  const from = (await tour.locator(".from").textContent())!;
  const next = tour.getByRole("button", { name: "Next radar" });
  if (/ · 1\/[2-8]$/.test(from)) {
    await next.click();
    await expect(tour.locator(".from")).toContainText(/ · 2\/[2-8]$/);
    await expect(tour.locator(".from")).not.toHaveText(from);
    await expect(tilt).toHaveText(/^Tilt 1 of /);
    await page.keyboard.press("Comma");
    await expect(tour.locator(".from")).toHaveText(from);
  } else {
    await expect(next).toHaveCount(0);
  }

  // Left, the chooser is back and the eye with the aircraft.
  await tour.getByRole("button", { name: "Back to the aircraft" }).click();
  await expect(tour).toHaveCount(0);
  await expect(inspecting).toBeVisible();
  await expect.poll(() => telemetry(page, "tilts")).toBeNull();
  // And the dish beside the ways to look into a storm starts it as the key does.
  await inspecting.getByRole("button", { name: /^See the storm from one of its radars/ }).click();
  await expect(tour).toBeVisible();
  await page.keyboard.press("KeyY");
  await expect(tour).toHaveCount(0);
});

test("Z draws a storm's downburst and gust front: its key says what the colours are, and the clean view has it without the key", async ({ page }) => {
  await page.goto(FLIGHT);
  await expect(deck(page)).toBeVisible({ timeout: 150_000 });
  await curtainUp(page);
  const outflow = deck(page).getByRole("group", { name: "Downburst" });
  await expect(outflow).toHaveCount(0);
  expect((await telemetry(page, "outflowView")).shown).toBe(0);

  // This build offers the drawing (src/features.ts): its key is among those the card lists, and switches it on.
  await page.keyboard.press("KeyZ");
  await expect(outflow).toBeVisible();
  await expect.poll(async () => (await telemetry(page, "outflowView")).shown, { timeout: 30_000 }).toBe(1);
  // With a downburst near it says how fast its air goes, in the colours it is drawn in; with none, that there is none.
  const { streaks, down, out } = await telemetry(page, "outflowView");
  if (streaks > 0) {
    await expect(outflow.getByText("Falling air")).toBeVisible();
    await expect(outflow.getByText("Gust front")).toBeVisible();
    expect(down + out).toBeGreaterThan(0);
  } else await expect(outflow.getByText("None nearby")).toBeVisible();
  // Storm hazards are on to begin with; switched off, it is still drawn, and says the flight does not feel it.
  const notFelt = outflow.getByText("Not felt: “Storm hazards” is off");
  await expect(notFelt).toHaveCount(0);
  await deck(page).getByRole("button", { name: "Settings" }).click();
  const settings = page.getByRole("region", { name: "Settings" });
  await settings.getByRole("switch", { name: /Storm hazards/ }).click();
  await expect(notFelt).toBeVisible();
  await settings.getByRole("button", { name: "Close the settings" }).click();
  await expect(settings).toBeHidden();
  // Only a look: the flight is still one that earns its score.
  expect((await telemetry(page, "bubble")).used).toBe(false);

  // The clean view, by way of the seat, has it drawn and not its key.
  await page.keyboard.press("KeyV");
  await page.keyboard.press("KeyV");
  await expect(deck(page)).toHaveClass(/view-clean/);
  await expect(outflow).toHaveCount(0);
  expect((await telemetry(page, "outflowView")).shown).toBe(1);
  await page.keyboard.press("KeyV");
  await expect(outflow).toBeVisible();

  // Put away by its button, it goes; and Z brings it back.
  await outflow.getByRole("button", { name: "Hide the downburst" }).click();
  await expect(outflow).toHaveCount(0);
  await expect.poll(async () => (await telemetry(page, "outflowView")).shown, { timeout: 30_000 }).toBe(0);
  await page.keyboard.press("KeyZ");
  await expect(outflow).toBeVisible();
});
