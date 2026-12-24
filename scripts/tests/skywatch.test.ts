/**
 * The view from the ground (src/lib/studio/skywatch): where a storm stands
 * for an eye on it, where the flat map has to draw it for that, how the look
 * is turned, where the eye stands and what is told of where.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { destination } from "../../src/lib/studio/flight/geo.ts";
import type { StormMark } from "../../src/lib/studio/flight/marks.ts";
import { seenFrom } from "../../src/lib/studio/flight/view.ts";
import {
  between, compassPoint, dragged, FIRST_LOOK, keyed, KEY_STEP, KEY_STEP_LARGE, lookAt, PITCH_RANGE, towards, turned,
} from "../../src/lib/studio/skywatch/look.ts";
import { curveDropM, drawnOffset, drawnSight, sightOf, sunkFrom } from "../../src/lib/studio/skywatch/sightline.ts";
import { marksAround, OVER_HORIZON_DEG, skyStorms, topOf } from "../../src/lib/studio/skywatch/skyMarks.ts";
import { coarse, COARSE_DEG } from "../../src/lib/studio/skywatch/spot.ts";
import { EYE_M, eyeAltitude, footing, minutesOld } from "../../src/lib/studio/skywatch/stand.ts";
import { highestTop } from "../../src/lib/studio/skywatch/tops.ts";
import { groundLodCamera, RELIEF_NEAR, reliefZoomNear } from "../../src/layers/flightGround.ts";

const near = (actual: number, expected: number, within: number, what = "") => (
  assert.ok(Math.abs(actual - expected) <= within, `${what} ${actual} is not within ${within} of ${expected}`)
);

/** A made-up place in the middle of Europe, a person's height over ground 300 m up. */
const EYE = { lon: 11, lat: 48.5, altitude: 301.7 };
const storm = (bearing: number, km: number, top: number | null = 12_000, peakDbz = 55): StormMark => {
  const [lon, lat] = destination(EYE.lon, EYE.lat, bearing, km * 1000);
  return { lon, lat, peakDbz, top, heading: null, speed: null, hail: false };
};

test("a storm top stands at its true bearing and height over the horizon", () => {
  // 12 km up, 100 km due east: atan of what is left of it over the eye's level once the earth has curved 0.78 km away.
  const [lon, lat] = destination(EYE.lon, EYE.lat, 90, 100_000);
  const sight = sightOf(EYE, lon, lat, 12_000);
  near(sight.bearing, 90, 0.01, "bearing");
  near(sight.km, 100, 0.01, "distance");
  near(sight.elevation, 6.19, 0.03, "elevation");
  // By hand, on a flat earth with the storm lowered by the curve's drop.
  near(sight.elevation, (Math.atan2(12_000 - 301.7 - curveDropM(100_000), 100_000) * 180) / Math.PI, 0.03, "against the flat sum");
  // From the sea, the 6.8 degrees a 12 km top at 100 km is known to stand at, less the curve: 6.4.
  near(sightOf({ ...EYE, altitude: 0 }, lon, lat, 12_000).elevation, 6.36, 0.03, "from the sea");
  // Overhead is overhead, and a top level with the eye a long way off is under its horizon.
  near(sightOf(EYE, EYE.lon, EYE.lat, 10_000).elevation, 90, 1e-6, "overhead");
  assert.ok(sightOf(EYE, ...destination(EYE.lon, EYE.lat, 200, 300_000), 301.7).elevation < -1);
});

test("the earth's curve lowers what is far off as it should", () => {
  near(curveDropM(100_000), 785, 1);
  near(curveDropM(300_000), 7063, 5);
  assert.equal(curveDropM(0), 0);
  const [lon, lat] = destination(EYE.lon, EYE.lat, 0, 100_000);
  near(sunkFrom(EYE)(lon, lat), 785, 1);
});

test("the flat map, with the storm lowered, has it where it is", () => {
  for (const bearing of [0, 45, 90, 180, 250, 315]) {
    for (const km of [20, 50, 100, 200]) {
      const [lon, lat] = destination(EYE.lon, EYE.lat, bearing, km * 1000);
      const truly = sightOf(EYE, lon, lat, 12_000);
      const drawn = drawnSight(EYE, lon, lat, 12_000, curveDropM(km * 1000));
      const flat = drawnSight(EYE, lon, lat, 12_000);
      near(drawn.elevation, truly.elevation, 0.1, `elevation at ${bearing}°, ${km} km`);
      // The map's straight line is not the great circle: none north and south, and east and west half a degree at 100 km, one at 200.
      const off = Math.abs(((drawn.bearing - truly.bearing + 540) % 360) - 180);
      assert.ok(off <= (km <= 100 ? 0.55 : 1.1), `bearing at ${bearing}°, ${km} km is ${off}° off`);
      if (bearing % 180 === 0) near(off, 0, 1e-6, "north and south");
      // Not lowered, it stands too high by the curve's drop: about half a degree at 100 km.
      assert.ok(flat.elevation > truly.elevation);
      if (km === 100) near(flat.elevation - truly.elevation, 0.47, 0.08, "the curve at 100 km");
    }
  }
});

