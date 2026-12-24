/**
 * Where the storm tour's labels stand on the screen: each beside the point
 * it names, none over another, all inside what is left of the screen.
 *
 * A label is a small box joined to its point by a line. It is put up and to
 * the right of the point, where a reader's eye goes from a dot; kept inside
 * the room it is given (the screen less the tour's caption); and where two
 * would overlap, the lower one is moved down until they do not.
 *
 * Pure.
 */

export interface LabelBox {
  /** The point it names, on the screen. */
  x: number;
  y: number;
  /** Its own size. */
  width: number;
  height: number;
}

export interface Room {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** How far from its point a label stands, across and up, and the least air between two labels, pixels. */
const OFFSET = { x: 16, y: 30 };
const GAP = 6;

/** The top left corner of each label, in the order given. */
export function placeLabels(labels: readonly LabelBox[], room: Room): Array<{ left: number; top: number }> {
  const clampX = (left: number, width: number) => Math.min(Math.max(left, room.left), Math.max(room.right - width, room.left));
  const clampY = (top: number, height: number) => Math.min(Math.max(top, room.top), Math.max(room.bottom - height, room.top));
  const placed = labels.map((label) => {
    // To the right of its point, or to the left where the right has no room.
    const right = label.x + OFFSET.x;
    const left = right + label.width <= room.right ? right : label.x - OFFSET.x - label.width;
    return { left: clampX(left, label.width), top: clampY(label.y - OFFSET.y - label.height / 2, label.height) };
  });
  // From the top down, each moved clear of those already settled above it.
  const order = placed.map((_, index) => index).sort((a, b) => placed[a].top - placed[b].top);
  const settled: number[] = [];
  for (const index of order) {
    const [box, at] = [labels[index], placed[index]];
    for (let pass = 0; pass < settled.length + 1; pass++) {
      const over = settled.find((other) => (
        at.left < placed[other].left + labels[other].width + GAP && placed[other].left < at.left + box.width + GAP
        && at.top < placed[other].top + labels[other].height + GAP && placed[other].top < at.top + box.height + GAP
      ));
      if (over === undefined) break;
      at.top = placed[over].top + labels[over].height + GAP;
    }
    // Pushed past the room's floor, it goes above the ones in its way instead.
    if (at.top + box.height > room.bottom) at.top = clampY(at.top, box.height);
    settled.push(index);
  }
  return placed;
}
