import assert from "node:assert/strict";
import test from "node:test";
import { adapted, EXPOSED, openedFor, skyLevel } from "../../src/lib/studio/flight/exposure.ts";

/** What the meter says of a picture that is so much cloud, so bright, and so much open sky, all over. */
const points = (cloud: number, bright: number, open: number) => (
  Uint8Array.from({ length: 64 * 4 }, (_, at) => Math.round(255 * [cloud * bright, cloud, open, 1][at % 4]))
);
const level = (cloud: number, bright: number, open = 0) => skyLevel(points(cloud, bright, open));
/** A grey as it is shown with so many times the light. */
const shown = (grey: number, times: number) => 1 - (1 - grey) ** times;

test("a storm's underside is opened up to near the brightness of an overcast, and an overcast is left alone", () => {
  assert.equal(openedFor(level(1, 0.7), 1), 1);
  assert.equal(openedFor(level(1, EXPOSED.level + 0.01), 1), 1);
  const times = openedFor(level(1, 0.35), 1);
  assert.ok(times > 1.7 && times < 2.2, `${times}`);
  assert.ok(Math.abs(shown(0.35, times) - EXPOSED.level) < 0.04);
});

test("the darker the sky, the further it is opened, up to a limit, and never past a brighter one", () => {
  const skies = [0.02, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
  const times = skies.map((sky) => openedFor(level(1, sky), 1));
  times.slice(1).forEach((next, at) => assert.ok(next <= times[at]));
  assert.ok(times.every((each) => each >= 1 && each <= EXPOSED.most));
  skies.slice(1).forEach((sky, at) => assert.ok(shown(sky, times[at + 1]) > shown(skies[at], times[at])));
});

test("open sky is bright enough whatever its colour, and half a sky of it halves what is missing", () => {
  assert.equal(openedFor(level(0, 0, 1), 1), 1);
  const [all, half] = [level(1, 0.3)!, level(0.5, 0.3, 0.5)!];
  assert.ok(Math.abs((EXPOSED.level - half) * 2 - (EXPOSED.level - all)) < 0.02);
});

test("a picture of nothing but ground says nothing, and a strip of cloud little", () => {
  assert.equal(level(0, 0), null);
  assert.equal(openedFor(null, 1), 1);
  assert.ok(openedFor(level(0.03, 0.3), 1) < openedFor(level(1, 0.3), 1) - 0.4);
});

test("it is let get dark after sunset", () => {
  const dark = level(1, 0.2);
  assert.equal(openedFor(dark, 0), 1);
  assert.ok(openedFor(dark, 0.5) < openedFor(dark, 1));
});

test("it opens over a second or so, gets there, and is there at once after a while away", () => {
  const soon = adapted(1, 2, 1 / 60);
  assert.ok(soon > 1 && soon < 1.05);
  let now = 1;
  for (let frame = 0; frame < 60 * 8; frame += 1) now = adapted(now, 2, 1 / 60);
  assert.equal(now, 2);
  assert.equal(adapted(1, 2, EXPOSED.goneS + 1), 2);
  assert.equal(adapted(1, 2, -1), 1);
});
