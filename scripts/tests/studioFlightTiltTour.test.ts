import assert from "node:assert/strict";
import test from "node:test";
import { actionOf } from "../../src/lib/studio/flight/controls.ts";
import { destination } from "../../src/lib/studio/flight/geo.ts";
import { RAYS_MOST } from "../../src/lib/studio/flight/radarRays.ts";
import {
  listedScan, radarStepped, SCAN_TOP_LEAST_DEG, scanGaps, scanPartial, seesStorm, tiltAt, tiltStepped, TOUR_EYE_ABOVE_M, TOUR_FOV, TOUR_PITCH_MOST, tourRadars, tourSaid,
  tourSpan, tourStand, TYPICAL_SCAN_DEG, typicalScan,
} from "../../src/lib/studio/flight/tiltTour.ts";
import { radarSite } from "../../src/lib/radarSites.ts";
import { alongBeam } from "../../src/lib/sweepGeometry.ts";
import { BEAM_WIDTH_DEG, elevationDeg, elevationNearDeg, sameTilt, TILT_GLSL, TILTS_MOST, tiltSeeing } from "../../src/lib/tiltLight.ts";
import type { TiltLight } from "../../src/lib/tiltLight.ts";

// Over the Po valley, as the beams' tests have it: Monte Lema saw it.
const storm = { lon: 9.2, lat: 45.6 };
const tile = (lon: number, lat: number, sites: string[], coarse = false) => ({ lon, lat, coarse, sites });
const isen = radarSite("deisn")!;
const near = (actual: number, expected: number, within: number) => assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`);

test("a beam's height a way out is the textbook's: the earth curves away under it", () => {
  // Half a degree up, 100 km out: 0.87 km of tilt and 0.59 km of curve on the 4/3 earth.
  near(tiltAt(0, 0.5, 100_000).centreM, 1462, 15);
  // And 200 km out the curve is four times that: the lowest beam is over three kilometres up.
  near(tiltAt(0, 0.5, 200_000).centreM, 4100, 40);
  // The antenna's own height is on top of it.
  near(tiltAt(isen.heightM, 0.5, 100_000).centreM - tiltAt(0, 0.5, 100_000).centreM, isen.heightM, 0.001);
  // A level beam still climbs: only the curve.
  near(tiltAt(0, 0, 100_000).centreM, 589, 6);
});

test("a beam is as wide as its angle makes it out there: a degree is 1.7 km of height at 100 km", () => {
  const at = (km: number) => tiltAt(0, 1.5, km * 1000);
  near(at(100).highM - at(100).lowM, 100_000 * (Math.PI / 180), 30);
  near(at(10).highM - at(10).lowM, 175, 3);
  // Twice as far, twice as wide; and its middle is between its edges.
  near((at(200).highM - at(200).lowM) / (at(100).highM - at(100).lowM), 2, 0.03);
  assert.ok(at(100).lowM < at(100).centreM && at(100).centreM < at(100).highM);
  // Half as wide a beam, half as thick a slice.
  const narrow = tiltAt(0, 1.5, 100_000, 0.5);
  near(narrow.highM - narrow.lowM, (at(100).highM - at(100).lowM) / 2, 5);
  // And it is that far along the beam, a little more than over the ground.
  assert.ok(at(100).slantM > 100_000 && at(100).slantM < 100_200);
});

test("the angle a point is seen at is the beam's that passes through it", () => {
  for (const tilt of [-0.2, 0.5, 2.5, 8, 25]) {
    for (const km of [5, 40, 120, 250]) {
      near(elevationDeg(km * 1000, alongBeam(km * 1000, tilt).heightM), tilt, 1e-6);
    }
  }
});

test("the march's short form of that angle is the same within a hair wherever a storm is", () => {
  for (const km of [1, 5, 20, 60, 150, 250]) {
    for (const up of [-500, 300, 2000, 8000, 16_000]) {
      const [exact, short] = [elevationDeg(km * 1000, up), elevationNearDeg(km * 1000, up)];
      near(short, exact, 0.01);
    }
  }
  // And the shader has the 4/3 earth's radius and diameter that form divides by, in km.
  assert.ok(TILT_GLSL.includes("16989.3") && TILT_GLSL.includes("8494.7"));
  assert.ok(TILT_GLSL.includes(`uTilts[${TILTS_MOST}]`));
});

test("a point is in the nearest tilt's beam within half its width, and otherwise under, between or over the scan", () => {
  const scan = [0.5, 1.5, 2.5, 8, 12];
  assert.equal(tiltSeeing(0.5, scan), 0);
  assert.equal(tiltSeeing(0.95, scan), 0);
  assert.equal(tiltSeeing(1.05, scan), 1);
  assert.equal(tiltSeeing(2.99, scan), 2);
  assert.equal(tiltSeeing(-0.2, scan), "under");
  assert.equal(tiltSeeing(5, scan), "between");
  assert.equal(tiltSeeing(7.6, scan), 3);
  assert.equal(tiltSeeing(10, scan), "between");
  assert.equal(tiltSeeing(40, scan), "over");
  // A narrower beam leaves gaps between tilts a degree apart.
  assert.equal(tiltSeeing(1.0, scan, 0.5), "between");
  assert.equal(tiltSeeing(3, []), "under");
});

test("two scans light a storm alike only with the same radar, tilts and lit tilt", () => {
  const light: TiltLight = { lon: 12.1, lat: 48.17, heightM: 678, tilts: [0.5, 1.5], lit: 0, widthDeg: 1, partial: false };
  assert.ok(sameTilt(light, { ...light, tilts: [0.5, 1.5] }));
  assert.ok(!sameTilt(light, { ...light, lit: 1 }));
  assert.ok(!sameTilt(light, { ...light, tilts: [0.5, 1.6] }));
  assert.ok(!sameTilt(light, { ...light, lon: 12.2 }));
  assert.ok(!sameTilt(light, { ...light, partial: true }));
  assert.ok(sameTilt(null, undefined));
  assert.ok(!sameTilt(light, null));
});

test("a storm is toured from the radars its volume was built from, the nearest first", () => {
  const radars = tourRadars(storm, [tile(9.21, 45.61, ["chalb", "chlem"])], 10_000);
  assert.deepEqual(radars.map((radar) => radar.code), ["chlem", "chalb"]);
  assert.ok(radars[0].distanceKm < radars[1].distanceKm);
});

test("where its volume names no radar, from every radar that sees a storm that tall there", () => {
  const radars = tourRadars(storm, [tile(9.21, 45.61, [])], 10_000);
  assert.ok(radars.length > 1 && radars.length <= RAYS_MOST);
  assert.equal(radars[0].code, "chlem");
  for (let index = 1; index < radars.length; index++) assert.ok(radars[index - 1].distanceKm <= radars[index].distanceKm);
  for (const radar of radars) assert.ok(radar.distanceKm <= radarSite(radar.code)!.rangeKm);
  // A shower a kilometre tall is under the far radars' lowest beams: fewer see it, and none from past where its beam has risen over it.
  const low = tourRadars(storm, [], 1000);
  assert.ok(low.length < radars.length);
  for (const radar of low) assert.ok(radar.beamKm < 1 + 2);
  // Out over the Atlantic nothing sees anything.
  assert.deepEqual(tourRadars({ lon: -30, lat: 45 }, [], 12_000), []);
});

test("a radar sees a storm within its reach whose top its lowest beam does not pass over", () => {
  assert.ok(seesStorm(isen, 60, 8000));
  // Past its 180 km, never.
  assert.ok(!seesStorm(isen, 181, 15_000));
  // At 170 km the bottom of its lowest beam is about two and a half kilometres up: over a shallow shower, under a storm.
  assert.ok(!seesStorm(isen, 170, 2000));
  assert.ok(seesStorm(isen, 170, 9000));
});

test("a radar's own tilts are those listed, lowest first, two a hair apart counted once", () => {
  assert.deepEqual(listedScan([5.5, 0.5, 1.5, 0.39, 0.4, 25]), [0.39, 1.5, 5.5, 25]);
  // Korpo's 0.5 and 0.7 are two.
  assert.deepEqual(listedScan([0.7, 0.5]), [0.5, 0.7]);
  assert.equal(listedScan([]), null);
  assert.equal(listedScan([Number.NaN]), null);
  assert.equal(listedScan(Array.from({ length: 40 }, (_unused, index) => index))!.length, TILTS_MOST);
});

test("a radar with none listed gets the typical scan, from its own lowest tilt", () => {
  assert.deepEqual(typicalScan(0.5), [...TYPICAL_SCAN_DEG]);
  assert.deepEqual(typicalScan(-0.2).slice(0, 3), [-0.2, 0.5, 1.5]);
  // A lowest tilt between two of the typical ones takes the place of the one beside it.
  assert.deepEqual(typicalScan(0.3).slice(0, 2), [0.3, 1.5]);
  assert.deepEqual(typicalScan(1.4).slice(0, 2), [1.4, 2.5]);
  const scan = typicalScan(0.8);
  for (let index = 1; index < scan.length; index++) assert.ok(scan[index] > scan[index - 1]);
});

test("close in, a scan misses what is over its highest tilt: the cone overhead", () => {
  const gaps = scanGaps(0, TYPICAL_SCAN_DEG, 10_000, 12_000);
  assert.equal(gaps.at(-1)!.kind, "over");
  // 25.5 degrees up, ten kilometres out: under five kilometres.
  near(gaps.at(-1)!.lowM, 4780, 40);
  assert.equal(gaps.at(-1)!.highM, 12_000);
  // And between the upper tilts, which are further apart than a beam is wide.
  assert.ok(gaps.some((gap) => gap.kind === "between"));
  // Nothing under the lowest: its lower edge is at the ground there.
  assert.ok(!gaps.some((gap) => gap.kind === "under"));
});

test("far out, a scan misses what is under its lowest beam, and nothing above", () => {
  const gaps = scanGaps(isen.heightM, TYPICAL_SCAN_DEG, 170_000, 12_000);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].kind, "under");
  assert.equal(gaps[0].lowM, 0);
  // The lower edge of half a degree, 170 km out, from 678 m up.
  near(gaps[0].highM, isen.heightM + alongBeam(170_000, 0).heightM, 1);
  assert.ok(gaps[0].highM > 2200 && gaps[0].highM < 2600);
  // From the ground under the storm, where that is said: not from the sea.
  assert.equal(scanGaps(isen.heightM, TYPICAL_SCAN_DEG, 170_000, 12_000, 400)[0].lowM, 400);
});

test("what a scan misses stops at the storm's top, and a storm under the lowest beam is missed whole", () => {
  assert.deepEqual(scanGaps(isen.heightM, TYPICAL_SCAN_DEG, 170_000, 2000), [{ kind: "under", lowM: 0, highM: 2000 }]);
  // Tilts whose beams meet leave nothing between them.
  assert.deepEqual(scanGaps(0, [0.5, 1.5, 2.5], 50_000, 2500).filter((gap) => gap.kind === "between"), []);
  // With no tilts at all, all of it.
  assert.deepEqual(scanGaps(0, [], 50_000, 9000), [{ kind: "under", lowM: 0, highM: 9000 }]);
});

test("a radar listed with its lower tilts alone is not said to miss what is over them", () => {
  // Six tilts to 3.1 degrees are not a volume scan's all: over them it may go on.
  assert.ok(scanPartial([0.5, 0.9, 1.3, 1.8, 2.4, 3.1], true));
  // Listed to where a scan ends, what is over it is the cone overhead; and so it is over the typical scan.
  assert.ok(!scanPartial([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 8, 12, 17, 25], true));
  assert.ok(!scanPartial([0.5, 5, SCAN_TOP_LEAST_DEG], true));
  assert.ok(!scanPartial(TYPICAL_SCAN_DEG.slice(0, 4), false));
  assert.ok(!scanPartial([], true));
  const said = (listed: boolean) => tourSaid({ name: "Isen", heightM: 0 }, { at: 0, radars: 1 }, { tilts: [0.5, 1.5, 2.5], lit: 0, listed }, 30_000, 9000);
  assert.ok(said(true).partial && !said(false).partial);
  // The gap is there either way: what it is called is the flight deck's.
  assert.equal(said(true).gaps.at(-1)!.kind, "over");
});

test("the beam steps up a tilt at a time and stops at the ends; the radars go round", () => {
  assert.equal(tiltStepped(0, 1, 10), 1);
  assert.equal(tiltStepped(9, 1, 10), 9);
  assert.equal(tiltStepped(0, -1, 10), 0);
  assert.equal(tiltStepped(4, -3, 10), 1);
  assert.equal(tiltStepped(3, 1, 0), 0);
  assert.equal(radarStepped(0, 1, 3), 1);
  assert.equal(radarStepped(2, 1, 3), 0);
  assert.equal(radarStepped(0, -1, 3), 2);
  assert.equal(radarStepped(0, 1, 0), 0);
});

test("the flight deck is told the tilt, where its beam is at the storm, and what the scan misses", () => {
  const scan = { tilts: TYPICAL_SCAN_DEG, lit: 0, listed: false };
  const said = tourSaid({ name: "Isen", heightM: isen.heightM }, { at: 0, radars: 3 }, scan, 170_000, 12_000);
  assert.equal(said.radar, "Isen");
  assert.equal(said.km, 170);
  assert.deepEqual([said.tilt, said.count, said.deg], [0, 10, 0.5]);
  assert.ok(said.lowM > 2200 && said.lowM < 2600 && said.highM > 5000 && said.highM < 5700);
  assert.equal(said.lowM % 10, 0);
  assert.ok(!said.over && !said.listed && !said.asking);
  // While its own tilts are asked for still, that is said too.
  assert.ok(tourSaid({ name: "Isen", heightM: isen.heightM }, { at: 0, radars: 3 }, { ...scan, asking: true }, 170_000, 12_000).asking);
  assert.deepEqual(said.gaps.map((gap) => gap.kind), ["under"]);
  // A tilt whose beam is over the storm's top by then passes over it.
  assert.ok(tourSaid({ name: "Isen", heightM: isen.heightM }, { at: 0, radars: 3 }, { ...scan, lit: 6 }, 170_000, 12_000).over);
  // A lit tilt past the last is the last.
  assert.equal(tourSaid({ name: "Isen", heightM: 0 }, { at: 0, radars: 1 }, { ...scan, lit: 99 }, 50_000, 9000).tilt, 9);
});

test("the eye stands a little over the antenna and looks at the storm from the ground to its top", () => {
  const far = tourStand(isen.heightM, 170_000, 12_000, 1.5);
  assert.equal(far.altitude, isen.heightM + TOUR_EYE_ABOVE_M);
  // Far off the storm is a few degrees tall, drawn half as tall again: a long lens, nearly level.
  assert.ok(far.fov < 12 && far.fov >= TOUR_FOV[0]);
  assert.ok(far.pitch > 0 && far.pitch < 6);
  // Close by it towers: the widest lens, looking well up, and never past straight up.
  const close = tourStand(100, 12_000, 12_000, 1.5);
  assert.equal(close.fov, TOUR_FOV[1]);
  assert.ok(close.pitch > 20 && close.pitch <= TOUR_PITCH_MOST);
  assert.ok(tourStand(100, 1000, 15_000, 1.5).pitch <= TOUR_PITCH_MOST);
  // A taller storm, or a taller world, takes a wider lens.
  assert.ok(tourStand(isen.heightM, 170_000, 16_000, 1.5).fov > far.fov);
  assert.ok(tourStand(isen.heightM, 170_000, 12_000, 1).fov < far.fov);
});

test("the beam is drawn across as much of its sweep as is in sight", () => {
  // A square view 40 degrees tall is 20 to either side, and a quarter over.
  near(tourSpan(40, 1, 0), 25, 1e-9);
  // A wide one is wider, by its tangent and not its angle.
  near(tourSpan(40, 2, 0), (Math.atan(2 * Math.tan((20 * Math.PI) / 180)) * 180) / Math.PI * 1.25, 1e-9);
  // Turned from the storm, to either side, that much more; and never round behind the eye.
  near(tourSpan(40, 1, -30), 55, 1e-9);
  near(tourSpan(40, 1, 30), 55, 1e-9);
  assert.equal(tourSpan(60, 2, 150), 85);
  assert.equal(BEAM_WIDTH_DEG, 1);
});

test("Y takes the eye to a radar, and no other key does", () => {
  assert.equal(actionOf("KeyY"), "tilts");
  // Where a radar's place is, as a tour's first one is found: the nearest of those that saw it.
  const [lon, lat] = destination(isen.lon, isen.lat, 200, 60_000);
  assert.equal(tourRadars({ lon, lat }, [tile(lon, lat, ["deisn", "demem"])], 9000)[0].code, "deisn");
});
