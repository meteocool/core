import assert from "node:assert/strict";
import test from "node:test";
import { teamPadding } from "../../src/lib/chase/fit.ts";

const RAIL = { right: 268, bottom: 740 };
/** The card beside the rail, opened on a team of two. */
const CARD = { right: 580, bottom: 210 };

test("on a wide map a team is fitted beside its card", () => {
  assert.deepEqual(teamPadding([1440, 900], CARD, RAIL, false), [90, 80, 200, 620]);
  assert.deepEqual(teamPadding([1440, 900], { right: 312, bottom: 210 }, null, false), [90, 80, 200, 352]);
});

test("where the card and the rail take most of the width, a team is fitted under the card", () => {
  for (const size of [[744, 1133], [720, 900]] as const) {
    const [top, right, bottom, left] = teamPadding(size, CARD, RAIL, false);
    assert.ok(top > CARD.bottom && left > RAIL.right && left < CARD.right, `${top} ${left}`);
    assert.ok(size[0] - left - right >= 240 && size[1] - top - bottom >= 240);
  }
});

test("a long card leaves a team some height all the same", () => {
  const [top, , bottom] = teamPadding([720, 640], { right: 580, bottom: 480 }, RAIL, false);
  assert.equal(640 - top - bottom, 120);
});

test("on a small screen a team is fitted under the top line, whatever else there is", () => {
  assert.deepEqual(teamPadding([390, 844], { right: 330, bottom: 160 }, null, true), [130, 70, 200, 40]);
});
