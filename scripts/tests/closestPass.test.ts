import assert from "node:assert/strict";
import test from "node:test";
import { HORIZON_MIN, closestPass, passText, whereText } from "../../src/lib/closestPass.ts";
import { destination } from "../../src/lib/greatCircle.ts";

const NOW = Date.UTC(2026, 5, 20, 15, 0);
const reader = { lon: 11.5, lat: 48.1 };
/** A place `km` from the reader on `bearing`. */
const from = (bearing: number, km: number) => {
  const [lon, lat] = destination(reader.lon, reader.lat, bearing, km * 1000);
  return { lon, lat };
};
const t = (key: string, options?: { values?: Record<string, string | number> }) => (
  options?.values ? `${key}(${Object.entries(options.values).map(([k, v]) => `${k}=${v}`).join(",")})` : key
);

test("how far the storm is and which way, in whole kilometres", () => {
  const answer = closestPass(from(45, 23.4), reader, NOW);
  assert.equal(answer.distanceKm, 23);
  assert.ok(Math.abs(answer.bearingDeg - 45) < 0.1);
  assert.equal(answer.pass, null);
});

test("a storm coming straight at the reader passes over them, to the nearest five minutes", () => {
  // 30 km to the west, moving east at 40 km/h: there in 45 minutes.
  const answer = closestPass({ ...from(270, 30), headingDeg: 90, speedKmh: 40 }, reader, NOW);
  assert.deepEqual(answer.pass, { kind: "approaching", closestKm: 0, inMinutes: 45 });
  // 28 km: 42 minutes, said as 40.
  const nearer = closestPass({ ...from(270, 28), headingDeg: 90, speedKmh: 40 }, reader, NOW);
  assert.deepEqual(nearer.pass, { kind: "approaching", closestKm: 0, inMinutes: 40 });
});

test("a storm going by to one side comes as near as its offset", () => {
  // 30 km west and 10 km north, moving due east.
  const west = from(270, 30);
  const [lon, lat] = destination(west.lon, west.lat, 0, 10_000);
  const answer = closestPass({ lon, lat, headingDeg: 90, speedKmh: 60 }, reader, NOW);
  assert.deepEqual(answer.pass, { kind: "approaching", closestKm: 10, inMinutes: 30 });
});

test("as near as it gets about now is passing now, and after that it is moving away", () => {
  const abeam = closestPass({ ...from(0, 8), headingDeg: 90, speedKmh: 40 }, reader, NOW);
  assert.deepEqual(abeam.pass, { kind: "passing", closestKm: 8 });
  const gone = closestPass({ ...from(90, 20), headingDeg: 90, speedKmh: 40 }, reader, NOW);
  assert.deepEqual(gone.pass, { kind: "away" });
});

test("nothing is said of a pass without a motion, or of one too far ahead", () => {
  assert.equal(closestPass({ ...from(270, 30), headingDeg: 90, speedKmh: 2 }, reader, NOW).pass, null);
  assert.equal(closestPass({ ...from(270, 30), headingDeg: null, speedKmh: 40 }, reader, NOW).pass, null);
  const far = closestPass({ ...from(270, 200), headingDeg: 90, speedKmh: 40 }, reader, NOW);
  assert.ok(300 > HORIZON_MIN);
  assert.equal(far.pass, null);
  assert.equal(far.distanceKm, 200);
});

test("the storm's position is carried from when it was seen to now", () => {
  // Seen six minutes ago 30 km west at 50 km/h: 25 km now, half an hour out.
  const answer = closestPass({ ...from(270, 30), headingDeg: 90, speedKmh: 50, seenAt: NOW - 6 * 60_000 }, reader, NOW);
  assert.equal(answer.distanceKm, 25);
  assert.deepEqual(answer.pass, { kind: "approaching", closestKm: 0, inMinutes: 30 });
  // Too old a position is left where it was, with no pass claimed.
  const stale = closestPass({ ...from(270, 30), headingDeg: 90, speedKmh: 50, seenAt: NOW - 40 * 60_000 }, reader, NOW);
  assert.equal(stale.distanceKm, 30);
  assert.equal(stale.pass, null);
});

test("a reader on the move changes when and how near", () => {
  const storm = { ...from(270, 30), headingDeg: 90, speedKmh: 40 };
  // Driving west at 80 km/h, towards it: they meet in a quarter of an hour.
  const towards = closestPass(storm, { ...reader, headingDeg: 270, speedKmh: 80 }, NOW);
  assert.deepEqual(towards.pass, { kind: "approaching", closestKm: 0, inMinutes: 15 });
  // Driving east faster than it follows: it never catches up.
  const outrun = closestPass(storm, { ...reader, headingDeg: 90, speedKmh: 80 }, NOW);
  assert.deepEqual(outrun.pass, { kind: "away" });
  // Driving east exactly as fast as it: the distance stays, and nothing is said.
  const paced = closestPass(storm, { ...reader, headingDeg: 90, speedKmh: 40 }, NOW);
  assert.equal(paced.pass, null);
});

test("the words for it", () => {
  assert.equal(whereText(23, 44, t), "chase.where(km=23,direction=storm.compass.NE)");
  assert.equal(passText({ kind: "approaching", closestKm: 4, inMinutes: 25 }, t), "chase.pass.approaching(minutes=25,km=4)");
  assert.equal(passText({ kind: "passing", closestKm: 4 }, t), "chase.pass.now");
  assert.equal(passText({ kind: "away" }, t), "chase.pass.away");
  assert.equal(passText(null, t), null);
});
