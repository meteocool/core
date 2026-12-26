import assert from "node:assert/strict";
import test from "node:test";
import { destination, distanceM } from "../../src/lib/studio/flight/geo.ts";
import {
  alongCut, alongCutKm, beginTops, BESIDE_CLEAR_KM, BESIDE_LEAST_KM, BESIDE_MOST_KM, besideDeg, besideKm, drawnUp, freezingOver, gapOver, hasTops, scaleBeside, scaleSeen,
  readTops, SHEET_DEEP_KM, spread, stormTops, TOP_LEVELS, TOPS_REACH_KM, TOPS_STEP_M, writtenM,
} from "../../src/lib/studio/flight/stormScale.ts";
import type { Echo, StormTop } from "../../src/lib/studio/flight/stormScale.ts";
import { seenFrom } from "../../src/lib/studio/flight/view.ts";
import type { Vec3 } from "../../src/lib/studio/flight/view.ts";
import { VERTICAL_SCALE } from "../../src/layers/terrain.ts";

// Over the Po valley, as the beams' tests have it.
const storm = { lon: 9.2, lat: 45.6 };
const FEET = 3.28084;
const feet = (metres: number | null) => (metres === null ? null : Math.round(metres * FEET));
const gapFeet = (tops: Parameters<typeof gapOver>[0], freezingM: number | null) => feet(gapOver(tops, freezingM, "aviation"));

/** A storm as towers of echo: each within `km` of its middle, of one strength from the ground up to a height; clear air between them. */
const towers = (...of: Array<{ lon: number; lat: number; km: number; dbz: number; topM: number }>): Echo => (lon, lat, altitude) => {
  let found = -Infinity;
  for (const tower of of) {
    if (distanceM(tower.lon, tower.lat, lon, lat) <= tower.km * 1000 && altitude <= tower.topM) found = Math.max(found, tower.dbz);
  }
  return found;
};

test("a storm's tops are the highest its echo of each strength stands, the weakest echo's first", () => {
  const [coreLon, coreLat] = destination(storm.lon, storm.lat, 70, 4000);
  const tops = stormTops(towers(
    { ...storm, km: 9, dbz: 25, topM: 11_000 },
    { ...storm, km: 5, dbz: 47, topM: 8000 },
    { lon: coreLon, lat: coreLat, km: 1.6, dbz: 58, topM: 6400 },
  ), storm)!;
  assert.deepEqual(tops.map((top) => top.dbz), [...TOP_LEVELS]);
  // To within a layer of the volume. The cloud ends with the layer round 10 750 m, so at that layer's top; the core's echo
  // falls to 45 dBZ a little over the highest layer with 47, and the strongest to 50 most of the way from 58 to that 47.
  assert.deepEqual(tops.map((top) => Math.round(top.topM)), [11_000, Math.round(7750 + (500 * 2) / 22), Math.round(6250 + (500 * 8) / 11)]);
  // The strongest echo's top is over the core, which is not where the mark is.
  assert.ok(distanceM(tops[2].lon, tops[2].lat, coreLon, coreLat) < 1700);
});

test("a top is read between the highest layer with echo that strong and the layer above it", () => {
  // One column, the same everywhere: 55 dBZ up to the layer round 3250 m, 32.5 in the next, fading out above.
  const layers: Array<[number, number]> = [[3250, 55], [3750, 32.5], [4250, 21], [4750, 17], [5250, 9]];
  const echo: Echo = (_lon, _lat, altitude) => (altitude > 5500 ? -Infinity : (layers.find(([middle]) => Math.abs(altitude - middle) <= 250) ?? [0, 55])[1]);
  const tops = stormTops(echo, storm)!;
  // 18 dBZ lies a quarter of the way from 21 to 17; 45 and 50 between 55 and 32.5, the stronger the lower.
  assert.deepEqual(tops.map((top) => Math.round(top.topM)), [4250 + 375, Math.round(3250 + (500 * 10) / 22.5), Math.round(3250 + (500 * 5) / 22.5)]);
  assert.ok(tops[2].topM < tops[1].topM && tops[1].topM < tops[0].topM);
  assert.equal(TOPS_STEP_M, 500);
});

