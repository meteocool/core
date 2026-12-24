import assert from "node:assert/strict";
import { test } from "node:test";
import View from "ol/View.js";
import { setPadding } from "../../src/lib/viewCentre.ts";

/** A phone's map over central Germany, as the radar opens on it. */
function phoneView(): View {
  const view = new View({ center: [1057535.162536099, 6715547.443269788], resolution: 2445.98490512564 });
  view.setViewportSize([393, 659]);
  view.padding = [0, 0, 149, 0];
  return view;
}

/** Tray heights one after the other, whole and not: lines arriving, a sheet mid-slide. */
const HEIGHTS = [186, 149, 201.5, 149, 0, 173, 37.25, 260, 149, 91, 186, 149];

test("OpenLayers' own padding setter leaves the drawn centre a rounding error off", () => {
  const view = phoneView();
  let off = 0;
  for (const bottom of HEIGHTS) {
    const drawn = view.getState().center;
    view.padding = [0, 0, bottom, 0];
    const now = view.getState().center;
    if (now[0] !== drawn[0] || now[1] !== drawn[1]) off += 1;
  }
  // What setPadding is for: were this to pass with 0, the test below would prove nothing.
  assert.ok(off > 0);
});

test("setPadding leaves the map drawn around the very same point", () => {
  const view = phoneView();
  for (const bottom of HEIGHTS) {
    const drawn = view.getState().center;
    setPadding(view, [0, 0, bottom, 0]);
    assert.deepEqual(view.padding, [0, 0, bottom, 0]);
    assert.deepEqual(view.getState().center, drawn, `tray ${bottom}`);
  }
});

test("setPadding on a View with no centre yet only sets the padding", () => {
  const view = new View({});
  setPadding(view, [0, 0, 120, 0]);
  assert.deepEqual(view.padding, [0, 0, 120, 0]);
});
