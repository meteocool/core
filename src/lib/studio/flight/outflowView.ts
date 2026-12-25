/**
 * A storm's downburst and its gust front, drawn: the air outflow.ts has the
 * aircraft fly in, made visible. Air is not seen, so today a downburst is
 * only felt, as sink and as windshear; switched on (Z), this shows where
 * that air is and which way it goes:
 *
 * - streaks falling under the heavy rain, from where the columns end down to
 *   the ground, turning outwards as they land: the downburst;
 * - streaks running out along the ground from under it, and rings on the
 *   ground spreading with them at the outflow's own speed: the outflow;
 * - where it ends, `FRONT_M` beyond the rain, a line on the ground, a wall
 *   as deep as the outflow standing on it, and streaks rising over it, each
 *   as strong as the air there goes up: the gust front.
 *
 * Nothing here is a second model. The ground is laid out in places half a
 * column apart, each with what `outflowOver` gives there. A streak is a
 * place between four of them and the air between theirs, at the height
 * `outflowShare` and `downShare` give it; a ring is a line of equal distance
 * from the columns, which is what the front is measured by. The columns are
 * read by `readOutflow` on the same grid from the same corner as the ones
 * flown in, only further out (`VIEW_COLUMNS_OUT`); and what a column adds
 * reaches no further than the ones flown in are read, so where the aircraft
 * is, the air drawn is the air it is in. Towards the edge of what was read,
 * where rain beyond it could be nearer than any that was, nothing is drawn
 * (`known`): a front there would be the reading's and not the storm's.
 *
 * Pure: the ground is read through the function it is given, and what is
 * made is plain numbers for layers/weatherPass.ts to draw. The ground costs
 * the most to ask, so it is asked only where the columns stand, which the
 * reading has asked already, and taken between them elsewhere.
 */
import { EARTH_RADIUS_M } from "./geo";
import {
  COLUMN_SPACING_M, downShare, FRONT_BAND_M, FRONT_M, OUTFLOW_DEPTH_M, OUTFLOW_TOP_M, outflowGrid, outflowOver, outflowShare, readOutflow,
} from "./outflow";
import type { OutflowField, OutflowOver } from "./outflow";
import type { Vec3 } from "./view";

/** How many columns out from the middle the look reads each way: 9 km, a whole storm's core and its front round an aircraft near it. */
export const VIEW_COLUMNS_OUT = 12;
/** How far apart the places on the ground are that the rings are drawn between, metres: half a column. */
export const GROUND_STEP_M = COLUMN_SPACING_M / 2;
/** The floats of a streak: metres east and north of the field's corner, metres over the sea; its air, m/s east, north and up; and its own number, 0 to 1. */
export const STREAK_FLOATS = 7;
/**
 * The floats of a place on the ground: where, as a streak's; how far off the
 * nearest column is, how fast the outflow runs, and how fast the air rises;
 * 0, or for a place on the front's wall 1 at its foot to 2 at its top; and
 * where the columns nearest the four corners of its square stand, east and
 * north each, so that how far the nearest is can be told between the places
 * too, where it is no straight line: the rings come out round; and how far
 * it is known, 0 to 1 (`known`).
 */
export const GROUND_FLOATS = 16;
/** A place is drawn in full where its nearest column is this much nearer than the nearest place not read, metres, and less down to none where it is no nearer. */
export const KNOWN_OVER_M = 500;

/**
 * How far the outflow over a place is known, 0 to 1: the columns are read
 * only so far out, and where rain that was not read could stand nearer a
 * place than any that was, its rings and its front are not the storm's but
 * the reading's edge. `x` and `y` are metres from the field's corner,
 * `nearest` how far its nearest column is, `out` how far the columns were
 * read. Round the aircraft, as far as the columns it flies in are read, all
 * is known.
 */
export function known(x: number, y: number, nearest: number, out = VIEW_COLUMNS_OUT): number {
  const edge = (out + 0.5) * COLUMN_SPACING_M - Math.max(Math.abs(x), Math.abs(y));
  return Math.min(Math.max((edge - nearest) / KNOWN_OVER_M, 0), 1);
}

