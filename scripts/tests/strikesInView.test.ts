import assert from "node:assert/strict";
import test from "node:test";
import { fromLonLat, get as getProjection } from "ol/proj.js";
import { getDistance } from "ol/sphere.js";
import type Feature from "ol/Feature.js";
import type VectorSource from "ol/source/Vector.js";

const { default: makeLightningLayer } = await import("../../src/layers/lightning.ts");
const { STRIKE_AGE_MS, strikesRound } = await import("../../src/layers/strikeSource.ts");
const { default: StrikeManager, MAX_STRIKES } = await import("../../src/lib/StrikeManager.ts");
const { groundInView } = await import("../../src/lib/groundInView.ts");

/**
 * The strike feed is the whole world's. A strike nobody can see must not
 * have the map drawn again, and must be there the moment the map gets to it.
 */

const NOW = Date.UTC(2026, 11, 25, 12);
const MERCATOR = getProjection("EPSG:3857")!;
const WORLD = 2 * 20037508.342789244;
const GERMANY = [6e5, 6e6, 1.7e6, 7.4e6];
const DARWIN = [1.4e7, -1.8e6, 1.5e7, -1e6];

/** The flat map's own layer and manager, drawn at `view`; `draws` counts what has the map drawn again. */
function flatMap(view = GERMANY, resolution = 600) {
  const [source, layer] = makeLightningLayer();
  const shown = layer.getSource() as VectorSource;
  const manager = new StrikeManager(MAX_STRIKES, source);
  let draws = 0;
  const pan = (to: number[], at = resolution) => shown.loadFeatures(to, at, MERCATOR);
  pan(view);
  layer.on("change", () => { draws += 1; });
  return {
    source, manager, pan,
    draws: () => { const n = draws; draws = 0; return n; },
    marks: () => shown.getFeatures().map((mark) => (mark.get("features") as Feature[]).map((strike) => strike.getId() as number).sort()),
  };
}

const strike = (time: number, [lon, lat] = [1e6, 6.5e6]) => ({ lon, lat, time });
const away = [1.45e7, -1.4e6];

test("strikes elsewhere in the world do not draw the map, and are kept", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const map = flatMap();
  for (let i = 0; i < 100; i += 1) {
    t.mock.timers.tick(500);
    map.manager.addLiveStrikes([strike(NOW + i, away)]);
  }
  assert.equal(map.draws(), 0);
  assert.equal(map.source.getFeatures().length, 100);
  assert.deepEqual(map.marks(), []);
});

test("a strike on screen is drawn at once, also between strikes elsewhere", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const map = flatMap();
  map.manager.addLiveStrikes([strike(NOW, away)]);
  assert.equal(map.draws(), 0);
  map.manager.addLiveStrikes([strike(NOW + 1, away), strike(NOW + 2)]);
  assert.ok(map.draws() > 0);
  assert.deepEqual(map.marks(), [[NOW + 2]]);
});

test("a pan or a zoom to strikes that came off screen shows them in the same draw", () => {
  const map = flatMap();
  map.manager.addLiveStrikes([strike(NOW, away)]);
  map.pan(DARWIN);
  assert.deepEqual(map.marks(), [[NOW]]);
  map.pan(GERMANY);
  map.manager.addLiveStrikes([strike(NOW + 1, [3e6, 6.5e6])]);
  map.pan([-2e6, 3e6, 4e6, 1e7], 3000);
  assert.deepEqual(map.marks(), [[NOW + 1]]);
  // Drawing reads the marks right after it asked for them: it must not ask for another draw.
  assert.equal(map.draws(), 0);
});

test("a view over the date line has the strikes of both its sides, whichever world it is in", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const edge = WORLD / 2;
  for (const world of [-WORLD, 0, WORLD]) {
    const map = flatMap([edge - 1e6 + world, -1e6, edge + 1e6 + world, 1e6]);
    map.manager.addLiveStrikes([strike(NOW, [edge - 5e5, 0])]);
    assert.ok(map.draws() > 0);
    map.manager.addLiveStrikes([strike(NOW + 1, [5e5 - edge, 0])]);
    assert.ok(map.draws() > 0);
    assert.deepEqual(map.marks().flat().sort(), [NOW, NOW + 1]);
  }
});

