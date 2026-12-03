import assert from "node:assert/strict";
import test from "node:test";
import { FILL, rainView, tileBox } from "../../src/lib/studio/flight/rainView.ts";
import type { RainTile, RainView } from "../../src/lib/studio/flight/rainView.ts";

const HALF = 20037508.342789244;
const resolutionAt = (zoom: number) => (2 * HALF) / 256 / 2 ** zoom;

/** A zoom-10 tile as the radar lists it: its middle, and rain over all of its ground at `dbz`. */
function tileAt(x: number, y: number, dbz: number): RainTile {
  const [w, s, e, n] = tileBox([10, x, y]);
  const lon = (((w + e) / 2) / HALF) * 180;
  const lat = (Math.atan(Math.sinh((((s + n) / 2) / HALF) * Math.PI)) * 180) / Math.PI;
  const sideKm = (40075.016 * Math.cos((lat * Math.PI) / 180)) / 1024;
  return { lon, lat, peakDbz: dbz, areaKm2: sideKm ** 2, coarse: false, tile: [10, x, y] };
}
/** A block of zoom-10 tiles, `across` by `down`, from tile x, y. */
const block = (x: number, y: number, across: number, down: number, dbz = 40): RainTile[] => Array.from(
  { length: across * down }, (_, i) => tileAt(x + (i % across), y + Math.floor(i / across), dbz),
);
/** The Web Mercator box of some tiles. */
const extentOf = (tiles: readonly RainTile[]) => {
  const boxes = tiles.map((tile) => tileBox(tile.tile));
  return [
    Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3])),
  ] as const;
};
const viewBox = (view: RainView, width: number, height: number) => [
  view.x - (width * view.resolution) / 2, view.y - (height * view.resolution) / 2,
  view.x + (width * view.resolution) / 2, view.y + (height * view.resolution) / 2,
] as const;

test("a zoom-10 tile's box: the world's width over 1024, from the north-west", () => {
  const [w, s, e, n] = tileBox([10, 0, 0]);
  assert.ok(Math.abs(e - w - 40075016.68 / 1024) < 1e-3);
  assert.ok(Math.abs(n - s - (e - w)) < 1e-6);
  assert.ok(Math.abs(w + 20037508.34) < 1e-2 && Math.abs(n - 20037508.34) < 1e-2);
});

test("the whole storm in view, with the map around it", () => {
  const storm = block(530, 360, 12, 8);
  const view = rainView(storm, 800, 900);
  assert.ok(view);
  const [w, s, e, n] = extentOf(storm);
  const [vw, vs, ve, vn] = viewBox(view, 800, 900);
  assert.ok(vw < w && vs < s && ve > e && vn > n, "all of it in view");
  const spans = [(e - w) / (ve - vw), (n - s) / (vn - vs)];
  assert.ok(Math.max(...spans) <= FILL + 1e-9, `spans ${spans}`);
  assert.ok(Math.abs(Math.max(...spans) - FILL) < 1e-9, "no further out than the room it needs");
});

test("the storm that rains on the most ground the hardest, not the one a Mercator map draws largest", () => {
  // Over France, 49°N: 12 by 8 tiles at 45 dBZ.
  const france = block(526, 352, 12, 8, 45);
  // Over the Gulf of Finland, 60°N: 14 by 10, more of the map, a third of the ground each and weaker.
  const finland = block(580, 290, 14, 10, 38);
  const view = rainView([...finland, ...france], 800, 900);
  assert.ok(view);
  const [w, s, e, n] = extentOf(france);
  assert.ok(view.x > w && view.x < e && view.y > s && view.y < n, "on France");
});

test("a shower alone: no closer than a region", () => {
  const view = rainView(block(540, 350, 1, 1), 1200, 1200);
  assert.ok(view);
  assert.equal(view.resolution, resolutionAt(8));
});

test("a storm wider than a country: the widest view, on its strongest echo", () => {
  const front = block(400, 300, 300, 2, 35);
  front[150] = { ...front[150], peakDbz: 60 };
  const view = rainView(front, 800, 600);
  assert.ok(view);
  assert.equal(view.resolution, resolutionAt(5));
  const [w, , e] = tileBox(front[150].tile);
  assert.ok(view.x > w - (e - w) * 3 && view.x < e + (e - w) * 3, "near the strong tile");
});

test("no rain, no view", () => {
  assert.equal(rainView([], 800, 600), null);
  assert.equal(rainView(block(540, 350, 1, 1), 0, 600), null);
});