test("a storm with no echo that strong has no top of it, and one further off than its own reach lends none", () => {
  const [farLon, farLat] = destination(storm.lon, storm.lat, 200, (TOPS_REACH_KM + 4) * 1000);
  const tops = stormTops(towers({ ...storm, km: 6, dbz: 46, topM: 7000 }, { lon: farLon, lat: farLat, km: 2, dbz: 60, topM: 12_000 }), storm)!;
  assert.deepEqual(tops.map((top) => top.dbz), [18, 45]);
  assert.ok(tops.every((top) => top.topM <= 7000));
  assert.deepEqual(stormTops(towers(), storm), []);
});

test("tops read a row at a time are the ones read in one go, and no answer till the last row", () => {
  const [coreLon, coreLat] = destination(storm.lon, storm.lat, 70, 4000);
  const echo = towers({ ...storm, km: 9, dbz: 25, topM: 11_000 }, { ...storm, km: 5, dbz: 47, topM: 8000 }, { lon: coreLon, lat: coreLat, km: 1.6, dbz: 58, topM: 6400 });
  let asked = 0;
  const counted: Echo = (lon, lat, altitude) => {
    asked += 1;
    return echo(lon, lat, altitude);
  };
  const reading = beginTops(storm);
  const [each, answers]: [number[], Array<StormTop[] | null | undefined>] = [[], []];
  while (answers.at(-1) === undefined) {
    const before = asked;
    answers.push(readTops(reading, counted));
    each.push(asked - before);
  }
  assert.deepEqual(answers.at(-1), stormTops(echo, storm));
  assert.equal(answers.length, 2 * TOPS_REACH_KM + 1);
  // No one row is more than a small part of the whole.
  assert.ok(Math.max(...each) < asked / 12, `${Math.max(...each)} of ${asked}`);
  // Where no volume reaches, that is the answer, and only at the end.
  const none = beginTops(storm);
  for (let row = 0; row < 2 * TOPS_REACH_KM; row++) assert.equal(readTops(none, () => null), undefined);
  assert.equal(readTops(none, () => null), null);
});

test("where no volume reaches the storm there is no answer, which is not a storm without echo", () => {
  assert.equal(stormTops(() => null, storm), null);
  assert.equal(scaleBeside(null, { ...storm, facingDeg: 180 }, 6), null);
  assert.equal(scaleBeside([], { ...storm, facingDeg: 180 }, 6), null);
});

test("a storm has tops to flag only where a volume of it was read and holds echo that strong", () => {
  assert.equal(hasTops(null), false);
  assert.equal(hasTops(stormTops(() => null, storm)), false);
  assert.equal(hasTops(stormTops(() => -Infinity, storm)), false);
  assert.equal(hasTops([{ dbz: 18, topM: 5000 }]), true);
});

test("the scale stands along the cut, to the right of someone looking at its face", () => {
  // A cut facing south is looked at from the south, looking north: its right is the east.
  const cut = { ...storm, facingDeg: 180 };
  assert.equal(besideDeg(cut), 90);
  assert.equal(besideDeg({ facingDeg: 30 }), 300);
  const [lon, lat] = alongCut(cut, 8);
  assert.ok(lon > storm.lon && Math.abs(lat - storm.lat) < 0.001);
  assert.ok(Math.abs(alongCutKm(cut, lon, lat) - 8) < 0.05);
  const [west] = alongCut(cut, -3);
  assert.ok(west < storm.lon);
  assert.ok(Math.abs(alongCutKm(cut, west, storm.lat) + 3) < 0.05);
  // A place off the cut is as far along it as where it meets the cut square on.
  assert.ok(Math.abs(alongCutKm(cut, ...destination(lon, lat, 0, 5000)) - 8) < 0.1);
});

test("it stands clear of the storm's body along the cut, not in it, and no further than a storm is wide", () => {
  const cut = { ...storm, facingDeg: 180 };
  const wide = (km: number) => besideKm(towers({ ...storm, km, dbz: 40, topM: 9000 }), cut);
  assert.equal(wide(9.5), 9 + BESIDE_CLEAR_KM);
  // A shower narrower than the least still has it a little way off.
  assert.equal(wide(1.5), BESIDE_LEAST_KM);
  assert.equal(besideKm(towers(), cut), BESIDE_LEAST_KM);
  // A line of storms along the cut is not followed to its end.
  assert.equal(wide(80), BESIDE_MOST_KM + BESIDE_CLEAR_KM);
  // Weak rain round the storm is not its body, and another storm past a gap is not this one.
  const [lon, lat] = alongCut(cut, 16);
  const echo = towers({ ...storm, km: 30, dbz: 22, topM: 9000 }, { ...storm, km: 6.5, dbz: 45, topM: 9000 }, { lon, lat, km: 3, dbz: 50, topM: 9000 });
  assert.equal(besideKm(echo, cut), 6 + BESIDE_CLEAR_KM);
});

