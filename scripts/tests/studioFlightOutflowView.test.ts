import assert from "node:assert/strict";
import test from "node:test";
import { offsetM } from "../../src/lib/studio/flight/geo.ts";
import {
  COLUMN_SPACING_M, COLUMNS_OUT, downShare, FRONT_BAND_M, FRONT_M, OUTFLOW_DEPTH_M, OUTFLOW_MOST, OUTFLOW_TOP_M, outflowAt, outflowGrid, outflowOver,
  outflowShare, readOutflow,
} from "../../src/lib/studio/flight/outflow.ts";
import type { OutflowField } from "../../src/lib/studio/flight/outflow.ts";
import {
  beginReading, drawOutflow, GROUND_FLOATS, GROUND_STEP_M, known, KNOWN_OVER_M, nearestColumn, outflowLife, outflowPlace, outflowRun, outflowSaid, outflowShown,
  outflowStale, readOn, RING_M, sameOutflow, STREAK_FLOATS, STREAK_LIFE_S, STREAKS_MOST, VIEW_COLUMNS_OUT, VIEW_READ_S, VIEW_ROWS_A_LOOK,
} from "../../src/lib/studio/flight/outflowView.ts";

const near = (value: number, wanted: number, within = 1e-9) => assert.ok(Math.abs(value - wanted) <= within, `${value} is not ${wanted} ± ${within}`);
const [LON, LAT] = [11, 48.6];
const perDegree = 111_195;
/** A place so many metres east and north of the middle. */
const at = (east: number, north = 0): [number, number] => [LON + east / (perDegree * Math.cos((LAT * Math.PI) / 180)), LAT + north / perDegree];
/** A round core of rain this many km across, of this echo all the way up; light rain round it. */
const core = (km: number, dbz = 55) => (lon: number, lat: number) => (Math.hypot(...offsetM(LON, LAT, lon, lat)) < km * 500 ? dbz : 10);
/** Its columns as the look reads them, and as an aircraft there flies in them. */
const seen = (km: number, east = 0, north = 0) => readOutflow(core(km), () => 0, ...at(east, north), VIEW_COLUMNS_OUT)!;
const flown = (km: number, east = 0, north = 0) => readOutflow(core(km), () => 0, ...at(east, north));
/** The streaks and the ground's places of what is drawn, one array each. */
const rows = (floats: Float32Array, each: number) => Array.from({ length: floats.length / each }, (_, i) => [...floats.subarray(i * each, (i + 1) * each)]);
const streaksOf = (field: OutflowField, ground: (lon: number, lat: number) => number | null = () => 0) => rows(drawOutflow(field, ground).streaks, STREAK_FLOATS);

test("the outflow over a place is the outflow at any height there, by the share that height has of it", () => {
  const field = seen(3);
  for (const [east, north] of [[0, 0], [900, 300], [2000, -1200], [2600, 400], [-3100, 0], [6000, 6000]]) {
    const [x, y] = offsetM(field.lon, field.lat, ...at(east, north));
    const over = outflowOver(field, x, y);
    for (const height of [0, 40, 110, 400, 1500, 3500]) {
      const air = outflowAt(field, ...at(east, north), height);
      near(air[0], over.east * outflowShare(height), 1e-12);
      near(air[1], over.north * outflowShare(height), 1e-12);
      near(air[2], over.up * downShare(height), 1e-12);
    }
  }
  assert.deepEqual(outflowOver(null, 0, 0), { east: 0, north: 0, up: 0, nearest: Infinity });
});

test("read further out, the columns flown in are the same columns, and the air where the aircraft is the same air", () => {
  // A core off to one side, so that the wider reading has columns the narrower has not.
  for (const [east, north] of [[0, 0], [3200, 1500], [-5000, 2600], [300, -4300]]) {
    const [wide, narrow] = [seen(4, east, north), flown(4, east, north)];
    if (!narrow) continue;
    assert.deepEqual([wide.lon, wide.lat], [narrow.lon, narrow.lat]);
    assert.ok(wide.columns.length >= narrow.columns.length);
    const key = (columns: Float64Array) => new Set(rows(Float32Array.from(columns), 3).map((column) => column.join()));
    for (const column of key(narrow.columns)) assert.ok(key(wide.columns).has(column));
    for (const height of [60, 300, 2000]) {
      const [a, b] = [outflowAt(wide, ...at(east, north), height), outflowAt(narrow, ...at(east, north), height)];
      for (const axis of [0, 1, 2]) near(a[axis], b[axis], 1e-9);
    }
  }
});