/** No more streaks than this, however large the storm: thinned evenly past it. */
export const STREAKS_MOST = 6000;
/** A streak is its air's way over this many seconds, and is carried along it for this many before it begins again. */
export const STREAK_S = 30;
export const STREAK_LIFE_S = 60;
/** How far apart the rings on the ground are, metres. */
export const RING_M = 600;
/**
 * No place under rain that fills the grid is further than this from a
 * column, metres: the rings are counted from this far out, the rain's edge,
 * and under the rain there are none.
 */
export const CORE_EDGE_M = COLUMN_SPACING_M * Math.SQRT1_2;
/** The columns are read again this often, seconds, where the aircraft has not moved on to another corner sooner: a new scan changes them. */
export const VIEW_READ_S = 10;
/** And this many rows of them a frame, so that no one frame waits for them all. */
export const VIEW_ROWS_A_LOOK = 3;
/** How long it takes to come up and to go, seconds. */
const SHOWN_S = 0.5;

/** Air slower than this is not drawn, m/s; and what a place has to have of each to be given streaks of it. */
const SLOWEST = 0.7;
const FALLING_FROM = 0.7;
const RISING_FROM = 0.7;
const SPREADING_FROM = 1.5;
/** Streaks to a square of the ground's grid: falling and rising ones over the height the columns are read, spreading ones low down. */
const FALLING = 7;
const RISING = 4;
const SPREADING = 3;
/** Falling and rising streaks begin this far over the ground, metres: under it the air has turned. And how deep the spreading ones are sown. */
const TURNED_M = 250;
const SPREAD_SOWN_M = [20, 500] as const;

/** A storm's outflow as it is drawn: made once for a set of columns, and drawn every frame from then on. */
export interface OutflowDrawn {
  /** The field's own corner: what the places are measured from. */
  lon: number;
  lat: number;
  /** The streaks, `STREAK_FLOATS` each. */
  streaks: Float32Array;
  /** The ground the rings are drawn on, and after it the front's wall, in triangles: three places each, `GROUND_FLOATS` a place. */
  ground: Float32Array;
  /** The fastest the air comes down and the fastest it runs out, m/s. */
  down: number;
  out: number;
}

