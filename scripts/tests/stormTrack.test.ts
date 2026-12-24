import assert from "node:assert/strict";
import test from "node:test";
import {
  TRACK_MIN_KMH, projectTrack, stormTracks, tickLabel, tickSpacingPx, trackDetail,
} from "../../src/lib/stormTrack.ts";
import { fromSite } from "../../src/lib/sweepGeometry.ts";
import { fromStorm, withDetail } from "../../src/lib/stormSelection.ts";
import { T0, at, cell, detail, sid, storm, trackFeature } from "./stormFixtures.ts";

const [A, B] = [sid("A"), sid("B")];
const near = (actual: number, expected: number, within: number) => (
  assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`)
);
const moving = { heading_deg: 90, speed_kmh: 40 };

test("a track marks every quarter of an hour for an hour, along the storm's heading", () => {
  const track = projectTrack({ position: [10, 50], headingDeg: 90, speedKmh: 40, seenAt: T0, from: T0 });
  assert.ok(track);
  assert.deepEqual(track.ticks.map((tick) => tick.leadMinutes), [15, 30, 45, 60]);
  assert.deepEqual(track.ticks.map((tick) => tick.at), [15, 30, 45, 60].map((m) => T0 + m * 60_000));
  track.ticks.forEach((tick, index) => {
    const from = fromSite(10, 50, tick.coordinates[0], tick.coordinates[1]);
    near(from.groundM, 10_000 * (index + 1), 1);
    near(from.azimuthDeg, 90, 0.2);
  });
  assert.deepEqual(track.line[0], [10, 50]);
  assert.equal(track.line.length, 5);
});

test("a position a few minutes old is carried those minutes too", () => {
  // Seen six minutes before the moment the leads count from: the +15 mark is 21 minutes on.
  const track = projectTrack({ position: [10, 50], headingDeg: 0, speedKmh: 60, seenAt: T0 - 6 * 60_000, from: T0 });
  assert.ok(track);
  assert.equal(track.ticks[0].at, T0 + 15 * 60_000);
  near(fromSite(10, 50, ...track.ticks[0].coordinates).groundM, 21_000, 1);
});

test("no track without a motion, with hardly any, or from a position gone stale", () => {
  const base = { position: [10, 50] as [number, number], seenAt: T0, from: T0 };
  assert.equal(projectTrack({ ...base, headingDeg: null, speedKmh: 40 }), null);
  assert.equal(projectTrack({ ...base, headingDeg: 90, speedKmh: null }), null);
  assert.equal(projectTrack({ ...base, headingDeg: 90, speedKmh: TRACK_MIN_KMH - 0.1 }), null);
  assert.equal(projectTrack({ ...base, headingDeg: Number.NaN, speedKmh: 40 }), null);
  assert.ok(projectTrack({ ...base, headingDeg: 90, speedKmh: TRACK_MIN_KMH }));
  assert.equal(projectTrack({ ...base, headingDeg: 90, speedKmh: 40, seenAt: T0 - 25 * 60_000 }), null);
});

test("every storm marked in full, still seen and moving has a track", () => {
  const storms = [
    storm(A, moving),
    storm(B, { ...moving, severity: 3 }),
    storm(sid("C"), { heading_deg: 90, speed_kmh: 2 }),
    storm(sid("D"), {}),
    storm(sid("E"), { ...moving, notable: false }),
    storm(sid("F"), { ...moving, last_seen: at(-15) }),
    storm(sid("G"), { ...moving, status: "merged", merged_into: A }),
    storm(sid("H"), { ...moving, drawn: false, notable: false }),
  ];
  const tracks = stormTracks(storms, { reference: T0, selection: null });
  assert.deepEqual(tracks.map((track) => track.storm), [A, B]);
  assert.equal(tracks[1].severity, 3);
});

test("a quiet storm gets its track once it is the selected one", () => {
  const quiet = storm(A, { ...moving, notable: false });
  assert.equal(stormTracks([quiet], { reference: T0, selection: null }).length, 0);
  assert.equal(stormTracks([quiet], { reference: T0, selection: fromStorm(quiet) }).length, 1);
});

test("what the map key turns off has no track either", () => {
  const storms = [storm(A, { ...moving, severity: 0 }), storm(B, { ...moving, severity: 2 })];
  const tracks = stormTracks(storms, { reference: T0, selection: null, hidden: new Set(["weak"]) });
  assert.deepEqual(tracks.map((track) => track.storm), [B]);
});

test("the selected storm has no second track where its forecast is drawn", () => {
  const forecast = [{ t: at(15), lon: 10.3, lat: 50.1, major_km: 6, minor_km: 3, angle_deg: 70 }];
  const of = storm(A, { ...moving, primary_product: "dwd/konrad3d" });
  const other = storm(B, moving);
  const selection = withDetail(fromStorm(of), detail(of, { konrad3d: [trackFeature(cell("C1", { forecast }))] }));
  assert.deepEqual(stormTracks([of, other], { reference: T0, selection }).map((track) => track.storm), [B]);
  // With the forecast turned off in the map key there is nothing to double.
  const hidden = new Set(["forecast"] as const);
  assert.deepEqual(stormTracks([of, other], { reference: T0, selection, hidden }).map((track) => track.storm), [A, B]);
});

test("labels thin by a fixed step as the marks crowd, the hour last to go", () => {
  assert.deepEqual(trackDetail(60), { ticks: true, labelled: [15, 30, 45, 60] });
  assert.deepEqual(trackDetail(30), { ticks: true, labelled: [30, 60] });
  assert.deepEqual(trackDetail(12), { ticks: true, labelled: [60] });
  assert.deepEqual(trackDetail(8), { ticks: true, labelled: [] });
  assert.deepEqual(trackDetail(3), { ticks: false, labelled: [] });
  assert.deepEqual(trackDetail(Number.NaN), { ticks: false, labelled: [] });
});

test("how far apart the marks are on screen", () => {
  // 40 km/h is 10 km a quarter hour: 100 px at 100 m a pixel.
  assert.equal(tickSpacingPx(40, 100), 100);
  assert.equal(tickSpacingPx(40, 0), 0);
});

test("a mark says its time as a clock does", () => {
  assert.equal(tickLabel(T0 + 15 * 60_000, "de", "UTC"), "14:15");
  assert.equal(tickLabel(T0 + 15 * 60_000, "en-GB", "Europe/Berlin"), "16:15");
});
