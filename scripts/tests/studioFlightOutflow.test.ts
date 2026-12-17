import assert from "node:assert/strict";
import test from "node:test";
import { FLYER } from "../../src/lib/studio/flight/flyer.ts";
import { offsetM } from "../../src/lib/studio/flight/geo.ts";
import {
  COLUMN_SAMPLES, columnDown, downShare, fFactor, NO_SHEAR, OUTFLOW_MOST, outflowAt, outflowShare, rainWater, readOutflow, SHEAR_BELOW_M, SHEAR_F, shearStep,
} from "../../src/lib/studio/flight/outflow.ts";
import type { OutflowField, ShearMemory } from "../../src/lib/studio/flight/outflow.ts";
import { levelFlight, NO_INPUT, sheared, step, STILL_AIR } from "../../src/lib/studio/flight/physics.ts";
import type { AircraftState, Environment } from "../../src/lib/studio/flight/physics.ts";

const near = (value: number, wanted: number, within = 1e-9) => assert.ok(Math.abs(value - wanted) <= within, `${value} is not ${wanted} ± ${within}`);
const [LON, LAT] = [11, 48.6];
const perDegree = 111_195;
/** A place so many metres east and north of the middle. */
const at = (east: number, north = 0): [number, number] => [LON + east / (perDegree * Math.cos((LAT * Math.PI) / 180)), LAT + north / perDegree];
/** A round core of rain this many km across, of this echo all the way up, over ground at sea level; light rain round it. */
const core = (km: number, dbz = 55) => (lon: number, lat: number) => (Math.hypot(...offsetM(LON, LAT, lon, lat)) < km * 500 ? dbz : 10);
const fieldOf = (km: number, dbz = 55, east = 0) => readOutflow(core(km, dbz), () => 0, ...at(east));
/** A column of this echo all the way up. */
const all = (dbz: number | null) => Array.from({ length: COLUMN_SAMPLES }, () => dbz);

test("rain's water follows its echo, and hail past 55 dBZ weighs no more", () => {
  near(rainWater(50) * 1000, 2.47, 0.02);
  assert.ok(rainWater(55) > rainWater(50));
  assert.equal(rainWater(65), rainWater(55));
});

test("a column comes down faster the heavier its rain, only where the rain reaches the ground, and no faster than its hail allows", () => {
  const down = [40, 45, 50, 55].map((dbz) => columnDown(all(dbz)));
  for (let i = 1; i < down.length; i++) assert.ok(down[i] > down[i - 1]);
  near(down[2], 9.3, 0.1);
  near(down[3], 12.9, 0.1);
  assert.equal(columnDown(all(60)), down[3]);
  assert.equal(columnDown(all(20)), 0);
  assert.equal(columnDown(all(null)), 0);
  // Rain aloft that does not reach down brings nothing down; under the radar's lowest beam, what it saw just over it does.
  assert.equal(columnDown(all(55).map((dbz, i) => (i < 8 ? 25 : dbz))), 0);
  assert.ok(columnDown(all(55).map((dbz, i) => (i < 3 ? null : dbz))) > 0.8 * down[3]);
});

test("the outflow is nothing on the ground, most about a hundred metres up, and gone a kilometre up", () => {
  assert.equal(outflowShare(0), 0);
  const most = Math.max(...Array.from({ length: 400 }, (_, i) => outflowShare(i)));
  near(most, 1, 1e-3);
  assert.ok(outflowShare(100) > 0.95);
  assert.ok(outflowShare(1000) < 0.15);
  // And the air coming down has all turned by the ground, and comes down in full above the outflow.
  assert.equal(downShare(0), 0);
  assert.ok(downShare(2000) > 0.95);
  assert.equal(downShare(5000), 0);
});

test("no rain, no columns; no columns, no outflow", () => {
  assert.equal(readOutflow(() => null, () => 0, LON, LAT), null);
  assert.equal(readOutflow(() => 20, () => 0, LON, LAT), null);
  assert.deepEqual(outflowAt(null, LON, LAT, 100), [0, 0, 0]);
});

