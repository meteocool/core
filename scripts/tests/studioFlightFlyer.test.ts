import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { AIRCRAFT_SPECS } from "../../src/lib/studio/flight/aircraft.ts";
import { AIRCRAFT_FILES, AIRCRAFT_IDS, aircraftId } from "../../src/lib/studio/flight/assets.ts";
import { boardFlight } from "../../src/lib/studio/flight/board/config.ts";
import { advance, broken, intact, surfacesLost } from "../../src/lib/studio/flight/damage.ts";
import type { Damage, Flight } from "../../src/lib/studio/flight/damage.ts";
import { FLYER, FLYER_STRUCTURE } from "../../src/lib/studio/flight/flyer.ts";
import { parseModel, partPose, PIECES, pieceOf, VERTEX_BYTES, warpedBy } from "../../src/lib/studio/flight/model.ts";
import type { AircraftModel, ModelChunk } from "../../src/lib/studio/flight/model.ts";
import { levelFlight, MAX_DT, NO_INPUT, speedsFor, step, STILL_AIR, trimFor } from "../../src/lib/studio/flight/physics.ts";
import type { AircraftState, ControlInput, Environment } from "../../src/lib/studio/flight/physics.ts";
import {
  aircraftFor, aircraftOf, atKnots, inAircraft, knotsRange, levelled, planFrom, startOf,
} from "../../src/lib/studio/flight/plan.ts";
import { initialMemory, mixSound } from "../../src/lib/studio/flight/soundMix.ts";
import type { SoundInput, SoundStatus } from "../../src/lib/studio/flight/soundMix.ts";
import { approachTo, rankSystems, stormSystems } from "../../src/lib/studio/flight/spawn.ts";
import type { StormTile } from "../../src/lib/studio/flight/spawn.ts";
import { flightLinkQuery, readFlightLink } from "../../src/lib/studio/flightLink.ts";

