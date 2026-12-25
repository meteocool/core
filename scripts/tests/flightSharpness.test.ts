import assert from "node:assert/strict";
import test from "node:test";
import { HOLD_S, QUALITY_LEAST, Sharpness } from "../../src/lib/studio/flight/sharpness.ts";

/** Fly `seconds` with frames coming as `fps(quality)` says: every sharpness the flight was drawn at, one a frame. */
function fly(sharpness: Sharpness, seconds: number, fps: (quality: number) => number): number[] {
  const seen: number[] = [];
  for (let t = 0; t < seconds; ) {
    const elapsed = 1 / fps(sharpness.quality);
    sharpness.frame(elapsed);
    seen.push(sharpness.quality);
    t += elapsed;
  }
  return seen;
}

/** The frames of a flight whose own drawing is the work: as many more as the sharpness given up. */
const ownWork = (atFull: number) => (quality: number) => atFull / quality;

test("a flight its machine draws fast enough stays at all of its sharpness", () => {
  const sharpness = new Sharpness(1);
  assert.deepEqual(new Set(fly(sharpness, 60, () => 60)), new Set([1]));
});

test("a flight slow by its own drawing gives up as much as it takes, and no more", () => {
  const sharpness = new Sharpness(1);
  const seen = fly(sharpness, 60, ownWork(25));
  assert.ok(Math.abs(sharpness.quality - 0.7) < 1e-9, `settled at ${sharpness.quality}`);
  assert.ok(Math.min(...seen) > 0.69);
});

test("a flight far too slow by its own drawing goes most of the way down", () => {
  const sharpness = new Sharpness(1);
  fly(sharpness, 60, ownWork(9));
  assert.ok(sharpness.quality <= 0.25 + 1e-9 && sharpness.quality > QUALITY_LEAST, `settled at ${sharpness.quality}`);
});

test("frames as few at any sharpness, as with another program on the GPU, never take a flight to the least", () => {
  const sharpness = new Sharpness(1);
  const seen = fly(sharpness, 120, () => 9);
  assert.ok(Math.min(...seen) >= 0.4 - 1e-9, `went down to ${Math.min(...seen)}`);
  // Most of the time it is drawn as sharp as it was: giving it up gained nothing.
  assert.ok(seen.filter((quality) => quality === 1).length / seen.length > 0.8);
});

test("each way down that does not help keeps the next one off for longer", () => {
  const sharpness = new Sharpness(1);
  const seen = fly(sharpness, 200, () => 9);
  const descents = seen.filter((quality, i) => i > 0 && quality < 1 && seen[i - 1] === 1).length;
  // Holds of 20, 40, 80 s and a way down of about five seconds each: four in 200 s, not ten.
  assert.ok(descents >= 3 && descents <= 4, `${descents} descents`);
});

test("a slow stretch that is not the flight's leaves it sharp once it has passed", () => {
  const sharpness = new Sharpness(1);
  fly(sharpness, 30, () => 9);
  fly(sharpness, HOLD_S, () => 100);
  assert.equal(sharpness.quality, 1);
});

test("a flight that went down for its own drawing comes back up once frames are plenty", () => {
  const sharpness = new Sharpness(1);
  fly(sharpness, 30, ownWork(25));
  assert.ok(sharpness.quality < 1);
  fly(sharpness, 120, () => 100);
  assert.equal(sharpness.quality, 1);
});

/** A phone's flight: no more than sixty frames a second, however little there is to draw. */
const onPhone = (atFull: number) => (quality: number) => Math.min(60, atFull / quality);
const PHONE = 0.45;

test("a phone gives up its clouds' sharpness for smooth frames, and none of the map's", () => {
  const sharpness = new Sharpness(1, [PHONE]);
  // Forty a second at all of it: enough on a desk, not in a hand.
  fly(sharpness, 20, onPhone(40));
  assert.ok(sharpness.quality < 0.8 && sharpness.quality >= PHONE, `settled at ${sharpness.quality}`);
  assert.ok(sharpness.fps >= 50);
  // Forty whatever is given up: as far as the clouds go, and no further.
  const slow = new Sharpness(0.75, [PHONE]);
  fly(slow, 60, () => 40);
  assert.equal(slow.quality, PHONE);
});

