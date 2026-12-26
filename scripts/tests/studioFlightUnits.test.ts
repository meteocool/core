import assert from "node:assert/strict";
import test, { after, before } from "node:test";

/** How the flight writes its numbers (lib/studio/flight/units.ts): in the reader's units, and as their browser writes a number. */

let units: typeof import("../../src/lib/studio/flight/units.ts");
let settings: typeof import("../../src/lib/studio/flight/settings.ts");
const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, "navigator");

before(async () => {
  // A browser set to German: a comma for the decimals, a point between the thousands.
  Object.defineProperty(globalThis, "navigator", { value: { languages: ["de-DE", "en"] }, configurable: true });
  settings = await import("../../src/lib/studio/flight/settings.ts");
  units = await import("../../src/lib/studio/flight/units.ts");
});
after(() => {
  if (navigatorBefore) Object.defineProperty(globalThis, "navigator", navigatorBefore);
});

test("numbers are written as the browser's language writes them", () => {
  assert.equal(units.numberSaid(12345), "12.345");
  assert.equal(units.numberSaid(0.78, 2), "0,78");
  assert.equal(units.numberSaid(-0.02, 1), "0,0");
  assert.equal(units.numberSaid(-0.5, 1), "-0,5");
});

test("metric is what a first flight has, and heights, speeds and distances are written in it", () => {
  assert.equal(settings.DEFAULT_SETTINGS.units, "metric");
  assert.equal(units.unitsNow(), "metric");
  const said = units.unitWords("metric");
  assert.equal(said.speed(100), "360 km/h");
  assert.equal(said.height(10_668), "10.670 m");
  assert.equal(said.radio(12.3), "12 m");
  assert.equal(said.radio(123), "120 m");
  assert.equal(said.level(10_668), "10,7 km");
  assert.equal(said.distance(12_345), "12 km");
  assert.equal(said.distance(12_345, 18_520), "12,3 km");
  assert.equal(said.climb(-7.6), "8 m/s");
  assert.equal(said.sink(1.27), "1,3 m/s");
});

test("in a crew's units they are knots, feet, flight levels and nautical miles", () => {
  const said = units.unitWords("aviation");
  assert.equal(said.speed(100), "194 kt");
  assert.equal(said.height(10_668), "35.000 ft");
  assert.equal(said.radio(12.3), "40 ft");
  assert.equal(said.radio(123), "400 ft");
  assert.equal(said.level(10_668), "FL350");
  assert.equal(said.level(1000), "FL030");
  assert.equal(said.fineLevel(3500), "FL115");
  assert.equal(said.distance(18_520), "10 NM");
  assert.equal(said.climb(5.08), "1.000 fpm");
  assert.equal(units.levelOf(10_668), "FL350");
});

test("the bubble's size is written from an aircraft's to a storm's", () => {
  const said = units.unitWords("metric");
  assert.deepEqual([22, 86, 404, 1_500, 2_000, 12_000].map(said.reach), ["22 m", "86 m", "400 m", "1,5 km", "2 km", "12 km"]);
  assert.deepEqual([22, 404, 12_000].map(units.unitWords("aviation").reach), ["72 ft", "1.350 ft", "6,5 NM"]);
});

test("a map's names are written again when the units or the names are switched, and by nothing else", () => {
  const calls: Array<[string, boolean]> = [];
  const stop = units.onLabels((system, shown) => { calls.push([system, shown]); });
  settings.setFlightSetting("sunRays", false);
  settings.setFlightSetting("units", "aviation");
  settings.setFlightSetting("placeNames", false);
  stop();
  settings.setFlightSetting("units", "metric");
  assert.deepEqual(calls, [["metric", true], ["aviation", true], ["aviation", false]]);
  // A height as a map's label, in the browser's own way of writing it.
  assert.match(JSON.stringify(units.heightLabel(["get", "ele"], "metric")), /"locale":"de-DE".*" m"/);
  assert.match(JSON.stringify(units.heightLabel(["get", "ele"], "aviation")), /3\.28084.*" ft"/);
});
