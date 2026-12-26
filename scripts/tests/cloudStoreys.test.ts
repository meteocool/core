/** Run with `npm test` (needs Node 24 for its built-in type stripping). */
import assert from "node:assert/strict";
import test from "node:test";
import { deckStoreys, STOREY_JUMP } from "../../src/lib/cloudStoreys.ts";

const WIDTH = 128;

/** A deck with the tops `top` gives in steps, no cloud where it gives none. */
function deckOf(top: (x: number, y: number) => number): Uint8Array {
  const texels = new Uint8Array(WIDTH * WIDTH * 2);
  for (let y = 0; y < WIDTH; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const step = top(x, y);
      if (step) texels.set([step, 255], (y * WIDTH + x) * 2);
    }
  }
  return texels;
}

const at = (storeys: Uint8Array, x: number, y: number) => [...storeys.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 4)];

test("a sheet with no jump in it is one storey, however far it climbs", () => {
  assert.equal(deckStoreys(deckOf((x) => 20 + Math.floor(x / 2)), WIDTH), null);
  assert.equal(deckStoreys(deckOf(() => 0), WIDTH), null);
});

test("two sheets side by side are parted, the lower going on under the upper", () => {
  const storeys = deckStoreys(deckOf((x) => (x < 64 ? 25 : 65)), WIDTH)!;
  assert.deepEqual(at(storeys, 56, 60), [25, 255, 0, 0]);
  assert.deepEqual(at(storeys, 72, 60), [0, 0, 65, 255]);
  const reaches = new Set<number>();
  for (let y = 8; y < WIDTH - 8; y += 1) {
    // The upper ends where the satellite has it end, as high as it is.
    assert.deepEqual(at(storeys, 63, y), [25, 255, 0, 0]);
    assert.deepEqual(at(storeys, 64, y), [25, 255, 65, 255]);
    let reach = 0;
    while (at(storeys, 64 + reach, y)[1]) reach += 1;
    reaches.add(reach);
  }
  assert.ok(Math.min(...reaches) >= 2 && Math.max(...reaches) <= 5, `${[...reaches]}`);
  assert.ok(reaches.size > 1, "the lower one ends in a straight line");
});

test("of three sheets beside each other, the two furthest apart are parted", () => {
  const storeys = deckStoreys(deckOf((x) => (x < 56 ? 20 : x < 72 ? 70 : 90)), WIDTH)!;
  assert.deepEqual(at(storeys, 64, 60), [0, 0, 70, 255]);
  assert.deepEqual(at(storeys, 74, 60), [0, 0, 90, 255]);
});

test("a texel the satellite saw half of each in goes with one of the two", () => {
  const storeys = deckStoreys(deckOf((x) => (x < 64 ? 25 : x === 64 ? 40 : 65)), WIDTH)!;
  for (let y = 8; y < WIDTH - 8; y += 1) {
    for (let x = 56; x < 72; x += 1) {
      const [low, lowCover, high, highCover] = at(storeys, x, y);
      if (lowCover) assert.equal(low, 25);
      if (highCover) assert.equal(high, 65);
    }
  }
});

test("where the cloud climbs from one to the other with no jump, neither has an edge there", () => {
  // Parted along the upper half; one long slope along the lower.
  const slope = (x: number) => Math.min(65, Math.max(25, 25 + (x - 44)));
  const tops = (x: number, y: number) => (y < 64 ? (x < 64 ? 25 : 65) : slope(x));
  const storeys = deckStoreys(deckOf(tops), WIDTH)!;
  const y = 68;
  let both = 0;
  for (let x = 30; x < 100; x += 1) {
    const [low, lowCover, high, highCover] = at(storeys, x, y);
    assert.ok(lowCover || highCover);
    if (lowCover) assert.ok(Math.abs(low - slope(x)) < STOREY_JUMP);
    if (highCover) assert.ok(Math.abs(high - slope(x)) < STOREY_JUMP);
    if (lowCover && highCover) {
      both += 1;
      assert.equal(low, high);
    }
  }
  assert.ok(both >= 4, `${both}`);
});

test("no cloud is put where the satellite saw none", () => {
  const texels = deckOf((x, y) => ((x + y) % 40 < 6 ? 0 : x < 64 ? 25 : 65));
  const storeys = deckStoreys(texels, WIDTH)!;
  for (let texel = 0; texel < WIDTH * WIDTH; texel += 1) {
    const covered = storeys[texel * 4 + 1] || storeys[texel * 4 + 3];
    assert.equal(covered > 0, texels[texel * 2 + 1] > 0);
  }
});
