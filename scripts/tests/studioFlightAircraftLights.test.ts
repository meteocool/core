import assert from "node:assert/strict";
import test from "node:test";
import {
  AIRLINER_LAMPS, beamOverGround, beamShare, BEACON_S, beaconAt, darkness, lampsInCloud, lampSeen, lampsNow, lampsShown, landingOn,
  poolLight, STROBE_S, strobeAt, TRAFFIC_LAMP, TRAFFIC_LAMPS,
} from "../../src/lib/studio/flight/aircraftLights.ts";
import { AIRCRAFT_SPECS } from "../../src/lib/studio/flight/aircraft.ts";
import { lightOf } from "../../src/lib/studio/flight/light.ts";
import { nightLightOf } from "../../src/lib/studio/flight/night.ts";
import { sunAt } from "../../src/lib/studio/flight/sun.ts";

const MUNICH = [11.6, 48.1] as const;
const at = (ms: number) => nightLightOf(sunAt(...MUNICH, ms), ...MUNICH, ms);
const NOON = Date.UTC(2026, 6, 15, 11);
const MIDNIGHT = Date.UTC(2026, 6, 15, 22, 30);
/** A clock read every hundredth of a second, over `seconds`. */
const clock = (seconds: number) => Array.from({ length: seconds * 100 }, (_, step) => step / 100);

test("it is dark for the lights as far as the towns' lamps are on, and never without the real night", () => {
  assert.equal(darkness(at(NOON)), 0);
  assert.equal(darkness(at(MIDNIGHT)), 1);
  assert.equal(darkness(lightOf(sunAt(...MUNICH, MIDNIGHT))), 0);
  // Through the evening it comes on without a step.
  const evening = Array.from({ length: 40 }, (_, step) => darkness(at(Date.UTC(2026, 6, 15, 18, step * 5))));
  evening.slice(1).forEach((dark, step) => assert.ok(dark >= evening[step] && dark - evening[step] < 0.25, `${evening[step]} to ${dark}`));
});

test("there are no lights by day, nor on the Flyer", () => {
  assert.equal(lampsNow(AIRLINER_LAMPS, at(NOON), 3, 1, 50), null);
  assert.equal(AIRCRAFT_SPECS.flyer.lamps, null);
  assert.equal(lampsNow(AIRCRAFT_SPECS.flyer.lamps, at(MIDNIGHT), 3, 1, 50), null);
  assert.equal(AIRCRAFT_SPECS.a320.lamps, AIRLINER_LAMPS);
});

test("the beacon flashes once a second, the strobes twice every 1.2 seconds, and both are seen at thirty frames a second", () => {
  const flashes = (light: (seconds: number) => number, seconds: number) => clock(seconds).filter((t, i, all) => (
    light(t) > 0.5 && !(i > 0 && light(all[i - 1]) > 0.5)
  )).length;
  assert.equal(flashes(beaconAt, 10 * BEACON_S), 10);
  assert.equal(flashes(strobeAt, 10 * STROBE_S), 20);
  // Every flash lit in some frame, whichever frame the clock starts on.
  for (const start of [0, 0.011, 0.023]) {
    const frames = Array.from({ length: 36 }, (_, frame) => strobeAt(start + frame / 30));
    assert.ok(frames.filter((level) => level > 0.6).length >= 2, `from ${start}`);
  }
  // Mostly dark: a flash, not a light left on.
  assert.ok(clock(12).filter((t) => strobeAt(t) > 0.01).length < 120);
});

test("a reader who asked for less motion has no flashes", () => {
  for (const t of clock(3)) {
    const now = lampsNow(AIRLINER_LAMPS, at(MIDNIGHT), t, 0, null, true)!;
    assert.equal(now.strobe, 0);
    assert.equal(now.beacon, 0.25);
  }
});

test("the landing lights come on with the gear or low down, gently", () => {
  assert.equal(landingOn(0, null), 0);
  assert.equal(landingOn(0, 3000), 0);
  assert.equal(landingOn(1, 3000), 1);
  assert.equal(landingOn(0.4, 3000), 0.4);
  assert.equal(landingOn(0, 400), 1);
  const heights = Array.from({ length: 200 }, (_, step) => landingOn(0, 500 + step));
  heights.slice(1).forEach((on, step) => assert.ok(heights[step] - on < 0.02 && on <= heights[step]));
});

