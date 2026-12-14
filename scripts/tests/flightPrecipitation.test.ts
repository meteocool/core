import assert from "node:assert/strict";
import test from "node:test";
import { airAt } from "../../src/lib/studio/flight/weather.ts";
import {
  blend, CLASS, cellWeight, classAtPixel, DRY, fallingOf, hailFallSpeed, hailSizeMm, kindOf, tilePixelOf,
} from "../../src/lib/studio/flight/precipitation.ts";
import type { CellFlags } from "../../src/lib/studio/flight/precipitation.ts";
import { STANDARD } from "../../src/lib/studio/flight/fidelity.ts";
import { glassWeather } from "../../src/lib/studio/flight/glass.ts";
import { streakLayers } from "../../src/layers/weatherPass.ts";

const near = (a: number, b: number, tolerance: number) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b} ± ${tolerance}`);

/** The air in an echo of `dbz` everywhere, at a height, with the ground `offset` degrees from standard. */
const air = (dbz: number, altitude = 1000, offset = 0) => airAt(() => dbz, altitude, 500, offset);
const cell = (over: Partial<CellFlags> = {}): CellFlags => ({ hail: 0, heavyRain: false, gustKmh: 0, distanceKm: 0, reachKm: 8, ...over });

test("with no class and no cell the answer is today's inference from the echo, and nothing else", () => {
  for (const [dbz, altitude] of [[45, 1000], [58, 1000], [40, 7000], [10, 1000]] as const) {
    const a = air(dbz, altitude);
    const falling = fallingOf({ air: a, klass: null, cell: null });
    assert.equal(falling.rain, a.rain);
    assert.equal(falling.hail, a.hail);
    assert.equal(falling.ice, a.ice);
    assert.deepEqual([falling.drizzle, falling.snow, falling.sleet, falling.graupel], [0, 0, 0, 0]);
  }
  // A class that could not say is no class at all.
  assert.deepEqual(fallingOf({ air: air(45), klass: 1, cell: null }), fallingOf({ air: air(45), klass: null, cell: null }));
  assert.deepEqual(fallingOf({ air: air(45), klass: 0, cell: null }), fallingOf({ air: air(45), klass: null, cell: null }));
});

test("without a class, rain below freezing glazes only weakly and only just under zero, and is not called freezing rain", () => {
  // Seven hundred metres up, -5 degrees at the aircraft: the model's rain is still liquid there.
  const cold = air(45, 700, -15.5);
  near(cold.temperature, -5, 0.1);
  const unclassed = fallingOf({ air: cold, klass: null, cell: null });
  assert.ok(unclassed.rain > 0.3, `${unclassed.rain}`);
  assert.equal(unclassed.glaze, 0);
  assert.notEqual(kindOf(unclassed), "freezingRain");
  // The same air with the class saying rain glazes fully.
  assert.ok(fallingOf({ air: cold, klass: CLASS.rain, cell: null }).glaze > 0.9);
  // Just under freezing (-1.5 degrees) it is weak, below the half that makes freezing rain.
  const brief = fallingOf({ air: air(45, 700, -12), klass: null, cell: null });
  assert.ok(brief.glaze > 0.2 && brief.glaze < 0.5, `${brief.glaze}`);
  assert.notEqual(kindOf(brief), "freezingRain");
});

test("drizzle is the class's drizzle, and rain below freezing glazes on the glass", () => {
  const drizzle = fallingOf({ air: air(35), klass: CLASS.drizzle, cell: null });
  assert.ok(drizzle.drizzle > 0.2 && drizzle.rain === 0);
  assert.equal(kindOf(drizzle), "drizzle");
  // Seven hundred metres up with the ground at -3 degrees: -2.5 degrees at the aircraft.
  const cold = fallingOf({ air: air(45, 700, -18), klass: CLASS.rain, cell: null });
  assert.ok(cold.glaze > 0.9, `${cold.glaze}`);
  assert.equal(kindOf(cold), "freezingRain");
  assert.equal(fallingOf({ air: air(45, 700, 0), klass: CLASS.rain, cell: null }).glaze, 0);
});

test("snow in the class turns to rain where it is warm, and sleet is sleet near freezing", () => {
  const snow = fallingOf({ air: air(35, 2000, -10), klass: CLASS.snow, cell: null });
  assert.ok(snow.snow > 0.3 && snow.rain === 0);
  assert.equal(kindOf(snow), "snow");
  const melted = fallingOf({ air: air(35, 500, 0), klass: CLASS.snow, cell: null });
  assert.ok(melted.rain > 0.3 && melted.snow === 0);
  const sleet = fallingOf({ air: air(35, 1200, -8), klass: CLASS.sleet, cell: null });
  assert.equal(kindOf(sleet), "sleet");
  assert.equal(kindOf(fallingOf({ air: air(35, 1000, -8), klass: CLASS.graupel, cell: null })), "graupel");
});

test("anything solid is crystals, not flakes, in the deep cold, and the ground's class is not believed far below that", () => {
  const crystals = fallingOf({ air: air(30, 6000, 0), klass: CLASS.snow, cell: null });
  assert.equal(crystals.snow, 0);
  assert.ok(crystals.ice > 0.2);
  assert.deepEqual(fallingOf({ air: air(30, 9000), klass: CLASS.rain, cell: null }), fallingOf({ air: air(30, 9000), klass: null, cell: null }));
});

test("hail in the class, or a cell's flag, makes hail, and the flag sets how large", () => {
  const classed = fallingOf({ air: air(50, 3000), klass: CLASS.hail, cell: null });
  assert.ok(classed.hail > 0.3);
  const severe = fallingOf({ air: air(56, 3000), klass: CLASS.hail, cell: cell({ hail: 2 }) });
  assert.equal(kindOf(severe), "largeHail");
  assert.ok(severe.hailMm >= 25);
  const moderate = fallingOf({ air: air(50, 1000), klass: null, cell: cell({ hail: 1 }) });
  assert.ok(moderate.hail >= 0.5 && moderate.hailMm >= 12);
  assert.equal(kindOf({ ...DRY, hail: moderate.hail, hailMm: moderate.hailMm }), "smallHail");
});

test("a heavy rain flag makes heavy rain, and a cell's weather fades out beyond its reach", () => {
  const heavy = fallingOf({ air: air(38), klass: CLASS.rain, cell: cell({ heavyRain: true }) });
  assert.ok(heavy.heavy >= 0.85 && heavy.rain >= 0.7);
  assert.equal(kindOf(heavy), "heavyRain");
  const far = fallingOf({ air: air(30), klass: CLASS.rain, cell: cell({ heavyRain: true, distanceKm: 17 }) });
  assert.equal(far.heavy, 0);
  near(cellWeight(8, 8), 1, 1e-9);
  near(cellWeight(12, 8), 0.5, 1e-9);
  assert.equal(cellWeight(16, 8), 0);
  assert.equal(cellWeight(1, 0), 0);
});

test("dry air is no kind, and blending moves every field the same share of the way", () => {
  assert.equal(kindOf(DRY), "none");
  const wet = fallingOf({ air: air(50), klass: CLASS.rain, cell: null });
  const halfway = blend(DRY, wet, 0.5);
  near(halfway.rain, wet.rain / 2, 1e-12);
  assert.deepEqual(blend(DRY, wet, 1), wet);
  assert.deepEqual(blend(DRY, wet, 0), DRY);
});

test("larger hail is larger and falls faster, and is held between 5 and 70 mm", () => {
  assert.ok(hailSizeMm(62, 0) > hailSizeMm(56, 0));
  assert.equal(hailSizeMm(0, 0), 5);
  assert.equal(hailSizeMm(90, 0), 70);
  assert.equal(hailSizeMm(null, 0), 8);
  near(hailFallSpeed(10), 14, 1e-9);
  assert.ok(hailFallSpeed(50) > hailFallSpeed(10));
});

test("a point finds its pixel in the tile the service cuts, counted from the bottom as it counts", () => {
  // Berlin at zoom 6: web tile 34, 20, which the service numbers 34, 43 from the bottom.
  const berlin = tilePixelOf(13.405, 52.52);
  assert.deepEqual([berlin.z, berlin.x, berlin.y, berlin.tmsY], [6, 34, 20, 43]);
  assert.ok(berlin.px >= 0 && berlin.px < 512 && berlin.py >= 0 && berlin.py < 512);
  // The same point a little east is in the same tile, further along its row.
  assert.ok(tilePixelOf(13.5, 52.52).px > berlin.px);
  // Past the edge of the map is held to it.
  assert.equal(tilePixelOf(200, 0).x, 63);
});

test("a tile's byte is the class, and a pixel outside it or a zero is no class", () => {
  const raster = { width: 2, height: 2, values: Uint8Array.from([0, 3, 7, 4]) };
  assert.equal(classAtPixel(raster, 1, 0), 3);
  assert.equal(classAtPixel(raster, 0, 1), 7);
  assert.equal(classAtPixel(raster, 0, 0), null);
  assert.equal(classAtPixel(raster, 2, 0), null);
  assert.equal(classAtPixel(raster, 0, -1), null);
});

const layersOf = (falling: ReturnType<typeof fallingOf>, fidelity: { high: boolean; quality: number; extra: number }) => (
  streakLayers(falling, fidelity).map(({ layer, count }) => ({ high: layer.high === true, count }))
);

test("the dear layers of rain are drawn only with high fidelity, and every layer grows with its room", () => {
  const rain = fallingOf({ air: air(45), klass: CLASS.rain, cell: null });
  const standard = layersOf(rain, STANDARD);
  assert.ok(standard.length > 0 && standard.every(({ high }) => !high));
  const full = layersOf(rain, { high: true, quality: 1, extra: 1 });
  assert.ok(full.some(({ high }) => high));
  const some = layersOf(rain, { high: true, quality: 1, extra: 0.25 });
  assert.equal(some.length, full.length);
  assert.ok(some.reduce((sum, { count }) => sum + count, 0) < full.reduce((sum, { count }) => sum + count, 0));
  assert.deepEqual(layersOf(DRY, { high: true, quality: 1, extra: 1 }), []);
});

test("the glass shows snow, glaze, the hail's size and the drops' size from what falls", () => {
  const drizzle = glassWeather(fallingOf({ air: air(35), klass: CLASS.drizzle, cell: null }));
  const heavy = glassWeather(fallingOf({ air: air(38), klass: CLASS.rain, cell: cell({ heavyRain: true }) }));
  assert.ok(drizzle.drop < 1 && heavy.drop > 1);
  const snow = glassWeather(fallingOf({ air: air(35, 2000, -10), klass: CLASS.snow, cell: null }));
  assert.ok(snow.snow > 0.3 && snow.glaze === 0);
  assert.ok(glassWeather(fallingOf({ air: air(45, 700, -18), klass: CLASS.rain, cell: null })).glaze > 0.9);
  assert.equal(glassWeather(DRY).hailMm, 10);
  assert.deepEqual(glassWeather(DRY), { snow: 0, glaze: 0, hailMm: 10, drop: 1 });
});
