import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cameraSnapshot, FIRST_WORTH, LATER_WORTH, lightWorth, liveAppeal, readFlown, recordedWins, SHOWCASE, showcaseMoment, showcaseTurn, skyAppeal,
  withTakeoff,
} from "../../src/lib/studio/flight/showcase.ts";
import { keptFlights } from "../../src/lib/studio/flight/stormOfHistory.ts";
import { ALTITUDE_RANGE } from "../../src/lib/studio/flight/plan.ts";
import { bearingDeg, distanceM, wrap180 } from "../../src/lib/studio/flight/geo.ts";
import { STEP_S } from "../../src/lib/archive.ts";

const light = { realSun: true, realNight: false };
const plains = { lon: 10.5, lat: 52.3 };
const alps = { lon: 11, lat: 46.8 };
const storm = (where: { lon: number; lat: number }, peakDbz: number, strikes: number) => ({ ...where, peakDbz, strikes });

test("a storm's appeal needs both a core and lightning, and grows with mountains and a low sun", () => {
  assert.equal(liveAppeal(storm(alps, 62, 0), 10, light), 0, "strong echo with no lightning is no storm");
  assert.equal(liveAppeal(storm(alps, 38, 400), 10, light), 0, "lightning in weak echo neither");
  const day = liveAppeal(storm(plains, 55, 100), 45, light);
  assert.ok(liveAppeal(storm(plains, 55, 100), 8, light) > day, "a low sun is the better light");
  assert.ok(liveAppeal(storm(alps, 55, 100), 45, light) > day, "mountains are the better place");
  assert.ok(liveAppeal(storm(plains, 60, 100), 45, light) > day);
  assert.ok(liveAppeal(storm(plains, 55, 300), 45, light) > day);
  assert.ok(liveAppeal(storm(alps, 62, 800), 5, light) <= 1);
});

test("without the real night every hour past the afternoon is a low sun; with it the dark is worth little", () => {
  assert.equal(lightWorth(-40, light), 1);
  assert.equal(lightWorth(8, light), 1);
  assert.ok(lightWorth(50, light) < 1);
  const night = { realSun: true, realNight: true };
  assert.ok(lightWorth(-40, night) < lightWorth(50, night));
  assert.ok(lightWorth(-3, night) > lightWorth(-40, night) && lightWorth(-3, night) < 1);
  assert.equal(lightWorth(-40, { realSun: false, realNight: false }), lightWorth(50, { realSun: false, realNight: false }), "one afternoon for every flight");
});

test("a newcomer's first flight is recorded unless the live sky has a major storm well placed; after that any real thunderstorm is flown live", () => {
  const ordinary = liveAppeal(storm(plains, 50, 25), 45, light);
  const major = liveAppeal(storm(alps, 60, 300), 45, light);
  const marginal = liveAppeal(storm(plains, 45, 10), 45, light);
  assert.ok(recordedWins(ordinary, true) && !recordedWins(ordinary, false));
  assert.ok(!recordedWins(major, true) && !recordedWins(major, false));
  assert.ok(recordedWins(marginal, true) && recordedWins(marginal, false));
  assert.ok(recordedWins(liveAppeal(storm(plains, 60, 300), 45, light), true), "by day over the plains even a big one is not the first look");
  assert.ok(FIRST_WORTH > LATER_WORTH);
});

test("the sky's appeal is its best storm's, by the sun over each", () => {
  const noon = Date.UTC(2026, 6, 1, 11);
  const both = [storm(plains, 50, 25), storm(alps, 58, 150)];
  assert.equal(skyAppeal([], noon, light), 0);
  assert.equal(skyAppeal(both, noon, light), skyAppeal([both[1]], noon, light));
  assert.ok(skyAppeal(both, noon, light) > skyAppeal([both[0]], noon, light));
});

test("the recorded flights are taken in turn: unflown ones as listed, then the one flown longest ago", () => {
  const ids = (seen: string[]) => showcaseTurn(SHOWCASE.slice(0, 4), seen).map((flight) => flight.id);
  const [a, b, c, d] = SHOWCASE.slice(0, 4).map((flight) => flight.id);
  assert.deepEqual(ids([]), [a, b, c, d]);
  assert.deepEqual(ids([a]), [b, c, d, a]);
  assert.deepEqual(ids([c, a]), [b, d, c, a]);
  assert.deepEqual(ids([b, d, a, c]), [b, d, a, c]);
  assert.deepEqual(ids(["gone"]), [a, b, c, d], "a flight no longer listed is nothing flown");
});

test("what was flown is kept as a count and the recorded flights in the order flown", () => {
  assert.deepEqual(readFlown(null), { flights: 0, seen: [] });
  assert.deepEqual(readFlown("{"), { flights: 0, seen: [] });
  assert.deepEqual(readFlown("[1]"), { flights: 0, seen: [] });
  assert.deepEqual(readFlown(JSON.stringify({ flights: -2, seen: ["a", 3, "a", "b"] })), { flights: 0, seen: ["a", "b"] });
  let flown = withTakeoff(readFlown(null), "a");
  flown = withTakeoff(flown, null);
  flown = withTakeoff(flown, "b");
  flown = withTakeoff(flown, "a");
  assert.deepEqual(flown, { flights: 4, seen: ["b", "a"] });
  assert.deepEqual(readFlown(JSON.stringify(flown)), flown);
});

test("each recorded flight is a whole start on the grid, in the airliner's levels, nose towards its storm from outside it", () => {
  assert.ok(SHOWCASE.length >= 5);
  assert.equal(new Set(SHOWCASE.map((flight) => flight.id)).size, SHOWCASE.length);
  for (const flight of SHOWCASE) {
    const { start } = flight;
    assert.equal(flight.at % STEP_S, 0, flight.id);
    assert.equal(start.at, flight.at, flight.id);
    assert.equal(start.view, "outside", flight.id);
    assert.ok(start.heading !== null && start.speed !== null, flight.id);
    assert.ok(start.altitude !== null && start.altitude >= ALTITUDE_RANGE[0] && start.altitude <= ALTITUDE_RANGE[1], flight.id);
    const km = distanceM(start.lon, start.lat, flight.lon, flight.lat) / 1000;
    assert.ok(km > 25 && km < 130, `${flight.id}: ${km.toFixed(0)} km from its storm`);
    const off = Math.abs(wrap180(bearingDeg(start.lon, start.lat, flight.lon, flight.lat) - start.heading!));
    assert.ok(off < 30, `${flight.id}: ${off.toFixed(0)} degrees off its storm`);
    assert.ok(showcaseMoment(flight.at));
    assert.deepEqual(cameraSnapshot(flight.camera), {
      v: 1, view: "outside", orbit: { yaw: flight.camera.yaw, pitch: flight.camera.pitch }, distance: flight.camera.distance,
    });
  }
  assert.ok(!showcaseMoment(SHOWCASE[0].at + STEP_S));
});

test("only the recorded flights the history still keeps are offered, a window's length in at least", () => {
  const [first, second] = SHOWCASE;
  assert.ok(second.at > first.at);
  assert.deepEqual(keptFlights([first, second], { since: first.at - STEP_S, until: second.at }), [first, second]);
  assert.deepEqual(keptFlights([first, second], { since: first.at, until: second.at }), [second], "its window would start before the history does");
  assert.deepEqual(keptFlights([first, second], { since: first.at - 3600, until: second.at - STEP_S }), [first]);
  assert.deepEqual(keptFlights([first, second], { since: second.at + 3600, until: second.at + 7200 }), []);
});
