import assert from "node:assert/strict";
import test from "node:test";
import { bearingDeg, destination, distanceM, offsetM, wrap180 } from "../../src/lib/studio/flight/geo.ts";
import { FRONT_M } from "../../src/lib/studio/flight/outflow.ts";
import { dissect, DOWNBURST_MS, HAIL_ALOFT_M, HAIL_DBZ, untourable } from "../../src/lib/studio/tour/anatomy.ts";
import type { Anatomy, Echo } from "../../src/lib/studio/tour/anatomy.ts";
import { axisOf, itineraryOf } from "../../src/lib/studio/tour/itinerary.ts";
import type { TourRoom } from "../../src/lib/studio/tour/itinerary.ts";
import { placeLabels } from "../../src/lib/studio/tour/labels.ts";
import { DRIFT_DEG, FLY_SECONDS, TourPlayer } from "../../src/lib/studio/tour/player.ts";
import { cameraOf, distanceFor, mixView, screenOf, viewOf } from "../../src/lib/studio/tour/view.ts";
import type { TourView } from "../../src/lib/studio/tour/view.ts";
import { VERTICAL_SCALE } from "../../src/layers/terrain.ts";
import { mercatorOf } from "../../src/lib/studio/planes.ts";

/**
 * The storm tour: what it finds in a storm (anatomy.ts), the stops it makes
 * of that (itinerary.ts), how it plays them (player.ts), and where its
 * camera and its labels stand (view.ts, labels.ts).
 *
 * The storms here are made up, of plain shapes whose parts are where the
 * test put them: a shaft of heavy rain, a core of hail aloft leaning out to
 * the east of it, and weak echo round both up to a top.
 */

const [LON, LAT] = [11, 48.6];
const near = (value: number, wanted: number, within: number) => assert.ok(Math.abs(value - wanted) <= within, `${value} is not ${wanted} ± ${within}`);
/** Metres east and north of the middle. */
const off = (lon: number, lat: number) => offsetM(LON, LAT, lon, lat);

interface Shape {
  /** The rain shaft's echo, dBZ, from the ground to `rainTop` metres, 2.5 km wide; none for null. */
  rain?: number | null;
  rainTop?: number;
  /** The core aloft: its echo, dBZ, 4 to 8 km up, 2 km wide, so far east of the shaft; none for null. */
  core?: number | null;
  coreEast?: number;
  /** How high the weak echo round them reaches, metres. */
  top?: number;
}

/** A storm of those parts over ground at sea level, held by a volume 40 km across and 16 km tall. */
function storm({ rain = 52, rainTop = 5000, core = 62, coreEast = 4000, top = 11_000 }: Shape = {}): Echo {
  return (lon, lat, altitude) => {
    const [east, north] = off(lon, lat);
    if (Math.abs(east) > 20_000 || Math.abs(north) > 20_000 || altitude < 0 || altitude >= 16_000) return null;
    let dbz = -Infinity;
    if (Math.hypot(east, north) < 7000 && altitude < top) dbz = 24;
    if (rain !== null && Math.hypot(east, north) < 2500 && altitude < rainTop) dbz = Math.max(dbz, rain);
    if (core !== null && Math.hypot(east - coreEast, north) < 2000 && altitude >= 4000 && altitude < 8000) dbz = Math.max(dbz, core);
    return dbz;
  };
}

const flat = () => 0;
const taken = (shape: Shape = {}, cells: Parameters<typeof dissect>[3] = []) => dissect(storm(shape), flat, { lon: LON, lat: LAT }, cells);
const ROOM: TourRoom = { viewport: { width: 1440, height: 900 }, fov: 36.87, raise: 0.15, bearing: 0 };

test("a storm is found where it was pointed at: its top, its strongest echo, and no further than its echo reaches", () => {
  const anatomy = taken()!;
  assert.equal(anatomy.peakDbz, 62);
  near(anatomy.top.altitude, 11_000, 500);
  // The body is the strong echo, not the weak echo round it.
  assert.ok(anatomy.radiusM < 7000, `${anatomy.radiusM}`);
  assert.ok(distanceM(LON, LAT, anatomy.centre.lon, anatomy.centre.lat) < 4000);
  assert.equal(untourable(anatomy), null);
});

