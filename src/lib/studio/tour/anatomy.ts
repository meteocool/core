/**
 * What a thunderstorm is made of, found in the radar's own picture of one:
 * its top, its hail core, the air it brings down and the gust front that
 * air spreads out to, and where its updraft is taken to stand. What the
 * storm tour (itinerary.ts) visits, stop by stop.
 *
 * Three kinds of answer come out of this, and the tour says which is which:
 * - Measured: the top and the hail core are the radar's echo itself, read
 *   from the volumes the map holds. A core is echo of 55 dBZ or more held
 *   three kilometres up or higher, which this strong and this high is
 *   often hail; the radar network's own hail flag is carried beside it
 *   where a tracked cell has one. The top is named in the tour's first
 *   caption, not on the map.
 * - Estimated: the downburst and the gust front are the outflow model's
 *   (flight/outflow.ts), which reads the same echo, column by column, and
 *   works out how fast the rain's weight brings the air down and how far it
 *   spreads. A model of real rain, not a measurement of wind.
 * - Illustrated: the updraft. A radar sees what falls, not the air that
 *   rises, so nothing here measures it. It is placed where a storm's
 *   structure says rising air is: where strong echo aloft hangs over much
 *   weaker echo below it, rain and hail held up before they fall (the
 *   overhang beside a storm's core); and in a storm with no overhang to
 *   find, under its highest top, which is as high as the rising air got.
 *   Plausible, and no more: the tour draws it in another manner and says so.
 *
 * A part the echo does not show is left out, not made up: null here, and no
 * stop there.
 *
 * Pure: the radar and the ground are read through the functions it is given.
 */
import { bearingDeg, destination, distanceM } from "../flight/geo";
import {
  COLUMN_SAMPLES, COLUMN_STEP_M, FRONT_M, columnDown, outflowAt, readOutflow,
} from "../flight/outflow";
import type { OutflowField } from "../flight/outflow";
import { TOUR_DBZ } from "../tourOffer";

/** The radar's reflectivity at a place and a height over the sea, dBZ: null where no volume reaches, -Infinity for air with no echo. */
export type Echo = (lon: number, lat: number, altitude: number) => number | null;
/** The ground's height at a place, metres; null where it is not known. */
export type Ground = (lon: number, lat: number) => number | null;

/** A point in the storm: degrees, and true metres above the sea. */
export interface Place {
  lon: number;
  lat: number;
  altitude: number;
}

/** A tracked cell near the storm, as far as the tour reads one. */
export interface TrackedCell {
  lon: number;
  lat: number;
  hail: boolean;
  /** Where it is going, degrees; null where nothing says. */
  heading: number | null;
}

/** How far round the place asked about the echo is read, and how finely, metres: the outflow model's own columns. */
export const REACH_M = 15_000;
export const GRID_M = 750;
/** How high it is read, and every how many metres. */
export const CEILING_M = 16_000;
export const LEVEL_M = 500;
/** The storm's body is the echo within this many dBZ of its strongest, and never weaker than the second, joined to it. */
const BODY_BELOW_PEAK = 25;
const BODY_DBZ = 35;
/** The strongest column is looked for this near the place asked about, metres: the storm that was pointed at, not a stronger neighbour. */
const SEED_M = 10_000;
/** How far from its strongest column a storm's tower is still its own, metres. */
const TOWER_M = 6000;
/** A strongest column further than this from the place asked about is looked round again from itself, so its storm is whole in the middle of what is read, metres. */
const RECENTRE_M = 3000;
/** The weakest echo that still counts as a storm's top, dBZ (flight/marks.ts has the same). */
const TOP_DBZ = 18;
/** Echo this strong, this high over the sea, is taken for hail: dBZ and metres. As many samples of it at least, so one noisy voxel is no core. */
export const HAIL_DBZ = 55;
export const HAIL_ALOFT_M = 3000;
const HAIL_SAMPLES = 4;
/** Where a tracked cell is flagged for hail, the strongest echo aloft stands for its core from this, dBZ. */
const FLAGGED_DBZ = 48;
/** A tracked cell this near the storm's middle is the storm's, metres. */
const CELL_M = 12_000;
/** Air coming down at least this fast under a column of rain is a downburst worth a stop, m/s. */
export const DOWNBURST_MS = 6;
/** An outflow at least this fast along the ground has a gust front worth one, m/s. */
export const GUST_MS = 5;
/** How high over the ground the outflow is read for its gusts: about where it is fastest, metres. */
const GUST_HEIGHT_M = 90;
/**
 * The overhang the updraft is placed by: echo at least this strong between
 * these heights, over echo no stronger than `belowDbz` in the lowest
 * `below` metres and weaker than it by `dbz` at least. Columns within
 * `within` dBZ of the deepest overhang are all of it.
 */