test("strikes on screen grow older while the only new ones are elsewhere", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const map = flatMap();
  map.manager.addLiveStrikes([strike(NOW)]);
  map.draws();
  let drawn = 0;
  for (let i = 1; i <= 240; i += 1) {
    t.mock.timers.tick(500);
    map.manager.addLiveStrikes([strike(NOW + i, away)]);
    if (map.draws()) drawn += 1;
  }
  assert.equal(drawn, 120_000 / STRIKE_AGE_MS);
});

test("a strike on screen that runs out is taken off, whatever else is there", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const map = flatMap();
  map.manager.addLiveStrikes([strike(NOW), strike(NOW + 1, away)]);
  t.mock.timers.tick(31 * 60_000);
  map.draws();
  map.manager.fadeStrikes();
  assert.ok(map.draws() > 0);
  assert.deepEqual(map.marks(), []);
  assert.equal(map.source.getFeatures().length, 0);
});

test("half an hour of the world's strikes leaves the ones here in place, and no more than the cap are kept", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const map = flatMap();
  map.manager.addLiveStrikes([strike(NOW)]);
  // The recorded pace: a thousand in 5.8 minutes.
  const halfHour = Math.round(29 * (1000 / 5.8));
  map.manager.addStrikes(Array.from({ length: halfHour }, (_, i) => strike(NOW + 1 + i, away)));
  t.mock.timers.tick(29 * 60_000);
  map.manager.fadeStrikes();
  assert.deepEqual(map.marks(), [[NOW]]);
  map.manager.addStrikes(Array.from({ length: MAX_STRIKES }, (_, i) => strike(NOW + 100_000 + i, away)));
  assert.equal(map.source.getFeatures().length, MAX_STRIKES);
});

test("the marks there are stay as they are when a strike is added beside them, and after a pan", () => {
  const map = flatMap();
  const reach = 8 * 600;
  // A chain, each within reach of the next: which are together depends on where the clustering starts.
  const chain = Array.from({ length: 12 }, (_, i) => strike(NOW + i, [1e6 + i * reach * 0.8, 6.5e6]));
  map.manager.addStrikes([...chain].reverse());
  const before = map.marks();
  map.manager.addLiveStrikes([strike(NOW + 50, [1e6 + 12 * reach * 0.8, 6.5e6])]);
  assert.deepEqual(map.marks().slice(0, before.length - 1).sort(), before.slice(0, -1).sort());
  const added = map.marks().sort();
  map.pan(GERMANY.map((edge) => edge + 1e5));
  assert.deepEqual(map.marks().sort(), added);
});

test("the strikes round an aircraft are all those within its reach, near a pole and over the date line too", () => {
  const { source, manager } = flatMap();
  const places = Array.from({ length: 6000 }, (_, i) => [(i * 137.508) % 360 - 180, ((i * 61.803) % 168) - 84]);
  manager.addStrikes(places.map((place, i) => strike(NOW + i, fromLonLat(place) as [number, number])));
  for (const [lon, lat] of [[11.5, 48.1], [179.9, 5], [-179.5, -60], [20, 78]]) {
    const found = new Set(strikesRound(source, lon, lat, 600).map((one) => one.getId()));
    const near = places.flatMap((place, i) => (getDistance(place, [lon, lat]) <= 600_000 ? [NOW + i] : []));
    assert.ok(near.length > 4 && near.every((id) => found.has(id)), `${lon} ${lat}`);
    assert.ok(found.size < 600);
  }
});

