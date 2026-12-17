import assert from "node:assert/strict";
import test from "node:test";
import { offsetM } from "../../src/lib/studio/flight/geo.ts";
import { ahead, levelFlight, NO_INPUT, step, STILL_AIR, terrainAhead } from "../../src/lib/studio/flight/physics.ts";
import type { AircraftState, Environment } from "../../src/lib/studio/flight/physics.ts";
import {
  FlightWind, groundShare, mixedWind, mixTowards, overGround, STILL_MIX, WIND_EASE_S, WIND_FULL_ABOVE_M, windReadout,
} from "../../src/lib/studio/flight/wind.ts";
import { blowing, type WindLevel } from "../../src/lib/studio/flight/windAloft.ts";

const near = (value: number, wanted: number, within = 1e-9) => assert.ok(Math.abs(value - wanted) <= within, `${value} is not ${wanted} ± ${within}`);
/** The same wind at every height: `speed` m/s from `from` degrees. */
const steady = (speed: number, from: number): WindLevel[] => [
  { height_m: 1000, speed_ms: speed, from_deg: from }, { height_m: 12000, speed_ms: speed, from_deg: from },
];
const WEST_20 = steady(20, 270);
const SOUTH_10 = steady(10, 180);

const fly = (state: AircraftState, seconds: number, env: Environment) => {
  let flown = state;
  for (let t = 0; t < seconds - 1e-9; t += 0.05) flown = step(flown, NO_INPUT, 0.05, env);
  return flown;
};
const level = levelFlight(10, 47, 3000, 0, 150);
const holding: Environment = { ...STILL_AIR, autopilot: 3000 };

test("the wind dies away towards the ground: none on it, all of it from 600 m over it, smoothly between", () => {
  assert.equal(groundShare(0), 0);
  assert.equal(groundShare(-20), 0);
  assert.equal(groundShare(WIND_FULL_ABOVE_M), 1);
  assert.equal(groundShare(5000), 1);
  near(groundShare(WIND_FULL_ABOVE_M / 2), 0.5);
  // Flat at both ends: the wind neither starts nor stops with a jolt.
  assert.ok(groundShare(10) < 0.001);
  assert.ok(groundShare(WIND_FULL_ABOVE_M - 10) > 0.999);
  for (let m = 0; m < WIND_FULL_ABOVE_M; m += 25) assert.ok(groundShare(m + 25) > groundShare(m));
});

test("a first answer is eased into over twenty seconds, from none", () => {
  const mix = mixTowards(STILL_MIX, WEST_20, 100);
  assert.equal(mixedWind(STILL_MIX, 5, 100), null);
  assert.equal(mixedWind(mix, 5, 100), null);
  near(mixedWind(mix, 5, 100 + WIND_EASE_S / 2)![0], 10);
  near(mixedWind(mix, 5, 100 + WIND_EASE_S)![0], 20);
  near(mixedWind(mix, 5, 1000)![1], 0);
});

test("a new answer is eased into from the wind in use, even one still being eased into, and none is eased out to nothing", () => {
  const first = mixTowards(STILL_MIX, WEST_20, 0);
  // Halfway in, the next comes: from where it was, with no jump.
  const second = mixTowards(first, SOUTH_10, WIND_EASE_S / 2);
  const was = mixedWind(first, 5, WIND_EASE_S / 2)!;
  const is = mixedWind(second, 5, WIND_EASE_S / 2)!;
  near(is[0], was[0]);
  near(is[1], was[1]);
  near(is[0], 10);
  const settled = mixedWind(second, 5, WIND_EASE_S * 1.5)!;
  near(settled[0], 0);
  near(settled[1], 10);
  // Halfway between the two.
  const steadied = mixTowards(mixTowards(STILL_MIX, WEST_20, -100), SOUTH_10, 0);
  const between = mixedWind(steadied, 5, WIND_EASE_S / 2)!;
  near(between[0], 10);
  near(between[1], 5);
  // And to none: eased out, then nothing at all.
  const gone = mixTowards(steadied, null, 100);
  near(mixedWind(gone, 5, 100)![1], 10);
  near(mixedWind(gone, 5, 100 + WIND_EASE_S / 2)![1], 5);
  assert.equal(mixedWind(gone, 5, 100 + WIND_EASE_S), null);
});

test("a wind of 20 m/s from the west carries a level aircraft heading north 20 m east a second, and changes nothing else", () => {
  const wind = blowing({ height_m: 3000, speed_ms: 20, from_deg: 270 });
  near(wind[0], 20);
  near(wind[1], 0, 1e-12);
  const still = fly(level, 1, holding);
  const carried = fly(level, 1, { ...holding, wind });
  const [east, north] = offsetM(still.lon, still.lat, carried.lon, carried.lat);
  near(east, 20, 0.01);
  near(north, 0, 0.01);
  // On top of its own way north, which is the same.
  near(offsetM(level.lon, level.lat, carried.lon, carried.lat)[1], offsetM(level.lon, level.lat, still.lon, still.lat)[1], 0.01);
  const minute = [fly(level, 60, holding), fly(level, 60, { ...holding, wind })];
  // A minute on, 9 km further north, where the meridians have closed in that much on each other: a metre short of 1200.
  near(offsetM(minute[0].lon, minute[0].lat, minute[1].lon, minute[1].lat)[0], 1200, 1.5);
  // Through the air it flew the same: speed, attitude, heading and the rest.
  const { lon: _a, lat: _b, ...air } = minute[0];
  const { lon: _c, lat: _d, ...airCarried } = minute[1];
  assert.deepEqual(airCarried, air);
});

