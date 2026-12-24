import assert from "node:assert/strict";
import test from "node:test";
import { destination } from "../../src/lib/studio/flight/geo.ts";
import {
  inWindReach, kmToBounds, motionOf, radarName, SPIN_NEAR_KM, SPINS_SHOWN, spinsNear, WIND_REACH_KM, WIND_TILE_KM, windPaint, windSiteOf,
} from "../../src/lib/studio/flight/windView.ts";
import type { RotationSignature } from "../../src/lib/rotationSignatures.ts";
import { velocityGradient } from "../../src/lib/volumeVelocity.ts";
import { volumeVelocityTable } from "../../src/colormaps.ts";

// Over the Po valley, as the beams' tests have it.
const storm = { lon: 9.2, lat: 45.6 };

test("a tracked storm on the move has its own motion taken out of its wind", () => {
  const motion = motionOf({ heading: 60, speed: 14 });
  assert.deepEqual(motion, { speedMs: 14, headingDeg: 60 });
  assert.deepEqual(windPaint(motion), { quantity: "srv", motion: { speedMs: 14, headingDeg: 60 } });
});

test("a storm nothing tracks, or one standing still, is coloured by the wind over the ground", () => {
  assert.equal(motionOf({ heading: null, speed: null }), null);
  assert.equal(motionOf({ heading: 60, speed: null }), null);
  assert.equal(motionOf({ heading: 60, speed: 0.4 }), null);
  assert.equal(windPaint(null).quantity, "velocity");
  assert.equal(windPaint(null).motion.speedMs, 0);
});

test("a place inside a box is no way from it, and one outside as far as its nearest edge", () => {
  const box = [9, 45, 10, 46];
  assert.equal(kmToBounds(box, 9.5, 45.5), 0);
  // A degree of latitude is 111 km.
  assert.ok(Math.abs(kmToBounds(box, 9.5, 46.5) - 55.6) < 0.5);
  // Off a corner, further than off either edge alone.
  assert.ok(kmToBounds(box, 10.5, 46.5) > kmToBounds(box, 9.5, 46.5));
});

test("only the clouds round the storm looked into get its wind", () => {
  const box = [9, 45, 10, 46];
  assert.ok(inWindReach(box, storm.lon, storm.lat));
  const [nearLon, nearLat] = destination(10, 45.5, 90, (WIND_REACH_KM - 2) * 1000);
  assert.ok(inWindReach(box, nearLon, nearLat));
  const [farLon, farLat] = destination(10, 45.5, 90, (WIND_REACH_KM + 2) * 1000);
  assert.ok(!inWindReach(box, farLon, farLat));
});

const tile = (lon: number, lat: number, velocitySite: string | null | undefined, coarse = false) => ({ lon, lat, coarse, velocitySite });

test("a storm's wind is that of the radar its nearest volume names", () => {
  assert.equal(windSiteOf(storm, [tile(9.4, 45.7, "chalb"), tile(9.21, 45.61, "chlem")]), "chlem");
});

test("a fine volume says whose wind it is before a coarse one nearer by", () => {
  assert.equal(windSiteOf(storm, [tile(9.2, 45.6, "chalb", true), tile(9.3, 45.65, "chlem")]), "chlem");
  assert.equal(windSiteOf(storm, [tile(9.2, 45.6, "chalb", true)]), "chalb");
});

test("a storm no radar's wind reaches, or with no volume near, has no radar to name", () => {
  assert.equal(windSiteOf(storm, [tile(9.21, 45.61, null)]), null);
  const [lon, lat] = destination(storm.lon, storm.lat, 90, (WIND_TILE_KM + 5) * 1000);
  assert.equal(windSiteOf(storm, [tile(lon, lat, "chlem")]), null);
  assert.equal(windSiteOf(storm, []), null);
});

test("a volume whose list does not say whose wind it holds leaves it unsaid", () => {
  assert.equal(windSiteOf(storm, [tile(9.21, 45.61, undefined)]), undefined);
});

test("a radar is named as its beam is, and by its code where the table does not know it", () => {
  assert.equal(radarName("chlem"), "Monte Lema");
  assert.equal(radarName("zzzzz"), "ZZZZZ");
});

const MERCATOR_RADIUS_M = 6378137;
/** A signature at a place in degrees, as the list carries it: in EPSG:3857 metres. */
function signature(lon: number, lat: number, more: Partial<RotationSignature> = {}): RotationSignature {
  return {
    source: "meteocool",
    lon: (lon * Math.PI * MERCATOR_RADIUS_M) / 180,
    lat: Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * MERCATOR_RADIUS_M,
    time: 0, site: "chlem", network: "ch", scanned_at: 0, vrot_m_s: 15, shear_max: 0.01,
    tilts_deg: [1, 2.5], heights_m: [2100, 5400], range_km: 60, persistent: false,
    ...more,
  };
}

test("a rotation in the storm is marked where it is, between the heights it was found at", () => {
  const [spin] = spinsNear([signature(9.25, 45.62, { heights_m: [5400, 2100, 3600] })], storm);
  assert.ok(Math.abs(spin.lon - 9.25) < 1e-6 && Math.abs(spin.lat - 45.62) < 1e-6);
  assert.deepEqual([spin.lowM, spin.highM, spin.vrot, spin.persistent], [2100, 5400, 15, false]);
});

test("a rotation in another storm is not this one's", () => {
  const [lon, lat] = destination(storm.lon, storm.lat, 0, (SPIN_NEAR_KM + 3) * 1000);
  assert.deepEqual(spinsNear([signature(lon, lat)], storm), []);
});

test("the fastest rotations are marked first, a lasting one before a new one as fast, and no more than there is room for", () => {
  const spins = spinsNear([
    signature(9.21, 45.6, { vrot_m_s: 12 }),
    signature(9.22, 45.6, { vrot_m_s: 22 }),
    signature(9.23, 45.6, { vrot_m_s: null }),
    signature(9.24, 45.6, { vrot_m_s: 12, persistent: true }),
  ], storm);
  assert.equal(spins.length, SPINS_SHOWN);
  assert.deepEqual(spins.map((spin) => [spin.vrot, spin.persistent]), [[22, false], [12, true], [12, false]]);
});

test("a rotation with no height to it is not marked", () => {
  assert.deepEqual(spinsNear([signature(9.21, 45.6, { heights_m: [] })], storm), []);
});

test("the wind's legend runs from toward the radar to away from it, still air in the middle", () => {
  const gradient = velocityGradient(30);
  const colour = (byte: number) => `rgb(${volumeVelocityTable()[byte].slice(0, 3).join(", ")})`;
  assert.ok(gradient.startsWith(`linear-gradient(to right, ${colour(128 - 60)} 0.0%`));
  assert.ok(gradient.includes(`${colour(128)} 50.0%`));
  assert.ok(gradient.endsWith(`${colour(128 + 60)} 100.0%)`));
});
