import type { Page, Request } from "@playwright/test";
import { expect, test } from "./test";
import { SILENT_AFTER_MINUTES } from "../../src/lib/stationOutage";
import { noGeocoder, openRadar, overlaps, playButton, settled, stationPicker, stationToggle, timeline } from "./app";

/**
 * DWD's weather stations over the radar map: switched by a pill in the
 * player, one parameter at a time, the wind as barbs, following the timeline.
 *
 * `/stations/observations` is answered from a fixture written by hand
 * (fixtures/api/GET_stations_observations.json) from a real answer, its times
 * moved onto the recording's clock: staging did not serve the route when
 * this was written. One answer for every parameter, so it holds them all.
 */
const GERMANY_VIEW = "/?layer=radar&latLonZ=50.50000,10.00000,8.00";

const toggle = stationToggle;
const picker = stationPicker;
const status = (page: Page) => page.locator(".stationPicker .status");
/** A question for the map's own stations, not the one that tells which are down (lib/stationOutageFeed.ts). */
const asksFor = (request: Request) => {
  const url = new URL(request.url());
  return url.pathname === "/stations/observations" && url.searchParams.get("max_age_minutes") !== String(SILENT_AFTER_MINUTES);
};
const parameters = (request: Request) => new URL(request.url()).searchParams.getAll("parameter");
const askedAt = (request: Request) => new URL(request.url()).searchParams.get("at");

/** The radar map with the stations on, as a reader who turned them on before; resolves with the first request. */
async function openWithStations(page: Page): Promise<Request> {
  await page.addInitScript(() => localStorage.setItem("layerStations", "true"));
  const first = page.waitForRequest(asksFor);
  await openRadar(page, GERMANY_VIEW);
  const request = await first;
  await settled(picker(page));
  await expect(status(page)).toHaveAttribute("title", /^Measured \d\d:\d\d, .+ ago$/);
  return request;
}

/** A link's frame, `20261011T0115Z`, as an `at` is written. */
const asFrame = (at: string) => new Date(at).toISOString().replace(/[-:]/g, "").replace(/\d\d\.\d{3}Z$/, "Z");

/**
 * The page pixel of the drawn station nearest the middle of the map, with
 * its name: one the chrome does not cover. Null before the map has drawn.
 */
const someStation = (page: Page) => page.evaluate(() => {
  const map = (window as any).lm.getCurrentMap();
  const layer = map?.getAllLayers().find((candidate: any) => candidate.getSource?.()?.getFeatures?.()
    ?.some((feature: any) => feature.get("observed")));
  if (!layer?.getVisible()) return null;
  const rect = map.getViewport().getBoundingClientRect();
  const middle = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  const drawn = layer.getSource().getFeatures()
    .filter((feature: any) => !feature.get("thinned") && typeof feature.get("observed").wind_direction_deg === "number")
    .map((feature: any) => {
      const pixel = map.getPixelFromCoordinate(feature.getGeometry().getCoordinates());
      return pixel && { x: rect.left + pixel[0], y: rect.top + pixel[1], name: feature.get("observed").name as string };
    })
    .filter((at: { x: number; y: number } | null) => {
      if (!at) return false;
      const top = document.elementFromPoint(at.x, at.y);
      return top && map.getViewport().contains(top);
    })
    .sort((a: any, b: any) => Math.hypot(a.x - middle.x, a.y - middle.y) - Math.hypot(b.x - middle.x, b.y - middle.y));
  return drawn[0] ?? null;
});

test("the stations are off by default, and the player's pill turns them on and off with their picker", async ({ page }) => {
  await openRadar(page, GERMANY_VIEW);
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(picker(page)).toHaveCount(0);

  const asked = page.waitForRequest(asksFor);
  await toggle(page).click();
  expect(parameters(await asked)).toEqual(["wind_speed_m_s", "wind_direction_deg"]);
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await settled(picker(page));
  await expect(picker(page).getByRole("radio", { name: "Wind" })).toBeChecked();
  await expect.poll(() => someStation(page), { timeout: 10_000 }).not.toBeNull();

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(picker(page)).toHaveCount(0);
  expect(await someStation(page)).toBeNull();
});