test("every streak is the air the aircraft would fly in at its place and height, to within what lies between places half a column apart", () => {
  for (const km of [3, 7]) {
    const field = seen(km);
    const streaks = streaksOf(field);
    assert.ok(streaks.length > 300, `${streaks.length}`);
    let worst = 0;
    for (const [x, y, altitude, east, north, up] of streaks) {
      const air = outflowAt(field, ...outflowPlace(field, x, y), altitude);
      worst = Math.max(worst, Math.hypot(east - air[0], north - air[1], up - air[2]));
      assert.ok(Math.hypot(east, north, up) >= 0.7);
      assert.ok(Math.hypot(east, north) <= OUTFLOW_MOST + 1e-3);
    }
    assert.ok(worst < 1.5, `${worst}`);
  }
});

test("streaks fall where the rain is heavy, run out from under it along the ground, and rise at the front", () => {
  const field = seen(3);
  const [mx, my] = offsetM(field.lon, field.lat, LON, LAT);
  const streaks = streaksOf(field).map(([x, y, altitude, east, north, up]) => ({ r: Math.hypot(x - mx, y - my), x: x - mx, y: y - my, altitude, east, north, up }));
  const falling = streaks.filter(({ up, altitude }) => up < -2 && altitude > 600);
  const rising = streaks.filter(({ up }) => up > 1);
  const spreading = streaks.filter(({ east, north, altitude }) => Math.hypot(east, north) > 4 && altitude < 500);
  assert.ok(falling.length > 60 && rising.length > 60 && spreading.length > 100, `${falling.length} ${rising.length} ${spreading.length}`);
  // Falling: over the core, from near the ground up to where the columns end.
  for (const { r } of falling) assert.ok(r < 1500 + COLUMN_SPACING_M * 1.5, `${r}`);
  assert.ok(Math.min(...falling.map(({ altitude }) => altitude)) < 900);
  assert.ok(Math.max(...falling.map(({ altitude }) => altitude)) > 2500);
  // Spreading: away from the middle, every one.
  for (const { x, y, east, north, r } of spreading) assert.ok(r < 500 || (x * east + y * north) / (r * Math.hypot(east, north)) > 0.8, `${x} ${y}`);
  // Rising: over the front's band, measured from the core's own edge, give or take a column.
  for (const { r } of rising) {
    assert.ok(r > 1500 + FRONT_M - FRONT_BAND_M / 2 - COLUMN_SPACING_M && r < 1500 + FRONT_M + FRONT_BAND_M / 2 + COLUMN_SPACING_M, `${r}`);
  }
  // And nothing is drawn beyond it, nor over where the columns are read.
  for (const { r, altitude } of streaks) assert.ok(r < 1500 + FRONT_M + FRONT_BAND_M && altitude < OUTFLOW_TOP_M[1]);
});

test("the ground is laid out to the front and no further, each place with its distance from the rain and its air", () => {
  const field = seen(3);
  const drawn = drawOutflow(field, () => 0);
  const places = rows(drawn.ground, GROUND_FLOATS).filter((place) => place[6] === 0);
  assert.equal(places.length % 6, 0);
  assert.ok(places.length > 600);
  const reach = FRONT_M + FRONT_BAND_M / 2;
  for (const [x, y, altitude, nearest, speed, up] of places) {
    const over = outflowOver(field, x, y);
    near(nearest, over.nearest, 0.01);
    near(speed, Math.hypot(over.east, over.north), 1e-3);
    near(up, over.up, 1e-3);
    assert.equal(altitude, 0);
    assert.ok(nearest <= reach + 2 * GROUND_STEP_M);
  }
  // All the way round: the front is met whichever way the middle is left.
  const [mx, my] = offsetM(field.lon, field.lat, LON, LAT);
  for (let bearing = 0; bearing < 360; bearing += 30) {
    const [sin, cos] = [Math.sin((bearing * Math.PI) / 180), Math.cos((bearing * Math.PI) / 180)];
    assert.ok(places.some(([x, y, , nearest]) => Math.abs(nearest - FRONT_M) < GROUND_STEP_M && ((x - mx) * sin + (y - my) * cos) / Math.hypot(x - mx, y - my) > 0.95), `${bearing}`);
  }
  // And it says how fast the air comes down and runs out, as the columns have it.
  assert.ok(drawn.down > 8 && drawn.down < 14, `${drawn.down}`);
  assert.ok(drawn.out > 8 && drawn.out <= OUTFLOW_MOST, `${drawn.out}`);
  assert.deepEqual(outflowSaid({ down: 12.6, out: 16.4 }), { down: 13, out: 16 });
});