/** A number from 0 up to 1 made of four whole ones: the same for the same four, anywhere. */
function chance(a: number, b: number, c: number, d: number): number {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca6b) ^ Math.imul(c | 0, 0xc2b2ae35) ^ Math.imul(d | 0, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** The place `x` metres east and `y` north of a field's corner. */
export function outflowPlace(field: { lon: number; lat: number }, x: number, y: number): [number, number] {
  const perDegree = (EARTH_RADIUS_M * Math.PI) / 180;
  const lat = field.lat + y / perDegree;
  return [field.lon + x / (perDegree * Math.cos((((field.lat + lat) / 2) * Math.PI) / 180)), lat];
}

/** Where the column of rain nearest a place stands, metres east and north of the field's corner: the one `outflowOver` says how far off is. */
export function nearestColumn(field: OutflowField, x: number, y: number): [number, number] {
  const { columns } = field;
  let best = Infinity;
  let at = 0;
  for (let i = 0; i < columns.length; i += 3) {
    const dx = x - columns[i];
    const dy = y - columns[i + 1];
    const apart = dx * dx + dy * dy;
    if (apart < best) {
      best = apart;
      at = i;
    }
  }
  return [columns[at], columns[at + 1]];
}

/**
 * What to draw of a field's outflow. The ground is laid out in squares of
 * `GROUND_STEP_M` as far as the front reaches, each corner with the outflow
 * over it; and each square is sown with streaks by what its air does, each
 * with the air between its square's corners at its own height. A
 * streak's place is made from its square's own number on the ground, so the
 * same square has the same streaks when the columns are read again from a
 * little further on. `ground` is how high the ground is at a place, metres:
 * asked where columns stand, every other place of the grid, and what lies
 * between is taken as between them. `out` is how far the columns were read.
 */
export function drawOutflow(field: OutflowField, ground: (lon: number, lat: number) => number | null, out = VIEW_COLUMNS_OUT): OutflowDrawn {
  const reach = FRONT_M + FRONT_BAND_M / 2;
  const step = GROUND_STEP_M;
  const n = Math.ceil((out * COLUMN_SPACING_M + reach) / step) + 1;
  const side = 2 * n + 1;
  // The columns' own box: nothing is worked out for places further from it than the front reaches.
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < field.columns.length; i += 3) {
    box[0] = Math.min(box[0], field.columns[i]);
    box[1] = Math.min(box[1], field.columns[i + 1]);
    box[2] = Math.max(box[2], field.columns[i]);
    box[3] = Math.max(box[3], field.columns[i + 1]);
  }
  const margin = reach + 2 * step;
  const overs: Array<OutflowOver | null> = new Array(side * side).fill(null);
  const floors = new Float32Array(side * side);
  // The column nearest each place, east and north; and how far the place is known.
  const stands = new Float32Array(side * side * 2);
  const knowns = new Float32Array(side * side);
  const grid = outflowGrid(field.lon, field.lat);
  // The ground where a column stands, `column` and `row` out from the corner: asked once, where the reading asked it.
  const stood = new Map<number, number>();
  const standing = (column: number, row: number): number => {
    const key = (row + n) * side + column + n;
    let floor = stood.get(key);
    if (floor === undefined) {
      // Over the sea the terrain may be drawn below it; the water is the floor, as it is for the columns.
      floor = Math.max(ground(grid.lon + column * grid.lonStep, grid.lat + row * grid.latStep) ?? 0, 0);
      stood.set(key, floor);
    }
    return floor;
  };
  // And at any place of the grid: a column's own, or half-way between the two or four round it.
  const floorAt = (i: number, j: number): number => {
    const [west, east, south, north] = [Math.floor(i / 2), Math.ceil(i / 2), Math.floor(j / 2), Math.ceil(j / 2)];
    return (standing(west, south) + standing(east, south) + standing(west, north) + standing(east, north)) / 4;
  };
  let [down, fastest] = [0, 0];
  for (let j = -n; j <= n; j++) {
    for (let i = -n; i <= n; i++) {
      const [x, y] = [i * step, j * step];
      if (x < box[0] - margin || x > box[2] + margin || y < box[1] - margin || y > box[3] + margin) continue;
      const over = outflowOver(field, x, y);
      if (over.nearest > margin) continue;
      const at = (j + n) * side + (i + n);
      overs[at] = over;
      floors[at] = floorAt(i, j);
      stands.set(nearestColumn(field, x, y), at * 2);
      knowns[at] = known(x, y, over.nearest, out);
      down = Math.max(down, -over.up);
      fastest = Math.max(fastest, Math.hypot(over.east, over.north));
    }
  }

  // The squares' own numbers on the ground: two to a column each way.
  const [col0, row0] = [Math.round(field.lon / grid.lonStep) * 2, Math.round(field.lat / grid.latStep) * 2];
  const top = OUTFLOW_TOP_M[1];
  // The squares that are drawn, and how many streaks of each sort each is sown with: falling, rising, spreading.
  const squares: number[] = [];
  let sown = 0;
  for (let j = -n; j < n; j++) {
    for (let i = -n; i < n; i++) {
      const at = (j + n) * side + (i + n);
      const [a, b, c, d] = [overs[at], overs[at + 1], overs[at + side], overs[at + side + 1]];
      if (!a || !b || !c || !d || Math.min(a.nearest, b.nearest, c.nearest, d.nearest) > reach) continue;
      // Nothing where none of it is known; and no air going up over a front that may be only the reading's edge.
      const sure = [knowns[at], knowns[at + 1], knowns[at + side], knowns[at + side + 1]];
      if (Math.max(...sure) <= 0) continue;
      const up = (a.up + b.up + c.up + d.up) / 4;
      const speed = (Math.hypot(a.east, a.north) + Math.hypot(b.east, b.north) + Math.hypot(c.east, c.north) + Math.hypot(d.east, d.north)) / 4;
      const counts = [up < -FALLING_FROM ? FALLING : 0, up > RISING_FROM && Math.min(...sure) > 0 ? RISING : 0, speed > SPREADING_FROM ? SPREADING : 0];
      squares.push(i, j, ...counts);
      sown += counts[0] + counts[1] + counts[2];
    }
  }
  // Too many for one storm: every second, or third, of them, evenly.
  const every = Math.max(1, Math.ceil(sown / STREAKS_MOST));
  const mesh = new Float32Array((squares.length / 5) * 6 * GROUND_FLOATS);
  // The front's wall: a piece wherever a triangle of the ground has the front's own distance crossing it.
  const wall: number[] = [];
  const streaks = new Float32Array(Math.ceil(sown / every) * STREAK_FLOATS);
  let [meshAt, streakAt, candidate] = [0, 0, 0];
  for (let s = 0; s < squares.length; s += 5) {
    const [i, j] = [squares[s], squares[s + 1]];
    const at = (j + n) * side + (i + n);
    const corners = [at, at + 1, at + side, at + side + 1];
    const [a, b, c, d] = corners.map((corner) => overs[corner]!);
    const [x, y] = [i * step, j * step];
    const near = corners.flatMap((corner) => [stands[corner * 2], stands[corner * 2 + 1]]);
    for (const triangle of [[0, 1, 3], [0, 3, 2]]) {
      const places = triangle.map((corner) => {
        const over = overs[corners[corner]]!;
        return [
          x + (corner & 1) * step, y + (corner >> 1) * step, floors[corners[corner]], over.nearest, Math.hypot(over.east, over.north), over.up, 0,
          ...near, knowns[corners[corner]],
        ];
      });
      for (const place of places) {
        mesh.set(place, meshAt);
        meshAt += GROUND_FLOATS;
      }
      // Where the front crosses two of its sides: the wall's foot from the one crossing to the other.
      const feet: number[][] = [];
      for (let k = 0; k < 3; k++) {
        const [from, to] = [places[k], places[(k + 1) % 3]];
        if ((from[3] < FRONT_M) === (to[3] < FRONT_M)) continue;
        const along = (FRONT_M - from[3]) / (to[3] - from[3]);
        feet.push(from.map((value, at) => value + (to[at] - value) * along));
      }
      if (feet.length !== 2) continue;
      // How fast the air rises there is asked of the columns: between the ground's places it is not a straight line.
      const rise = feet.map((foot) => outflowOver(field, foot[0], foot[1]).up);
      if (Math.max(feet[0][15], feet[1][15]) <= 0) continue;
      const [a0, b0] = feet.map((foot, at) => [foot[0], foot[1], foot[2], FRONT_M, foot[4], rise[at], 1, ...foot.slice(7)]);
      const [a1, b1] = feet.map((foot, at) => [foot[0], foot[1], foot[2] + OUTFLOW_DEPTH_M, FRONT_M, foot[4], rise[at], 2, ...foot.slice(7)]);
      wall.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
    }
    for (let sort = 0; sort < 3; sort++) {
      const count = squares[s + 2 + sort];
      for (let k = 0; k < count; k++) {
        if (candidate++ % every !== 0) continue;
        const number = sort * 16 + k;
        const [u, v, w] = [chance(col0 + i, row0 + j, number, 1), chance(col0 + i, row0 + j, number, 2), chance(col0 + i, row0 + j, number, 3)];
        // Falling and rising ones over the height the columns are read; spreading ones mostly low, where the outflow is fastest.
        const height = sort === 2 ? SPREAD_SOWN_M[0] + (SPREAD_SOWN_M[1] - SPREAD_SOWN_M[0]) * w * w : TURNED_M + ((k + w) / count) * (top - TURNED_M);
        // The air between the square's corners, by how near each is.
        const between = (pick: (over: OutflowOver) => number) => (pick(a) * (1 - u) + pick(b) * u) * (1 - v) + (pick(c) * (1 - u) + pick(d) * u) * v;
        const [share, rise] = [outflowShare(height), downShare(height)];
        const air = [between((over) => over.east) * share, between((over) => over.north) * share, between((over) => over.up) * rise];
        if (Math.hypot(air[0], air[1], air[2]) < SLOWEST) continue;
        const floor = (floors[corners[0]] * (1 - u) + floors[corners[1]] * u) * (1 - v) + (floors[corners[2]] * (1 - u) + floors[corners[3]] * u) * v;
        streaks.set([x + u * step, y + v * step, floor + height, air[0], air[1], air[2], chance(col0 + i, row0 + j, number, 4)], streakAt);
        streakAt += STREAK_FLOATS;
      }
    }
  }
  const laid = new Float32Array(mesh.length + wall.length);
  laid.set(mesh);
  laid.set(wall, mesh.length);
  return { lon: field.lon, lat: field.lat, streaks: streaks.slice(0, streakAt), ground: laid, down, out: fastest };
}