test("playing back different winds keeps recent barbs and lets old canvases go", async ({ page }) => {
  await openWithStations(page);
  await expect.poll(() => someStation(page)).not.toBeNull();
  const cached = await page.evaluate(() => {
    const layer = (window as any).lm.getCurrentMap().getAllLayers().find((candidate: any) => candidate.getSource?.()?.getFeatures?.()
      ?.some((feature: any) => feature.get("observed")));
    const feature = layer.getSource().getFeatures()[0].clone();
    feature.setProperties({ silent: false, thinned: false });
    const style = layer.getStyleFunction();
    const barb = (direction: number) => {
      feature.set("observed", { wind_speed_m_s: 10, wind_direction_deg: direction });
      return style(feature, 1);
    };
    const first = barb(0);
    for (let direction = 1; direction <= 256; direction++) barb(direction);
    const last = barb(256);
    return { reused: last === barb(256), evicted: first !== barb(0) };
  });
  expect(cached).toEqual({ reused: true, evicted: true });
});

test("the stations stay on once turned on", async ({ page }) => {
  await openRadar(page, GERMANY_VIEW);
  await toggle(page).click();
  await settled(picker(page));
  await page.reload();
  await settled(timeline(page));
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(picker(page)).toBeVisible();
});

test("choosing a parameter asks for that parameter alone, and the choice is remembered", async ({ page }) => {
  await openWithStations(page);
  const asked = page.waitForRequest(asksFor);
  await picker(page).getByRole("radio", { name: "Temp" }).click();
  expect(parameters(await asked)).toEqual(["temperature_c"]);

  // Opened again without a link, which would say its own parameter.
  const again = page.waitForRequest(asksFor);
  await page.goto(GERMANY_VIEW);
  expect(parameters(await again)).toEqual(["temperature_c"]);
  await expect(picker(page).getByRole("radio", { name: "Temp" })).toBeChecked();
});

/** The stations' time for a link's frame, `20261011T0115Z`: the ten minutes it is in. */
const measuredBy = (frame: string) => `${frame.slice(0, 12)}0Z`;

test("a hand on the timeline loads the stations for every past step once, ten minutes apart, and the steps draw from them", async ({ page }) => {
  expect(askedAt(await openWithStations(page))).toBeNull();
  const asked: (string | null)[] = [];
  page.on("request", (request) => { if (asksFor(request)) asked.push(askedAt(request)); });
  const first = Number(await timeline(page).getAttribute("aria-valuenow"));
  await timeline(page).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(timeline(page)).toHaveAttribute("aria-valuenow", String(first - 1));
  // Two hours, both ends counted, or one fewer where they fall between.
  await expect.poll(() => asked.length).toBeGreaterThanOrEqual(12);
  await page.waitForTimeout(1000);
  expect(new Set(asked).size).toBe(asked.length);
  expect(asked.length).toBeLessThanOrEqual(14);
  for (const at of asked) expect(at).toMatch(/:\d0:00\.000Z$/);

  // All of it held: back through the past, and to now, asks for nothing.
  const loaded = asked.length;
  for (let i = 0; i < 6; i += 1) await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(1000);
  const frame = new URL(page.url()).searchParams.get("t")!;
  expect(asked.filter(Boolean).map((at) => asFrame(at!))).toContain(measuredBy(frame));
  await page.getByRole("button", { name: "Back to now" }).click();
  await page.waitForTimeout(1000);
  expect(asked.length).toBe(loaded);
});

test("another parameter chosen away from now is loaded for the past as well", async ({ page }) => {
  await openWithStations(page);
  await timeline(page).focus();
  await page.keyboard.press("ArrowLeft");
  const temperatures: (string | null)[] = [];
  page.on("request", (request) => {
    if (asksFor(request) && parameters(request)[0] === "temperature_c") temperatures.push(askedAt(request));
  });
  await picker(page).getByRole("radio", { name: "Temp" }).click();
  await expect.poll(() => temperatures.length).toBeGreaterThanOrEqual(12);
});