test("where the map holds no volume there is no storm, and none in echo too weak to be one", () => {
  assert.equal(dissect(() => null, flat, { lon: LON, lat: LAT }), null);
  assert.equal(taken({ rain: 30, core: null }), null);
  assert.equal(untourable(null), "none");
});

test("the hail core is the strong echo aloft, in the middle of it, and not the rain under it", () => {
  const { hail } = taken()!;
  assert.ok(hail);
  assert.equal(hail.strong, true);
  assert.equal(hail.flagged, false);
  assert.equal(hail.dbz, 62);
  const [east, north] = off(hail.at.lon, hail.at.lat);
  near(east, 4000, 800);
  near(north, 0, 800);
  near(hail.at.altitude, 6000, 800);
  assert.ok(hail.baseM >= HAIL_ALOFT_M && hail.topM <= 8000);
  // Heavy rain low down is no hail core, however strong.
  assert.equal(taken({ rain: HAIL_DBZ + 4, rainTop: 2800, core: null })!.hail, null);
});

test("the network's hail flag is carried beside the core, and alone stands for one only with strong echo aloft", () => {
  const cell = { lon: LON, lat: LAT, hail: true, heading: 70 };
  assert.equal(taken({}, [cell])!.hail!.flagged, true);
  const flaggedOnly = taken({ core: 50, rainTop: 2800 }, [cell])!.hail;
  assert.ok(flaggedOnly);
  assert.equal(flaggedOnly.strong, false);
  assert.equal(flaggedOnly.dbz, 50);
  // The same echo with no flag is no core, and a flag far off is another storm's.
  assert.equal(taken({ core: 50 })!.hail, null);
  assert.equal(taken({ core: 50 }, [{ ...cell, lon: LON + 1 }])!.hail, null);
  assert.equal(taken({ core: 40, rainTop: 2800 }, [cell])!.hail, null);
});

test("the downburst is under the heavy rain, as fast as the outflow model has it, and absent under light rain", () => {
  const { downburst } = taken()!;
  assert.ok(downburst);
  assert.ok(Math.hypot(...off(downburst.at.lon, downburst.at.lat)) < 2500);
  assert.ok(downburst.speed >= DOWNBURST_MS && downburst.speed < 15, `${downburst.speed}`);
  assert.ok(downburst.columns.length > 3);
  assert.ok(downburst.columns.every((column, i, all) => i === 0 || column.speed <= all[i - 1].speed));
  assert.ok(Math.hypot(...off(downburst.centre.lon, downburst.centre.lat)) < 800);
  const light = taken({ rain: 38 })!;
  assert.equal(light.downburst, null);
  assert.equal(light.front, null);
});

test("the gust front rings the rain as far beyond it as the model puts it, and leads where the storm is going", () => {
  const { front, downburst } = taken({}, [{ lon: LON, lat: LAT, hail: false, heading: 70 }])!;
  assert.ok(front && downburst);
  assert.ok(front.speed >= 5 && front.speed <= 17.01, `${front.speed}`);
  for (const point of front.ring) {
    const out = Math.hypot(...off(point.lon, point.lat));
    assert.ok(out > 2500 && out < 2500 + FRONT_M + 1500, `${out}`);
  }
  near(wrap180(bearingDeg(downburst.centre.lon, downburst.centre.lat, front.lead.lon, front.lead.lat) - 70), 0, 11);
});

test("the updraft is drawn under the overhang, its inflow from the side away from the rain; with no overhang, under the top", () => {
  const { updraft } = taken()!;
  assert.ok(updraft);
  assert.equal(updraft.by, "overhang");
  // Under the part of the core that hangs out past the rain shaft.
  const [east] = off(updraft.lon, updraft.lat);
  assert.ok(east > 2500 && east < 6000, `${east}`);
  near(wrap180(updraft.inflowDeg - 90), 0, 30);
  assert.ok(updraft.topM > updraft.baseM + 5000);
  // A core standing on its own rain has no overhang to find.
  const upright = taken({ coreEast: 0 })!.updraft;
  assert.ok(upright);
  assert.equal(upright.by, "top");
  // A shower a few kilometres tall has no tower to draw one in.
  assert.equal(taken({ top: 3000, rainTop: 2500, core: null })!.updraft, null);
});