test("a column stands on its own ground: rain over a hill is read from the hill up", () => {
  const over = (floor: number) => readOutflow((_, __, altitude) => (altitude - floor < 1400 ? 50 : 20), () => floor, LON, LAT)!;
  assert.deepEqual([...over(0).columns].filter((_, i) => i % 3 === 2), [...over(700).columns].filter((_, i) => i % 3 === 2));
});

test("the columns are read on a grid fixed to the ground: a little way on, the same columns", () => {
  const a = fieldOf(3, 55, 0)!;
  const b = fieldOf(3, 55, 200)!;
  assert.deepEqual([a.lon, a.lat, [...a.columns]], [b.lon, b.lat, [...b.columns]]);
});

/** The outflow along a line west to east through the middle of a core, 100 m up: east and up, every 100 m. */
function across(field: OutflowField | null, height = 100) {
  return Array.from({ length: 161 }, (_, i) => (i - 80) * 100).map((east) => ({ east, air: outflowAt(field, ...at(east), height) }));
}

test("flown through a core low down: a headwind, a downdraft, a tailwind, then calm past the front", () => {
  const line = across(fieldOf(3));
  const head = Math.min(...line.map(({ air }) => air[0]));
  const tail = Math.max(...line.map(({ air }) => air[0]));
  // Out from the middle both ways, and the difference a microburst's.
  assert.ok(head < -8 && tail > 8);
  assert.ok(tail - head > 15 && tail - head < 35, `${tail - head}`);
  assert.ok(line.findIndex(({ air }) => air[0] === head) < line.findIndex(({ air }) => air[0] === tail));
  // Coming down in the middle, going up at the front, and nothing far beyond it.
  const middle = outflowAt(fieldOf(3), ...at(0), 300);
  assert.ok(middle[2] < -3);
  assert.ok(Math.abs(middle[0]) < 1.5);
  const ups = across(fieldOf(3), 300).filter(({ east }) => east > 2500).map(({ air }) => air[2]);
  assert.ok(Math.max(...ups) > 0.5);
  assert.deepEqual(outflowAt(fieldOf(3), ...at(7000), 100), [0, 0, 0]);
});

test("a heavier core blows harder, and no outflow ever runs faster than a cold current can", () => {
  const spread = (km: number, dbz: number) => {
    const xs = across(fieldOf(km, dbz)).map(({ air }) => air[0]);
    return Math.max(...xs) - Math.min(...xs);
  };
  assert.ok(spread(3, 55) > spread(3, 45));
  assert.ok(spread(3, 45) > spread(3, 40));
  for (const { air } of across(fieldOf(9))) assert.ok(Math.hypot(air[0], air[1]) <= OUTFLOW_MOST + 1e-9);
});

test("the outflow changes smoothly along the way: no jolts from the grid", () => {
  const field = fieldOf(3);
  let last = outflowAt(field, ...at(-6000), 80);
  for (let east = -6000; east <= 6000; east += 10) {
    const air = outflowAt(field, ...at(east), 80);
    assert.ok(Math.abs(air[0] - last[0]) < 0.25 && Math.abs(air[2] - last[2]) < 0.25, `${east}`);
    last = air;
  }
});

test("the F-factor: a growing tailwind and sinking air both take energy", () => {
  near(fFactor(0, 0, 70), 0);
  near(fFactor(9.80665, 0, 70), 1);
  near(fFactor(0, -7, 70), 0.1);
  assert.ok(fFactor(-2, 3, 70) < 0);
});

test("windshear is warned of once the F-factor has held past its threshold for a while, low down only, and for a moment after", () => {
  const shear = { tailRate: 1.5, up: -2, tas: 70, height: 200 };
  assert.ok(fFactor(shear.tailRate, shear.up, shear.tas) > SHEAR_F);
  let memory: ShearMemory = NO_SHEAR;
  let warning = false;
  // A single moment of it is a gust, not a shear.
  ({ memory, warning } = shearStep(memory, shear, 0.1));
  assert.equal(warning, false);
  for (let t = 0; t < 15; t += 0.1) ({ memory, warning } = shearStep(memory, shear, 0.1));
  assert.equal(warning, true);
  // Out of it, it stands a little longer, then goes.
  ({ memory, warning } = shearStep(memory, { ...shear, tailRate: 0, up: 0 }, 1));
  assert.equal(warning, true);
  for (let t = 0; t < 30; t += 0.5) ({ memory, warning } = shearStep(memory, { ...shear, tailRate: 0, up: 0 }, 0.5));
  assert.equal(warning, false);
  // High up, the same shear says nothing.
  let high: ShearMemory = NO_SHEAR;
  for (let t = 0; t < 15; t += 0.1) ({ memory: high, warning } = shearStep(high, { ...shear, height: SHEAR_BELOW_M + 50 }, 0.1));
  assert.equal(warning, false);
});

