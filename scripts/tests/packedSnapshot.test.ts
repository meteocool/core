import assert from "node:assert/strict";
import { test } from "node:test";
import { packSnapshot, unpackSnapshot } from "../../src/lib/studio/packedSnapshot.ts";
import { readSnapshot, writeSnapshot } from "../../src/lib/studio/snapshot.ts";

/** A moment as the flight writes it (pilot.ts, `snapshot`), in cruise. */
const cruise = {
  v: 1, at: "2026-12-27T09:07:13.000Z", scan: "2026-12-26T02:05:00.000Z", weather: "live", site: "meteocool.com", aircraft: "a320",
  where: { lon: 11.8873, lat: 64.85803, altitude: 2743.2, ground: 305.7, ias: 154.3 },
  state: {
    lon: 11.8873, lat: 64.85803, altitude: 2743.2, heading: 330.56, pitch: 1.22, roll: 0, tas: 176.8, flightPath: 0, track: 330.56,
    throttle: 0.391, spool: 0.391, reverse: 0, rollRate: 0, pitchRate: 0, flaps: 0, spoilers: 0, airUp: 0, alphaWanted: 1.22,
    onGround: false, autobrake: false, verticalSpeed: 0, alpha: 1.22, loadFactor: 1, stalled: false, alphaFloor: false, slip: 0, slipRate: 0,
  },
  gearDown: false, gear: 0, flapLever: 0, speedbrake: false, autopilot: null, autobrake: true, parkingBrake: false,
  engine1: true, engine2: true, marks: true, frost: 0, glaze: 0.74, hailMet: 0,
  damage: {
    clock: 27.2, seed: 31, stress: 0, flutter: 0, airframe: 0, fin: 0, flapStrain: 0, gearStrain: 0,
    flapsStuck: false, gearStuck: false, lost: {}, cause: null, buffet: 0,
  },
  view: "cockpit", style: "sky", head: { yaw: 11.2, pitch: -6.8 }, orbit: { yaw: -194, pitch: 2.8 }, distance: 28, zoomed: 60, flown: 503,
  target: { lon: 11.315, lat: 65.28, peakDbz: 47 }, inspect: null, section: false,
};

/** That moment as it was first packed. Sent links stay as they are, so this text must read the same for good. */
const SENT = "AkzGlwABwABoAPADAILx2B0BmJ_LHfSNkQHW3JcGoL4hwIQE9AGglAKOBvQBAeIvjhjIC6AEPuABhwGnHjiwBLAJ7gcB5rABgPwHrAc";

test("a moment in cruise goes in about a hundred characters, and comes back whole", () => {
  const text = writeSnapshot(cruise);
  assert.ok(text.length <= 110, `${text.length} characters`);
  assert.deepEqual(readSnapshot(text), cruise);
});

test("a link sent before still reads: the first packed ones, and JSON from before those", () => {
  assert.deepEqual(readSnapshot(SENT), cruise);
  assert.deepEqual(readSnapshot(Buffer.from(JSON.stringify(cruise)).toString("base64url")), cruise);
});

test("everything out of the ordinary comes back too", () => {
  const busy = {
    ...cruise, scan: null, aircraft: "flyer", site: "localhost:8098", autopilot: 3048, view: "outside", style: "glow", section: true, engine2: false,
    state: { ...cruise.state, roll: -21.5, onGround: true, engines: [1, 0.25], outflow: [-3.5, 12.25], track: 12.5, spool: 0.2 },
    damage: { ...cruise.damage, cause: "flutter", lost: { surfaces: ["rightAileron"], leftWing: true } },
    inspect: { lon: 11.3, lat: 65.2, mode: "cut", cut: { facingDeg: 210.5, pushKm: -4 }, peel: 0.35 },
  };
  assert.deepEqual(readSnapshot(writeSnapshot(busy)), busy);
});

test("what the list of fields does not know, or knows in another shape, goes along as it is", () => {
  const odd = {
    ...cruise, note: "Grüße ✈", view: "wing", target: { lon: 1, lat: 2, peakDbz: 40, name: "Emma" }, frost: "thick",
    state: { ...cruise.state, wobble: 0.123456 }, damage: {}, orbit: [1, 2],
  };
  assert.deepEqual(readSnapshot(writeSnapshot(odd)), odd);
});

test("what is not in a moment is not made up", () => {
  for (const some of [{}, { weather: "live" }, { v: 1, state: { pitch: 0 } }, { ...cruise, glaze: undefined }]) {
    assert.deepEqual(readSnapshot(writeSnapshot(some)), JSON.parse(JSON.stringify(some)));
  }
});

test("a later page's fields are left unread, and an earlier page's missing ones are not there", () => {
  const bytes = [...packSnapshot(cruise)];
  const known = bytes[1];
  const head = 2 + Math.ceil(known / 8);
  // One more field than this page knows, with a value at the end.
  const later = Math.ceil((known + 1) / 8) * 8 + 8;
  const mask = [...bytes.slice(2, head), ...new Array(later / 8 - (head - 2)).fill(0)];
  mask[mask.length - 1] = 1;
  assert.deepEqual(unpackSnapshot(Uint8Array.from([2, later, ...mask, ...bytes.slice(head), 77])), cruise);
  // A page that knew only the first five.
  assert.deepEqual(unpackSnapshot(Uint8Array.from([2, 5, 0b00010, 0, 0])), {
    v: 1, at: "2026-01-01T00:00:00.000Z", scan: null, weather: "live", site: "meteocool.com",
  });
});

test("a link cut short is no moment, and one made to harm harms nothing", () => {
  for (let length = 0; length < SENT.length - 1; length += 1) assert.equal(readSnapshot(SENT.slice(0, length)), null, `${length}`);
  const json = Buffer.from("{\"__proto__\":{\"bad\":1},\"state.__proto__\":{\"bad\":1},\"__proto__.bad\":1}");
  readSnapshot(Buffer.from([3, 0, json.length, ...json]).toString("base64url"));
  assert.equal(({} as { bad?: number }).bad, undefined);
});
