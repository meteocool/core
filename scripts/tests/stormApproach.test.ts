import assert from "node:assert/strict";
import test from "node:test";
import { courseOf, mayReach, stormApproach, trackedStorm } from "../../src/lib/stormApproach.ts";
import type { TrackedStorm } from "../../src/lib/stormApproach.ts";
import { at, detail, feature, sid, storm, T0, trackerTrack } from "./stormFixtures.ts";

/**
 * A thunderstorm on its way to a point. The reader is at 10 E, 50 N; storms
 * are placed in km east and north of there, and move 60 km/h, 5 km a frame,
 * unless said otherwise. The newest frame is five minutes old, as on most days.
 */
const HERE = [10, 50] as const;
const NOW = T0 / 1000;
const NEWEST = NOW - 300;
const EAST = 111.32 * Math.cos((50 * Math.PI) / 180);
const place = (x: number, y: number): [number, number] => [10 + x / EAST, 50 + y / 111.32];

const FLASHING = { halfHour: 40, tenMinutes: 15 };
interface Shape { frames?: number; step?: [number, number]; halfWidth?: number; strikes?: TrackedStorm["strikes"]; id?: string; sway?: number }
/** A storm now `x`, `y` km from the reader, square, moving `step` km a frame, its frames `sway` km off its line by turns. */
function coming(x: number, y: number, { frames = 8, step = [5, 0], halfWidth = 3, strikes = FLASHING, id = "a", sway = 0 }: Shape = {}): TrackedStorm {
  const steps = Array.from({ length: frames }, (_, i) => {
    const back = frames - 1 - i;
    return { t: NEWEST - back * 300, at: place(x - back * step[0], y - back * step[1] + (i % 2 ? sway : -sway)) };
  });
  const [w, e, s, n] = [x - halfWidth, x + halfWidth, y - halfWidth, y + halfWidth];
  return { id, steps, outline: [place(w, s), place(e, s), place(e, n), place(w, n), place(w, s)], strikes };
}
const said = (one: TrackedStorm, before: string | null = null) => stormApproach([one], HERE, NOW, before);

test("a thunderstorm heading at the reader: how far, where, and when its front edge is there", () => {
  // 23 km west, 3 km of it storm: 20 km to go from a frame five minutes old, at 1 km a minute.
  const course = courseOf(coming(-23, 0), HERE, NOW)!;
  assert.ok(Math.abs(course.leadMin - 15) < 0.1);
  assert.equal(course.missKm, 0);
  const approach = said(coming(-23, 0))!;
  assert.equal(Math.round(approach.distanceKm), 20);
  assert.equal(Math.round(approach.bearingDeg), 270);
  assert.equal(approach.from, NOW + 15 * 60);
  assert.equal(approach.to, approach.from);
});

test("further off, a span of time, more of it before than after", () => {
  const approach = said(coming(-36, 0))!;
  // 28 minutes: from 15 before to 10 after, out to the five minutes.
  assert.deepEqual([(approach.from - NOW) / 60, (approach.to - NOW) / 60], [10, 40]);
});

test("a time given is on the five minutes and never already past", () => {
  for (let x = -40; x < -8; x += 0.7) {
    const approach = said(coming(x, 0));
    if (!approach) continue;
    assert.equal(approach.from % 300, 0);
    assert.equal(approach.to % 300, 0);
    assert.ok(approach.from >= NOW);
  }
});

test("a storm that passes to the side is not said to be coming", () => {
  assert.equal(said(coming(-23, 18)), null);
  assert.equal(said(coming(-23, 8)), null);
});

test("its edge a kilometre to the side is as good as here, and as soon on either side", () => {
  for (const north of [4, -4]) {
    const course = courseOf(coming(-23, north), HERE, NOW)!;
    assert.ok(Math.abs(course.missKm - 1) < 0.1);
    assert.ok(Math.abs(course.leadMin - 15) < 0.1);
    assert.equal(said(coming(-23, north))?.from, NOW + 15 * 60);
  }
});

test("a long storm is where its nearest edge is, not its middle", () => {
  // 60 km of it from south to north, the reader ahead of its southern part.
  const long = { ...coming(-14, 25), outline: [place(-18, -5), place(-10, -5), place(-10, 55), place(-18, 55), place(-18, -5)] };
  const approach = said(long)!;
  assert.equal(Math.round(approach.distanceKm), 10);
  assert.equal(Math.round(approach.bearingDeg), 270);
});

test("each limit holds by itself", () => {
  // Slower than a storm that arrives, though it would be here in ten minutes.
  assert.ok(said(coming(-13, 0, { step: [2.5, 0] })));
  assert.equal(said(coming(-8, 0, { step: [1.6, 0] })), null);
  // Lightning just now, but not for long.
  assert.equal(said(coming(-23, 0, { strikes: { halfHour: 8, tenMinutes: 6 } })), null);
  // Near enough, but 33 minutes off: not said, though gone on with.
  const slow = coming(-31.5, 0, { step: [3.75, 0] });
  assert.ok(Math.abs(courseOf(slow, HERE, NOW)!.leadMin - 33) < 0.1);
  assert.equal(said(slow), null);
  assert.ok(said(slow, "a"));
  // One time up to twenty minutes, a span from there.
  const [near, off] = [said(coming(-27, 0))!, said(coming(-29, 0))!];
  assert.equal(near.from, near.to);
  assert.ok(off.from < off.to);
});