const tops: StormTop[] = [
  { dbz: 18, topM: 11_125, lon: storm.lon, lat: storm.lat },
  { dbz: 45, topM: 8125, lon: storm.lon, lat: storm.lat },
  { dbz: 50, topM: 6375, ...(([lon, lat]) => ({ lon, lat }))(destination(storm.lon, storm.lat, 90, 3000)) },
];

test("the scale runs from the ground to a round level over the storm's top, ticked every 5000 ft and named every 10 000", () => {
  const cut = { ...storm, facingDeg: 180 };
  const scale = scaleBeside(tops, cut, 7, 420, null, 7, "aviation")!;
  assert.equal(scale.footM, 420);
  // 11 125 m is 36 500 ft: the next tick with room over it is 40 000.
  assert.equal(Math.round(scale.headM * FEET), 40_000);
  assert.deepEqual(scale.ticks.map((tick) => Math.round(tick.heightM * FEET)), [5000, 10_000, 15_000, 20_000, 25_000, 30_000, 35_000, 40_000]);
  assert.deepEqual(scale.ticks.filter((tick) => tick.named).map((tick) => Math.round(tick.heightM * FEET)), [10_000, 20_000, 30_000, 40_000]);
  assert.ok(distanceM(scale.lon, scale.lat, storm.lon, storm.lat) > 6900 && distanceM(scale.lon, scale.lat, storm.lon, storm.lat) < 7100);
  // Each flag knows where along the cut its top stands: the core's is three kilometres east, towards the scale.
  assert.deepEqual(scale.flags.map((flag) => Math.round(flag.km)), [0, 0, 3]);
  // A low shower still has a scale worth reading, and one on high ground starts at its first tick over the ground.
  const low = scaleBeside([{ dbz: 18, topM: 3100, lon: storm.lon, lat: storm.lat }], cut, 5, 1700, null, 5, "aviation")!;
  assert.equal(Math.round(low.headM * FEET), 20_000);
  assert.equal(Math.round(low.ticks[0].heightM * FEET), 10_000);
});

test("a height is drawn as much taller as the world is, from the aircraft's own height", () => {
  assert.equal(drawnUp(9000, 9000, VERTICAL_SCALE), 0);
  assert.equal(drawnUp(11_000, 9000, VERTICAL_SCALE), 2000 * VERTICAL_SCALE);
  assert.equal(drawnUp(0, 6000, VERTICAL_SCALE), -6000 * VERTICAL_SCALE);
});

/** An eye level with the aircraft, looking north at a storm 40 km ahead; places are put as the map draws them. */
const aircraftM = 6000;
const camera = { heading: 0, pitch: 0, roll: 0 };
const place = (from: { lon: number; lat: number }) => (lon: number, lat: number, heightM: number): Vec3 => {
  const metres = 111_195;
  return [(lat - from.lat) * metres, (lon - from.lon) * metres * Math.cos((from.lat * Math.PI) / 180), -drawnUp(heightM, aircraftM, VERTICAL_SCALE)];
};
const project = (aspect: number) => (point: Vec3) => seenFrom(camera, point, 60, aspect);

test("seen from the south, the scale is upright, east of the storm, with its labels on the side away from it", () => {
  const cut = { ...storm, facingDeg: 180 };
  const scale = scaleBeside(tops, cut, 7)!;
  const eye = { lon: storm.lon, lat: storm.lat - 40 / 111.195 };
  const seen = scaleSeen(scale, cut, place(eye), project(1.6), undefined, 1.6)!;
  assert.equal(seen.pole.length, 1);
  const [foot, head] = [seen.pole[0][0], seen.pole[0][seen.pole[0].length - 1]];
  assert.ok(Math.abs(head.x - foot.x) < 1e-9 && head.y < foot.y);
  assert.ok(foot.x > 0.5);
  assert.ok(Math.abs(seen.up.x) < 1e-9 && Math.abs(seen.up.y + 1) < 1e-9);
  // The storm is to its left on the screen, so away from it is to the right.
  assert.deepEqual([Math.round(seen.out.x), Math.round(seen.out.y)], [1, 0]);
  // The highest flag first: down the screen.
  assert.deepEqual(seen.flags.map((flag) => flag.dbz), [18, 45, 50]);
  assert.ok(seen.flags[0].y < seen.flags[1].y && seen.flags[1].y < seen.flags[2].y);
  // From the other side of the storm the scale is on the left, and away from the storm is to the left.
  const behind = { lon: storm.lon, lat: storm.lat + 40 / 111.195 };
  const south = { heading: 180, pitch: 0, roll: 0 };
  const from = scaleSeen(scale, cut, (lon, lat, heightM) => place(behind)(lon, lat, heightM), (point) => seenFrom(south, point, 60, 1.6), undefined, 1.6)!;
  assert.ok(from.pole[0][0].x < 0.5);
  assert.equal(Math.round(from.out.x), -1);
});

