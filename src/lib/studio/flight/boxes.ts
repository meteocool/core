/**
 * Boxes on the flight deck, CSS pixels from its top left: how much of one
 * is under another, and where a card goes beside what it is about.
 */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** How much of a box is within `gap` of another, square pixels. */
export const overlap = (a: Box, b: Box, gap: number): number => Math.max(0, Math.min(a.left + a.width, b.left + b.width + gap) - Math.max(a.left, b.left - gap))
  * Math.max(0, Math.min(a.top + a.height, b.top + b.height + gap) - Math.max(a.top, b.top - gap));

/** How far a card keeps from the deck's edges, from what it is about and from what else is up; and how finely its places are tried. */
const EDGE = 8;
const ASIDE = 18;
const GAP = 6;
const STEP = 8;
/** What the card to the left counts as further off than to the right. */
const LEFT_COST = 60;

/**
 * Where a card `card` wide and high goes for something at `at` on a deck
 * `area` wide and high, that has the box `own`: beside it, right and below
 * by choice, and up, down or over to the left as far as it takes to have
 * nothing of `own` and of `keepClear` (the readouts, the chart, the
 * buttons) under it. Where no place is clear, the one that covers the
 * least. Its top left corner.
 */
export function besidePlace(
  area: { width: number; height: number }, card: { width: number; height: number }, at: { x: number; y: number }, own: Box, keepClear: readonly Box[],
): { left: number; top: number } {
  const within = (value: number, most: number) => Math.max(0, Math.min(value, most));
  const right = within(at.x + ASIDE, area.width - EDGE - card.width);
  const left = within(at.x - ASIDE - card.width, area.width - EDGE - card.width);
  const lowest = Math.max(0, area.height - EDGE - card.height);
  const below = within(at.y + ASIDE, lowest);
  let best = { left: right, top: below };
  let bestCovered = Infinity;
  let bestCost = Infinity;
  for (const [x, aside] of [[right, 0], [left, LEFT_COST]]) {
    // From the place by choice outwards, both ways.
    for (let off = 0; off <= lowest; off += STEP) {
      for (const top of [below + off, below - off]) {
        if (top < 0 || top > lowest) continue;
        const box: Box = { left: x, top, width: card.width, height: card.height };
        const covered = Math.round(keepClear.reduce((sum, clear) => sum + overlap(box, clear, GAP), overlap(box, own, 0)));
        const cost = aside + off;
        if (covered < bestCovered || (covered === bestCovered && cost < bestCost)) {
          best = { left: x, top };
          bestCovered = covered;
          bestCost = cost;
        }
      }
    }
  }
  return best;
}
