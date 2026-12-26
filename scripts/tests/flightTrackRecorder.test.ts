import assert from "node:assert/strict";
import test from "node:test";
import { get } from "svelte/store";
import { archiveWindow } from "../../src/stores.ts";
import { deleteTrack, flightTracks } from "../../src/lib/studio/flightTracks.ts";
import { recordTrack } from "../../src/lib/studio/flight/trackRecorder.ts";
import type { TrackAsked } from "../../src/lib/studio/flight/trackRecorder.ts";
import type { Pilot } from "../../src/lib/studio/flight/pilot.ts";

const PAST = { start: 0, end: 7200 };
Object.assign(globalThis, { window: new EventTarget() });

/** A flight to record: flown six seconds a call to `to`, its snapshot saying where it was. */
function flight() {
  const telemetry = { time: 0, state: { lon: 10, lat: 47, altitude: 7000, crash: null as object | null } };
  const listeners = new Set<(now: typeof telemetry) => void>();
  const pilot = {
    telemetry,
    snapshot: () => ({ state: { lon: telemetry.state.lon, lat: telemetry.state.lat } }),
    onFrame: (listener: (now: typeof telemetry) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    record: (asked: TrackAsked | null = null) => recordTrack(pilot as unknown as Pilot, asked),
    to(lon: number, crash: object | null = null) {
      telemetry.time += 6;
      telemetry.state = { ...telemetry.state, lon, crash };
      for (const listener of listeners) listener(telemetry);
    },
  };
}

const lons = () => get(flightTracks).map((track) => track.legs.map((leg) => leg.map(([lon]) => lon)));
const lastLon = () => (get(flightTracks)[0].last.state as { lon: number }).lon;

test.afterEach(() => {
  archiveWindow.set(null);
  for (const track of get(flightTracks)) deleteTrack(track.id);
});

test("a flight in live weather is on the map, to where it ended", () => {
  const { record, to } = flight();
  const stop = record();
  to(10);
  to(10.01);
  to(10.02);
  stop();
  assert.deepEqual(lons(), [[[10, 10.01, 10.02, 10.02]]]);
  assert.equal(lastLon(), 10.02);
});

test("a flight through a past sky leaves nothing on the map", () => {
  archiveWindow.set(PAST);
  const { record, to } = flight();
  const stop = record();
  to(10);
  to(10.01);
  stop();
  assert.deepEqual(lons(), []);
});

test("gone on into a past sky, the track stops where the live weather did; back in it, a new piece begins", () => {
  const { record, to } = flight();
  const stop = record();
  to(10);
  to(10.01);
  archiveWindow.set(PAST);
  to(4);
  to(4.01, {});
  assert.deepEqual(lons(), [[[10, 10.01]]]);
  assert.equal(lastLon(), 10.01);
  assert.equal(get(flightTracks)[0].crashed, false);
  archiveWindow.set(null);
  // Near where it left: still no line across.
  to(10.02);
  to(10.03);
  stop();
  assert.deepEqual(lons(), [[[10, 10.01], [10.02, 10.03, 10.03]]]);
});

test("landed in a past sky, the track ends where the live weather did", () => {
  const { record, to } = flight();
  const stop = record();
  to(10);
  to(10.01);
  archiveWindow.set(PAST);
  to(4);
  stop();
  assert.deepEqual(lons(), [[[10, 10.01]]]);
  assert.equal(lastLon(), 10.01);
});

test("a live flight flown again in a past sky keeps its track as it was", () => {
  const first = flight();
  const land = first.record();
  first.to(10);
  first.to(10.01);
  land();
  const [track] = get(flightTracks);
  archiveWindow.set(PAST);
  const again = flight();
  const stop = again.record({ id: track.id, from: "start" });
  again.to(10);
  again.to(10.5);
  stop();
  assert.deepEqual(get(flightTracks), [track]);
});