test("with the stations on, playback keeps to the past", async ({ page }) => {
  await openWithStations(page);
  const now = Number(await timeline(page).getAttribute("aria-valuenow"));
  await playButton(page).click();
  const seen = new Set<number>();
  await expect.poll(async () => {
    seen.add(Number(await timeline(page).getAttribute("aria-valuenow")));
    return seen.size;
  }, { timeout: 20_000, intervals: [100] }).toBeGreaterThan(5);
  expect(Math.max(...seen)).toBeLessThanOrEqual(now);
  expect(Math.min(...seen)).toBeLessThan(now - 10);
  await playButton(page).click();
});

test("a forecast frame asks for nothing new and greys the newest stations, which no station has measured", async ({ page }) => {
  await openWithStations(page);
  const opacity = () => page.evaluate(() => (window as any).lm.getCurrentMap().getAllLayers()
    .find((layer: any) => layer.getZIndex() === 150).getOpacity());
  expect(await opacity()).toBe(1);
  // The past is loaded ahead as the timeline is touched; the newest and the forecast's are not asked for.
  const newest = await page.evaluate(() => (window as any).radar.getMostRecentObservation() * 1000);
  let asked = false;
  page.on("request", (request) => {
    const at = askedAt(request);
    if (asksFor(request) && (!at || Date.parse(at) > newest)) asked = true;
  });
  await timeline(page).focus();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowRight");
  // Still reachable: the stations do not keep the needle out of the forecast.
  await expect(timeline(page)).toHaveAttribute("aria-valuetext", /^\+/);
  await expect.poll(opacity).toBeLessThan(1);
  // Past the debounce.
  await page.waitForTimeout(1000);
  expect(asked).toBe(false);
  await expect(page.locator(".strip .no-sweep")).toHaveCount(0);

  await page.keyboard.press("Home");
  await expect.poll(opacity).toBe(1);
});

test("the stations are asked for with room for DWD's delay", async ({ page }) => {
  const request = await openWithStations(page);
  expect(Number(new URL(request.url()).searchParams.get("max_age_minutes"))).toBeGreaterThanOrEqual(90);
});

test("tapping a station opens its name, its state, height and when it measured, and its values", async ({ page }) => {
  await openWithStations(page);
  await expect.poll(() => someStation(page), { timeout: 10_000 }).not.toBeNull();
  const station = (await someStation(page))!;
  await page.mouse.click(station.x, station.y);
  const panel = page.getByRole("region", { name: station.name });
  await expect(panel).toBeVisible();
  await expect(panel.getByText(/^[^·]+ · \d+ m · measured \d\d:\d\d$/)).toBeVisible();
  // Its newest values first, in the line of facts under the title.
  await expect(panel.locator(".stats").getByText("Wind direction", { exact: true })).toBeVisible();
  // The speed as measured, the knots a barb is drawn in under it.
  await expect(panel.getByText(/^\d+\.\d m\/s$/).first()).toBeVisible();
  await expect(panel.getByText(/^\d+ kt$/).first()).toBeVisible();
  await expect(panel.getByText("Data: Deutscher Wetterdienst (CC BY 4.0)")).toBeVisible();
});

test("a station that is down is marked, and its sheet says so and when it last measured", async ({ page }) => {
  await page.route(/\/stations$/, (route) => route.fulfill({ json: {
    type: "FeatureCollection",
    features: [{
      type: "Feature", id: "09999", geometry: { type: "Point", coordinates: [10, 50.5] },
      properties: { station: "09999", name: "Silent", state: "Hessen", elevation_m: 400, source: "dwd", country: "DE", interval_minutes: 10, datasets: ["wind"] },
    }],
  } }));
  await openWithStations(page);
  const mark = () => page.evaluate(() => {
    const map = (window as any).lm.getCurrentMap();
    const feature = map.getAllLayers().find((layer: any) => layer.getZIndex() === 150).getSource().getFeatureById("09999");
    if (!feature) return null;
    const rect = map.getViewport().getBoundingClientRect();
    const [x, y] = map.getPixelFromCoordinate(feature.getGeometry().getCoordinates());
    return { x: rect.left + x, y: rect.top + y };
  });
  await expect.poll(mark, { timeout: 10_000 }).not.toBeNull();
  const at = (await mark())!;
  await page.mouse.click(at.x, at.y);
  const panel = page.getByRole("region", { name: "Silent" });
  await expect(panel).toContainText("This station is not reporting.");
  await expect(panel).toContainText(/Last measurement: .*\d\d:\d\d\./);
  await expect(panel.locator(".stats")).toHaveCount(0);
});

