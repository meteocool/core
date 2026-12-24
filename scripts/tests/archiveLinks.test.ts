import assert from "node:assert/strict";
import test from "node:test";
import {
  addDays, archivePath, dayOf, dayPath, flightLink, isArchiveDay, linkStamp, mapLink, mapWindow,
} from "../../src/lib/archiveLinks.ts";
import { frameLink, frameTime, linkSearch, parseLink } from "../../src/lib/deepLink.ts";
import { readFlightLink } from "../../src/lib/studio/flightLink.ts";

/**
 * The archive's links open the map where the archive says, the way the app
 * would have written them, and never at a moment it no longer keeps.
 */

const at = (stamp: string) => frameTime(stamp)!;
/** The archive's coverage as served on 4 December 2026. */
const COVERAGE = { since: at("20261123T0600Z"), until: at("20261204T1245Z"), volumes_since: at("20261123T0530Z") };
/** 25 November 2026's strongest storm, near La Fare-les-Oliviers, at its peak. */
const PEAK = { at: at("20261125T1215Z"), lon: 5.2015, lat: 43.5474 };
const STORM = "01M88YBGP0WYAXPN4QK1T07YWB";

test("a storm's map link opens the radar two hours before its peak to one after, on the peak", () => {
  assert.equal(
    mapLink(PEAK, COVERAGE, { storm: STORM }),
    "/?layer=radar&latLonZ=43.54740,5.20150,8.00&overlays=cells,lightning,-mesocyclones,-sites,-stations"
      + `&from=20261125T1015Z&to=20261125T1315Z&t=20261125T1215Z&storm=${STORM}`,
  );
  assert.match(mapLink(PEAK, COVERAGE)!, /latLonZ=43\.54740,5\.20150,7\.00&/);
});

test("the app opens the link as written: the window, the frame, the view, the overlays and the storm", () => {
  const link = mapLink(PEAK, COVERAGE, { storm: STORM })!;
  const search = link.slice(1);
  const state = parseLink(search);
  assert.equal(state.layer, "radar");
  assert.deepEqual(state.window, { start: at("20261125T1015Z"), end: at("20261125T1315Z") });
  assert.equal(state.time, PEAK.at);
  assert.equal(state.storm, STORM);
  assert.deepEqual(state.view, { lat: 43.5474, lon: 5.2015, zoom: 8 });
  assert.deepEqual(state.overlays, { cells: true, lightning: true, mesocyclones: false, sites: false, stations: false });
  // And the app writes the same state back as the same link.
  assert.equal(linkSearch("", state), search);
});

test("the window is cut to the archive's coverage, with the frame inside it", () => {
  const early = { ...PEAK, at: COVERAGE.since + 1800 };
  assert.deepEqual(mapWindow(early.at, COVERAGE), { start: COVERAGE.since, end: early.at + 3600, t: early.at });
  const late = mapWindow(COVERAGE.until, COVERAGE)!;
  assert.deepEqual(late, { start: COVERAGE.until - 7200, end: COVERAGE.until, t: COVERAGE.until });
  const state = parseLink(mapLink({ ...PEAK, at: COVERAGE.until }, COVERAGE)!.slice(1));
  assert.deepEqual(state.window, { start: late.start, end: late.end });
  assert.equal(state.time, COVERAGE.until);
});

test("a moment off the grid is linked at the step it falls in", () => {
  assert.deepEqual(mapWindow(PEAK.at + 299, COVERAGE), mapWindow(PEAK.at, COVERAGE));
});

test("a moment the archive no longer covers, or does not yet, has no map link", () => {
  assert.equal(mapLink({ ...PEAK, at: COVERAGE.since - 300 }, COVERAGE), null);
  assert.equal(mapLink({ ...PEAK, at: COVERAGE.until + 300 }, COVERAGE), null);
  assert.equal(mapLink(PEAK, null), null);
  assert.equal(mapLink({ ...PEAK, lat: Number.NaN }, COVERAGE), null);
});

test("a storm id the map would not take is left out of the link", () => {
  assert.doesNotMatch(mapLink(PEAK, COVERAGE, { storm: "<script>" })!, /storm=/);
  assert.doesNotMatch(mapLink(PEAK, COVERAGE, { storm: STORM.toLowerCase() })!, /storm=/);
});

test("the stamps are the app's own spelling", () => {
  for (const t of [PEAK.at, COVERAGE.since, COVERAGE.until]) assert.equal(linkStamp(t), frameLink(t));
});

test("a flight starts at the peak where the 3D clouds are kept, and reads back as the same start", () => {
  const link = flightLink(PEAK, COVERAGE)!;
  assert.equal(link, "/meteoair.html?fly=43.5474,5.2015&at=2026-11-25T12:15Z");
  const start = readFlightLink(link.split("?")[1])!;
  assert.equal(start.lat, PEAK.lat);
  assert.equal(start.lon, PEAK.lon);
  assert.equal(start.at, PEAK.at);
});

test("no flight before the clouds are kept, after the archive ends, or while none are kept", () => {
  const recent = { ...COVERAGE, volumes_since: at("20261204T0645Z") };
  assert.equal(flightLink(PEAK, recent), null);
  assert.equal(flightLink({ ...PEAK, at: COVERAGE.until + 300 }, COVERAGE), null);
  assert.equal(flightLink(PEAK, { ...COVERAGE, volumes_since: null }), null);
  assert.equal(flightLink(PEAK, { since: COVERAGE.since, until: COVERAGE.until }), null);
  assert.equal(flightLink(PEAK, null), null);
});

test("no flight before the satellite's clouds are whole, or while they are nowhere", () => {
  assert.equal(flightLink(PEAK, { ...COVERAGE, clouds_since: PEAK.at + 300 }), null);
  assert.equal(flightLink(PEAK, { ...COVERAGE, clouds_since: null }), null);
  assert.notEqual(flightLink(PEAK, { ...COVERAGE, clouds_since: PEAK.at }), null);
});

test("a day's page is a path, Europe's without a query", () => {
  assert.equal(dayPath("2026-11-25"), "/archive/2026-11-25");
  assert.equal(dayPath("2026-11-25", "na"), "/archive/2026-11-25?region=na");
  assert.equal(archivePath(), "/archive");
  assert.equal(archivePath("na"), "/archive?region=na");
});

test("days are UTC days, real ones only", () => {
  assert.equal(dayOf(PEAK.at), "2026-11-25");
  assert.equal(dayOf(at("20261125T2359Z")), "2026-11-25");
  assert.equal(addDays("2026-11-30", 1), "2026-12-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  for (const day of ["2026-11-25", "2028-02-29"]) assert.equal(isArchiveDay(day), true, day);
  for (const day of ["2026-02-30", "2026-13-01", "2026-11-5", "20261125", "2026-11-25T00:00Z", "", "2027-02-29"]) {
    assert.equal(isArchiveDay(day), false, day);
  }
});