test("a storm with neither a hail core nor a downburst has no tour, and says it is too weak", () => {
  const weak = taken({ rain: 40, core: 46 })!;
  assert.equal(weak.hail, null);
  assert.equal(weak.downburst, null);
  assert.equal(untourable(weak), "weak");
});

test("the tour visits the storm, each part it has, and the storm again, and leaves out what it has not", () => {
  const ids = (anatomy: Anatomy) => itineraryOf(anatomy, ROOM).map((stop) => stop.id);
  assert.deepEqual(ids(taken()!), ["storm", "hail", "updraft", "downburst", "front", "whole"]);
  assert.deepEqual(ids(taken({ rain: 38 })!), ["storm", "hail", "updraft", "whole"]);
  assert.deepEqual(ids(taken({ core: null })!), ["storm", "updraft", "downburst", "front", "whole"]);
});

test("every stop says how its subject is known, and the updraft is never anything but an illustration", () => {
  const stops = itineraryOf(taken()!, ROOM);
  const manner = Object.fromEntries(stops.map((stop) => [stop.id, stop.manner]));
  assert.deepEqual(manner, { storm: null, hail: "measured", updraft: "illustrated", downburst: "estimated", front: "estimated", whole: null });
  for (const stop of stops) {
    for (const label of stop.labels) {
      assert.equal(label.manner, { top: "measured", hail: "measured", updraft: "illustrated", downburst: "estimated", front: "estimated" }[label.id]);
    }
    for (const sketch of stop.sketches) assert.notEqual(sketch.manner, "measured");
  }
  assert.ok(stops.find((stop) => stop.id === "updraft")!.sketches.every((sketch) => sketch.manner === "illustrated"));
  assert.ok(stops.find((stop) => stop.id === "downburst")!.sketches.every((sketch) => sketch.manner === "estimated"));
  // Back out, everything is named at once.
  assert.deepEqual(stops.at(-1)!.labels.map((label) => label.id), ["hail", "updraft", "downburst", "front"]);
});

test("the stops inside the storm cut it along the line from the updraft to the core, through their subject, the camera square to the cut", () => {
  const anatomy = taken()!;
  const stops = itineraryOf(anatomy, ROOM);
  const axis = axisOf(anatomy);
  near(Math.abs(wrap180(axis - 90)) % 180, 0, 25);
  for (const id of ["hail", "updraft", "downburst"] as const) {
    const stop = stops.find((other) => other.id === id)!;
    assert.ok(stop.cut);
    // The side taken away is the camera's, and the cut's face runs along the axis.
    near(Math.abs(wrap180(stop.cut.facingDeg - axis)), 90, 1e-6);
    assert.ok(Math.abs(wrap180(stop.view.bearing + 180 - stop.cut.facingDeg)) <= 10);
    assert.ok(distanceM(stop.cut.lon, stop.cut.lat, stop.view.lon, stop.view.lat) < 1);
  }
  assert.equal(stops[0].cut, null);
  assert.equal(stops.at(-1)!.cut, null);
  // And from the side nearer where the reader was looking.
  const from = (bearing: number) => itineraryOf(anatomy, { ...ROOM, bearing }).find((stop) => stop.id === "hail")!.view.bearing;
  assert.ok(Math.abs(wrap180(from(0) - 0)) <= 90);
  assert.ok(Math.abs(wrap180(from(180) - 180)) <= 90);
});

test("a narrow screen stands the camera further back", () => {
  const wide = itineraryOf(taken()!, ROOM)[0].view.distanceM;
  const narrow = itineraryOf(taken()!, { ...ROOM, viewport: { width: 390, height: 844 }, raise: 0.3 })[0].view.distanceM;
  assert.ok(narrow > wide * 1.15);
  assert.ok(distanceFor(10_000, 0, ROOM.viewport, ROOM.fov) < distanceFor(10_000, 0, ROOM.viewport, ROOM.fov, 0.4));
});

/* ---- The camera ---- */

const VIEW: TourView = { lon: LON, lat: LAT, altitude: 6000, bearing: 30, pitch: 70, distanceM: 30_000, raise: 0 };
const SCREEN = { width: 1200, height: 800 };
const FOV = 36.87;

/**
 * The matrix a camera of the map's draws by, made the long way round: the
 * eye found from the camera's own centre, zoom and tilt, and a perspective
 * set on it. What `cameraOf` is checked against.
 */