test("a station's sheet charts what it measured, summed up, over the period chosen", async ({ page }) => {
  const asked: string[] = [];
  await page.route(/\/stations\/\d+\/observations/, (route) => {
    const url = new URL(route.request().url());
    asked.push(url.searchParams.get("since")!);
    const since = Date.parse(url.searchParams.get("since")!);
    const observations = Array.from({ length: 144 }, (_, i) => ({
      observed_at: new Date(since + (i + 1) * 600_000).toISOString(),
      temperature_c: 10 + (i % 6),
      temperature_max_c: 10.5 + (i % 6),
      temperature_min_c: 9.5 + (i % 6),
      dew_point_c: 6,
      precipitation_mm: i % 12 === 0 ? 0.4 : 0,
      wind_speed_m_s: 2,
      gust_m_s: 5,
      wind_direction_deg: 220,
    }));
    return route.fulfill({ json: { station: { type: "Feature", id: "x", geometry: { type: "Point", coordinates: [0, 0] }, properties: {} }, observations } });
  });
  await openWithStations(page);
  await expect.poll(() => someStation(page), { timeout: 10_000 }).not.toBeNull();
  const station = (await someStation(page))!;
  await page.mouse.click(station.x, station.y);
  const panel = page.getByRole("region", { name: station.name });
  await expect(panel.getByRole("img", { name: /^Temperature and dew point over the period/ })).toBeAttached();
  // Each caption leads with the figure it is read for, in its unit, and
  // what sums the period up in that unit beside it.
  const resting = (name: string) => panel.locator("figcaption", { hasText: name }).locator(".state:not(.reading)");
  await expect(resting("Temperature and dew point").locator(".figure")).toHaveText(/^\d+\.\d°C$/);
  await expect(resting("Temperature and dew point").locator(".summary")).toContainText("max 15.5 · min 9.5");
  // An amount's figure is its total.
  await expect(resting("Precipitation").locator(".figure")).toHaveText(/^\d+\.\dmm$/);
  await expect(resting("Wind and gusts").locator(".summary")).toContainText("peak gust 5.0");
  // Measured only: no sunshine, humidity or pressure in this answer, so no panels for them.
  await expect(panel.locator("figcaption", { hasText: "Humidity" })).toHaveCount(0);

  // The plots run the sheet's width, drawn at it rather than scaled into it.
  const history = (await panel.locator(".history").boundingBox())!;
  const chart = (await panel.locator(".history svg").first().boundingBox())!;
  expect(chart.width).toBeGreaterThan(history.width - 1);
  expect(await panel.locator(".history svg").first().getAttribute("viewBox")).toBe(`0 0 ${Math.round(chart.width)} ${Math.round(chart.height)}`);

  // A finger dragged sideways along a panel puts a line on one moment, its
  // values in every caption, and leaves it there when let go.
  const reading = (name: string) => panel.locator("figcaption", { hasText: name }).locator(".state.reading");
  await panel.locator(".history").evaluate((history, box) => {
    const fire = (type: string, x: number) => history.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: 9, pointerType: "touch", isPrimary: true, clientX: x, clientY: box.y + box.height / 2,
    }));
    fire("pointerdown", box.x + box.width * 0.3);
    for (let share = 0.32; share <= 0.5; share += 0.03) fire("pointermove", box.x + box.width * share);
    fire("pointerup", box.x + box.width * 0.5);
  }, chart);
  await expect(reading("Temperature and dew point").locator(".figure")).toHaveText(/^\d+\.\d°C$/);
  await expect(reading("Temperature and dew point").locator(".summary")).toHaveText(/^\d\d:\d\d · dew point 6\.0 °C$/);
  await expect(panel.locator(".history .cursor")).not.toHaveCount(0);
  await expect(reading("Wind and gusts").locator(".figure")).toHaveText("2.0m/s");
  await expect(reading("Wind and gusts").locator(".summary")).toHaveText(/^\d\d:\d\d · gust 5\.0 m\/s$/);

  // Six days further back for a week than for a day.
  await panel.getByRole("radio", { name: "7 days" }).click();
  await expect.poll(() => asked.length).toBe(2);
  const further = (Date.parse(asked[0]) - Date.parse(asked[1])) / 3_600_000;
  expect(further).toBeGreaterThan(143.9);
  expect(further).toBeLessThan(144.1);
});