test("every place of the ground has the columns nearest its square's corners: the nearest of them is the nearest there is, between the corners too", () => {
  const field = seen(3);
  const places = rows(drawOutflow(field, () => 0).ground, GROUND_FLOATS).filter((place) => place[6] === 0);
  // No nearer than a metre, as the columns have it: at a column itself.
  const nearestOf = (place: number[], x: number, y: number) => Math.max(Math.min(...[7, 9, 11, 13].map((at) => Math.hypot(x - place[at], y - place[at + 1]))), 1);
  let [off, most] = [0, 0];
  for (let i = 0; i < places.length; i += 3) {
    const triangle = places.slice(i, i + 3);
    for (const place of triangle) {
      near(nearestOf(place, place[0], place[1]), place[3], 0.05);
      const [east, north] = nearestColumn(field, place[0], place[1]);
      near(Math.max(Math.hypot(place[0] - east, place[1] - north), 1), place[3], 0.05);
      // The same four for all of a triangle.
      assert.deepEqual(place.slice(7, 15), triangle[0].slice(7, 15));
    }
    // In the middle of it, where a straight line between the corners would be out by tens of metres.
    const [x, y] = [0, 1].map((at) => (triangle[0][at] + triangle[1][at] + triangle[2][at]) / 3);
    const out = Math.abs(nearestOf(triangle[0], x, y) - outflowOver(field, x, y).nearest);
    if (out > 0.05) off++;
    most = Math.max(most, out);
  }
  assert.equal(off, 0, `${off} of ${places.length / 3}, by up to ${most} m`);
});

test("no front where it may be only the reading's edge: a place is known as far as no rain that was not read could be nearer than the rain that was", () => {
  const edge = (VIEW_COLUMNS_OUT + 0.5) * COLUMN_SPACING_M;
  assert.equal(known(0, 0, FRONT_M), 1);
  assert.equal(known(edge - FRONT_M - KNOWN_OVER_M, 0, FRONT_M), 1);
  near(known(0, -(edge - FRONT_M - KNOWN_OVER_M / 2), FRONT_M), 0.5, 1e-9);
  assert.equal(known(edge - FRONT_M, 0, FRONT_M), 0);
  assert.equal(known(edge + 100, 0, 10), 0);
  // As far as the columns an aircraft flies in are read, and their air followed, all of it.
  for (const along of [-1, 0, 1]) assert.equal(known(along * 4500, 4500, COLUMN_SPACING_M * 6 - 4500), 1);

  // Rain as far as was read, and for all that is known further: no front is drawn round it, no wall and no air going up.
  const wide = drawOutflow(seen(60), () => 0);
  const places = rows(wide.ground, GROUND_FLOATS);
  assert.ok(places.length > 3000, `${places.length}`);
  assert.equal(places.filter((place) => place[6] > 0).length, 0);
  for (const place of places) {
    near(place[15], known(place[0], place[1], place[3]), 1e-6);
    if (place[3] > FRONT_M - FRONT_BAND_M / 2) assert.equal(place[15], 0);
  }
  for (const [, , , , , up] of rows(wide.streaks, STREAK_FLOATS)) assert.ok(up < 0.5, `${up}`);

  // A storm well inside what was read has its front all the way round, known in full.
  const whole = rows(drawOutflow(seen(3), () => 0).ground, GROUND_FLOATS).filter((place) => place[6] > 0);
  for (const place of whole) assert.equal(place[15], 1);
});