test("a phone that flies into more than it can draw is smooth again in under two seconds", () => {
  const sharpness = new Sharpness(PHONE, [PHONE]);
  // Clear air, where it is given all of its sharpness; then a cloud, thirty frames a second at that and sixty at what it began with.
  fly(sharpness, 60, () => 60);
  assert.equal(sharpness.quality, 1);
  const cloud = (quality: number) => (quality > PHONE + 0.01 ? 30 : 60);
  let slow = 0;
  for (let t = 0; t < 20; t += 1 / cloud(sharpness.quality)) {
    if (sharpness.quality > PHONE + 0.01) slow += 1 / cloud(sharpness.quality);
    sharpness.frame(1 / cloud(sharpness.quality));
  }
  assert.equal(sharpness.quality, PHONE);
  assert.ok(slow < 1.8, `${slow} s at thirty`);
});

test("one long frame costs a phone none of its sharpness", () => {
  for (const hitch of [0.1, 0.25, 0.5, 2]) {
    const sharpness = new Sharpness(PHONE, [PHONE]);
    fly(sharpness, 60, () => 60);
    sharpness.frame(hitch);
    fly(sharpness, 5, () => 60);
    assert.equal(sharpness.quality, 1, `lost some to a frame of ${hitch} s`);
  }
});

test("a phone as slow at any sharpness is given back what it starts with, not all of it", () => {
  const sharpness = new Sharpness(1, [PHONE]);
  const seen = fly(sharpness, 120, () => 20);
  assert.ok(Math.max(...seen.slice(seen.findIndex((quality) => quality < 1))) <= PHONE);
});

test("a phone too slow to keep moving still goes under that", () => {
  const sharpness = new Sharpness(PHONE, [PHONE]);
  fly(sharpness, 60, onPhone(9));
  assert.ok(sharpness.quality < PHONE);
});

/** What a phone gives up once it is warm. */
const WARM = 0.3;

test("a warm phone gives up some of what it starts with, and only that, for smooth frames", () => {
  const sharpness = new Sharpness(PHONE, [PHONE, WARM]);
  // Thirty-six a second at what it starts with, as measured, and fifty-four at a third less.
  const seen = fly(sharpness, 20, onPhone(36 * PHONE));
  assert.equal(sharpness.quality, WARM);
  assert.ok(sharpness.fps > 50);
  assert.deepEqual([...new Set(seen)], [PHONE, WARM]);
});

test("a phone that is smooth at what it starts with goes no further down than that", () => {
  const sharpness = new Sharpness(1, [PHONE, WARM]);
  const seen = fly(sharpness, 20, (quality) => (quality > PHONE + 0.01 ? 30 : 60));
  assert.equal(Math.min(...seen), PHONE);
  assert.deepEqual([...new Set(seen)].slice(0, 2), [1, PHONE]);
});

test("a phone goes from stop to stop, no further than it needs", () => {
  const seen = (work: number) => {
    const sharpness = new Sharpness(PHONE, [PHONE, WARM, 0.2]);
    return [...new Set(fly(sharpness, 20, onPhone(work)))];
  };
  // Fifty-three a second: enough, and not so many that it is given more.
  assert.deepEqual(seen(53 * PHONE), [PHONE]);
  assert.deepEqual(seen(53 * WARM), [PHONE, WARM]);
  assert.deepEqual(seen(38 * WARM), [PHONE, WARM, 0.2]);
});

test("new storms coming in, a few long frames in a row, do not cost a warm phone what it has left", () => {
  const sharpness = new Sharpness(WARM, [PHONE, WARM]);
  fly(sharpness, 10, () => 58);
  for (const hitch of [0.6, 1.1, 1.1, 0.6]) sharpness.frame(hitch);
  fly(sharpness, 5, () => 58);
  assert.equal(sharpness.quality, WARM);
});

test("a phone at forty frames whatever is given up keeps the rest", () => {
  const sharpness = new Sharpness(1, [PHONE, WARM]);
  fly(sharpness, 60, () => 40);
  assert.equal(sharpness.quality, WARM);
});

test("a step up that has to be taken back is tried again less and less often", () => {
  const sharpness = new Sharpness(PHONE, [PHONE]);
  // Sixty at where it starts, forty-four one step up.
  const seen = fly(sharpness, 600, (quality) => (quality > PHONE + 0.01 ? 44 : 60));
  const raises = seen.filter((quality, i) => i > 0 && quality > seen[i - 1]).length;
  // After 6 s of flight, then 50, 100, 200, 400 s apart: five, not twenty.
  assert.ok(raises >= 3 && raises <= 5, `${raises} raises`);
});