test("nor is one going away, one already here, or one standing still", () => {
  assert.equal(said(coming(23, 0)), null);
  assert.equal(said(coming(-1, 0)), null);
  assert.equal(said(coming(-12, 0, { step: [1, 0] })), null);
});

test("nor one too far for its track to say", () => {
  assert.equal(said(coming(-46, 0)), null);
  // Fast enough to be here in half an hour, but from too far away.
  assert.equal(said(coming(-55, 0, { step: [10, 0] })), null);
});

test("nor rain without lightning, or whose lightning has died down", () => {
  assert.equal(said(coming(-23, 0, { strikes: { halfHour: 0, tenMinutes: 0 } })), null);
  assert.equal(said(coming(-23, 0, { strikes: { halfHour: 60, tenMinutes: 1 } })), null);
});

test("nor one followed for only a frame or three, or whose motion swings", () => {
  for (const frames of [1, 2, 3]) assert.equal(said(coming(-23, 0, { frames })), null);
  assert.ok(said(coming(-23, 0, { frames: 4 })));
  assert.equal(said(coming(-23, 0, { sway: 6 })), null);
});

test("nor one not seen for a while", () => {
  assert.equal(stormApproach([coming(-40, 0)], HERE, NOW + 12 * 60), null);
  assert.ok(stormApproach([coming(-40, 0)], HERE, NOW + 9 * 60));
});

test("a storm once said is kept through a little less than it took to say it", () => {
  const fading = coming(-23, 6, { strikes: { halfHour: 12, tenMinutes: 4 } });
  assert.equal(said(fading), null);
  assert.ok(said(fading, "a"));
  assert.equal(said(coming(-23, 9), "a"), null);
});

test("of two storms the first to arrive is said, unless the other already was", () => {
  const storms = [coming(-30, 0, { id: "far" }), coming(-20, 0, { id: "near" })];
  assert.equal(stormApproach(storms, HERE, NOW)?.storm, "near");
  assert.equal(stormApproach(storms, HERE, NOW, "far")?.storm, "far");
  assert.equal(stormApproach([], HERE, NOW), null);
});

test("without an outline a storm is taken as a small disc", () => {
  const approach = said({ ...coming(-23, 0), outline: null })!;
  assert.equal(Math.round(approach.distanceKm), 21);
});

const A = sid("A");
const spot = (x: number, y = 0) => ({ centroid: { type: "Point" as const, coordinates: place(x, y) } });

test("a storm's steps run on from the tracks it was before", () => {
  const before = trackerTrack("before", [feature("1", -20, spot(-30)), feature("2", -15, spot(-25))], { child_tracks: ["now"] });
  const other = trackerTrack("other", [feature("9", -15, spot(-20, 9))], { child_tracks: ["now"] });
  const now = trackerTrack("now", [feature("3", -10, spot(-20)), feature("4", -5, spot(-15))], { parent_tracks: ["other", "before", "elsewhere"] });
  const one = trackedStorm(detail(storm(A, { primary_track: "now" }), { tracks: [other, before, now] }), FLASHING)!;
  assert.equal(one.id, A);
  assert.deepEqual(one.steps.map((step) => (step.t - NOW) / 60), [-20, -15, -10, -5]);
  assert.deepEqual(one.steps[3].at, place(-15, 0));
  assert.equal(one.outline?.length, 4);
});

test("a storm without a track of our own is not read, nor one whose frames are gone", () => {
  assert.equal(trackedStorm(detail(storm(A)), FLASHING), null);
  assert.equal(trackedStorm(detail(storm(A), { tracks: [trackerTrack("t", [])] }), FLASHING), null);
});

test("only a listed storm that seems to come this way is looked at closely", () => {
  const path = (y: number, ...xs: number[]) => xs.map((x) => place(x, y));
  const seen = { last_seen: at(-5) };
  const way = mayReach(storm(A, seen, path(0, -40, -35, -30)), HERE, NOW)!;
  assert.equal(way.missKm, 0);
  assert.ok(Math.abs(way.leadMin - 22.5) < 0.1);
  // The list has its centre only: one 25 km to the side may be a storm that wide.
  assert.ok(mayReach(storm(A, seen, path(25, -40, -35, -30)), HERE, NOW)!.missKm > 20);
  assert.equal(mayReach(storm(A, seen, path(40, -40, -35, -30)), HERE, NOW), null);
  assert.equal(mayReach(storm(A, seen, path(0, 45, 50, 55)), HERE, NOW), null);
  assert.equal(mayReach(storm(A, seen, path(0, -32, -31, -30)), HERE, NOW), null);
  // Merged with another on the way, its path leaps from that one's: still a storm on its way.
  assert.ok(mayReach(storm(A, seen, path(0, -75, -70, -65, -60, -30, -25, -20)), HERE, NOW));
  assert.equal(mayReach(storm(A, seen, path(0, -75, -70, -10, -60, -30, -25, -20)), HERE, NOW), null);
  assert.equal(mayReach(storm(A, { ...seen, status: "ended" }, path(0, -40, -35, -30)), HERE, NOW), null);
  assert.equal(mayReach(storm(A, { last_seen: at(-40) }, path(0, -40, -35, -30)), HERE, NOW), null);
  assert.equal(mayReach(storm(A, seen, [place(-20, 0)]), HERE, NOW), null);
});
