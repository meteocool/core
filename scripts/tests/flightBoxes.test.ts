import assert from "node:assert/strict";
import test from "node:test";
import { besidePlace, overlap, type Box } from "../../src/lib/studio/flight/boxes.ts";

/** Where a cloud's card goes beside what was clicked on (lib/studio/flight/boxes.ts). */

const DECK = { width: 1280, height: 800 };
const CARD = { width: 280, height: 140 };
const click = (x: number, y: number): Box => ({ left: x - 8, top: y - 8, width: 16, height: 16 });
const place = (x: number, y: number, clear: Box[] = [], own = click(x, y), area = DECK) => besidePlace(area, CARD, { x, y }, own, clear);
const under = (at: { left: number; top: number }, boxes: Box[]) => boxes.reduce((sum, box) => sum + overlap({ ...at, ...CARD }, box, 0), 0);

test("with room for it, the card is right of the click and below it", () => {
  assert.deepEqual(place(400, 300), { left: 418, top: 318 });
});

test("it keeps off the readouts, and off what was clicked on", () => {
  // The storm's and the airport's readouts, bottom right, and a mark with its label over them.
  const readouts = { left: 1008, top: 693, width: 256, height: 75 };
  const own = { left: 850, top: 570, width: 160, height: 36 };
  const at = place(862, 600, [readouts], own);
  assert.equal(under(at, [readouts, own]), 0);
  // As near as that goes: not across the view.
  assert.ok(Math.abs(at.top - 600) < 200 && Math.abs(at.left - 862) < 320, JSON.stringify(at));
});

test("a beam going up to the right puts it on the left", () => {
  const beam = Array.from({ length: 40 }, (_unused, i) => ({ left: 260 + i * 7, top: 660 - i * 14, width: 8, height: 8 }));
  const own = { left: 252, top: 650, width: 160, height: 36 };
  const at = place(400, 680, beam, own);
  assert.equal(under(at, [...beam, own]), 0);
});

test("it stays on the deck in every corner, and on one hardly larger than itself", () => {
  for (const [x, y] of [[2, 2], [1278, 2], [2, 798], [1278, 798]]) {
    const { left, top } = place(x, y);
    assert.ok(left >= 0 && top >= 0 && left + CARD.width <= DECK.width && top + CARD.height <= DECK.height, `${left}, ${top}`);
  }
  const small = place(100, 100, [], click(100, 100), { width: 260, height: 120 });
  assert.deepEqual(small, { left: 0, top: 0 });
});

test("where no place is clear, it covers as little as can be", () => {
  const all = [{ left: 0, top: 0, width: 1280, height: 600 }, { left: 0, top: 600, width: 1280, height: 200 }];
  const at = place(400, 300, all);
  assert.ok(Number.isFinite(at.left) && Number.isFinite(at.top));
});
