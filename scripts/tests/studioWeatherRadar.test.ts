import assert from "node:assert/strict";
import test from "node:test";
import { rvp6ToDbz } from "../../src/lib/cmap_utils.ts";
import { destination } from "../../src/lib/studio/flight/geo.ts";
import { levelFlight } from "../../src/lib/studio/flight/physics.ts";
import type { Telemetry } from "../../src/lib/studio/flight/pilot.ts";
import { drawNd, ndArc, RINGS_NM } from "../../src/components/studio/flight/instruments.ts";
import { tileBox, tilesOver, tileZoom } from "../../src/components/studio/flight/minimap.ts";
import type { Chart } from "../../src/components/studio/flight/minimap.ts";
import { WeatherRadar, WXR_STEPS, wxrTable } from "../../src/components/studio/flight/weatherRadar.ts";

const NM = 1852;
const near = (a: number, b: number, tolerance: number) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b} ± ${tolerance}`);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A context that writes down what is done with it. */
function recorder(): { context: CanvasRenderingContext2D; calls: Array<[string, ...unknown[]]> } {
  const calls: Array<[string, ...unknown[]]> = [];
  const context = new Proxy({}, {
    get: (_target, name: string) => (name === "measureText" ? () => ({ width: 20 }) : (...args: unknown[]) => { calls.push([name, ...args]); }),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  return { context, calls };
}

/** A radar whose tiles come at once, each a name, and whose picture is laid on a recording canvas. */
function radar() {
  const asked: string[] = [];
  const { context, calls } = recorder();
  const canvas = { width: 0, height: 0, getContext: () => context };
  const weather = new WeatherRadar<CanvasImageSource>({
    load: (url) => {
      asked.push(url);
      return Promise.resolve(url as unknown as CanvasImageSource);
    },
    free: () => undefined,
    canvas: () => canvas,
  });
  return { weather, asked, calls, canvas };
}

test("the radar paints an echo at a point in an airliner's four steps, and nothing below the first", () => {
  const table = wxrTable();
  assert.equal(table.length, 256);
  assert.deepEqual(table[0], [0, 0, 0, 0]);
  const at = (dbz: number) => table[Math.round((dbz + 32.5) * 2)];
  assert.equal(rvp6ToDbz(Math.round((20 + 32.5) * 2)), 20);
  assert.deepEqual(at(19.5), [0, 0, 0, 0]);
  assert.deepEqual(at(20), WXR_STEPS[0][1]);
  assert.deepEqual(at(29.5), WXR_STEPS[0][1]);
  assert.deepEqual(at(30), WXR_STEPS[1][1]);
  assert.deepEqual(at(45), WXR_STEPS[2][1]);
  assert.deepEqual(at(50), WXR_STEPS[3][1]);
  assert.deepEqual(table[255], WXR_STEPS[3][1]);
  // Asked twice, the same table: painting a tile does not build one.
  assert.equal(wxrTable(), table);
});

test("with no radar frame on the map there is no picture, and the frames are asked for once a second", () => {
  const { weather } = radar();
  let asked = 0;
  const none = () => {
    asked += 1;
    return [];
  };
  assert.equal(weather.update(7.6, 42.1, 2, 80, none, 0), null);
  assert.equal(weather.update(7.6, 42.1, 2, 80, none, 500), null);
  assert.equal(asked, 1);
  weather.update(7.6, 42.1, 2, 80, none, 1000);
  assert.equal(asked, 2);
});

test("the map's tiles are laid north up round the aircraft, past the rim, and laid again only when due", async () => {
  const { weather, asked, calls, canvas } = radar();
  const frames = () => ["masked://1/{z}/{x}/{y}"];
  const [lon, lat, perNm] = [7.6, 42.1, 2];
  const first = weather.update(lon, lat, perNm, 80, frames, 0)!;
  // The tiles are on their way: an empty picture, the size of the rim and its margin, round the aircraft.
  assert.ok(first);
  assert.equal(first.size, canvas.width);
  assert.equal(first.size, 2 * Math.ceil(88 * perNm));
  assert.deepEqual([first.lon, first.lat, first.perNm], [lon, lat, perNm]);
  const chart: Chart = { lon, lat, heading: 0, headingUp: false, rangeNm: 88, radius: Math.ceil(88 * perNm) };
  const tiles = tilesOver(chart, tileZoom(chart));
  assert.deepEqual(asked, tiles.map(([z, x, y]) => `masked://1/${z}/${x}/${y}`));
  assert.equal(calls.filter(([name]) => name === "drawImage").length, 0);

  // They come: laid at the next turn, each where the map has it.
  await settle();
  weather.update(lon, lat, perNm, 80, frames, 100);
  assert.equal(calls.filter(([name]) => name === "drawImage").length, 0);
  weather.update(lon, lat, perNm, 80, frames, 300);
  const drawn = calls.filter(([name]) => name === "drawImage");
  assert.equal(drawn.length, tiles.length);
  const box = tileBox(chart, tiles[0]);
  assert.equal(drawn[0][1], asked[0]);
  near(drawn[0][2] as number, chart.radius + box.x, 1e-9);
  near(drawn[0][3] as number, chart.radius + box.y, 1e-9);

  // A few miles flown: the same picture, moved on the display, not laid again.
  const [aheadLon, aheadLat] = destination(lon, lat, 0, 5 * NM);
  const moved = weather.update(aheadLon, aheadLat, perNm, 80, frames, 2000)!;
  assert.deepEqual([moved.lon, moved.lat], [lon, lat]);
  assert.equal(calls.filter(([name]) => name === "drawImage").length, tiles.length);
  // Near the margin: laid again round where the aircraft is now.
  const [farLon, farLat] = destination(lon, lat, 0, 7 * NM);
  const again = weather.update(farLon, farLat, perNm, 80, frames, 2100)!;
  near(again.lat, farLat, 1e-12);
  assert.ok(calls.filter(([name]) => name === "drawImage").length > tiles.length);
  weather.dispose();
});