test("the beam is full along its axis and gone well off it, and its pool fades with height", () => {
  const off = (degrees: number) => beamShare(Math.cos((degrees * Math.PI) / 180));
  assert.equal(off(0), 1);
  assert.equal(off(5), 1);
  assert.equal(off(16), 0);
  assert.ok(off(10) > 0.1 && off(10) < 0.9);
  // Nothing behind the lights or above them.
  assert.equal(poolLight(100, 0, 1), 0);
  assert.equal(poolLight(100, -10, 1), 0);
  // Low down the ground ahead is lit; from high up it is not.
  const pool = (overM: number, aheadM: number) => {
    const apart = Math.hypot(overM, aheadM);
    const angle = Math.atan2(overM, aheadM) - (8 * Math.PI) / 180;
    return poolLight(apart, overM, Math.cos(angle));
  };
  assert.ok(pool(90, 700) > 0.6);
  for (const ahead of [1000, 1500, 2500, 4000, 7000]) assert.ok(pool(900, ahead) < 1 / 25, `${ahead}`);
});

test("from the seat the screens are turned down and the flight deck has its flood; the lamps flash as they do", () => {
  const now = lampsNow(AIRLINER_LAMPS, at(MIDNIGHT), 0.52, 0, null)!;
  const shown = lampsShown(now);
  assert.ok(shown.screens < 1 && shown.screens >= 0.75);
  assert.ok(shown.flood[0] > shown.flood[2] && shown.flood[0] > 0);
  // At 0.52 s the strobes flash and the beacon does not.
  assert.equal(shown.lamps.filter(({ glare }) => glare > 40).length, 3);
  assert.ok(lampsInCloud(now).flashes.length === 3);
  assert.deepEqual(lampsInCloud(now).beam.colour, [0, 0, 0]);
});

test("the beam over the ground starts at the aircraft and goes ahead and down", () => {
  const now = lampsNow(AIRLINER_LAMPS, at(MIDNIGHT), 0, 1, 50)!;
  const beam = beamOverGround(now, { heading: 90, pitch: 0, roll: 0 }, { north: 0, east: 0, up: 0 })!;
  assert.ok(beam.axis[0] > 0.98 && Math.abs(beam.axis[1]) < 1e-9 && beam.axis[2] < -0.1);
  assert.equal(beam.strength, 1);
  // Seen from an eye 60 m behind it, the beam starts 60 m ahead of that.
  const behind = beamOverGround(now, { heading: 90, pitch: 0, roll: 0 }, { north: 0, east: -60, up: 0 })!;
  assert.ok(Math.abs(behind.from[0] - beam.from[0] - 60) < 1e-9);
  assert.equal(beamOverGround(lampsNow(AIRLINER_LAMPS, at(MIDNIGHT), 0, 0, 5000), { heading: 0, pitch: 0, roll: 0 }, { north: 0, east: 0, up: 0 }), null);
});

test("the navigation lights are seen only from their own side, and the tail's from behind", () => {
  const [left, right, tail] = TRAFFIC_LAMPS;
  assert.equal(left.kind, TRAFFIC_LAMP.red);
  assert.equal(right.kind, TRAFFIC_LAMP.green);
  assert.equal(tail.kind, TRAFFIC_LAMP.white);
  const ahead: [number, number, number] = [1, 0, 0];
  const leftOf: [number, number, number] = [0, -1, 0];
  const behind: [number, number, number] = [-1, 0, 0];
  assert.equal(lampSeen(left.face, left.spread, ahead), 1);
  assert.equal(lampSeen(left.face, left.spread, leftOf), 1);
  assert.equal(lampSeen(left.face, left.spread, [0, 1, 0]), 0);
  assert.equal(lampSeen(left.face, left.spread, behind), 0);
  assert.equal(lampSeen(tail.face, tail.spread, behind), 1);
  assert.equal(lampSeen(tail.face, tail.spread, ahead), 0);
  // A beacon is seen from everywhere.
  const beacon = TRAFFIC_LAMPS.find(({ kind }) => kind === TRAFFIC_LAMP.beacon)!;
  assert.equal(lampSeen(beacon.face, beacon.spread, behind), 1);
});