test("in metric the scale has a tick a kilometre, every fifth named, and is never lower than six", () => {
  const cut = { ...storm, facingDeg: 180 };
  const scale = scaleBeside(tops, cut, 7, 420)!;
  // 11 125 m, with room over it: twelve kilometres.
  assert.equal(scale.headM, 12_000);
  assert.deepEqual(scale.ticks.map((tick) => tick.heightM), Array.from({ length: 12 }, (_unused, at) => (at + 1) * 1000));
  assert.deepEqual(scale.ticks.filter((tick) => tick.named).map((tick) => tick.heightM), [5000, 10_000]);
  assert.equal(scaleBeside([{ dbz: 18, topM: 3100, ...storm }], cut, 5)!.headM, 6000);
  // Heights to the hundred metres, and the gap between the two as written.
  assert.equal(writtenM(6375, "metric"), 6400);
  assert.equal(gapOver(tops, 3260, "metric"), 3100);
});

test("a flag is as high on the scale as its top is drawn: taller than true by the world's stretch", () => {
  const cut = { ...storm, facingDeg: 180 };
  const scale = scaleBeside(tops, cut, 7, 0, null, 7, "aviation")!;
  const eye = { lon: storm.lon, lat: storm.lat - 40 / 111.195 };
  const seen = scaleSeen(scale, cut, place(eye), project(1.6), undefined, 1.6)!;
  const half = Math.tan((30 * Math.PI) / 180);
  const ahead = 40_000;
  for (const flag of seen.flags) {
    // Level with the eye is the middle of the picture; above it, as far as the drawn height over the aircraft's is.
    const expected = 0.5 - (0.5 * (flag.topM - aircraftM) * VERTICAL_SCALE) / (ahead * half);
    assert.ok(Math.abs(flag.y - expected) < 2e-3, `${flag.dbz} dBZ at ${flag.y}, not ${expected}`);
  }
  const named = seen.ticks.find((tick) => Math.round(tick.heightM * FEET) === 30_000)!;
  assert.ok(Math.abs(named.y - (0.5 - (0.5 * (30_000 / FEET - aircraftM) * VERTICAL_SCALE) / (ahead * half))) < 2e-3);
  // Each flag's line runs level along the cut from the scale to where its top stands.
  const core = seen.flags.find((flag) => flag.dbz === 50)!;
  const line = core.level[0];
  assert.ok(Math.abs(line[0].x - core.x) < 1e-9 && Math.abs(line[line.length - 1].y - core.y) < 1e-4);
  assert.ok(line[line.length - 1].x > 0.5 && line[line.length - 1].x < core.x, "the core is east of the cut's point, short of the scale");
});

test("what is behind the eye or out of the windows is left out, and a scale wholly so is none", () => {
  const cut = { ...storm, facingDeg: 180 };
  const scale = scaleBeside(tops, cut, 7)!;
  const eye = { lon: storm.lon, lat: storm.lat - 40 / 111.195 };
  const away = { heading: 180, pitch: 0, roll: 0 };
  assert.equal(scaleSeen(scale, cut, place(eye), (point) => seenFrom(away, point, 60, 1.6)), null);
  // Only what is above the eye is seen: the scale's upper part, and the flags on it.
  const seen = scaleSeen(scale, cut, place(eye), project(1.6), (point) => point[2] < 0, 1.6)!;
  assert.ok(seen.pole[0][0].t > 0.3);
  assert.ok(seen.ticks.every((tick) => tick.heightM > aircraftM));
  assert.deepEqual(seen.flags.map((flag) => flag.dbz), [18, 45, 50]);
});

