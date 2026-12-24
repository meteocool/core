import assert from "node:assert/strict";
import test from "node:test";
import { destination, lineFrom, ringAround } from "../../src/lib/greatCircle.ts";
import { fromSite } from "../../src/lib/sweepGeometry.ts";

const near = (actual: number, expected: number, within: number) => (
  assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`)
);

test("a point a distance along a bearing is that far away, on that bearing", () => {
  for (const [bearing, metres] of [[0, 10_000], [90, 50_000], [225, 120_000], [315, 1_000]]) {
    const [lon, lat] = destination(11.5, 48.1, bearing, metres);
    const back = fromSite(11.5, 48.1, lon, lat);
    near(back.groundM, metres, 1);
    near(back.azimuthDeg, bearing, 0.01);
  }
});

test("due north changes the latitude alone", () => {
  const [lon, lat] = destination(11.5, 48.1, 0, 111_195);
  near(lon, 11.5, 1e-9);
  near(lat, 49.1, 0.001);
});

test("a ring is closed, starts at its northernmost point and is everywhere its radius away", () => {
  const ring = ringAround(8, 53, 25_000, 64);
  assert.equal(ring.length, 65);
  near(ring[0][0], ring[64][0], 1e-9);
  near(ring[0][1], ring[64][1], 1e-9);
  assert.ok(ring.every((point) => point[1] <= ring[0][1] + 1e-12));
  for (const [lon, lat] of ring) near(fromSite(8, 53, lon, lat).groundM, 25_000, 1);
});

test("a line from a point starts there and ends its length away", () => {
  const line = lineFrom(8, 53, 70, 40_000, 8);
  assert.equal(line.length, 9);
  assert.deepEqual(line[0], [8, 53]);
  near(fromSite(8, 53, line[8][0], line[8][1]).groundM, 40_000, 1);
  near(fromSite(8, 53, line[4][0], line[4][1]).groundM, 20_000, 1);
});