function matrixOf(camera: ReturnType<typeof cameraOf>): Float64Array {
  const rad = Math.PI / 180;
  const earth = 40075016.686;
  const metre = 1 / (earth * Math.cos(camera.lat * rad));
  const reach = (SCREEN.height / 2 / Math.tan((camera.fov * rad) / 2)) * (earth * Math.cos(camera.lat * rad)) / (512 * 2 ** camera.zoom);
  const [cx, cy] = mercatorOf(camera.lon, camera.lat);
  const [b, p] = [camera.bearing * rad, camera.pitch * rad];
  // Mercator's y runs south. The eye is back from the centre along the bearing, and up.
  const eye = [cx - Math.sin(b) * Math.sin(p) * reach * metre, cy + Math.cos(b) * Math.sin(p) * reach * metre, Math.cos(p) * reach * metre];
  const forward = [Math.sin(b) * Math.sin(p), -Math.cos(b) * Math.sin(p), -Math.cos(p)];
  const right = [Math.cos(b), Math.sin(b), 0];
  // East, south and up are a left-handed three, so up is forward across right.
  const up = [forward[1] * right[2] - forward[2] * right[1], forward[2] * right[0] - forward[0] * right[2], forward[0] * right[1] - forward[1] * right[0]];
  const f = 1 / Math.tan((camera.fov * rad) / 2);
  const aspect = SCREEN.width / SCREEN.height;
  const rows = [right, up, forward].map((axis) => [...axis, -(axis[0] * eye[0] + axis[1] * eye[1] + axis[2] * eye[2])]);
  // Clip x, y and w from the eye's own right, up and forward; z is not read.
  const clip = [rows[0].map((v) => (v * f) / aspect), rows[1].map((v) => v * f), [0, 0, 0, 0], rows[2]];
  const m = new Float64Array(16);
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) m[col * 4 + row] = clip[row][col];
  return m;
}

const shown = (view: TourView, place = view) => {
  const camera = cameraOf(view, SCREEN, FOV);
  return screenOf({ matrix: matrixOf(camera), ...SCREEN }, place);
};

test("the camera looks at its subject: a place kilometres up is in the middle of the screen, or raised by as much as asked", () => {
  const middle = shown(VIEW)!;
  near(middle.x, SCREEN.width / 2, 1);
  near(middle.y, SCREEN.height / 2, 1);
  const raised = shown({ ...VIEW, raise: 0.3 })!;
  near(raised.x, SCREEN.width / 2, 1);
  near(raised.y, SCREEN.height / 2 - 0.3 * (SCREEN.height / 2), 2);
  // The ground it looks at is behind the subject, by its height as drawn and the tilt.
  const camera = cameraOf(VIEW, SCREEN, FOV);
  // (On the map's flat sheet, where a bearing is a straight line: within a few parts in a thousand of the true distance.)
  near(distanceM(VIEW.lon, VIEW.lat, camera.lon, camera.lat), 6000 * VERTICAL_SCALE * Math.tan((70 * Math.PI) / 180), 150);
  near(wrap180(bearingDeg(VIEW.lon, VIEW.lat, camera.lon, camera.lat) - 30), 0, 0.1);
});

test("from further off the subject is smaller, and a place beside it is beside it on the screen", () => {
  const [east] = [destination(VIEW.lon, VIEW.lat, 120, 3000)];
  const beside = (distanceM: number) => shown({ ...VIEW, distanceM }, { lon: east[0], lat: east[1], altitude: 6000 })!.x - SCREEN.width / 2;
  // Looking along 30 degrees, a place towards 120 is to the right.
  assert.ok(beside(30_000) > 0);
  near(beside(30_000) / beside(60_000), 2, 0.05);
  assert.equal(screenOf({ matrix: matrixOf(cameraOf(VIEW, SCREEN, FOV)), ...SCREEN }, { lon: LON - 5, lat: LAT - 8, altitude: 0 }), null);
});

test("a camera of the map's is a view of the ground, and comes back as itself", () => {
  const camera = { lon: 6.1, lat: 43.4, zoom: 9.3, pitch: 62, bearing: 215, fov: FOV };
  const back = cameraOf(viewOf(camera, SCREEN), SCREEN, FOV);
  near(back.lon, camera.lon, 1e-6);
  near(back.lat, camera.lat, 1e-6);
  near(back.zoom, camera.zoom, 1e-6);
  near(back.pitch, camera.pitch, 1e-9);
  near(back.bearing, camera.bearing, 1e-9);
});