test("the front's wall stands on the front all the way round, from the ground up as deep as the outflow", () => {
  const field = seen(3);
  const wall = rows(drawOutflow(field, () => 120).ground, GROUND_FLOATS).filter((place) => place[6] > 0);
  assert.equal(wall.length % 6, 0);
  assert.ok(wall.length > 300, `${wall.length}`);
  for (const [x, y, altitude, nearest, , up, part] of wall) {
    assert.equal(nearest, FRONT_M);
    // On the front as the columns have it, to within what a straight line between places misses.
    near(outflowOver(field, x, y).nearest, FRONT_M, 60);
    assert.ok(part === 1 || part === 2);
    near(altitude, part === 1 ? 120 : 120 + OUTFLOW_DEPTH_M, 0.01);
    // And where the air goes up: as fast as it does there.
    near(up, outflowOver(field, x, y).up, 1e-3);
  }
  const [mx, my] = offsetM(field.lon, field.lat, LON, LAT);
  for (let bearing = 0; bearing < 360; bearing += 20) {
    const [sin, cos] = [Math.sin((bearing * Math.PI) / 180), Math.cos((bearing * Math.PI) / 180)];
    assert.ok(wall.some(([x, y]) => ((x - mx) * sin + (y - my) * cos) / Math.hypot(x - mx, y - my) > 0.98), `${bearing}`);
  }
});

test("what is drawn stands on the ground under it: over a hill, as much higher", () => {
  const field = seen(3);
  const hill = (lon: number) => (offsetM(LON, LAT, lon, LAT)[0] > 0 ? 800 : 0);
  const [flat, high] = [drawOutflow(field, () => 0), drawOutflow(field, hill)];
  assert.equal(flat.streaks.length, high.streaks.length);
  const [mx] = offsetM(field.lon, field.lat, LON, LAT);
  const lifted = rows(high.streaks, STREAK_FLOATS).map(([x, , altitude], i) => ({ east: x - mx, by: altitude - flat.streaks[i * STREAK_FLOATS + 2] }));
  for (const { east, by } of lifted) {
    if (east > COLUMN_SPACING_M) near(by, 800, 0.01);
    if (east < -COLUMN_SPACING_M) near(by, 0, 0.01);
    assert.ok(by >= 0 && by <= 800.01);
  }
  // Ground the map has none for, and ground under the sea, are the sea's level.
  assert.deepEqual([...drawOutflow(field, () => null).ground], [...flat.ground]);
  assert.deepEqual([...drawOutflow(field, () => -40).ground], [...flat.ground]);
});

test("the ground is asked only where columns stand, and once each: where the reading has asked it already", () => {
  const field = seen(3);
  const grid = outflowGrid(field.lon, field.lat);
  const asked = new Map<string, number>();
  drawOutflow(field, (lon, lat) => {
    const [column, row] = [(lon - grid.lon) / grid.lonStep, (lat - grid.lat) / grid.latStep];
    near(column, Math.round(column), 1e-6);
    near(row, Math.round(row), 1e-6);
    const key = `${Math.round(column)},${Math.round(row)}`;
    asked.set(key, (asked.get(key) ?? 0) + 1);
    return 0;
  });
  assert.ok(asked.size > 50 && asked.size < 400, `${asked.size}`);
  for (const times of asked.values()) assert.equal(times, 1);
});

test("a reading taken a few rows at a time is the reading taken at once, from the corner the columns flown in are read from", () => {
  for (const [east, north] of [[0, 0], [2900, -1700]]) {
    const whole = seen(5, east, north);
    const reading = beginReading(...at(east, north));
    assert.deepEqual([reading.lon, reading.lat], [whole.lon, whole.lat]);
    let [field, looks] = [readOn(reading, core(5), () => 0), 1];
    while (field === undefined) [field, looks] = [readOn(reading, core(5), () => 0), looks + 1];
    assert.equal(looks, Math.ceil((2 * VIEW_COLUMNS_OUT + 1) / VIEW_ROWS_A_LOOK));
    assert.ok(sameOutflow(field, whole));
    // And all of it in one look where that is asked.
    assert.ok(sameOutflow(readOn(beginReading(...at(east, north)), core(5), () => 0, Infinity) ?? null, whole));
  }
  // The columns flown in are read a row a frame, and are the ones read at once.
  const flying = beginReading(...at(0, 0), COLUMNS_OUT);
  let [field, frames] = [readOn(flying, core(5), () => 0, 1), 1];
  while (field === undefined) [field, frames] = [readOn(flying, core(5), () => 0, 1), frames + 1];
  assert.equal(frames, 2 * COLUMNS_OUT + 1);
  assert.deepEqual(field, flown(5));
  // No rain, no columns: null once it is through, not before.
  const dry = beginReading(LON, LAT);
  assert.equal(readOn(dry, () => 10, () => 0), undefined);
  assert.equal(readOn(dry, () => 10, () => 0, Infinity), null);
});

