import assert from "node:assert/strict";
import test from "node:test";
import { anvilReachKm, anvilWind, anvilWindFrom, CLOUD_SHAPE_FINE } from "../../src/lib/studio/flight/cloudShape.ts";

const degrees = ([east, north]: readonly [number, number]) => ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
const toward = (deg: number): [number, number] => [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];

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
