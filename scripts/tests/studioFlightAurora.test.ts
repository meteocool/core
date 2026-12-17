import assert from "node:assert/strict";
import test from "node:test";
import {
  AURORA_KM, auroraArc, auroraBrightness, elevationOf, geomagneticLatitude, heightAlong, horizonDip, knownKp, kpAt, kpStep, ovalEdge,
  poleBearing,
} from "../../src/lib/studio/flight/aurora.ts";

const near = (value: number, wanted: number, within = 1e-9) => assert.ok(Math.abs(value - wanted) < within, `${value} is not ${wanted}`);

/** Answers every request with `answer`, and remembers where each one went. */
function backend(answer: () => Response) {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    return answer();
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The bench storm's country, and Tromsø. */
const BAVARIA = [48.6, 11.0] as const;
const TROMSO = [69.65, 18.96] as const;

test("geomagnetic latitude is reckoned from the dipole's pole", () => {
  near(geomagneticLatitude(80.7, -72.7), 90, 1e-6);
  near(geomagneticLatitude(-80.7, 107.3), -90, 1e-6);
  // Central Europe lies about as far from the geomagnetic equator as from the geographic one; northern Norway further.
  near(geomagneticLatitude(...BAVARIA), 48.8, 0.3);
  near(geomagneticLatitude(...TROMSO), 67.5, 0.5);
  // North America is nearer the geomagnetic pole than its latitude says.
  assert.ok(geomagneticLatitude(45, -75) > 54);
});

test("the geomagnetic pole is north-north-west of Europe and north-west of a place west of it", () => {
  near(poleBearing(...BAVARIA), 346, 1);
  assert.ok(poleBearing(45, -40) > 270 && poleBearing(45, -40) < 360);
  near(poleBearing(45, -72.7), 0, 1e-9);
});

test("the oval reaches 2 degrees further south for every step of the K index", () => {
  assert.equal(ovalEdge(0), 66.5);
  assert.equal(ovalEdge(5), 56.5);
  assert.equal(ovalEdge(9), 48.5);
  assert.equal(ovalEdge(12), 48.5);
  assert.equal(ovalEdge(-1), 66.5);
});

test("something high far off stands low, and under the horizon beyond its reach", () => {
  near(elevationOf(0, 110, 0), 90);
  assert.ok(elevationOf(5, 110, 0) > 0 && elevationOf(5, 110, 0) < 10);
  assert.ok(elevationOf(12, 110, 0) < 0);
  // Higher up, the same arc stands lower against the horizontal, and the horizon lower still.
  assert.ok(elevationOf(5, 110, 12) < elevationOf(5, 110, 0));
  near(horizonDip(0), 0);
  assert.ok(horizonDip(12) > 3 && horizonDip(12) < 4);
});

test("a ray's height where it has gone so far round is the inverse of how high that stands", () => {
  const elevation = elevationOf(4, AURORA_KM.lower, 2);
  near(heightAlong(elevation, 4, 2), AURORA_KM.lower, 1e-6);
  assert.equal(heightAlong(80, 20, 0), Infinity);
});

test("from Bavaria there is no aurora at Kp 2, a low one at 5 and a clear arc at 8, towards the pole", () => {
  assert.equal(auroraArc(...BAVARIA, 1000, 2), null);
  const storm = auroraArc(...BAVARIA, 1000, 5)!;
  assert.ok(storm.elevation > 0 && storm.elevation < 8, `${storm.elevation}`);
  const great = auroraArc(...BAVARIA, 1000, 8)!;
  assert.ok(great.elevation > 15 && great.elevation < 40, `${great.elevation}`);
  assert.ok(great.brightness > storm.brightness);
  near((Math.atan2(great.pole[0], great.pole[1]) * 180) / Math.PI + 360, poleBearing(...BAVARIA), 1e-9);
  // From the cockpit at 12 km the horizon is lower, and an arc that is under it from the ground shows.
  const low = [...Array(90).keys()].map((step) => step / 10).find((kp) => auroraArc(...BAVARIA, 0, kp) !== null)!;
  assert.ok(auroraArc(...BAVARIA, 12000, low - 0.3) !== null);
});

test("under the oval the aurora is overhead, and on a quiet night there is none to draw", () => {
  assert.equal(auroraArc(...TROMSO, 0, 3)!.elevation, 90);
  assert.equal(auroraBrightness(0), 0);
  assert.equal(auroraArc(...TROMSO, 0, 1), null);
  assert.equal(auroraBrightness(8), 1);
});

test("the K index is asked for by its three-hour step, with no place at all", async () => {
  const server = backend(() => json({ time: "2026-12-17T21:00:00Z", kp: 5.33 }));
  try {
    const step = Date.UTC(2026, 11, 17, 21) / 1000;
    assert.equal(kpStep(step + 7000), step);
    assert.equal(knownKp(step + 60), null);
    assert.equal(await kpAt(step + 7000), 5.33);
    assert.equal(knownKp(step + 9000), 5.33);
    assert.equal(server.calls.length, 1);
    assert.match(server.calls[0], /\/aurora\?at=1797541200$/);
    assert.doesNotMatch(server.calls[0], /lat|lon/);
  } finally {
    server.restore();
  }
});

test("a backend with no K index is not asked over and over, and leaves none", async () => {
  const server = backend(() => json({ detail: "Not Found" }, 404));
  try {
    assert.equal(await kpAt(1797000000), null);
    assert.equal(await kpAt(1797000000 + 60), null);
    assert.equal(knownKp(1797000000), null);
    assert.equal(server.calls.length, 1);
  } finally {
    server.restore();
  }
});

test("a backend that cannot be reached, or answers nonsense, leaves none", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
  try {
    assert.equal(await kpAt(1796000000), null);
  } finally {
    globalThis.fetch = original;
  }
  const server = backend(() => json({ kp: "high" }));
  try {
    assert.equal(await kpAt(1795000000), null);
  } finally {
    server.restore();
  }
});
