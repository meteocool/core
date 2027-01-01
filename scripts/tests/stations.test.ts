import assert from "node:assert/strict";
import test from "node:test";
import {
  creditOf, DEFAULT_STATION_CHOICE, formatValue, parametersFor, placeOf, parseStationChoice, precipitationDbz, rainOf, resolutionAt,
  DRY_SHARE, STATION_CHOICES, stationsAt, stationsByDefault, stationsShown, stationsStale, temperatureColour, thinningCell, thinToGrid, valueOf, WET_SHARE, windOf,
} from "../../src/lib/stations.ts";
import type { ObservedProperties } from "../../src/lib/stations.ts";

const station = (values: Partial<ObservedProperties>): ObservedProperties => ({
  station: "02290",
  name: "Hohenpeißenberg",
  state: "Bayern",
  elevation_m: 977,
  datasets: [],
  observed_at: "2026-10-11T01:30:00Z",
  ...values,
});

test("the stations are shown when switched on, over the radar map", () => {
  assert.equal(stationsShown(true, "radar"), true);
});

test("switched off, the stations are not shown", () => {
  assert.equal(stationsShown(false, "radar"), false);
});

test("on another map, the stations are not shown even when switched on", () => {
  assert.equal(stationsShown(true, "lightning"), false);
  assert.equal(stationsShown(true, "cells3d"), false);
});

test("wind asks for its speed and direction, and nothing else", () => {
  assert.deepEqual(parametersFor("wind"), ["wind_speed_m_s", "wind_direction_deg"]);
});

test("gusts ask for the gust and its direction, and for what stands in for them at a station that reports by the hour", () => {
  assert.deepEqual(parametersFor("gusts"), ["gust_m_s", "gust_direction_deg", "gust_1h_m_s", "wind_direction_deg"]);
});

test("each value choice asks for its one parameter", () => {
  assert.deepEqual(parametersFor("temperature"), ["temperature_c"]);
  assert.deepEqual(parametersFor("precipitation"), ["precipitation_mm", "precipitation_1h_mm"]);
  assert.deepEqual(parametersFor("humidity"), ["humidity_pct"]);
  assert.deepEqual(parametersFor("pressure"), ["pressure_msl_hpa"]);
});

test("the choices are offered wind first, and wind is the default", () => {
  assert.deepEqual(STATION_CHOICES, ["wind", "gusts", "temperature", "precipitation", "humidity", "pressure"]);
  assert.equal(DEFAULT_STATION_CHOICE, "wind");
});

test("a stored choice is read back, and anything else is the default", () => {
  assert.equal(parseStationChoice("humidity"), "humidity");
  assert.equal(parseStationChoice("cloud_cover"), "wind");
  assert.equal(parseStationChoice(null), "wind");
});

const NEWEST = Date.UTC(2026, 9, 11, 1, 35) / 1000;

test("live, the stations asked for are the newest", () => {
  assert.equal(stationsAt(NEWEST, NEWEST), null);
});

test("on an observed frame in the past, the stations asked for are the ones from then", () => {
  assert.deepEqual(stationsAt(NEWEST - 1800, NEWEST), new Date((NEWEST - 1800) * 1000));
});

test("in a past window the stations asked for are the step's, its newest included", () => {
  assert.deepEqual(stationsAt(NEWEST, NEWEST, true), new Date(NEWEST * 1000));
  assert.deepEqual(stationsAt(NEWEST - 1800, NEWEST, true), new Date((NEWEST - 1800) * 1000));
  assert.equal(stationsAt(0, NEWEST, true), null);
});

test("on a forecast frame, the stations asked for are the newest", () => {
  assert.equal(stationsAt(NEWEST + 900, NEWEST), null);
});

test("on a forecast frame the stations are greyed; live and in the past they are not", () => {
  assert.equal(stationsStale(NEWEST + 300, NEWEST), true);
  assert.equal(stationsStale(NEWEST, NEWEST), false);
  assert.equal(stationsStale(NEWEST - 1800, NEWEST), false);
});

test("before the timeline has a grid, the stations are not greyed", () => {
  assert.equal(stationsStale(0, NEWEST), false);
  assert.equal(stationsStale(NEWEST + 300, 0), false);
});

test("before the timeline has a grid, the stations asked for are the newest", () => {
  assert.equal(stationsAt(0, 0), null);
  assert.equal(stationsAt(NEWEST - 600, 0), null);
});

test("a barb's wind is in knots, from the gust's own direction for gusts", () => {
  const values = station({ wind_speed_m_s: 5, wind_direction_deg: 280, gust_m_s: 10, gust_direction_deg: 260 });
  const wind = windOf("wind", values)!;
  assert.ok(Math.abs(wind.knots - 9.71922) < 1e-4);
  assert.equal(wind.fromDeg, 280);
  assert.equal(windOf("gusts", values)!.fromDeg, 260);
});