test("the same columns are drawn the same, and a square keeps its streaks when the columns are read from further on", () => {
  const [a, b] = [seen(3), seen(3)];
  assert.deepEqual([...drawOutflow(a, () => 0).streaks], [...drawOutflow(b, () => 0).streaks]);
  // One column further east: every streak is where it was on the ground, by a column's width in the numbers.
  const there = seen(3, COLUMN_SPACING_M, 0);
  const shift = Math.round(offsetM(a.lon, a.lat, there.lon, there.lat)[0]);
  assert.equal(shift, COLUMN_SPACING_M);
  const key = (streak: number[], by: number) => [Math.round(streak[0] + by), Math.round(streak[1]), Math.round(streak[2])].join();
  const before = new Set(streaksOf(a).map((streak) => key(streak, 0)));
  const after = streaksOf(there).map((streak) => key(streak, shift));
  assert.ok(after.filter((streak) => before.has(streak)).length > 0.95 * after.length);
});

test("a storm too large for them all has its streaks thinned evenly, not cut off", () => {
  const wide = readOutflow(() => 55, () => 0, LON, LAT, VIEW_COLUMNS_OUT)!;
  const streaks = streaksOf(wide);
  assert.ok(streaks.length <= STREAKS_MOST && streaks.length > STREAKS_MOST / 3, `${streaks.length}`);
  const [mx, my] = offsetM(wide.lon, wide.lat, LON, LAT);
  for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) assert.ok(streaks.filter(([x, y]) => (x - mx) * sx > 0 && (y - my) * sy > 0).length > streaks.length / 6);
});

test("the columns are read again from another corner, or after a while, and not before", () => {
  const corner = outflowGrid(LON, LAT);
  const read = { lon: corner.lon, lat: corner.lat, at: 100 };
  assert.ok(outflowStale(null, LON, LAT, 0));
  assert.ok(!outflowStale(read, LON, LAT, 100.5));
  assert.ok(!outflowStale(read, ...at(200, -200), 101));
  assert.ok(outflowStale(read, ...at(COLUMN_SPACING_M, 0), 101));
  assert.ok(outflowStale(read, ...at(0, COLUMN_SPACING_M), 101));
  assert.ok(outflowStale(read, LON, LAT, 100 + VIEW_READ_S));
  // The ones flown in are read oftener, and from another corner at once all the same.
  assert.ok(!outflowStale(read, LON, LAT, 101.9, 2));
  assert.ok(outflowStale(read, LON, LAT, 102, 2));
  assert.ok(outflowStale(read, ...at(COLUMN_SPACING_M, 0), 100.1, 2));
  // The corner is the one the columns flown in are read from.
  const field = flown(3)!;
  assert.deepEqual([field.lon, field.lat], [corner.lon, corner.lat]);
});

test("the same columns read again are nothing to draw again; other columns, or none, are", () => {
  assert.ok(sameOutflow(seen(3), seen(3)));
  assert.ok(sameOutflow(null, null));
  assert.ok(!sameOutflow(seen(3), null));
  assert.ok(!sameOutflow(seen(3), seen(4)));
  assert.ok(!sameOutflow(seen(3), seen(3, COLUMN_SPACING_M)));
});

test("it comes up and goes over half a second, at once in a frame that stands still", () => {
  assert.equal(outflowShown(0, true, 0), 1);
  assert.equal(outflowShown(1, false, 0), 0);
  near(outflowShown(0, true, 0.1), 0.2);
  near(outflowShown(1, false, 0.1), 0.8);
  assert.equal(outflowShown(0.9, true, 1), 1);
  assert.equal(outflowShown(0.1, false, 1), 0);
});

test("the rings run out at the outflow's speed and begin again a ring on; the streaks' lives go round", () => {
  near(outflowRun(0, 12, 1), 12);
  near(outflowRun(RING_M - 5, 10, 1), 5);
  assert.equal(outflowRun(100, 12, 0), 100);
  assert.equal(outflowRun(100, 0, 1), 100);
  near(outflowLife(0), 0);
  near(outflowLife(STREAK_LIFE_S / 4), 0.25);
  near(outflowLife(STREAK_LIFE_S * 7.5), 0.5, 1e-9);
});
