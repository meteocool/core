import assert from "node:assert/strict";
import test from "node:test";
import {
  adaptedAfter, EYE, exposureFor, FILM, lightOf, LOG_HIGH, LOG_LOW, lookWeight, mostFor, packedLight, reexposed, unpackedLight,
} from "../../src/lib/studio/flight/exposure.ts";

const near = (value: number, wanted: number, within = 1e-9) => assert.ok(Math.abs(value - wanted) <= within, `${value} is not ${wanted}`);

test("a brightness exposed again by e is e times its light on the same film", () => {
  for (const light of [0.01, 0.1, 0.4, 1]) {
    const shown = 1 - Math.exp(-FILM * light);
    near(lightOf(shown), light, 1e-12);
    for (const e of [0.6, 1, 1.7]) near(reexposed(shown, e), 1 - Math.exp(-FILM * e * light), 1e-12);
  }
  // Black stays black, white white, whatever the exposure.
  near(reexposed(0, 1.7), 0);
  near(reexposed(1, 0.6), 1);
});

test("a grey and a saturated colour keep how their channels' light stands to each other", () => {
  for (const colour of [[0.3, 0.3, 0.3], [0.8, 0.2, 0.05]]) {
    const lights = colour.map(lightOf);
    const again = colour.map((shown) => lightOf(reexposed(shown, 1.4)));
    for (const at of [1, 2]) near(again[at] / again[0], lights[at] / lights[0], 1e-9);
  }
});

test("the eye leaves a view of the key's light as it is, opens up for a darker one and closes down for a brighter", () => {
  near(exposureFor(EYE.key), 1);
  assert.ok(exposureFor(EYE.key / 4) > 1.5);
  assert.ok(exposureFor(EYE.key * 3) < 1);
  assert.equal(exposureFor(1e-6), EYE.most);
  assert.equal(exposureFor(100), EYE.least);
});

test("at night it opens up hardly at all, so the stars and towns stay a night's", () => {
  assert.equal(mostFor(0), EYE.most);
  assert.equal(mostFor(1), EYE.nightMost);
  assert.equal(exposureFor(1e-4, mostFor(1)), EYE.nightMost);
  assert.ok(mostFor(0.5) < EYE.most && mostFor(0.5) > EYE.nightMost);
});

test("it takes to a brighter view in well under a second, to a darker one over a few", () => {
  const [dark, bright] = [0.02, 0.2];
  // A time constant on: e times nearer in log space.
  const brighter = adaptedAfter(dark, bright, EYE.brighterS);
  near(Math.log2(bright / brighter) / Math.log2(bright / dark), Math.exp(-1), 1e-9);
  const darker = adaptedAfter(bright, dark, EYE.brighterS);
  assert.ok(Math.log2(darker / dark) > 0.7 * Math.log2(bright / dark));
  near(adaptedAfter(bright, dark, EYE.darkerS) / dark, (bright / dark) ** Math.exp(-1), 1e-9);
});

test("easing does not depend on how the time is cut into frames, and none passing changes nothing", () => {
  const [from, to] = [0.03, 0.25];
  let stepped = from;
  for (let frame = 0; frame < 60; frame += 1) stepped = adaptedAfter(stepped, to, 1 / 60);
  near(stepped, adaptedAfter(from, to, 1), 1e-9);
  assert.equal(adaptedAfter(from, to, 0), from);
  assert.equal(adaptedAfter(from, to, -1), from);
  // It never overshoots, and a long time away is all the way there.
  assert.ok(stepped < to);
  near(adaptedAfter(from, to, 60), to, 1e-9);
});

test("a light kept in two bytes comes back within a ten-thousandth of a stop, held to the range kept", () => {
  for (const light of [0.001, 0.0137, 0.15, 0.9, 1.6]) {
    const [high, low] = packedLight(light);
    assert.ok(Number.isInteger(high) && high >= 0 && high <= 255 && Number.isInteger(low) && low >= 0 && low <= 255);
    near(Math.log2(unpackedLight(high, low) / light), 0, (LOG_HIGH - LOG_LOW) / 65535);
  }
  near(unpackedLight(...packedLight(0)), 2 ** LOG_LOW, 1e-12);
  near(unpackedLight(...packedLight(1e9)), 2 ** LOG_HIGH, 1e-9);
});

test("the middle of the view counts most, its corners some", () => {
  const aspect = 16 / 9;
  assert.ok(lookWeight(0.5, 0.5, aspect) > 4 * lookWeight(0, 0, aspect));
  assert.ok(lookWeight(0, 0, aspect) >= 0.25);
  near(lookWeight(0.2, 0.3, aspect), lookWeight(0.8, 0.7, aspect));
});