test("a bad wind leaves room for another station, and both readings of north share a barb", () => {
  const wind = (speed: number, from: number) => windOf("wind", station({ wind_speed_m_s: speed, wind_direction_deg: from }));
  for (const speed of [-1, 101, Infinity, NaN]) assert.equal(wind(speed, 90), null);
  for (const from of [-1, 361, Infinity, NaN]) assert.equal(wind(5, from), null);
  assert.ok(wind(100, 0));
  assert.deepEqual(wind(100, 360), wind(100, 0));
  assert.equal(wind(0, 0)?.knots, 0);
  assert.ok(windOf("gusts", station({ gust_1h_m_s: 150, wind_direction_deg: 360 })));
  assert.equal(windOf("gusts", station({ gust_m_s: 151, gust_direction_deg: 0 })), null);
});

test("a station without a speed or a direction gets no barb", () => {
  assert.equal(windOf("wind", station({ wind_speed_m_s: 3 })), null);
  assert.equal(windOf("gusts", station({ wind_speed_m_s: 3, wind_direction_deg: 90 })), null);
});

test("a value is the choice's own parameter, and missing when the station did not report it", () => {
  assert.equal(valueOf("temperature", station({ temperature_c: 7.3 })), 7.3);
  assert.equal(valueOf("pressure", station({ pressure_hpa: 905 })), null);
  assert.equal(valueOf("wind", station({ wind_speed_m_s: 3 })), null);
});

test("values read with one decimal, humidity in whole percent", () => {
  assert.equal(formatValue("temperature", 7.26), "7.3");
  assert.equal(formatValue("pressure", 1013), "1013.0");
  assert.equal(formatValue("precipitation", 0.04), "0.0");
  assert.equal(formatValue("humidity", 86.6), "87");
});

test("values are written with the reader's decimal mark, and never grouped", () => {
  assert.equal(formatValue("temperature", 7.26, "de"), "7,3");
  assert.equal(formatValue("pressure", 1013.04, "de"), "1013,0");
  assert.equal(formatValue("pressure", 1013.04, "en"), "1013.0");
  assert.equal(formatValue("humidity", 86.6, "de"), "87");
});

test("a value rounding to zero is never written negative", () => {
  assert.equal(formatValue("temperature", -0.04), "0.0");
  assert.equal(formatValue("humidity", -0.2), "0");
});

test("temperatures are coloured by band, cold to hot", () => {
  const bands = [-15, -5, 5, 15, 25, 35].map(temperatureColour);
  assert.equal(new Set(bands).size, 6);
  assert.equal(temperatureColour(0), temperatureColour(5));
  assert.equal(temperatureColour(-0.1), temperatureColour(-5));
});

test("rain is coloured at the reflectivity its rate would show, and none has no colour", () => {
  assert.equal(precipitationDbz(0), null);
  // A trace written 0.0 is drawn as a dry gauge.
  assert.equal(precipitationDbz(0.04), null);
  // 0.1 mm in ten minutes is 0.6 mm/h: about 20 dBZ.
  assert.ok(Math.abs(precipitationDbz(0.1)! - 19.46) < 0.05);
  assert.ok(precipitationDbz(2)! > precipitationDbz(0.5)!);
});

test("a zoom's resolution halves with every step in", () => {
  assert.ok(Math.abs(resolutionAt(0) - 156543.034) < 1e-3);
  assert.ok(Math.abs(resolutionAt(8) - 611.496) < 1e-3);
  assert.equal(resolutionAt(9), resolutionAt(8) / 2);
});

test("from zoom 8 in every station is shown; further out they are thinned", () => {
  for (const choice of STATION_CHOICES) {
    assert.equal(thinningCell(8, choice), 0);
    assert.equal(thinningCell(11, choice), 0);
    assert.ok(thinningCell(6, choice) > 0);
    assert.ok(thinningCell(7.9, choice) > 0);
  }
});

test("temperatures stand closer than the rest at every zoom they are thinned at", () => {
  for (const zoom of [4, 5, 6, 7, 7.9]) assert.ok(thinningCell(zoom, "temperature") < thinningCell(zoom, "wind"));
});

test("by default the stations are on over a dry map at home, and nowhere else", () => {
  assert.equal(stationsByDefault(false, true, 0), true);
  assert.equal(stationsByDefault(false, true, DRY_SHARE * 2), false);
  assert.equal(stationsByDefault(false, false, 0), false);
  assert.equal(stationsByDefault(true, false, 0), false);
});

test("on by default, they go only once it rains well past dry", () => {
  assert.equal(stationsByDefault(true, true, DRY_SHARE * 2), true);
  assert.equal(stationsByDefault(true, true, WET_SHARE * 1.1), false);
});

test("a map whose rain is not known leaves them as they are", () => {
  assert.equal(stationsByDefault(true, true, null), true);
  assert.equal(stationsByDefault(false, true, null), false);
});