test("with the stations on, the map credits DWD", async ({ page }) => {
  await openWithStations(page);
  await expect(page.locator(".ol-attribution")).toContainText("DWD");
});

/** The bounding boxes of what is stacked over the player, bottom first. */
const below = (a: { y: number; height: number }, b: { y: number }) => a.y + a.height <= b.y;

test("the picker floats over the player, which does not grow, and what stacks over the player stands on it", async ({ page }) => {
  await openRadar(page, GERMANY_VIEW);
  const player = page.locator(".timeslider");
  await settled(player);
  const before = (await player.boundingBox())!.height;
  await toggle(page).click();
  const pill = page.locator(".stationPicker");
  await settled(pill);
  expect((await player.boundingBox())!.height).toBe(before);
  const [box, tray] = [(await pill.boundingBox())!, (await player.boundingBox())!];
  expect(below(box, tray)).toBe(true);
  expect(tray.y - (box.y + box.height)).toBeLessThan(16);

  // "Back to now" over it, not on it.
  await timeline(page).focus();
  await page.keyboard.press("ArrowLeft");
  const back = page.getByRole("button", { name: "Back to now" });
  await settled(back);
  expect(below((await back.boundingBox())!, (await pill.boundingBox())!)).toBe(true);

  // Off, the picker goes and Back to now comes down to the player.
  await toggle(page).click();
  await expect(pill).toHaveCount(0);
  await settled(back);
  const lowered = (await back.boundingBox())!;
  expect((await player.boundingBox())!.y - (lowered.y + lowered.height)).toBeLessThan(16);
});

test("the picker stands on a notice strip over the player", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("layerStations", "true"));
  await openRadar(page, "/?layer=radar&latLonZ=37.98000,23.73000,10.00");
  const pill = page.locator(".stationPicker");
  await settled(pill);
  const strip = page.locator(".strip-dock");
  await expect(page.getByText("No radar here yet")).toBeVisible();
  await settled(strip);
  // The strip is about the map, the picker about how it is read: the strip next to the player.
  expect(below((await pill.boundingBox())!, (await strip.boundingBox())!)).toBe(true);
});