test("labels too close to read are moved apart, sharing the move, and others are left where they belong", () => {
  assert.deepEqual(spread([10, 60, 120], 16), [10, 60, 120]);
  assert.deepEqual(spread([100, 104], 16), [94, 110]);
  assert.deepEqual(spread([100, 104, 200], 16), [94, 110, 200]);
  // A pair moved apart runs into a third, and the three share it.
  assert.deepEqual(spread([100, 104, 118], 16), [100 + 22 / 3 - 16, 100 + 22 / 3, 100 + 22 / 3 + 16]);
  assert.deepEqual(spread([50, 50, 50], 10), [40, 50, 60]);
  assert.deepEqual(spread([], 16), []);
});

test("the freezing level is drawn where there is one over the ground, and not where the answer has none", () => {
  assert.equal(freezingOver(3260), 3260);
  // An answer from before it was given says nothing; null is air colder than freezing all the way down.
  assert.equal(freezingOver(undefined), null);
  assert.equal(freezingOver(null), null);
  assert.equal(freezingOver(Number.NaN), null);
  // In the ground, or at it, there is no level to draw: over high ground, and under the sea.
  assert.equal(freezingOver(1800, 2100), null);
  assert.equal(freezingOver(2100, 2100), null);
  assert.equal(freezingOver(2101, 2100), 2101);
  assert.equal(freezingOver(-40), null);
  assert.equal(freezingOver(0), null);

  const cut = { ...storm, facingDeg: 180 };
  for (const none of [undefined, null, Number.NaN, 0]) {
    const scale = scaleBeside(tops, cut, 7, 0, none)!;
    assert.equal(scale.freezing, null);
    assert.equal(scale.gapM, null);
    const seen = scaleSeen(scale, cut, place({ lon: storm.lon, lat: storm.lat - 40 / 111.195 }), project(1.6), undefined, 1.6)!;
    assert.equal(seen.freezing, null);
    assert.equal(seen.gapM, null);
    assert.equal(seen.flags.length, 3);
  }
  // The scale stands on ground higher than the level: none there either.
  assert.equal(scaleBeside(tops, cut, 7, 2400, 2000)!.freezing, null);
});

test("heights on the scale are written to 500 ft, and the gap is the difference of the two as written", () => {
  assert.equal(Math.round(writtenM(3472, "aviation") * FEET), 11_500);
  assert.equal(Math.round(writtenM(2000, "aviation") * FEET), 6500);
  const core = (topM: number): StormTop[] => [{ dbz: 18, topM: 11_000, ...storm }, { dbz: 45, topM: Math.max(topM, 7000), ...storm }, { dbz: 50, topM, ...storm }];
  // The 50 dBZ top at 11 500 ft as written over a freezing level at 6500 ft.
  assert.equal(gapFeet(core(3472), 2000), 5000);
  // Not above it: under it, and level with it as the two are written.
  assert.equal(gapFeet(core(3472), 4200), null);
  assert.equal(gapFeet(core(3472), 3440), null);
  // No freezing level, and a storm with no echo that strong: nothing to say.
  assert.equal(gapFeet(core(3472), null), null);
  assert.equal(gapFeet(core(3472).slice(0, 2), 2000), null);
  const cut = { ...storm, facingDeg: 180 };
  assert.equal(feet(scaleBeside(core(3472), cut, 7, 0, 2000, 7, "aviation")!.gapM), 5000);
  assert.equal(scaleBeside(core(3472), cut, 7, 0, 4200, 7, "aviation")!.gapM, null);
});

test("a freezing level above the storm's top is on the scale too, which stands over it", () => {
  const cut = { ...storm, facingDeg: 180 };
  const shallow: StormTop[] = [{ dbz: 18, topM: 4000, ...storm }, { dbz: 45, topM: 3000, ...storm }, { dbz: 50, topM: 2600, ...storm }];
  assert.equal(Math.round(scaleBeside(shallow, cut, 7, 0, null, 7, "aviation")!.headM * FEET), 20_000);
  // Taller than any storm's would be, to show the scale grows with it: over the level, to the next tick with room to spare.
  const scale = scaleBeside(shallow, cut, 7, 0, 6500, 7, "aviation")!;
  assert.equal(scale.freezing!.heightM, 6500);
  assert.equal(Math.round(scale.headM * FEET), 25_000);
  assert.equal(scale.gapM, null);
  const seen = scaleSeen(scale, cut, place({ lon: storm.lon, lat: storm.lat - 40 / 111.195 }), project(1.6), undefined, 1.6)!;
  assert.ok(seen.freezing!.y < seen.flags[0].y, "the level is over the highest flag");
  assert.equal(seen.gapM, null);
});