/** A camera over Munich as MapLibre has it, on flat ground: `x`, `y` of a pixel, 0 to 1 from the top left, give a place. */
function camera(pitch: number, { bearing = 0, zoom = 8, width = 1440, height = 900, moving = false, roll = 0 } = {}) {
  const fov = 36.87;
  const rad = Math.PI / 180;
  const [cx, cy] = fromLonLat([11.5, 48.1]);
  const toCentre = (height / 2 / Math.tan((fov * rad) / 2)) * (WORLD / (512 * 2 ** zoom));
  const horizon = Math.min(Math.tan((90 - pitch) * rad) * 0.85, Math.tan((89.25 - pitch) * rad));
  const half = Math.tan((fov * rad) / 2);
  /** Where a ray through the pixel meets ground `up` metres over the middle's, and in how much of it. */
  const ground = (x: number, y: number, up = 0) => {
    const side = (x - 0.5) * 2 * half * (width / height);
    const rise = Math.min(horizon, (0.5 - y) * 2 * half);
    const [cos, sin] = [Math.cos(pitch * rad), Math.sin(pitch * rad)];
    const far = (toCentre * cos - up) / (cos - rise * sin);
    const [east, north] = [side * far, (sin + rise * cos) * far - toCentre * sin];
    const [c, s] = [Math.cos(bearing * rad), Math.sin(bearing * rad)];
    return [cx + east * c + north * s, cy - east * s + north * c];
  };
  const lonLat = ([x, y]: number[]) => [(x / WORLD) * 360, (Math.atan(Math.sinh((y / WORLD) * 2 * Math.PI)) * 180) / Math.PI];
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => lonLat(ground(x, y)));
  const lons = corners.map(([lon]) => lon);
  const lats = corners.map(([, lat]) => lat);
  return {
    ground,
    toCentre,
    isMoving: () => moving, getRoll: () => roll, getPitch: () => pitch, getVerticalFieldOfView: () => fov,
    getBounds: () => ({
      getWest: () => Math.min(...lons), getEast: () => Math.max(...lons), getSouth: () => Math.min(...lats), getNorth: () => Math.max(...lats),
    }) as never,
  };
}

test("the ground a tilted 3D camera can see has every place on its screen, valleys and peaks too", () => {
  const inside = (extents: number[][], [x, y]: number[]) => {
    const at = x - Math.round(x / WORLD) * WORLD;
    return extents.some(([left, bottom, right, top]) => at >= left && at <= right && y >= bottom && y <= top);
  };
  for (const pitch of [0, 30, 55, 65, 76, 84]) for (const bearing of [0, 40, 180, 290]) for (const zoom of [3.5, 6, 9, 13]) {
    const view = camera(pitch, { bearing, zoom });
    const extents = groundInView(view, 1.5)!;
    // Drawn half as tall again; mercator metres are longer than real ones by the latitude.
    for (const relief of [-4800, 0, 4800]) for (const x of [0, 0.5, 1]) for (const y of [0, 0.3, 1]) {
      const up = (relief * 1.5) / Math.cos((48.1 * Math.PI) / 180);
      // Ground over the camera itself is nowhere on its screen.
      if (up > 0.9 * view.toCentre * Math.cos((pitch * Math.PI) / 180)) continue;
      const place = view.ground(x, y, up);
      if (Math.abs(place[1]) > WORLD / 2 * 0.99) continue;
      assert.ok(inside(extents, place), `pitch ${pitch}, bearing ${bearing}, zoom ${zoom}, ${relief} m, at ${x} ${y}`);
    }
  }
});

test("a tilted view of Germany leaves the other side of the world out", () => {
  for (const pitch of [0, 55, 76]) {
    const [[left, bottom, right, top]] = groundInView(camera(pitch), 1.5)!;
    assert.ok(left > -8e6 && right < 1.2e7 && bottom > 0 && top < 1.7e7, `${pitch}: ${[left, bottom, right, top]}`);
  }
});

test("a camera on the move, rolled over or looking up has no certain ground", () => {
  assert.equal(groundInView(camera(55, { moving: true }), 1.5), null);
  assert.equal(groundInView(camera(55, { roll: 12 }), 1.5), null);
  assert.equal(groundInView(camera(89), 1.5), null);
});