const OVERHANG = { aloftDbz: 40, from: 4000, to: 9000, below: 2000, belowDbz: 35, dbz: 10, within: 4 } as const;
/** A storm lower than this has no tower to draw rising air in, metres. */
const UPDRAFT_LEAST_TOP_M = 4000;

export interface HailCore {
  /** Its middle. */
  at: Place;
  /** Its strongest echo, dBZ. */
  dbz: number;
  /** From how high to how high it reaches, metres. */
  baseM: number;
  topM: number;
  /** Whether the echo alone says hail (`HAIL_DBZ` aloft); false where only the network's flag does. */
  strong: boolean;
  /** Whether a tracked cell here carries the radar network's hail flag. */
  flagged: boolean;
}

export interface Updraft {
  lon: number;
  lat: number;
  /** From where to where it is drawn, metres over the sea. */
  baseM: number;
  topM: number;
  /** What placed it: an overhang of echo, or only the storm's top. */
  by: "overhang" | "top";
  /** The compass direction its inflow is drawn coming from: the side away from the rain. */
  inflowDeg: number;
}

export interface Downburst {
  /** The column that comes down fastest, a little over its ground. */
  at: Place;
  ground: number;
  /** How fast its air is estimated to fall, m/s. */
  speed: number;
  /** The fastest columns, the fastest first: where each stands, its ground, and its speed. */
  columns: Array<{ lon: number; lat: number; ground: number; speed: number }>;
  /** The middle of everything that comes down, which the outflow spreads from. */
  centre: { lon: number; lat: number };
}

export interface GustFront {
  /** The front's line on the ground, round the rain, closed. */
  ring: Array<{ lon: number; lat: number; ground: number }>;
  /** The fastest the outflow behind it is estimated to run, m/s. */
  speed: number;
  /** The point of it the tour names: ahead of the storm where its motion is known. */
  lead: { lon: number; lat: number; ground: number };
  /** How far beyond the rain it is drawn, metres. */
  beyondM: number;
}

export interface Anatomy {
  /** The middle of the storm's body on the ground, and how far the body reaches from it, metres. */
  centre: { lon: number; lat: number };
  radiusM: number;
  ground: number;
  /** Its strongest echo, dBZ, and its highest echo. */
  peakDbz: number;
  top: Place;
  /** Where it is going, degrees; null where no tracked cell says. */
  heading: number | null;
  hail: HailCore | null;
  updraft: Updraft | null;
  downburst: Downburst | null;
  front: GustFront | null;
}

const PER_DEGREE = 111_195;

/**
 * Take the storm at a place apart. Null where the map holds no volume
 * there, or no echo strong enough to be a storm's.
 */