test("the camera is taken from steeper where the ground under it is in the way", () => {
  const low: TourView = { ...VIEW, altitude: 800, pitch: 84, distanceM: 12_000 };
  const overPlain = cameraOf(low, SCREEN, FOV, () => 0);
  // A ridge 2.5 km high under where the eye would stand, and nowhere else.
  const eye = destination(low.lon, low.lat, low.bearing + 180, 12_000);
  const ridge = (lon: number, lat: number) => (distanceM(lon, lat, eye[0], eye[1]) < 4000 ? 2500 : 0);
  const overRidge = cameraOf(low, SCREEN, FOV, ridge);
  assert.ok(overRidge.pitch < overPlain.pitch - 3, `${overRidge.pitch} against ${overPlain.pitch}`);
});

test("a view turns the short way round to the next", () => {
  const half = mixView({ ...VIEW, bearing: 350 }, { ...VIEW, bearing: 20, distanceM: 120_000 }, 0.5);
  near(wrap180(half.bearing - 5), 0, 1e-9);
  near(half.distanceM, 60_000, 1e-6);
});

/* ---- Playing it ---- */

const STOPS = itineraryOf(taken()!, ROOM);
const DWELL = STOPS.map(() => 8);
const FROM: TourView = { lon: LON + 0.3, lat: LAT - 0.2, altitude: 0, bearing: 0, pitch: 55, distanceM: 90_000, raise: 0 };
/** A player run on for so many seconds, a frame at a time. */
const run = (player: TourPlayer, seconds: number) => {
  for (let t = 0; t < seconds - 1e-9; t += 1 / 30) player.tick(1 / 30);
};

test("a tour flies to its first stop from where the camera was, dwells, and goes on by itself to the end", () => {
  const player = new TourPlayer(STOPS, DWELL, FROM);
  assert.deepEqual(player.frame().view, FROM);
  assert.equal(player.frame().arrived, 0);
  run(player, FLY_SECONDS + 0.1);
  assert.equal(player.phase, "dwell");
  assert.equal(player.stop, 0);
  near(player.frame().view.distanceM, STOPS[0].view.distanceM, 1e-6);
  run(player, 8);
  assert.equal(player.stop, 1);
  assert.equal(player.phase, "fly");
  run(player, (FLY_SECONDS + 8) * STOPS.length);
  assert.equal(player.stop, STOPS.length - 1);
  assert.equal(player.ended, true);
  assert.equal(player.playing, false);
  // Played again, it starts over.
  player.play(player.frame().view);
  assert.equal(player.stop, 0);
  assert.equal(player.ended, false);
});

test("paused, a tour finishes the flight it is on and stays; next and previous step it", () => {
  const player = new TourPlayer(STOPS, DWELL, FROM);
  player.pause();
  run(player, 60);
  assert.equal(player.stop, 0);
  assert.equal(player.phase, "dwell");
  assert.equal(player.moving, false);
  player.next(player.frame().view);
  assert.equal(player.stop, 1);
  assert.equal(player.moving, true);
  run(player, 60);
  assert.equal(player.stop, 1);
  player.previous(player.frame().view);
  run(player, 60);
  assert.equal(player.stop, 0);
  player.previous(player.frame().view);
  assert.equal(player.stop, 0);
  for (let i = 0; i < 10; i++) player.next(player.frame().view);
  assert.equal(player.stop, STOPS.length - 1);
});