test("a flight held to thirty frames a second is not slow for having them", () => {
  for (const stops of [[], [PHONE]]) {
    const sharpness = new Sharpness(0.6, stops);
    sharpness.most = 30;
    const seen = fly(sharpness, 120, () => 30);
    assert.ok(Math.min(...seen) >= 0.6);
    assert.equal(sharpness.quality, 1);
  }
});

test("a step up that was too much for a phone is taken back within a second, to the stop it came from", () => {
  const sharpness = new Sharpness(WARM, [PHONE, WARM, 0.2]);
  // Sixty at the stop it is at, forty at the next one up.
  let [up, back, time] = [0, 0, 0];
  for (; time < 60 && !back; ) {
    const elapsed = 1 / (sharpness.quality > WARM ? 40 : 60);
    time += elapsed;
    const changed = sharpness.frame(elapsed);
    if (changed === null) continue;
    if (!up) {
      assert.equal(changed, PHONE);
      up = time;
    } else {
      assert.equal(changed, WARM);
      back = time;
    }
  }
  assert.ok(up > 0 && back > 0);
  assert.ok(back - up < 1.1, `${back - up} s`);
});

test("a phone's way up halts at each stop as its way down does", () => {
  const sharpness = new Sharpness(0.2, [PHONE, WARM, 0.2]);
  const seen = [...new Set(fly(sharpness, 200, () => 60))];
  assert.deepEqual(seen.slice(0, 3), [0.2, WARM, PHONE]);
});

/** A phone's stops as the flight has them, and its frames once it has slowed its own GPU down: thirty at the last stop and under it, fewer over it. */
const STOPS = [PHONE, WARM, 0.2] as const;
const slowedDown = (quality: number) => (quality > 0.21 ? 20 : 29.5);

test("a phone that has slowed itself down keeps its last stop: less brought it no frames", () => {
  const sharpness = new Sharpness(WARM, STOPS);
  // Smooth at first, as measured, then thirty a second for five minutes.
  fly(sharpness, 40, (quality) => (quality > 0.21 ? 45 : 58));
  assert.equal(sharpness.quality, 0.2);
  const seen = fly(sharpness, 300, slowedDown);
  assert.equal(sharpness.quality, 0.2);
  const under = seen.filter((quality) => quality < 0.2).length / seen.length;
  assert.ok(under > 0 && under < 0.03, `${under} of it under the last stop`);
  // Tried once, and once more after the longest hold: not every twenty seconds.
  assert.equal(seen.filter((quality, i) => i > 0 && quality < seen[i - 1]).length, 2);
});

test("a phone goes under its last stop for as long as that brings frames, and comes back when it no longer has to", () => {
  const sharpness = new Sharpness(0.2, STOPS);
  // In a cloud: twenty a second at the last stop, thirty under it.
  const seen = fly(sharpness, 120, (quality) => (quality > 0.15 ? 20 : 30));
  assert.equal(sharpness.quality, QUALITY_LEAST);
  assert.ok(seen.filter((quality) => quality === QUALITY_LEAST).length / seen.length > 0.85);
  // Out of it, no more than thirty either way.
  fly(sharpness, 130, slowedDown);
  assert.equal(sharpness.quality, 0.2);
});

test("a phone held at its last stop goes under it at once when there is more to draw", () => {
  const sharpness = new Sharpness(0.2, STOPS);
  fly(sharpness, 30, slowedDown);
  assert.equal(sharpness.quality, 0.2);
  fly(sharpness, 5, (quality) => (quality > 0.15 ? 18 : 27));
  assert.equal(sharpness.quality, QUALITY_LEAST);
});

test("a flight that begins at the least there is, from the last one, is given its last stop back", () => {
  const sharpness = new Sharpness(QUALITY_LEAST, STOPS);
  const seen = fly(sharpness, 60, slowedDown);
  assert.equal(sharpness.quality, 0.2);
  assert.ok(seen.filter((quality) => quality < 0.2).length / seen.length < 0.2);
});

test("unsteady frames do not send a slowed phone under its last stop again and again", () => {
  // As measured: twenty-four a second, three in a hundred more under the last stop, and now and then two seconds a tenth slower.
  const sharpness = new Sharpness(0.2, STOPS);
  let time = 0;
  const seen = fly(sharpness, 150, (quality) => {
    time += 1 / 24;
    return (quality > 0.15 ? 23.8 : 24.5) * (time % 15 < 2 ? 0.9 : 1);
  });
  assert.equal(seen.filter((quality, i) => i > 0 && quality < seen[i - 1]).length, 1);
  assert.equal(sharpness.quality, 0.2);
});
