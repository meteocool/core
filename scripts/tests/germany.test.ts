import assert from "node:assert/strict";
import test from "node:test";
import { inGermany, mostlyGermany, stationsAtHome, stationsOfferedAt, touchesGermany } from "../../src/lib/germany.ts";

type View = [number, number, number, number];
const HESSE: View = [8, 50, 10, 51.2];
const AUSTRIA: View = [13.5, 46.6, 16.5, 47.9];
/** Germany fills the upper left corner only. */
const ALPS: View = [9.5, 44, 15, 48.2];
const MUNICH: [number, number] = [48.14, 11.58];
const VIENNA: [number, number] = [48.21, 16.37];

test("towns on either side of the border are told apart", () => {
  for (const [name, lon, lat] of [["Aachen", 6.08, 50.775], ["Görlitz", 14.987, 51.15], ["Konstanz", 9.175, 47.66],
    ["Helgoland", 7.89, 54.18], ["List auf Sylt", 8.437, 55.018], ["Borkum", 6.65, 53.59], ["Zugspitze", 10.985, 47.421]] as const) {
    assert.ok(inGermany(lon, lat), name);
  }
  for (const [name, lon, lat] of [["Strasbourg", 7.75, 48.573], ["Basel", 7.588, 47.557], ["Salzburg", 13.045, 47.8],
    ["Maastricht", 5.69, 50.85], ["Innsbruck", 11.4, 47.27], ["Vienna", 16.37, 48.21]] as const) {
    assert.ok(!inGermany(lon, lat), name);
  }
});

test("a view touches Germany inside it, around it and across its border, and not outside", () => {
  assert.ok(touchesGermany(HESSE));
  assert.ok(touchesGermany([-30, 30, 50, 70]));
  assert.ok(touchesGermany(ALPS));
  assert.ok(!touchesGermany(AUSTRIA));
});

test("a view is mostly Germany only where more than half of it is", () => {
  assert.ok(mostlyGermany(HESSE));
  assert.ok(!mostlyGermany(ALPS));
  assert.ok(!mostlyGermany([-30, 30, 50, 70]));
});

test("the stations are offered unless the reader or all of the map is outside Germany", () => {
  assert.ok(stationsOfferedAt(null, null));
  assert.ok(stationsOfferedAt(null, HESSE));
  assert.ok(stationsOfferedAt(MUNICH, ALPS));
  assert.ok(!stationsOfferedAt(MUNICH, AUSTRIA));
  assert.ok(!stationsOfferedAt(VIENNA, HESSE));
  assert.ok(!stationsOfferedAt(null, AUSTRIA));
});

test("they come on by themselves to a reader in Germany or over a map mostly of it, where offered", () => {
  assert.ok(stationsAtHome(null, HESSE));
  assert.ok(stationsAtHome(MUNICH, ALPS));
  assert.ok(!stationsAtHome(null, ALPS));
  assert.ok(!stationsAtHome(VIENNA, HESSE));
  assert.ok(!stationsAtHome(MUNICH, AUSTRIA));
  assert.ok(!stationsAtHome(null, null));
});