test("a new frame shows the last one's tiles until all of its own have come", async () => {
  const { weather, asked, calls } = radar();
  let frame = "masked://1/{z}/{x}/{y}";
  const frames = () => [frame];
  weather.update(7.6, 42.1, 2, 80, frames, 0);
  await settle();
  weather.update(7.6, 42.1, 2, 80, frames, 300);
  const laid = calls.filter(([name]) => name === "drawImage").length;
  frame = "masked://2/{z}/{x}/{y}";
  calls.length = 0;
  weather.update(7.6, 42.1, 2, 80, frames, 1300);
  // The new frame's tiles are asked for, the old ones drawn meanwhile.
  assert.ok(asked.some((url) => url.startsWith("masked://2/")));
  const drawn = calls.filter(([name]) => name === "drawImage");
  assert.equal(drawn.length, laid);
  assert.ok(drawn.every(([, picture]) => String(picture).startsWith("masked://1/")));
  await settle();
  calls.length = 0;
  weather.update(7.6, 42.1, 2, 80, frames, 1600);
  assert.ok(calls.filter(([name]) => name === "drawImage").every(([, picture]) => String(picture).startsWith("masked://2/")));
});

/** A flight at FL140 over the sea west of Corsica, heading east. */
function telemetry(storms: Telemetry["storms"] = []): Telemetry {
  const state = levelFlight(7.6, 42.1, 4267, 90, 150);
  return {
    state, ias: 150, mach: 0.5, time: 10, wind: null, storms, target: null, section: null,
  } as unknown as Telemetry;
}

test("the navigation display turns the radar's picture with the heading and moves it by the way flown since it was laid", () => {
  const { context, calls } = recorder();
  const flight = telemetry([{ lon: 7.9, lat: 42.1, tile: [8, 0, 0], peakDbz: 55, coarse: false } as Telemetry["storms"][number]]);
  const { perNm, cx, cy } = ndArc(320, 320);
  // Laid ten miles south of where the aircraft is now, at half the display's scale.
  const [lon, lat] = destination(7.6, 42.1, 180, 10 * NM);
  drawNd(context, 320, 320, flight, false, "classic", { canvas: "picture" as unknown as CanvasImageSource, lon, lat, size: 400, perNm: perNm / 2 });
  const translate = calls.find(([name, x, y]) => name === "translate" && x === cx && y === cy);
  assert.ok(translate);
  const rotate = calls.find(([name]) => name === "rotate")!;
  near(rotate[1] as number, -Math.PI / 2, 1e-9);
  const image = calls.find(([name, picture]) => name === "drawImage" && picture === "picture")!;
  // Twice as large on the display as laid, its middle ten miles south of the aircraft in the north-up frame.
  near(image[4] as number, 800, 1e-9);
  near((image[2] as number) + 400, 0, 0.05);
  near((image[3] as number) + 400, 10 * perNm, 0.1);
  // With the map's rain drawn, the listed storms are not painted over it: the screen's black and the strip ahead only.
  assert.equal(calls.filter(([name]) => name === "fillRect").length, 2);
  assert.equal(RINGS_NM[RINGS_NM.length - 1], 80);
});

test("where the map has no radar frame, the navigation display paints the listed storms", () => {
  const { context, calls } = recorder();
  const flight = telemetry([{ lon: 7.9, lat: 42.1, tile: [8, 0, 0], peakDbz: 55, coarse: false } as Telemetry["storms"][number]]);
  drawNd(context, 320, 320, flight, false, "classic", null);
  assert.equal(calls.filter(([name]) => name === "drawImage").length, 0);
  assert.equal(calls.filter(([name]) => name === "fillRect").length, 3);
});