test("a cut slides in from the camera's side as the tour arrives, moves on as one plane, gives way to a level one, and goes again", () => {
  const player = new TourPlayer(STOPS, DWELL, FROM);
  player.pause();
  run(player, FLY_SECONDS + 1);
  assert.equal(player.frame().cut, null);
  const hail = STOPS[1].cut!;
  player.next(player.frame().view);
  run(player, FLY_SECONDS / 2);
  const coming = player.frame().cut!;
  // Still short of its place, on the side it faces: less of the storm is taken away.
  near(wrap180(bearingDeg(hail.lon, hail.lat, coming.lon, coming.lat) - hail.facingDeg), 0, 1);
  run(player, FLY_SECONDS);
  assert.deepEqual(player.frame().cut, hail);
  player.next(player.frame().view);
  run(player, FLY_SECONDS / 2);
  const between = player.frame().cut!;
  const [first, second] = [STOPS[1].cut!, STOPS[2].cut!];
  near(between.lon, (first.lon + second.lon) / 2, 1e-9);
  run(player, FLY_SECONDS);
  // On to the gust front, cut level instead: the wall goes out, then the level cut comes down from above the storm.
  const level = STOPS[4].cut!;
  assert.ok(level.levelM !== undefined);
  player.go(4, player.frame().view);
  run(player, FLY_SECONDS * 0.25);
  assert.equal(player.frame().cut!.levelM, undefined);
  run(player, FLY_SECONDS * 0.5);
  assert.ok(player.frame().cut!.levelM! > level.levelM!);
  run(player, FLY_SECONDS);
  assert.deepEqual(player.frame().cut, level);
  // And on to the whole storm, which has none.
  player.next(player.frame().view);
  run(player, FLY_SECONDS / 2);
  assert.ok(player.frame().cut!.levelM! > level.levelM!);
  run(player, FLY_SECONDS);
  assert.equal(player.frame().cut, null);
});

test("the camera drifts round a stop while the tour plays there, and holds still while it is paused", () => {
  const player = new TourPlayer(STOPS, DWELL, FROM);
  run(player, FLY_SECONDS + 4);
  const drifted = wrap180(player.frame().view.bearing - STOPS[0].view.bearing);
  near(drifted, DRIFT_DEG / 2, 1);
  player.pause();
  run(player, 5);
  near(wrap180(player.frame().view.bearing - STOPS[0].view.bearing), drifted, 1e-9);
  // Played on after the reader turned the map: back onto the stop first, the dwell not begun again.
  player.play(FROM, true);
  assert.equal(player.phase, "fly");
  run(player, FLY_SECONDS + 0.1);
  near(wrap180(player.frame().view.bearing - STOPS[0].view.bearing), drifted, 1);
});

test("with less motion asked for, a tour neither starts itself, flies nor drifts: each stop is cut to", () => {
  const player = new TourPlayer(STOPS, DWELL, FROM, true);
  assert.equal(player.playing, false);
  assert.equal(player.phase, "dwell");
  assert.deepEqual(player.frame().view, STOPS[0].view);
  assert.equal(player.frame().arrived, 1);
  player.next(FROM);
  assert.equal(player.phase, "dwell");
  assert.deepEqual(player.frame().view, STOPS[1].view);
  assert.deepEqual(player.frame().cut, STOPS[1].cut);
  player.play(FROM);
  run(player, 8.1);
  assert.equal(player.stop, 2);
  assert.deepEqual(player.frame().view, STOPS[2].view);
  assert.equal(player.moving, false);
});

/* ---- The labels ---- */

const ROOM_PX = { left: 8, top: 60, right: 800, bottom: 500 };
const overlap = (a: { left: number; top: number }, b: { left: number; top: number }, size: { width: number; height: number }) => (
  a.left < b.left + size.width && b.left < a.left + size.width && a.top < b.top + size.height && b.top < a.top + size.height
);

test("a label stands up and to the right of its point, or to its left where the right has no room", () => {
  const size = { width: 150, height: 40 };
  const [open, tight] = placeLabels([{ x: 300, y: 300, ...size }, { x: 760, y: 150, ...size }], ROOM_PX);
  assert.ok(open.left > 300 && open.top + size.height / 2 < 300);
  assert.ok(tight.left + size.width < 760);
});

test("labels whose points are close do not cover each other, and none leaves the room", () => {
  const size = { width: 160, height: 42 };
  const points = [[400, 300], [410, 310], [395, 322], [405, 296], [790, 495], [2, 2]];
  const placed = placeLabels(points.map(([x, y]) => ({ x, y, ...size })), ROOM_PX);
  for (let i = 0; i < placed.length; i++) {
    assert.ok(placed[i].left >= ROOM_PX.left && placed[i].left + size.width <= ROOM_PX.right, `label ${i} across`);
    assert.ok(placed[i].top >= ROOM_PX.top && placed[i].top + size.height <= ROOM_PX.bottom, `label ${i} down`);
    for (let j = i + 1; j < 4; j++) if (i < 4) assert.ok(!overlap(placed[i], placed[j], size), `labels ${i} and ${j} overlap`);
  }
});