export function dissect(
  echo: Echo, ground: Ground, seed: { lon: number; lat: number }, cells: readonly TrackedCell[] = [], recentred = false,
): Anatomy | null {
  const out = Math.round(REACH_M / GRID_M);
  const side = 2 * out + 1;
  const levels = CEILING_M / LEVEL_M;
  const lonStep = GRID_M / (PER_DEGREE * Math.cos((seed.lat * Math.PI) / 180));
  const latStep = GRID_M / PER_DEGREE;
  const lonOf = (col: number) => seed.lon + (col - out) * lonStep;
  const latOf = (row: number) => seed.lat + (row - out) * latStep;
  const altitudeOf = (level: number) => (level + 0.5) * LEVEL_M;

  // Every column's echo by height, and its strongest.
  const field = new Float32Array(side * side * levels).fill(-Infinity);
  const strongest = new Float32Array(side * side).fill(-Infinity);
  let seen = false;
  for (let row = 0; row < side; row++) {
    for (let col = 0; col < side; col++) {
      const column = row * side + col;
      for (let level = 0; level < levels; level++) {
        const dbz = echo(lonOf(col), latOf(row), altitudeOf(level));
        if (dbz === null) continue;
        seen = true;
        field[column * levels + level] = dbz;
        if (dbz > strongest[column]) strongest[column] = dbz;
      }
    }
  }
  if (!seen) return null;

  // The storm pointed at: the strongest column near the place asked about.
  let peak = -1;
  const near = Math.round(SEED_M / GRID_M);
  for (let row = out - near; row <= out + near; row++) {
    for (let col = out - near; col <= out + near; col++) {
      if (Math.hypot(row - out, col - out) > near) continue;
      const column = row * side + col;
      if (peak < 0 || strongest[column] > strongest[peak]) peak = column;
    }
  }
  const peakDbz = strongest[peak];
  if (!(peakDbz >= BODY_DBZ)) return null;
  if (!recentred && Math.hypot(Math.floor(peak / side) - out, (peak % side) - out) * GRID_M > RECENTRE_M) {
    return dissect(echo, ground, { lon: lonOf(peak % side), lat: latOf(Math.floor(peak / side)) }, cells, true);
  }

  // Its body: the columns joined to that one by echo not much weaker.
  const floor = Math.max(BODY_DBZ, peakDbz - BODY_BELOW_PEAK);
  const body = new Uint8Array(side * side);
  const queue = [peak];
  body[peak] = 1;
  while (queue.length) {
    const column = queue.pop()!;
    const [row, col] = [Math.floor(column / side), column % side];
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const [r, c] = [row + dr, col + dc];
      if (r < 0 || c < 0 || r >= side || c >= side) continue;
      const next = r * side + c;
      if (body[next] || !(strongest[next] >= floor)) continue;
      body[next] = 1;
      queue.push(next);
    }
  }
  const columns: number[] = [];
  let [sumRow, sumCol, weight] = [0, 0, 0];
  for (let column = 0; column < side * side; column++) {
    if (!body[column]) continue;
    columns.push(column);
    const w = strongest[column] - floor + 1;
    sumRow += Math.floor(column / side) * w;
    sumCol += (column % side) * w;
    weight += w;
  }
  const centre = { lon: lonOf(sumCol / weight), lat: latOf(sumRow / weight) };
  const placeOf = (column: number) => ({ lon: lonOf(column % side), lat: latOf(Math.floor(column / side)) });
  const awayM = (column: number, from: { lon: number; lat: number }) => {
    const at = placeOf(column);
    return distanceM(from.lon, from.lat, at.lon, at.lat);
  };
  const radiusM = Math.max(GRID_M, ...columns.map((column) => awayM(column, centre)));
  const groundAt = (lon: number, lat: number) => Math.max(ground(lon, lat) ?? 0, 0);

  // The top: the highest echo over the body, and over each column of it.
  const topLevel = (column: number) => {
    for (let level = levels - 1; level >= 0; level--) if (field[column * levels + level] >= TOP_DBZ) return level;
    return -1;
  };
  const apart = (a: number, b: number) => Math.hypot(Math.floor(a / side) - Math.floor(b / side), (a % side) - (b % side)) * GRID_M;
  // Of the storm's own tower, not of a neighbour grown into its rain: the highest within reach of its strongest column.
  let topColumn = peak;
  for (const column of columns) {
    if (apart(column, peak) <= TOWER_M && topLevel(column) > topLevel(topColumn)) topColumn = column;
  }
  const top: Place = { ...placeOf(topColumn), altitude: (topLevel(topColumn) + 1) * LEVEL_M };

  const own = cells.filter((cell) => distanceM(cell.lon, cell.lat, centre.lon, centre.lat) <= Math.max(CELL_M, radiusM));
  const heading = own.find((cell) => cell.heading !== null)?.heading ?? null;
  const flagged = own.some((cell) => cell.hail);

  /** The outflow model's columns round the downburst, which its front is read from. */
  let outflow: OutflowField | null = null;
  const hail = hailCore();
  const downburst = downburstOf();
  const front = downburst ? frontOf(downburst) : null;
  return {
    centre, radiusM, ground: groundAt(centre.lon, centre.lat), peakDbz, top, heading, hail, updraft: updraftOf(), downburst, front,
  };

  /** The hail core: the strong echo aloft, its middle put on the sample of it nearest that. */
  function hailCore(): HailCore | null {
    const first = Math.ceil(HAIL_ALOFT_M / LEVEL_M - 0.5);
    const samples: Array<{ column: number; level: number; dbz: number }> = [];
    let best: { column: number; level: number; dbz: number } | null = null;
    for (const column of columns) {
      for (let level = first; level < levels; level++) {
        const dbz = field[column * levels + level];
        if (dbz >= HAIL_DBZ) samples.push({ column, level, dbz });
        if (!best || dbz > best.dbz) best = { column, level, dbz };
      }
    }
    const strong = samples.length >= HAIL_SAMPLES;
    if (!strong) {
      // Only the network's word for it: its strongest echo aloft stands for the core.
      if (!flagged || !best || best.dbz < FLAGGED_DBZ) return null;
      const altitude = altitudeOf(best.level);
      return { at: { ...placeOf(best.column), altitude }, dbz: best.dbz, baseM: altitude - LEVEL_M / 2, topM: altitude + LEVEL_M / 2, strong, flagged };
    }
    let [row, col, level, sum] = [0, 0, 0, 0];
    for (const sample of samples) {
      const w = sample.dbz - HAIL_DBZ + 1;
      row += Math.floor(sample.column / side) * w;
      col += (sample.column % side) * w;
      level += sample.level * w;
      sum += w;
    }
    const middle = samples.reduce((nearest, sample) => {
      const off = (s: typeof sample) => Math.hypot(Math.floor(s.column / side) - row / sum, (s.column % side) - col / sum, (s.level - level / sum) * (LEVEL_M / GRID_M));
      return off(sample) < off(nearest) ? sample : nearest;
    });
    return {
      at: { ...placeOf(middle.column), altitude: altitudeOf(middle.level) },
      dbz: Math.max(...samples.map((sample) => sample.dbz)),
      baseM: Math.min(...samples.map((sample) => sample.level)) * LEVEL_M,
      topM: (Math.max(...samples.map((sample) => sample.level)) + 1) * LEVEL_M,
      strong,
      flagged,
    };
  }

  /** The downburst: the storm's own columns of rain, as the outflow model reads them. */
  function downburstOf(): Downburst | null {
    let fastest: { lon: number; lat: number; ground: number; speed: number } | null = null;
    for (const column of columns) {
      const at = placeOf(column);
      const floorM = groundAt(at.lon, at.lat);
      const speed = columnDown(Array.from({ length: COLUMN_SAMPLES }, (_, i) => echo(at.lon, at.lat, floorM + (i + 0.5) * COLUMN_STEP_M)));
      if (!fastest || speed > fastest.speed) fastest = { ...at, ground: floorM, speed };
    }
    if (!fastest || fastest.speed < DOWNBURST_MS) return null;
    return { at: { lon: fastest.lon, lat: fastest.lat, altitude: fastest.ground + 1200 }, ground: fastest.ground, speed: fastest.speed, ...shaftOf(fastest) };
  }

  /** The model's columns round the fastest: the fastest few of them, and the middle of what they bring down. */
  function shaftOf(fastest: { lon: number; lat: number }): Pick<Downburst, "columns" | "centre"> {
    const read = readOutflow(echo, ground, fastest.lon, fastest.lat);
    if (!read) return { columns: [], centre: { lon: fastest.lon, lat: fastest.lat } };
    const all: Downburst["columns"] = [];
    let [east, north, sum] = [0, 0, 0];
    for (let i = 0; i < read.columns.length; i += 3) {
      const [x, y, speed] = [read.columns[i], read.columns[i + 1], read.columns[i + 2]];
      const lon = read.lon + x / (PER_DEGREE * Math.cos((read.lat * Math.PI) / 180));
      const lat = read.lat + y / PER_DEGREE;
      all.push({ lon, lat, ground: groundAt(lon, lat), speed });
      east += x * speed;
      north += y * speed;
      sum += speed;
    }
    outflow = read;
    return {
      columns: all.sort((a, b) => b.speed - a.speed).slice(0, 24),
      centre: { lon: read.lon + east / sum / (PER_DEGREE * Math.cos((read.lat * Math.PI) / 180)), lat: read.lat + north / sum / PER_DEGREE },
    };
  }

  /** The gust front: where the model's outflow ends round the rain, and how fast it runs behind it. */
  function frontOf(burst: Downburst): GustFront | null {
    if (!outflow) return null;
    const ring: GustFront["ring"] = [];
    let speed = 0;
    let fastestDeg = 0;
    for (let bearing = 0; bearing < 360; bearing += 10) {
      let edge: [number, number] | null = null;
      for (let out = 250; out <= REACH_M; out += 250) {
        const [lon, lat] = destination(burst.centre.lon, burst.centre.lat, bearing, out);
        const [e, n] = outflowAt(outflow, lon, lat, GUST_HEIGHT_M);
        const here = Math.hypot(e, n);
        if (here > speed) [speed, fastestDeg] = [here, bearing];
        // The front stands where the outflow has ended: the last place out along this way it still runs.
        if (here > 0.05) edge = [lon, lat];
      }
      if (edge) ring.push({ lon: edge[0], lat: edge[1], ground: groundAt(edge[0], edge[1]) });
    }
    if (ring.length < 12 || speed < GUST_MS) return null;
    const ahead = heading ?? fastestDeg;
    const lead = ring.reduce((best, point) => {
      const off = (p: typeof point) => Math.abs((((bearingDeg(burst.centre.lon, burst.centre.lat, p.lon, p.lat) - ahead) % 360) + 540) % 360 - 180);
      return off(point) < off(best) ? point : best;
    });
    return { ring, speed, lead, beyondM: FRONT_M };
  }

  /** Where the updraft is drawn; see the note at the top. */
  function updraftOf(): Updraft | null {
    if (top.altitude < UPDRAFT_LEAST_TOP_M) return null;
    const between = (column: number, from: number, to: number) => {
      let most = -Infinity;
      for (let level = Math.floor(from / LEVEL_M); level < Math.min(levels, Math.ceil(to / LEVEL_M)); level++) most = Math.max(most, field[column * levels + level]);
      return most;
    };
    const hung: Array<{ column: number; by: number }> = [];
    for (const column of columns) {
      const aloft = between(column, OVERHANG.from, OVERHANG.to);
      const under = Math.max(between(column, 0, OVERHANG.below), 0);
      if (aloft >= OVERHANG.aloftDbz && under <= OVERHANG.belowDbz && aloft - under >= OVERHANG.dbz) hung.push({ column, by: aloft - under });
    }
    // The middle of the overhang, not its first corner: of the columns about as overhung as the most, the one nearest their middle.
    const deepest = Math.max(...hung.map(({ by }) => by));
    const deep = hung.filter(({ by }) => by >= deepest - OVERHANG.within).map((entry) => entry.column);
    const mean = (of: (column: number) => number) => deep.reduce((sum, column) => sum + of(column), 0) / deep.length;
    const [row, col] = [mean((column) => Math.floor(column / side)), mean((column) => column % side)];
    const off = (column: number) => Math.hypot(Math.floor(column / side) - row, (column % side) - col);
    const column = deep.length ? deep.reduce((nearest, other) => (off(other) < off(nearest) ? other : nearest)) : topColumn;
    const at = placeOf(column);
    const base = groundAt(at.lon, at.lat);
    // Its inflow from the side away from the rain coming down; with none, from ahead of the storm, or from the south-east.
    const rain = downburst?.centre ?? centre;
    const apart = distanceM(rain.lon, rain.lat, at.lon, at.lat);
    const inflowDeg = apart > GRID_M ? bearingDeg(rain.lon, rain.lat, at.lon, at.lat) : heading ?? 135;
    return {
      ...at, baseM: base + 300, topM: Math.max((topLevel(column) + 1) * LEVEL_M, UPDRAFT_LEAST_TOP_M), by: deep.length ? "overhang" : "top", inflowDeg,
    };
  }
}