test("the freezing level's sheet lies level behind the cut's face, from the storm's far side to the scale", () => {
  const cut = { ...storm, facingDeg: 180 };
  const scale = scaleBeside(tops, cut, 7, 0, 3260, 9)!;
  const { sheet } = scale.freezing!;
  const [face, back] = [sheet[0], sheet[sheet.length - 1]];
  // Along the cut from nine kilometres the other way to the scale itself.
  assert.ok(Math.abs(alongCutKm(cut, ...face[0]) + 9) < 0.01 && Math.abs(alongCutKm(cut, ...face[face.length - 1]) - 7) < 0.01);
  assert.ok(distanceM(...face[face.length - 1], scale.lon, scale.lat) < 1);
  // The first row is on the face; the last so far behind it, on the side the storm is left standing: north of a cut facing south.
  for (const [index, [lon, lat]] of back.entries()) {
    assert.ok(Math.abs(distanceM(lon, lat, ...face[index]) - SHEET_DEEP_KM * 1000) < 5);
    assert.ok(lat > face[index][1]);
  }
  // Left to itself the sheet reaches as far the other way as the scale stands.
  const even = scaleBeside(tops, cut, 7, 0, 3260)!.freezing!.sheet[0];
  assert.ok(Math.abs(alongCutKm(cut, ...even[0]) + 7) < 0.01);
});

test("seen, the freezing level meets the scale at its own height, its line runs level across the cut, and only what is in the picture is filled", () => {
  const cut = { ...storm, facingDeg: 180 };
  const scale = scaleBeside(tops, cut, 7, 0, 3260, 9)!;
  const eye = { lon: storm.lon, lat: storm.lat - 40 / 111.195 };
  const seen = scaleSeen(scale, cut, place(eye), project(1.6), undefined, 1.6)!;
  const level = seen.freezing!;
  const half = Math.tan((30 * Math.PI) / 180);
  assert.ok(Math.abs(level.y - (0.5 - (0.5 * (3260 - aircraftM) * VERTICAL_SCALE) / (40_000 * half))) < 2e-3);
  assert.ok(Math.abs(level.x - seen.pole[0][0].x) < 1e-9);
  // Under every top of this storm, whose strongest echo stands above it: the gap is said.
  assert.ok(seen.flags.every((flag) => flag.y < level.y));
  assert.equal(seen.gapM, scale.gapM);
  assert.ok(seen.gapM! > 0);
  // The line on the face: one run, level, from west of the storm to the scale.
  assert.equal(level.edge.length, 1);
  const [west, east] = [level.edge[0][0], level.edge[0][level.edge[0].length - 1]];
  assert.ok(west.x < 0.5 && Math.abs(east.x - level.x) < 1e-9);
  assert.ok(level.edge[0].every((point) => Math.abs(point.y - level.y) < 1e-3));
  // The whole sheet is in the picture: every piece of it, four corners each, further back the higher on the screen from below it.
  assert.equal(level.sheet.length, (scale.freezing!.sheet.length - 1) * (scale.freezing!.sheet[0].length - 1));
  assert.ok(level.sheet.every((piece) => piece.length === 4));
  // Level with the eye's own height it is seen edge on; this one is below the eye, so its far side is higher up the screen.
  assert.ok(Math.min(...level.sheet.flatMap((piece) => piece.map((corner) => corner.y))) < level.y - 1e-3);

  // Out of the windows west of the storm's middle: the pieces there are left out, and the line stops there.
  const windows = (point: Vec3) => point[1] > 0;
  const part = scaleSeen(scale, cut, place(eye), project(1.6), windows, 1.6)!.freezing!;
  assert.ok(part.sheet.length > 0 && part.sheet.length < level.sheet.length);
  assert.ok(part.sheet.every((piece) => piece.every((corner) => corner.x >= 0.5 - 1e-9)));
  assert.ok(part.edge[0][0].x >= 0.5 - 1e-9);
  // With the 50 dBZ flag out of the picture, or the level's own mark, there is no gap to draw.
  const low = scaleSeen(scale, cut, place(eye), project(1.6), (point) => -point[2] < drawnUp(5000, aircraftM, VERTICAL_SCALE), 1.6)!;
  assert.ok(low.freezing !== null && !low.flags.some((flag) => flag.dbz === 50));
  assert.equal(low.gapM, null);
  const high = scaleSeen(scale, cut, place(eye), project(1.6), (point) => -point[2] > drawnUp(5000, aircraftM, VERTICAL_SCALE), 1.6)!;
  assert.equal(high.freezing, null);
  assert.equal(high.gapM, null);
});