test("a label is put where a level camera with that lens has the storm", () => {
  const mark = storm(90, 60);
  const look = lookAt(90, 10);
  const picture = { fov: 60, width: 1280, height: 720, room: [130, 54] as const, most: 6 };
  const { labels, nearest, over, under } = skyStorms([mark], EYE, look, picture);
  assert.equal(labels.length, 1);
  assert.equal(over, 1);
  assert.equal(under, 0);
  near(labels[0].x, 0.5, 0.005, "across");
  // Its top is 11.0 degrees up, a degree over the middle of a picture looking 10 up: by the lens's tangent.
  const expected = 0.5 - Math.tan(((labels[0].sight.elevation - 10) * Math.PI) / 180) / Math.tan((30 * Math.PI) / 180) / 2;
  near(labels[0].y, expected, 0.004, "down");
  near(nearest!.sight.km, 60, 0.01);
  // The same point through the flight's camera.
  const at = seenFrom({ heading: 90, pitch: 10, roll: 0 }, drawnOffset(EYE, mark.lon, mark.lat, 12_000, curveDropM(60_000)), 60, 1280 / 720);
  near(labels[0].x, at!.x, 1e-9);
  near(labels[0].y, at!.y, 1e-9);
});

test("storms under the horizon, behind the eye or crowded are not labelled, and the nearest is the nearest", () => {
  const picture = { fov: 60, width: 1280, height: 720, room: [130, 54] as const, most: 2 };
  const far = storm(0, 270, 4000);
  assert.ok(sightOf(EYE, far.lon, far.lat, 4000).elevation < OVER_HORIZON_DEG);
  const marks = [storm(0, 80), storm(1, 82), storm(20, 40), storm(-20, 120), storm(180, 30), far];
  const seen = skyStorms(marks, EYE, lookAt(0, 10), picture);
  assert.equal(seen.over, 5);
  assert.equal(seen.under, 1);
  // The nearest is behind the eye: named as the nearest, and not labelled.
  near(seen.nearest!.sight.km, 30, 0.01);
  assert.deepEqual(seen.labels.map(({ sight }) => Math.round(sight.km)), [40, 80]);
  // Turned round, it is.
  assert.deepEqual(skyStorms(marks, EYE, lookAt(180, 10), picture).labels.map(({ sight }) => Math.round(sight.km)), [30]);
  // And the nearest does not depend on the look.
  assert.equal(skyStorms(marks, EYE, lookAt(77, 30), picture).nearest!.mark, seen.nearest!.mark);
});

test("a storm with no measured top is stood at a likely one, and said to be so", () => {
  assert.deepEqual(topOf(storm(0, 50, 9000)), { metres: 9000, measured: true });
  const guessed = topOf(storm(0, 50, null, 60));
  assert.equal(guessed.measured, false);
  assert.ok(guessed.metres > 6000 && guessed.metres < 15_000);
});

test("the storms round a place are those all round it", () => {
  const cores = [storm(10, 100), storm(170, 60), storm(260, 200), storm(90, 400)];
  const round = marksAround([], cores, EYE.lon, EYE.lat);
  assert.equal(round.length, 3);
  assert.equal(new Set(round).size, 3);
});

test("a storm's top is the highest echo round its mark", () => {
  const [lon, lat] = [11, 48.5];
  const [towerLon, towerLat] = destination(lon, lat, 45, 5000);
  // Echo to 6 km everywhere, and a tower to 11 km within 2 km of a point 5 km north-east.
  const echo = (atLon: number, atLat: number, altitude: number) => {
    const off = Math.hypot((atLon - towerLon) * 73_700, (atLat - towerLat) * 111_200);
    return altitude < (off < 2000 ? 11_000 : 6000) ? 40 : null;
  };
  const top = highestTop(echo, lon, lat)!;
  near(top.top, 11_000, 500);
  near(top.lon, towerLon, 0.03);
  near(top.lat, towerLat, 0.02);
  // Level echo: the middle's own.
  const level = highestTop((_lon, _lat, altitude) => (altitude < 8000 ? 30 : null), lon, lat)!;
  assert.deepEqual([level.lon, level.lat], [lon, lat]);
  assert.equal(highestTop(() => null, lon, lat), null);
});

test("the look is turned, and kept to where an eye can look", () => {
  assert.deepEqual(lookAt(370, 100), { heading: 10, pitch: PITCH_RANGE[1] });
  assert.deepEqual(lookAt(-10, -90), { heading: 350, pitch: PITCH_RANGE[0] });
  assert.deepEqual(turned({ right: 30, up: 5 })({ heading: 350, pitch: 10 }), { heading: 20, pitch: 15 });
  assert.deepEqual(keyed("ArrowRight")!(FIRST_LOOK), { heading: KEY_STEP, pitch: FIRST_LOOK.pitch });
  assert.deepEqual(keyed("ArrowLeft", true)!(FIRST_LOOK), { heading: 360 - KEY_STEP_LARGE, pitch: FIRST_LOOK.pitch });
  assert.deepEqual(keyed("ArrowUp")!(FIRST_LOOK).pitch, FIRST_LOOK.pitch + KEY_STEP);
  assert.deepEqual(keyed("Home")!({ heading: 123, pitch: 45 }), FIRST_LOOK);
  assert.equal(keyed("a"), null);
});