/** Why a storm has no tour, or null where it has one: too weak an echo, or neither a hail core nor a downburst to show. */
export function untourable(anatomy: Anatomy | null): "none" | "weak" | null {
  if (!anatomy) return "none";
  if (anatomy.peakDbz < TOUR_DBZ || (!anatomy.hail && !anatomy.downburst)) return "weak";
  return null;
}

/** A listed volume, as far as a tour's start reads one. */
export interface ListedStorm {
  lon: number;
  lat: number;
  peakDbz: number | null;
  coarse: boolean;
}

/** How far from the middle of the view a storm is still the one being looked at, metres. */
export const IN_VIEW_M = 60_000;

/**
 * The storm a tour asked for with no storm named starts at: the strongest
 * listed within `IN_VIEW_M` of where the camera looks, by its finer volumes
 * where the list has them. Null where none there is strong enough.
 */
export function strongestNear(storms: readonly ListedStorm[], at: { lon: number; lat: number }): { lon: number; lat: number } | null {
  const fine = storms.filter((storm) => !storm.coarse);
  const near = (fine.length ? fine : storms)
    .filter((storm) => (storm.peakDbz ?? 0) >= TOUR_DBZ && distanceM(at.lon, at.lat, storm.lon, storm.lat) <= IN_VIEW_M)
    .sort((a, b) => (b.peakDbz ?? 0) - (a.peakDbz ?? 0) || distanceM(at.lon, at.lat, a.lon, a.lat) - distanceM(at.lon, at.lat, b.lon, b.lat));
  return near.length ? { lon: near[0].lon, lat: near[0].lat } : null;
}
