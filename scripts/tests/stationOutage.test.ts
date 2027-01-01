import assert from "node:assert/strict";
import test from "node:test";
import { measures, outageOf, silentCountries, silentInView, silentStations } from "../../src/lib/stationOutage.ts";
import type { StationFeature } from "../../src/lib/stationOutage.ts";

const station = (id: string, country: string | undefined, datasets = ["air_temperature"], at: [number, number] = [8, 47]): StationFeature => ({
  type: "Feature",
  id,
  geometry: { type: "Point", coordinates: at },
  properties: { station: id, name: id, source: "esoh", country, interval_minutes: 60, datasets },
});
const many = (country: string, count: number) => Array.from({ length: count }, (_, i) => station(`${country}${i}`, country));
const ids = (stations: StationFeature[]) => stations.map(({ id }) => id);

test("a station that is listed and has not reported is silent", () => {
  assert.deepEqual(ids(silentStations(many("CH", 3), new Set(["CH0", "CH2"]))), ["CH1"]);
});

test("a station that measures nothing asked for is not judged", () => {
  assert.deepEqual(silentStations([station("sun", "DE", ["solar"])], new Set()), []);
});

test("a country is silent when most of its stations are", () => {
  const listed = [...many("CH", 4), ...many("NO", 4)];
  assert.deepEqual(outageOf(listed, new Set(["CH0", "NO0", "NO1"])).countries, ["CH"]);
});

test("one or two stations say nothing about their country", () => {
  const listed = many("LI", 2);
  assert.deepEqual(silentCountries(listed, listed), []);
});

test("a station without a country is silent for itself alone", () => {
  const listed = ["a", "b", "c"].map((id) => station(id, undefined));
  const outage = outageOf(listed, new Set());
  assert.equal(outage.silent.length, 3);
  assert.deepEqual(outage.countries, []);
});

test("nothing is silent when every station reports", () => {
  assert.deepEqual(outageOf(many("CH", 3), new Set(["CH0", "CH1", "CH2"])), { silent: [], countries: [] });
});

test("a silent country is in view where one of its stations is", () => {
  const outage = outageOf(many("CH", 3), new Set());
  assert.equal(silentInView(outage, [5, 45, 11, 48]), true);
  assert.equal(silentInView(outage, [9, 50, 14, 54]), false);
});

test("a lone silent station in view is not its country's outage", () => {
  const outage = outageOf(many("NO", 4), new Set(["NO0", "NO1", "NO2"]));
  assert.equal(outage.silent.length, 1);
  assert.equal(silentInView(outage, [5, 45, 11, 48]), false);
});

test("a station measures a choice by the datasets its service names", () => {
  const dwd = (datasets: string[]) => ({ source: "dwd" as const, datasets });
  const esoh = (datasets: string[]) => ({ source: "esoh" as const, datasets });
  assert.equal(measures("wind", dwd(["wind"])), true);
  assert.equal(measures("wind", dwd(["precipitation"])), false);
  assert.equal(measures("humidity", dwd(["air_temperature"])), true);
  assert.equal(measures("wind", esoh(["wind_speed"])), true);
  assert.equal(measures("humidity", esoh(["air_temperature"])), false);
  assert.equal(measures("temperature", esoh(["air_temperature"])), true);
  // A state's own rain gauge names its one dataset as Germany's service does.
  const gauge = { source: "lanuk" as const, datasets: ["precipitation"] };
  assert.equal(measures("precipitation", gauge), true);
  assert.equal(measures("wind", gauge), false);
});