test("with no wind, or a wind of nothing, the flight is the same to the last bit", () => {
  const still = fly(level, 30, holding);
  assert.deepEqual(fly(level, 30, { ...holding, wind: null }), still);
  assert.deepEqual(fly(level, 30, { ...holding, wind: [0, 0] }), still);
  assert.deepEqual(ahead(level, 20, 4, null), ahead(level, 20, 4));
  assert.deepEqual(ahead(level, 20, 4, [0, 0]), ahead(level, 20, 4));
  const climbing = { ...level, flightPath: 3.2, track: 41.7 };
  const ground = overGround(climbing, null);
  assert.equal(ground.speed, climbing.tas * Math.cos(climbing.flightPath * (Math.PI / 180)));
  assert.equal(ground.track, climbing.track);
  assert.equal(ground.path, climbing.flightPath);
  assert.deepEqual(overGround(climbing, [0, 0]), ground);
  assert.equal(windReadout(null), null);
  assert.equal(windReadout([0, 0]), null);
});

test("over the ground the aircraft goes as the wind and its own way add up", () => {
  const ground = overGround({ tas: 100, flightPath: 0, track: 0 }, [20, 0]);
  near(ground.speed, Math.hypot(100, 20));
  near(ground.track, (Math.atan2(20, 100) * 180) / Math.PI);
  near(ground.path, 0);
  // Into a headwind it climbs the steeper over the ground.
  const into = overGround({ tas: 100, flightPath: 5, track: 90 }, [-30, 0]);
  near(into.track, 90);
  assert.ok(into.path > 5);
  // The look ahead for the ground goes where the wind takes it too.
  const [still, carried] = [ahead(level, 10), ahead(level, 10, 1, [20, 0])];
  near(offsetM(still.lon, still.lat, carried.lon, carried.lat)[0], 200, 0.1);
  const ridge = (lon: number) => (lon > carried.lon - 0.0005 ? 2950 : 0);
  assert.ok(!terrainAhead(level, (lon) => ridge(lon)));
  assert.ok(terrainAhead(level, (lon) => ridge(lon), 1, [20, 0]));
});

test("a wind reads where it blows from and how hard, in knots", () => {
  assert.equal(windReadout(blowing({ height_m: 0, speed_ms: 21, from_deg: 228 })), "228°/41");
  assert.equal(windReadout(blowing({ height_m: 0, speed_ms: 10, from_deg: 0 })), "360°/19");
  assert.equal(windReadout(blowing({ height_m: 0, speed_ms: 5, from_deg: 45 })), "045°/10");
});

/** Answers each asking with `answer`, and remembers each one. */
function asker(answer: (lon: number, lat: number, seconds: number) => WindLevel[] | null) {
  const asked: Array<[number, number, number]> = [];
  const levels = (lon: number, lat: number, seconds: number) => {
    asked.push([lon, lat, seconds]);
    return Promise.resolve(answer(lon, lat, seconds));
  };
  return { asked, levels };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const HOUR = 1795622400;

test("the wind round a flight is asked again for another cell or hour, and not every frame", async () => {
  const { asked, levels } = asker(() => WEST_20);
  const wind = new FlightWind(levels);
  wind.near(10.01, 47.01, 0, HOUR);
  for (let t = 0.25; t < 20; t += 0.25) wind.near(10.01 + t * 0.001, 47.01, t, HOUR + t);
  // Within the same quarter-degree cell and hour: once.
  assert.equal(asked.length, 1);
  wind.near(10.3, 47.01, 20, HOUR + 20);
  assert.equal(asked.length, 2);
  wind.near(10.3, 47.01, 25, HOUR + 3600);
  assert.equal(asked.length, 3);
  await settle();
  // Eased in from when it came; dying away near the ground, and none on it.
  assert.ok(Math.abs(wind.at(5000, 5000, 25 + WIND_EASE_S)![0] - 20) < 1e-9);
  near(wind.at(5000, WIND_FULL_ABOVE_M / 2, 25 + WIND_EASE_S)![0], 10);
  assert.equal(wind.at(400, 0, 25 + WIND_EASE_S), null);
});

test("a flight with no wind known, or switched off, flies in still air", async () => {
  const none = new FlightWind(asker(() => null).levels);
  none.near(10, 47, 0, HOUR);
  await settle();
  assert.equal(none.at(5000, 5000, 100), null);

  const { asked, levels } = asker(() => WEST_20);
  const wind = new FlightWind(levels);
  wind.near(10, 47, 0, HOUR);
  await settle();
  assert.ok(wind.at(5000, 5000, 100));
  wind.rest();
  assert.equal(wind.at(5000, 5000, 100), null);
  // An answer still on its way when switched off is not taken.
  wind.near(10, 47, 200, HOUR);
  wind.rest();
  await settle();
  assert.equal(wind.at(5000, 5000, 300), null);
  assert.equal(asked.length, 2);
});