/** A reading of the columns under way: the corner it is read from, how many columns out from it, the row it has got to, and what it has found. */
export interface OutflowReading {
  lon: number;
  lat: number;
  out: number;
  row: number;
  columns: number[];
}

/** A reading begun for an aircraft at a place: from the corner the columns it flies in are read from. */
export function beginReading(lon: number, lat: number, out: number = VIEW_COLUMNS_OUT): OutflowReading {
  const corner = outflowGrid(lon, lat);
  return { lon: corner.lon, lat: corner.lat, out, row: -out, columns: [] };
}

/**
 * A reading taken `rows` rows further: the columns once it has them all,
 * null where there are none, and nothing yet (undefined) while rows are
 * left. Row by row it is the reading `readOutflow` makes in one go.
 */
export function readOn(
  reading: OutflowReading, echo: (lon: number, lat: number, altitude: number) => number | null, ground: (lon: number, lat: number) => number | null,
  rows = VIEW_ROWS_A_LOOK,
): OutflowField | null | undefined {
  const { out } = reading;
  const to = Math.min(reading.row + rows - 1, out);
  const found = readOutflow(echo, ground, reading.lon, reading.lat, out, [reading.row, to]);
  if (found) for (const value of found.columns) reading.columns.push(value);
  reading.row = to + 1;
  if (to < out) return undefined;
  return reading.columns.length ? { lon: reading.lon, lat: reading.lat, columns: Float64Array.from(reading.columns) } : null;
}

