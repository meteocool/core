import assert from "node:assert/strict";
import { test } from "node:test";
import { onFlightDeck } from "../../src/lib/studio/flight/model";

test("what stands on the flight deck is told from its walls and from the rest of the aircraft", () => {
  assert.equal(onFlightDeck({ min: [14, -0.9, -1.2], size: [0.6, 0.5, 0.9] }), true, "a seat");
  assert.equal(onFlightDeck({ min: [13.4, -1.6, -1.7], size: [2.5, 3.2, 2.1] }), false, "the walls");
  assert.equal(onFlightDeck({ min: [2, -0.9, -1.2], size: [0.6, 0.5, 0.9] }), false, "a cabin seat");
  assert.equal(onFlightDeck({ min: [12, -1, -1], size: [3, 1, 1] }), false, "reaching out of it");
});
