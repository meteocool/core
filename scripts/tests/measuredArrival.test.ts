import assert from "node:assert/strict";
import test from "node:test";
import { arrivalAt, arrivalText, ON_STORM_KM, stormAt } from "../../src/lib/measuredArrival.ts";
import type { TrackedStorm } from "../../src/lib/stormApproach.ts";

/**
 * A line measured from a storm to a place. The place is at 10 E, 50 N; storms
 * are squares placed in km east and north of there and move 60 km/h east, a
 * kilometre a minute, unless said otherwise. The newest frame is five minutes
 * old, as on most days.
 */
const PLACE = [10, 50] as const;
const NOW = 1_798_632_000;
const NEWEST = NOW - 300;
const EAST = 111.32 * Math.cos((50 * Math.PI) / 180);
const at = (x: number, y: number): [number, number] => [10 + x / EAST, 50 + y / 111.32];

interface Shape { frames?: number; step?: [number, number]; sway?: number; age?: number }
function storm(x: number, y: number, { frames = 8, step = [5, 0], sway = 0, age = 0 }: Shape = {}): TrackedStorm {
  const steps = Array.from({ length: frames }, (_unused, i) => {
    const back = frames - 1 - i;
    return { t: NEWEST - age * 60 - back * 300, at: at(x - back * step[0], y - back * step[1] + (i % 2 ? sway : -sway)) };
  });
  return {
    id: `${x},${y}`,
    steps,
    outline: [at(x - 3, y - 3), at(x + 3, y - 3), at(x + 3, y + 3), at(x - 3, y + 3), at(x - 3, y - 3)],
    strikes: { halfHour: 0, tenMinutes: 0 },
  };
}
const minutes = (time: number) => (time - NOW) / 60;

test("a storm headed at the place is there when its front edge is, lightning or none", () => {
  // 23 km off, 3 of them storm: 20 minutes from a frame five minutes old.
  assert.deepEqual(arrivalAt(storm(-23, 0), PLACE, NOW), { kind: "there", from: NOW + 900, to: NOW + 900 });
});

test("the further off, the wider the span of time given", () => {
  const span = (x: number) => {
    const arrival = arrivalAt(storm(x, 0), PLACE, NOW)!;
    assert.ok(arrival.kind === "there");
    assert.ok(minutes(arrival.from) < -x - 8 && minutes(arrival.to) > -x - 8);
    return minutes(arrival.to) - minutes(arrival.from);
  };
  assert.equal(span(-36), 30);
  assert.ok(span(-68) > span(-36));
  assert.ok(span(-90) > span(-68));
});

test("a storm due since its newest frame is about to arrive, not gone elsewhere", () => {
  // Its edge was 2 km off, and that was five minutes ago.
  const arrival = arrivalAt(storm(-5, 0), PLACE, NOW)!;
  assert.ok(arrival.kind === "there");
  assert.ok(arrival.from >= NOW);
});

test("a storm that goes by is said to pass, with how far off", () => {
  const arrival = arrivalAt(storm(-23, 11), PLACE, NOW)!;
  assert.ok(arrival.kind === "passes");
  assert.equal(arrival.km, 8);
});

test("one that has been, or passes far off, is not headed there", () => {
  assert.deepEqual(arrivalAt(storm(20, 0), PLACE, NOW), { kind: "elsewhere" });
  assert.deepEqual(arrivalAt(storm(-23, 40), PLACE, NOW), { kind: "elsewhere" });
});

test("past an hour and a half there is no time to give", () => {
  assert.deepEqual(arrivalAt(storm(-120, 0), PLACE, NOW), { kind: "far" });
});

test("no steady motion, no time: too new, too slow, wandering, or not seen lately", () => {
  for (const shape of [{ frames: 2 }, { frames: 3 }, { step: [0.5, 0] as [number, number] }, { sway: 6 }, { age: 20 }]) {
    assert.deepEqual(arrivalAt(storm(-23, 0, shape), PLACE, NOW), { kind: "unclear" }, JSON.stringify(shape));
  }
});

test("a line that ends inside the storm it starts from says nothing of an arrival", () => {
  assert.equal(arrivalAt(storm(1, 1), PLACE, NOW), null);
});

test("an end is on the storm it is in, or else the nearest one a finger's width off", () => {
  const near = storm(-3 - ON_STORM_KM / 2, 0);
  const inside = storm(1, 1);
  const off = storm(-3 - ON_STORM_KM - 1, 0);
  assert.equal(stormAt([off, near, inside], PLACE), inside);
  assert.equal(stormAt([off, near], PLACE), near);
  assert.equal(stormAt([off], PLACE), null);
  assert.equal(stormAt([], PLACE), null);
});

test("an arrival in words: one time, a span, and how far off", () => {
  const t = (key: string, options?: { values?: Record<string, string | number> }) => [
    key.replace("tools.arrival.", ""), ...Object.values(options?.values ?? {}),
  ].join(" ");
  const [from, to] = [Date.UTC(2026, 11, 30, 15, 40) / 1000, Date.UTC(2026, 11, 30, 16, 5) / 1000];
  assert.equal(arrivalText({ kind: "there", from, to: from }, t, "en", "UTC"), "there_around 15:40");
  assert.equal(arrivalText({ kind: "there", from, to }, t, "de", "UTC"), "there_between 15:40 16:05");
  assert.equal(arrivalText({ kind: "passes", km: 8, from, to: from }, t, "en", "UTC"), "passes_around 8 15:40");
  assert.equal(arrivalText({ kind: "far" }, t), "far 90");
  assert.equal(arrivalText({ kind: "elsewhere" }, t), "elsewhere");
});
