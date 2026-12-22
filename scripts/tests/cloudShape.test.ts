import assert from "node:assert/strict";
import test from "node:test";
import {
  anvilBlownBy, anvilOutKm, anvilReachKm, anvilWind, anvilWindFrom, CLOUD_SHAPE, CLOUD_SHAPE_FINE,
} from "../../src/lib/studio/flight/cloudShape.ts";
import { DECK_DRIFT } from "../../src/lib/studio/flight/deckShape.ts";

const degrees = ([east, north]: readonly [number, number]) => ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
const toward = (deg: number): [number, number] => [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];
const near = (value: number, wanted: number) => assert.ok(Math.abs(value - wanted) < 1e-9, `${value} is not ${wanted}`);

test("storms that went north blow the anvil north", () => {
  const wind = anvilWindFrom([0, 2], null);
  assert.ok(wind);
  assert.ok(Math.abs(degrees(wind)) < 1e-9);
  assert.ok(Math.abs(Math.hypot(wind[0], wind[1]) - 1) < 1e-12);
});

test("storms that hardly moved, or were not matched, say nothing", () => {
  assert.equal(anvilWindFrom([0.3, -0.4], null), null);
  assert.equal(anvilWindFrom(null, null), null);
  const was = toward(40);
  assert.equal(anvilWindFrom([0.3, -0.4], was), was);
  assert.equal(anvilWindFrom(null, was), was);
});

test("a wind that turned a little is left as it was, the same one handed back", () => {
  const was = toward(40);
  assert.equal(anvilWindFrom(toward(46).map((part) => part * 3) as [number, number], was), was);
});

test("a wind that turned is followed half way a scan", () => {
  const wind = anvilWindFrom(toward(80).map((part) => part * 3) as [number, number], toward(40));
  assert.ok(wind);
  assert.ok(Math.abs(degrees(wind) - 60) < 1e-6);
});

test("a wind turned right round is taken as it is", () => {
  const wind = anvilWindFrom([0, -3], toward(0));
  assert.ok(wind);
  assert.ok(Math.abs(degrees(wind) - 180) < 1e-6);
});

test("the cloud stands out furthest the way it is blown", () => {
  const { downwindKm, upwindKm } = CLOUD_SHAPE_FINE.anvil;
  const [west, east, south, north] = anvilReachKm(6.5, toward(0));
  assert.equal(north, downwindKm);
  assert.equal(south, Math.max(upwindKm, 6.5));
  assert.equal(west, east);
  assert.deepEqual(anvilReachKm(6.5), anvilReachKm(6.5, anvilWind()));
});

test("a faster wind past the storm draws the anvil out longer, a calm one leaves it round", () => {
  const [calmDown, calmUp] = anvilOutKm(0);
  const [fastDown, fastUp, fastAcross] = anvilOutKm(45);
  assert.ok(calmDown - calmUp < 4, `${calmDown} against ${calmUp}`);
  assert.ok(fastDown > 30 && fastDown > 2 * anvilOutKm(10)[0] - 10);
  assert.equal(fastUp, CLOUD_SHAPE_FINE.anvil.upwindKm);
  assert.equal(fastAcross, CLOUD_SHAPE_FINE.anvil.crosswindKm);
  // What the simulated storms had past 100 minutes: 13 to 20 km in 18 m/s, 16 to 36 in 31, 22 to 36 in 45.
  for (const [speed, least, most] of [[18, 13, 24], [31, 16, 36], [45, 22, 36]]) {
    const [down] = anvilOutKm(speed);
    assert.ok(down >= least && down <= most, `${down} km in ${speed} m/s`);
  }
});

test("the anvil is blown by the wind as the storm meets it", () => {
  // 20 m/s to the east aloft over a storm going east at 10: 3 km a scan of 300 s.
  const blown = anvilBlownBy([20, 0], [3, 0], 300, null);
  assert.deepEqual(blown.outKm, anvilOutKm(10));
  near(blown.toward[0], 1);
  near(blown.toward[1], 0);
  // A storm not seen to move meets all of it.
  assert.deepEqual(anvilBlownBy([0, -20], null, 300, null).outKm, anvilOutKm(20));
  near(anvilBlownBy([0, -20], null, 300, null).toward[1], -1);
});

test("a wind that keeps pace with the storm leaves the way as it was", () => {
  const was = { toward: toward(70), outKm: anvilOutKm(12) };
  const blown = anvilBlownBy([10, 0], [3, 0], 300, was);
  assert.deepEqual(blown.toward, was.toward);
  assert.deepEqual(blown.outKm, anvilOutKm(0));
  assert.deepEqual(anvilBlownBy([10, 0], [3, 0], 300, null).toward, anvilWind());
});

test("a wind hardly changed is handed back as the one before", () => {
  const was = anvilBlownBy([20, 0], null, 300, null);
  assert.equal(anvilBlownBy([21, 1], null, 300, was), was);
  assert.notEqual(anvilBlownBy([20, 8], null, 300, was), was);
  assert.notEqual(anvilBlownBy([32, 0], null, 300, was), was);
});

test("a longer anvil stands out further", () => {
  const [, short] = anvilReachKm(6.5, toward(90), anvilOutKm(10));
  const [, long] = anvilReachKm(6.5, toward(90), anvilOutKm(40));
  assert.ok(long > short + 10, `${long} against ${short}`);
});

test("a storm's puffs drift with the wind the satellite's deck drifts with", () => {
  assert.equal(CLOUD_SHAPE.windEastKmS, DECK_DRIFT.east / 1000);
  assert.equal(CLOUD_SHAPE.windSouthKmS, DECK_DRIFT.south / 1000);
});