test("thinning leaves one station per cell, the one nearest its middle", () => {
  const kept = thinToGrid([
    { id: "corner", x: 2, y: 2, rank: 0 },
    { id: "middle", x: 21, y: 23, rank: 0 },
    { id: "next", x: 60, y: 20, rank: 0 },
  ], 44);
  assert.deepEqual([...kept].sort(), ["middle", "next"]);
});

test("thinning keeps the higher ranked station of a cell, wherever it is in it", () => {
  const kept = thinToGrid([
    { id: "dry", x: 22, y: 22, rank: 0 },
    { id: "wet", x: 3, y: 40, rank: 0.4 },
  ], 44);
  assert.deepEqual([...kept], ["wet"]);
});

test("with no cell, thinning keeps every station", () => {
  const stations = [{ id: "a", x: 1, y: 1, rank: 0 }, { id: "b", x: 2, y: 2, rank: 0 }];
  assert.equal(thinToGrid(stations, 0).size, 2);
});

test("a station's place is its state and its height in whole metres", () => {
  assert.deepEqual(placeOf(station({ elevation_m: 976.6 }), "en"), { where: "Bayern", height: 977 });
});

test("a station with no state is placed by its country, as the reader's language names it", () => {
  // As a network that gives neither a state nor a height answers: the fields are not there at all.
  const abroad = { country: "NO" };
  assert.deepEqual(placeOf(abroad, "en"), { where: "Norway", height: null });
  assert.deepEqual(placeOf(abroad, "de"), { where: "Norwegen", height: null });
  assert.deepEqual(placeOf({ country: "no", elevation_m: null }, "en"), { where: "Norway", height: null });
});

test("a station that says nothing of where it is has no place, and never a height that is not a number", () => {
  assert.deepEqual(placeOf({}, "en"), { where: null, height: null });
  assert.deepEqual(placeOf({ country: null, state: null, elevation_m: Number.NaN }, "en"), { where: null, height: null });
  // A code no country has is shown as it came.
  assert.equal(placeOf({ country: "not a code" }, "en").where, "not a code");
});

test("a station's values are credited to who publishes them", () => {
  assert.equal(creditOf(station({})), "stations.sheet.source");
  assert.equal(creditOf({ source: "dwd" }), "stations.sheet.source");
  assert.equal(creditOf({ source: "esoh" }), "stations.sheet.sourceEumetnet");
});

test("a station that reports by the hour has its hour's gust for a barb, from where its wind blows", () => {
  const byTheHour = station({ gust_1h_m_s: 12, wind_direction_deg: 250 });
  const gust = windOf("gusts", byTheHour)!;
  assert.ok(Math.abs(gust.knots - 23.326) < 1e-3);
  assert.equal(gust.fromDeg, 250);
  // The ten minutes' gust and its own direction where it has them.
  const both = station({ gust_m_s: 8, gust_1h_m_s: 12, gust_direction_deg: 230, wind_direction_deg: 250 });
  assert.ok(Math.abs(windOf("gusts", both)!.knots - 15.551) < 1e-3);
  assert.equal(windOf("gusts", both)!.fromDeg, 230);
  // An hour's gust with no direction at all has no barb, and it is never the wind's barb.
  assert.equal(windOf("gusts", station({ gust_1h_m_s: 12 })), null);
  assert.equal(windOf("wind", byTheHour), null);
});

test("a station's rain is its ten minutes', else its hour's, and says which", () => {
  assert.deepEqual(rainOf(station({ precipitation_mm: 0.3, precipitation_1h_mm: 1.8 })), { millimetres: 0.3, minutes: 10 });
  assert.deepEqual(rainOf(station({ precipitation_1h_mm: 1.8 })), { millimetres: 1.8, minutes: 60 });
  assert.deepEqual(rainOf(station({ precipitation_mm: null, precipitation_1h_mm: 0 })), { millimetres: 0, minutes: 60 });
  assert.equal(rainOf(station({ temperature_c: 4 })), null);
  assert.equal(valueOf("precipitation", station({ precipitation_1h_mm: 1.8 })), 1.8);
  assert.equal(valueOf("precipitation", station({ precipitation_mm: 0.3, precipitation_1h_mm: 1.8 })), 0.3);
  assert.equal(valueOf("precipitation", station({})), null);
});

test("an hour's rain is coloured at its own rate, a sixth of the same amount's in ten minutes", () => {
  // 0.6 mm in an hour is the 0.6 mm/h that 0.1 mm in ten minutes is.
  assert.ok(Math.abs(precipitationDbz(0.6, 60)! - precipitationDbz(0.1)!) < 1e-9);
  assert.ok(precipitationDbz(2, 60)! < precipitationDbz(2)!);
  assert.equal(precipitationDbz(0.04, 60), null);
});