/** The columns a look was made from: where its grid's corner was, and when, seconds. */
export interface OutflowRead {
  lon: number;
  lat: number;
  at: number;
}

/** Whether the columns are to be read again for an aircraft at a place: never read, read from another corner, or `every` seconds ago. */
export function outflowStale(read: OutflowRead | null, lon: number, lat: number, time: number, every: number = VIEW_READ_S): boolean {
  if (!read) return true;
  const corner = outflowGrid(lon, lat);
  return corner.lon !== read.lon || corner.lat !== read.lat || Math.abs(time - read.at) >= every;
}

/** Whether two readings are the same columns: nothing to make again. */
export function sameOutflow(a: OutflowField | null, b: OutflowField | null): boolean {
  if (!a || !b) return a === b;
  return a.lon === b.lon && a.lat === b.lat && a.columns.length === b.columns.length && a.columns.every((value, i) => value === b.columns[i]);
}

/** How much of it is shown a moment on, 0 to 1: coming up or going over `SHOWN_S`, or at once in a frame that stands still. */
export function outflowShown(shown: number, on: boolean, dt: number): number {
  if (!(dt > 0)) return on ? 1 : 0;
  return Math.min(1, Math.max(0, shown + (on ? dt : -dt) / SHOWN_S));
}

/** How far the rings have run a moment on, metres within `RING_M`: at the outflow's fastest, `out` m/s. */
export function outflowRun(run: number, out: number, dt: number): number {
  return (((run + Math.max(out, 0) * Math.max(dt, 0)) % RING_M) + RING_M) % RING_M;
}

/** How far through its life each streak is carried, 0 to 1, at a time, seconds. */
export const outflowLife = (time: number): number => ((time / STREAK_LIFE_S) % 1 + 1) % 1;

/** The outflow as a frame draws it. */
export interface OutflowNow {
  drawn: OutflowDrawn;
  /** The aircraft: metres east and north of the field's corner, and over the sea. */
  craft: Vec3;
  /** North, east and down, as the aircraft's own frame has them: what the places are turned by. */
  level: [Vec3, Vec3, Vec3];
  /** How much of it is shown, 0 to 1. */
  shown: number;
  /** How far through their lives the streaks are, 0 to 1, and how far the rings have run, metres. */
  life: number;
  run: number;
  /** Whether nothing is to move. */
  still: boolean;
}

/** What is said of a downburst beside its key: how fast it comes down and runs out, m/s, whole. */
export const outflowSaid = (drawn: { down: number; out: number }): { down: number; out: number } => ({
  down: Math.round(drawn.down), out: Math.round(drawn.out),
});