test("a change of outflow is met as a shear: the speed over the ground holds, the airspeed takes it", () => {
  const state = levelFlight(LON, LAT, 500, 90, 70);
  // A headwind growing by 10 m/s: 10 m/s more airspeed, the same way.
  const head = sheared(state, [-10, 0]);
  near(head.tas, 80, 1e-9);
  near(head.track, 90, 1e-9);
  // A tailwind growing by 10: 10 less.
  near(sheared(state, [10, 0]).tas, 60, 1e-9);
  // From the side: about the same airspeed, the path through the air turned into it.
  const side = sheared(state, [0, 7]);
  near(side.tas, Math.hypot(70, 7), 1e-9);
  assert.ok(side.track > 90);
  assert.equal(sheared(state, [0, 0]), state);
});

test("with no outflow said, a step is exactly what it was", () => {
  const state = levelFlight(LON, LAT, 1500, 40, 120);
  const env: Environment = { ...STILL_AIR, autopilot: 1500, wind: [5, -3] };
  let a = state;
  let b = state;
  for (let i = 0; i < 200; i++) {
    a = step(a, NO_INPUT, 0.05, env);
    b = step(b, NO_INPUT, 0.05, { ...env, outflow: null });
  }
  assert.deepEqual(a, b);
  assert.equal("outflow" in a, false);
});

/** Fly straight through an outflow on the autopilot, 0.05 s a step, and say what happened every second. */
function through(field: OutflowField | null, start: AircraftState, env: Environment, seconds: number) {
  let state = start;
  const seen: Array<{ t: number; tas: number; altitude: number; vs: number; air: readonly number[] }> = [];
  for (let i = 0; i < seconds * 20; i++) {
    const air = outflowAt(field, state.lon, state.lat, state.altitude);
    state = step(state, NO_INPUT, 0.05, { ...env, outflow: [air[0], air[1]], gust: { roll: 0, pitch: 0, vertical: air[2] } });
    if (i % 20 === 0) seen.push({ t: i / 20, tas: state.tas, altitude: state.altitude, vs: state.verticalSpeed, air });
  }
  return { state, seen };
}

test("an airliner on the autopilot through a downburst gains airspeed in the headwind, then loses more, and comes out flying", () => {
  const start = levelFlight(...at(-7000), 300, 90, 75, { flaps: 3, gear: 1 });
  const env: Environment = { ...STILL_AIR, autopilot: 300, flapLever: 3, gear: 1 };
  const { state, seen } = through(fieldOf(3), start, env, 200);
  const most = Math.max(...seen.map(({ tas }) => tas));
  const least = Math.min(...seen.map(({ tas }) => tas));
  assert.ok(most > 75 + 4, `${most}`);
  assert.ok(seen.findIndex(({ tas }) => tas === most) < seen.findIndex(({ tas }) => tas === least));
  assert.ok(least < 75 - 4, `${least}`);
  assert.ok(Math.min(...seen.map(({ altitude }) => altitude)) < 300 - 10);
  assert.ok(Number.isFinite(state.tas) && !state.crash);
  // And over the ground it went on east all the while.
  assert.ok(offsetM(LON, LAT, state.lon, state.lat)[0] > 6000);
});

test("the Flyer, low and slow, comes through one too, every number a number", () => {
  const start = levelFlight(...at(-3000), 30, 90, 14, {}, FLYER);
  const env: Environment = { ...STILL_AIR, airframe: FLYER, autopilot: 30 };
  const { seen } = through(fieldOf(3), start, env, 300);
  for (const { tas, altitude, vs, air } of seen) assert.ok([tas, altitude, vs, ...air].every(Number.isFinite));
});