test("a drag takes the sky with it", () => {
  // A full picture's height down: the lens's worth up. To the left along the horizon: as much to the right.
  const look = dragged(-720, 0, 60, 720)({ heading: 0, pitch: 0 });
  near(look.heading, 60, 1e-9);
  near(dragged(0, 360, 60, 720)({ heading: 0, pitch: 0 }).pitch, 30, 1e-9);
  // Looking up, the same drag turns further, and not without end.
  assert.ok(dragged(-100, 0, 60, 720)({ heading: 0, pitch: 60 }).heading > dragged(-100, 0, 60, 720)({ heading: 0, pitch: 0 }).heading);
  assert.ok(dragged(-100, 0, 60, 720)({ heading: 0, pitch: 85 }).heading < 30);
});

test("turning to something takes the short way round and keeps the horizon in the picture", () => {
  assert.deepEqual(towards(200, 5, 60)(FIRST_LOOK), { heading: 200, pitch: FIRST_LOOK.pitch });
  assert.deepEqual(towards(200, 50, 60)(FIRST_LOOK), { heading: 200, pitch: 40 });
  near(between({ heading: 350, pitch: 0 }, { heading: 10, pitch: 20 }, 0.5).heading, 0, 1e-9);
  near(between({ heading: 350, pitch: 0 }, { heading: 10, pitch: 20 }, 0.5).pitch, 10, 1e-9);
  assert.deepEqual(["n", "ne", "e", "se", "s", "sw", "w", "nw", "n"], [0, 44, 91, 135, 180, 230, 270, 300, 350].map(compassPoint));
});

test("the place told to the map is the middle of its tenth of a degree", () => {
  assert.equal(COARSE_DEG, 0.1);
  const told = coarse({ lat: 48.5371, lon: 11.0629 });
  near(told.lat, 48.55, 1e-9);
  near(told.lon, 11.05, 1e-9);
  // Everywhere in the cell is told as the same place, and none of its own digits are left.
  assert.deepEqual(coarse({ lat: 48.5001, lon: 11.0999 }), told);
  near(coarse({ lat: -0.01, lon: -0.01 }).lat, -0.05, 1e-9);
});

test("the eye stands a person's height over the highest ground at its feet", () => {
  assert.equal(EYE_M, 1.7);
  assert.equal(eyeAltitude([300, 302.5, null, 299]), 304.2);
  assert.equal(eyeAltitude([null, null]), null);
  // A tile with nothing in it reads as a hole to the middle of the earth: no ground.
  assert.equal(eyeAltitude([-32_768, 120]), 121.7);
  assert.equal(eyeAltitude([-32_768]), null);
  assert.equal(eyeAltitude([-420]), -418.3);
  assert.equal(eyeAltitude([]), null);
  const round = footing({ lat: 48.5, lon: 11 });
  assert.equal(round.length, 5);
  assert.deepEqual(round[0], [11, 48.5]);
  for (const [lon, lat] of round.slice(1)) near(Math.hypot((lon - 11) * 73_700, (lat - 48.5) * 111_200), 15, 0.5);
});

test("the radar's picture is as old as it is", () => {
  const now = Date.UTC(2026, 10, 25, 16, 7, 20);
  assert.equal(minutesOld(now / 1000 - 6 * 60 - 20, now), 6);
  assert.equal(minutesOld(now / 1000 + 30, now), 0);
  assert.equal(minutesOld(null, now), null);
});

test("the ground at an eye's feet is drawn as from where the eye is", () => {
  // Looking up, the map's point looked at is 2 km over the eye: the eye is taken to be 100 m up, or as a level look has it, and never higher than the map had it.
  assert.deepEqual(groundLodCamera(11.8, 2000, 10_000, 100, 0.25), { zoom: 11.8, up: 2000, away: 10_000 });
  assert.deepEqual(groundLodCamera(11.8, 2000, 10_000, 100, 0.125), { zoom: 11.8, up: 1250, away: 10_000 });
  assert.deepEqual(groundLodCamera(11.8, 2000, 1000, 100, 0.035), { zoom: 11.8, up: 100, away: 1000 });
  // Looking down at its feet, it is as it was.
  assert.deepEqual(groundLodCamera(20, 2, 6, 100, 0.035), { zoom: 20, up: 2, away: 6 });
  assert.equal(reliefZoomNear(0), RELIEF_NEAR.zoom);
  assert.equal(reliefZoomNear(RELIEF_NEAR.withinM * 4), RELIEF_NEAR.zoom - 2);
  assert.ok(reliefZoomNear(100_000) < 9);
});