test.describe("on a phone", () => {
  test.skip(({ isMobile }) => !isMobile, "the room a phone's player has");

  test("the picker fits the screen, scrolls sideways where it must, and keeps clear of the player and the credits", async ({ page }) => {
    await openWithStations(page);
    const pill = page.locator(".stationPicker");
    await settled(pill);
    const box = (await pill.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(below(box, (await page.locator(".timeslider").boundingBox())!)).toBe(true);
    const credits = page.locator(".ol-attribution");
    if (await credits.isVisible()) expect(overlaps((await credits.boundingBox())!, box)).toBe(false);
    // Where every parameter does not fit, the row scrolls and says so.
    const scroller = pill.locator(".scroller");
    if (await scroller.evaluate((element) => element.scrollWidth > element.clientWidth)) {
      await expect(scroller).toHaveClass(/fade-end/);
    }
    for (const choice of await picker(page).getByRole("radio").all()) {
      // Not cut short with an ellipsis.
      expect(await choice.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
    }
  });
});

for (const [what, answer] of [
  ["a backend without stations (404)", { status: 404, json: { detail: "Not Found" } }],
  ["an empty answer", { status: 200, json: { type: "FeatureCollection", at: "2026-10-11T01:40:00Z", since: "2026-10-11T00:40:00Z", features: [] } }],
] as const) {
  test(`${what} leaves the stations on and empty, with no error`, async ({ page }) => {
    await page.route("**/stations/observations**", (route) => route.fulfill(answer));
    await page.addInitScript(() => localStorage.setItem("layerStations", "true"));
    await openRadar(page, GERMANY_VIEW);
    await settled(picker(page));
    await expect(status(page)).toHaveAttribute("title", "No observations");
    await page.waitForTimeout(500);
    await expect(page.locator("sl-alert[open]")).toHaveCount(0);
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
  });
}

const AUSTRIA = "/?layer=radar&latLonZ=47.10000,15.40000,10.00";
const pillNames = (page: Page) => page.locator(".pills > button").allInnerTexts();
const note = (page: Page) => page.getByRole("alert").filter({ hasText: "only cover Germany" });

test("over a map without Germany the pill is last and greyed, and says the stations are not global yet", async ({ page }) => {
  await openRadar(page, AUSTRIA);
  await expect(toggle(page)).toHaveAttribute("aria-disabled", "true");
  expect((await pillNames(page)).at(-1)).toContain("Stations");
  // Forced: aria-disabled, which Playwright does not click, and which still says why.
  await toggle(page).click({ force: true });
  await expect(note(page)).toBeVisible();
  await settled(note(page));
  const box = (await note(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(below(box, (await toggle(page).boundingBox())!)).toBe(true);
  await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(note(page)).toHaveCount(0);

  // Germany in view again: first, and a switch.
  await page.evaluate(() => {
    const view = (window as any).lm.getCurrentMap().getView();
    view.setCenter([10 * 111319.49, 6522000]);
  });
  await expect(toggle(page)).toHaveAttribute("aria-disabled", "false");
  expect((await pillNames(page))[0]).toContain("Stations");
});

test.describe("to a reader outside Germany", () => {
  test.use({ geolocation: { latitude: 48.21, longitude: 16.37 }, permissions: ["geolocation"] });

  test("the pill is greyed over Germany too", async ({ page }) => {
    await noGeocoder(page);
    await openRadar(page, GERMANY_VIEW);
    await expect(toggle(page)).toHaveAttribute("aria-disabled", "true");
    expect((await pillNames(page)).at(-1)).toContain("Stations");
  });
});

test.describe("by default", () => {
  test.beforeEach(({ page }) => page.addInitScript(() => {
    if (sessionStorage.getItem("stationsAuto")) return;
    sessionStorage.setItem("stationsAuto", "default");
    localStorage.removeItem("stationsAuto");
  }));

  test("the stations come on over a dry Germany, and switched off they stay off", async ({ page }) => {
    await openRadar(page, GERMANY_VIEW);
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "true");
    await expect(picker(page)).toBeVisible();
    // Not the reader's own choice, so not kept as one.
    expect(await page.evaluate(() => localStorage.getItem("layerStations"))).toBeNull();

    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
    expect(await page.evaluate(() => localStorage.getItem("stationsAuto"))).toBe("false");
    await page.goto(GERMANY_VIEW);
    await settled(timeline(page));
    await page.waitForTimeout(3000);
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  });

  test("a link with the stations off shows them off", async ({ page }) => {
    await openRadar(page, `${GERMANY_VIEW}&overlays=cells,-stations`);
    await page.waitForTimeout(3000);
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  });

  test("they stay off over a map that is not mostly Germany", async ({ page }) => {
    await openRadar(page, "/?layer=radar&latLonZ=47.00000,2.50000,6.50");
    await page.waitForTimeout(3000);
    await expect(toggle(page)).toHaveAttribute("aria-pressed", "false");
  });
});