const near = (a: number, b: number, tolerance: number) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b} ± ${tolerance}`);

/* ---- the model ---- */

const { model: file, bytes: weight } = AIRCRAFT_FILES.flyer;
const bytes = readFileSync(new URL(`../../public/models/flyer/${file}`, import.meta.url));
const model: AircraftModel = parseModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

type Point = [number, number, number];

function chunkPoints(chunk: ModelChunk): Point[] {
  const view = new DataView(chunk.vertices.buffer, chunk.vertices.byteOffset, chunk.vertices.byteLength);
  return Array.from({ length: chunk.vertices.byteLength / VERTEX_BYTES }, (_, i) => (
    [0, 1, 2].map((k) => (view.getUint16(i * VERTEX_BYTES + k * 2, true) / 65535) * chunk.size[k] + chunk.min[k]) as Point
  ));
}

function moved(name: string, position: number, point: Point): Point {
  const part = model.parts[name];
  const m = partPose(part, position)?.matrix;
  const at = m ? [0, 1, 2].map((row) => m[row] * point[0] + m[4 + row] * point[1] + m[8 + row] * point[2] + m[12 + row]) as Point : point;
  return part.parent ? moved(part.parent, position, at) : at;
}

const partPoints = (name: string, position: number) => (
  model.chunks.filter((chunk) => chunk.part === name).flatMap(chunkPoints).map((point) => moved(name, position, point))
);
/** The height of a part's rear edge over its front one, metres, up positive. */
function noseDown(name: string, position: number): number {
  const points = partPoints(name, position).sort((a, b) => a[0] - b[0]);
  const few = Math.ceil(points.length / 20);
  const mean = (some: Point[]) => some.reduce((sum, point) => sum + point[2], 0) / some.length;
  return mean(points.slice(-few)) - mean(points.slice(0, few));
}

test("the Flyer's file is a model of its own size, open, with its own credit and its own textures", () => {
  assert.equal(bytes.byteLength, weight);
  assert.ok(model.open);
  assert.match(model.author, /Smithsonian/);
  assert.match(model.licence, /CC0/);
  const points = model.chunks.flatMap(chunkPoints);
  const span = (k: number) => points.reduce((most, point) => Math.max(most, point[k]), -Infinity) - points.reduce((least, point) => Math.min(least, point[k]), Infinity);
  near(span(1), aircraftOf("flyer").span, 0.2);
  near(span(0), aircraftOf("flyer").length, 0.2);
  near(points.reduce((most, point) => Math.max(most, point[2]), -Infinity), AIRCRAFT_SPECS.flyer.wheelsBelowM, 0.05);
});

test("every part of it is drawn, and hangs on one that is there", () => {
  for (const [name, part] of Object.entries(model.parts)) {
    assert.ok(model.chunks.some((chunk) => chunk.part === name), name);
    if (part.parent) assert.ok(model.parts[part.parent], `${name} on ${part.parent}`);
  }
});

test("the stick back lifts the elevator's nose, both its surfaces and the lever alike", () => {
  for (const name of ["elevator.upper", "elevator.lower"]) {
    const [pushed, level, pulled] = [-1, 0, 1].map((position) => noseDown(name, position));
    // It is ahead of the wings: its leading edge goes up to lift the aircraft's nose.
    assert.ok(Math.abs(pushed - pulled) > 0.25 && (pushed - level) * (level - pulled) > 0, `${name}: ${pushed}, ${level}, ${pulled}`);
    assert.ok(pulled < pushed, `${name} goes nose up`);
  }
});

test("the elevator's rods and the rudder's wires run straight through their joints, however far the surfaces go", () => {
  const joints = Object.keys(model.parts).filter((name) => name.endsWith(".a") && model.parts[`${name.slice(0, -2)}.b`]);
  assert.ok(joints.length >= 8, `${joints.length} joints`);
  for (const joint of joints) {
    const other = `${joint.slice(0, -2)}.b`;
    // Each half is held at one end, its pivot, and slides over the other's: both lie on the line from pivot to pivot.
    for (const position of [-1, -0.4, 0, 0.6, 1]) {
      const from = moved(joint, position, model.parts[joint].pivot);
      const to = moved(other, position, model.parts[other].pivot);
      const along = [0, 1, 2].map((k) => to[k] - from[k]);
      const length = Math.hypot(...along);
      for (const point of [...partPoints(joint, position), ...partPoints(other, position)]) {
        const at = [0, 1, 2].map((k) => point[k] - from[k]);
        const on = [0, 1, 2].reduce((sum, k) => sum + at[k] * along[k], 0) / length;
        const off = Math.sqrt(Math.max(0, at[0] ** 2 + at[1] ** 2 + at[2] ** 2 - on * on));
        assert.ok(off < 0.04, `${joint} at ${position}: ${off} m off its line`);
      }
    }
  }
});

test("the rudder goes left and right, and the cradle slides with the roll", () => {
  const rest = partPoints("rudder", 0).map((point, i) => ({ i, x: point[0] })).sort((a, b) => a.x - b.x).slice(0, 50);
  const rear = (position: number) => {
    const points = partPoints("rudder", position);
    return rest.reduce((sum, { i }) => sum + points[i][1], 0) / rest.length;
  };
  // The right rudder's trailing edge goes right.
  assert.ok(rear(1) > rear(0) + 0.05 && rear(0) > rear(-1) + 0.05, `${rear(-1)}, ${rear(0)}, ${rear(1)}`);
  const cradle = (position: number) => partPoints("cradle", position).reduce((sum, point) => sum + point[1], 0);
  assert.ok(cradle(1) > cradle(0) && cradle(0) > cradle(-1));
});

test("the wings twist: the rear of the one that goes down up, of the other down, the middle and the front spar not at all", () => {
  const warp = model.warp!;
  const rear = warp.rear;
  // Rolling right, the right wing's rear goes up (negative is up).
  near(warpedBy(warp, [rear, warp.tip], 1), -warp.most, 1e-9);
  near(warpedBy(warp, [rear, -warp.tip], 1), warp.most, 1e-9);
  near(warpedBy(warp, [rear, warp.tip], -1), warp.most, 1e-9);
  near(warpedBy(warp, [rear, 1], 1), 0, 1e-9);
  near(warpedBy(warp, [warp.front, warp.tip], 1), 0, 1e-9);
  assert.ok(Math.abs(warpedBy(warp, [rear, 4], 1)) < warp.most / 1.5, "less further in");
});

test("it comes apart into the pieces its structure has, each with something of the model in it", () => {
  const found = new Set(model.chunks.flatMap(chunkPoints).map((point) => pieceOf(point, model.breaks)));
  assert.deepEqual([...found].sort(), [...PIECES].sort());
  for (const surface of Object.values(FLYER_STRUCTURE.surfaces)) {
    for (const part of [surface!.part, ...(surface!.trailing ?? [])]) assert.ok(model.parts[part], part);
  }
});

/* ---- how it flies ---- */

const air = (more: Partial<Environment> = {}): Environment => ({ ...STILL_AIR, gear: 1, ground: -1000, airframe: FLYER, ...more });
const CRUISE_MS = 13.9;

function flown(
  from: AircraftState, seconds: number, input: (state: AircraftState) => ControlInput = () => NO_INPUT, env = air(),
) {
  let state = from;
  const seen = { slowest: Infinity, fastest: 0, stalled: false };
  for (let t = 0; t < seconds; t += MAX_DT) {
    state = step(state, input(state), MAX_DT, env);
    seen.slowest = Math.min(seen.slowest, state.tas);
    seen.fastest = Math.max(seen.fastest, state.tas);
    seen.stalled ||= Boolean(state.stalled);
  }
  return { state, ...seen };
}
const cruising = () => levelFlight(10, 50, 900, 90, CRUISE_MS, { gear: 1 }, FLYER);

test("let alone it holds its height at about half its power, between a stall near 19 kt and a limit near 45", () => {
  const { stall, limit } = speedsFor(0, 0, 1, FLYER);
  near(stall * 1.943844, 19, 1);
  near(limit * 1.943844, 45, 1);
  const trim = trimFor(900, CRUISE_MS, { gear: 1 }, FLYER);
  assert.ok(trim.throttle > 0.4 && trim.throttle < 0.65, `${trim.throttle}`);
  const { state, stalled } = flown(cruising(), 60);
  near(state.altitude, 900, 3);
  near(state.tas, CRUISE_MS, 1);
  assert.ok(!stalled && !state.crash);
});

test("at full power, level, it goes faster than it cruises and not past its limit", () => {
  const { state } = flown(cruising(), 60, () => ({ ...NO_INPUT, throttle: 1 }));
  assert.ok(state.tas > 18 && state.tas < FLYER.vmoMs * 1.1, `${state.tas} m/s`);
});

test("the stick rolls it, slower than the airliner's, and a pull held to the end stalls it: nothing holds it back", () => {
  const { state } = flown(cruising(), 2, () => ({ ...NO_INPUT, roll: 1 }));
  assert.ok(state.roll > 12 && state.roll < 30 && state.heading > 90, `${state.roll}° after two seconds`);
  assert.ok(flown(cruising(), 10, () => ({ ...NO_INPUT, pitch: 1 })).stalled);
});

test("its autopilot climbs with the power to, and without it neither stalls nor sinks for trying", () => {
  const powered = flown(cruising(), 240, (state) => ({ ...NO_INPUT, throttle: state.throttle < 0.8 ? 1 : 0 }), air({ autopilot: 930 }));
  assert.ok(!powered.stalled);
  near(powered.state.altitude, 930, 3);
  const left = flown(cruising(), 240, () => NO_INPUT, air({ autopilot: 950 }));
  assert.ok(!left.stalled && left.state.altitude > 899, `${left.state.altitude} m at ${left.state.tas} m/s`);
  // With the engine idling it comes down, slow and not stalled.
  const idle = flown(cruising(), 60, () => ({ ...NO_INPUT, throttle: -1 }), air({ autopilot: 900 }));
  assert.ok(!idle.stalled && idle.state.altitude < 880, `${idle.state.altitude} m at ${idle.state.tas} m/s`);
});

test("it lands on its skids, slides to a stop by itself, and takes off again", () => {
  const down = flown(levelFlight(10, 50, 20, 90, 12.5, { gear: 1 }, FLYER), 90, (state) => (state.onGround ? { ...NO_INPUT, throttle: -1 } : {
    ...NO_INPUT, throttle: state.tas < 12 && state.altitude > 3 ? 0.5 : -0.5,
    pitch: state.altitude > 3 ? (state.verticalSpeed < -1 ? 0.3 : -0.2) : (state.verticalSpeed < -0.5 ? 0.5 : 0),
  }), air({ ground: 0 }));
  assert.ok(down.state.onGround && !down.state.crash, JSON.stringify(down.state));
  near(down.state.tas, 0, 0.1);
  const up = flown(down.state, 20, (state) => ({ ...NO_INPUT, throttle: 1, pitch: state.onGround && state.tas > 11 ? 0.6 : 0 }), air({ ground: 0 }));
  assert.ok(!up.state.onGround && up.state.altitude > 1 && !up.state.crash, JSON.stringify(up.state));
});

/* ---- how it breaks ---- */

function held(flight: Flight, seconds: number, loadFactor = 1): Damage {
  let damage = intact(3);
  const state = { ...cruising(), loadFactor };
  for (let t = 0; t < seconds; t += 0.02) damage = advance(damage, state, flight, 0.02, FLYER_STRUCTURE).damage;
  return damage;
}

test("too fast it loses its rudder and nothing else, much too fast it breaks up, and it never burns", () => {
  const { flutter: [flutter], breakup: [breakup] } = FLYER_STRUCTURE;
  const at = (ias: number): Flight => ({ ias, mach: ias / 340, gear: 1, over: null });
  assert.deepEqual(surfacesLost(held(at(FLYER.vmoMs), 60)), []);
  const fast = held(at(flutter + 4), 60);
  assert.deepEqual(surfacesLost(fast), ["rudder"]);
  assert.ok(!broken(fast));
  const gone = held(at(breakup + 6), 20);
  assert.ok(broken(gone));
  assert.equal(gone.fires.length + gone.blasts.length, 0);
});

/* ---- choosing it ---- */

const tiles: StormTile[] = [
  { key: "a", lon: 4, lat: 43.5, peakDbz: 58, topM: 12_000, radiusKm: 12 },
  { key: "b", lon: 4.15, lat: 43.55, peakDbz: 52, topM: 11_000, radiusKm: 12 },
] as unknown as StormTile[];

test("an aircraft is chosen by a name there is, and the airliner is flown where none is said", () => {
  assert.deepEqual([...AIRCRAFT_IDS], Object.keys(AIRCRAFT_SPECS));
  assert.equal(aircraftId("flyer"), "flyer");
  assert.equal(aircraftId("concorde"), null);
  assert.equal(aircraftOf("concorde").id, "a320");
  assert.equal(aircraftFor({ aircraft: "flyer" }), "flyer");
  assert.equal(aircraftFor({}), "a320");
});

test("a plan handed to the Flyer starts nearer, lower and slower, and back again as it was", () => {
  const [system] = rankSystems(stormSystems(tiles), 4.2, 43.4);
  const airliner = planFrom(approachTo(system, tiles), "sky");
  const flyer = inAircraft(airliner, "flyer", tiles, false);
  const { levels, knots } = aircraftOf("flyer");
  const off = (plan: typeof flyer) => Math.hypot((plan.lon - system.lon) * 80, (plan.lat - system.lat) * 111);
  assert.ok(off(flyer) < off(airliner) / 2, `${off(flyer)} km and ${off(airliner)} km`);
  assert.ok(flyer.altitude >= levels[0] && flyer.altitude <= levels[1]);
  assert.ok(flyer.tas * 1.943844 > knots[0] && flyer.tas * 1.943844 < knots[1] * 1.4, `${flyer.tas} m/s`);
  const back = inAircraft(flyer, "a320", tiles, false);
  near(back.altitude, airliner.altitude, 1);
  near(back.tas, airliner.tas, 1);
  // A start put on the chart by hand stays there.
  const kept = inAircraft(airliner, "flyer", tiles, true);
  assert.deepEqual([kept.lon, kept.lat], [airliner.lon, airliner.lat]);
});

test("every level and speed its plan allows is flown as it was set: no stall, no overspeed, the height held", () => {
  const [system] = rankSystems(stormSystems(tiles), 4.2, 43.4);
  const plan = inAircraft(planFrom(approachTo(system, tiles), "sky"), "flyer", tiles, false);
  for (const altitude of aircraftOf("flyer").levels) {
    for (const knots of knotsRange(altitude, "flyer")) {
      const { tas, altitude: from } = atKnots(levelled(plan, altitude), knots);
      const { state, stalled } = flown(levelFlight(10, 50, from, 90, tas, { gear: 1 }, FLYER), 40);
      assert.ok(!stalled && !state.crash, `${knots} kt at ${from} m`);
      near(state.altitude, from, 15);
    }
  }
});

test("a link says which aircraft it is for, and one without says none", () => {
  const [system] = rankSystems(stormSystems(tiles), 4.2, 43.4);
  const plan = inAircraft(planFrom(approachTo(system, tiles), "sky"), "flyer", tiles, false);
  const query = flightLinkQuery(startOf(plan, [system]));
  assert.match(query, /(^|&)ac=flyer(&|$)/);
  const read = readFlightLink(`?${query}`)!;
  assert.equal(aircraftFor(read), "flyer");
  assert.ok(read.speed && "knots" in read.speed && read.speed.knots < 40, JSON.stringify(read.speed));
  assert.equal(readFlightLink("?fly=47.6,11.3")!.aircraft, undefined);
  assert.equal(readFlightLink("?fly=47.6,11.3&ac=%3Cb%3E")!.aircraft, undefined);
});

test("it flies alone: no flight of it goes on the board", () => {
  const flight = { sitekey: "key", pastWindow: false, multiplayer: true };
  assert.equal(aircraftOf("flyer").multiplayer, false);
  assert.equal(boardFlight({ ...flight, aircraft: aircraftOf("flyer").multiplayer }), false);
  assert.equal(boardFlight({ ...flight, aircraft: aircraftOf("a320").multiplayer }), true);
});

/* ---- how it sounds ---- */

const STATUS: SoundStatus = { view: "cockpit", warnings: [], alarms: [], silenced: [], paused: false, autopilot: false, warp: false, low: false };
const HEARD: SoundInput = {
  throttle: 0.55, ias: CRUISE_MS, mach: 0.04, dbz: null, rain: 0, turbulence: 0, strike: null, brake: false, fade: 0, storm: null,
  propellers: true, open: true, vmo: FLYER.vmoMs,
};

test("it sounds of a piston engine and the wind, without a fan's whine, and quicker with the throttle", () => {
  const at = (throttle: number) => mixSound(initialMemory({ throttle }, STATUS), { ...HEARD, throttle }, STATUS, false, 0, () => 1).levels;
  const cruise = at(0.55);
  assert.equal(cruise.engine.whine, 0);
  assert.ok(cruise.engine.buzz > 0.5 && cruise.engine.buzzHz < 40, JSON.stringify(cruise.engine));
  assert.ok(at(1).engine.buzzHz > at(0).engine.buzzHz * 1.5);
});

test("nothing on it chimes or speaks, coming down to land or warned of its speed", () => {
  const status: SoundStatus = { ...STATUS, warnings: ["overspeed"], alarms: ["overspeed"] };
  let memory = initialMemory(HEARD, STATUS);
  for (let height = 40; height > 0; height -= 0.02) {
    const frame = mixSound(memory, { ...HEARD, height, sink: 1.2 } as SoundInput, status, false, 1 / 60, () => 1);
    memory = frame.memory;
    assert.deepEqual(frame.callouts, []);
    assert.ok(!frame.events.some((event) => event.kind === "chime" || event.kind === "whoops"), JSON.stringify(frame.events));
  }
});
