/**
 * A scale of heights standing beside a storm that is cut open, with a flag
 * at each of its echo tops: how high the storm reaches (18 dBZ), how high
 * its core does (45 dBZ), and how high the echo that large hail is read
 * from (50 dBZ). A cut shows what is inside a storm; this says how high up
 * it is.
 *
 * ## Whose Tops
 *
 * The storm's own, read from the volumes the map already holds: the
 * highest echo of each strength in any column within `TOPS_REACH_KM` of the
 * storm's mark, which is nearer than a neighbouring storm has its own mark.
 * Not the cut's: a flag stays where it is as the cut is pushed through the
 * storm, and a line from it runs along the cut to where that top stands.
 *
 * ## Where It Stands
 *
 * In the cut's own plane, so heights on it are heights on the cut's face,
 * and to one side of the storm: past the last of its heavier rain along the
 * cut, to the right of someone looking at the face. In the world, not on
 * the screen: it stays put as the eye goes round it.
 *
 * ## Heights
 *
 * True metres above the sea throughout. The map draws the world taller
 * than it is and the aircraft at its own size, so a height is placed in the
 * picture by the caller's `place`, which knows by how much (`drawnUp`), and
 * labelled with the true one, as a flight level: what the flight deck reads
 * every other height in.
 *
 * Pure: the radar is read through the function given, and the screen
 * through `place` and `project`, so the tests can say.
 */
import type { FlightCut } from "../director";
import { destination, offsetM, wrap360 } from "./geo";
import { pathRuns } from "./radarRays";
import type { RayPoint } from "./radarRays";
import type { Vec3 } from "./view";

/** The radar's reflectivity at a place and a true height, dBZ: null where no volume reaches, -Infinity for air with no echo. */
export type Echo = (lon: number, lat: number, altitude: number) => number | null;

/** The strengths of echo whose tops are flagged, dBZ, the weakest first. */
export const TOP_LEVELS = [18, 45, 50] as const;
export type TopLevel = (typeof TOP_LEVELS)[number];

/** How far round the storm's mark its tops are looked for, km, and every how many. */
export const TOPS_REACH_KM = 12;
export const TOPS_GRID_KM = 1;
/**
 * How high they are looked for, and every how many metres: the middle of
 * each layer of the volumes, which are half a kilometre thick from the sea
 * up (lib/cellVolume.ts). A top is read between two of them.
 */
export const TOPS_CEILING_M = 17_750;
export const TOPS_STEP_M = 500;

const FEET = 3.28084;
/** A tick every so many feet, and a longer one with its level beside it every so many. */
export const TICK_FT = 5000;
export const TICK_NAMED_FT = 10_000;
/** The scale stands this far over the storm's top at least, feet, and is never lower than this. */
const HEAD_ROOM_FT = 1000;
const HEAD_LEAST_FT = 20_000;

/** The rain a storm's body is made of, dBZ; a gap in it this long along the cut is its end, km; and as far as it is followed. */
export const BODY_DBZ = 30;
const BODY_GAP_KM = 3;
export const BESIDE_MOST_KM = 24;
/** The scale stands this far past the body's end, and never nearer the cut's point than this, km. */
export const BESIDE_CLEAR_KM = 3;
export const BESIDE_LEAST_KM = 5;
/** The heights a column is read at for whether the body is there, metres. */
const BODY_HEIGHTS_M = [1500, 2500, 3500, 4500, 6000, 8000, 10_000];

/** One echo top of a storm: of which strength, how high, and over where. */
export interface StormTop {
  dbz: TopLevel;
  /** True metres above the sea. */
  topM: number;
  lon: number;
  lat: number;
}

/** How far above the aircraft a true height is drawn, metres, in a world drawn `tall` times as tall as it is. */
export const drawnUp = (heightM: number, aircraftM: number, tall: number): number => (heightM - aircraftM) * tall;

/**
 * A storm's echo tops, the weakest echo's first: for each of `TOP_LEVELS`
 * the highest that echo of that strength stands in any column round the
 * mark, and over where. A strength the storm has no echo of has no top.
 * A top is where the echo falls to that strength between the highest layer
 * that has it and the layer above, as an echo top is read between a
 * radar's tilts; half a layer up where the layer above has no echo at all.
 * Null where no volume reaches the storm at all, which is no answer yet
 * and not a storm without echo.
 */
export function stormTops(echo: Echo, at: { lon: number; lat: number }): StormTop[] | null {
  const best = new Map<TopLevel, StormTop>();
  let read = false;
  const steps = Math.floor(TOPS_REACH_KM / TOPS_GRID_KM);
  for (let north = -steps; north <= steps; north++) {
    for (let east = -steps; east <= steps; east++) {
      const km = Math.hypot(north, east) * TOPS_GRID_KM;
      if (km > TOPS_REACH_KM) continue;
      const [lon, lat] = km === 0 ? [at.lon, at.lat] : destination(at.lon, at.lat, wrap360((Math.atan2(east, north) * 180) / Math.PI), km * 1000);
      // Downwards from as high as storms reach: the first echo of a strength met is its top in this column.
      let wanted = 0;
      // Lower than every top found already, a column has nothing to add.
      const floor = best.size === TOP_LEVELS.length ? best.get(TOP_LEVELS[TOP_LEVELS.length - 1])!.topM : 0;
      let above = -Infinity;
      for (let altitude = TOPS_CEILING_M; altitude + TOPS_STEP_M > floor && wanted < TOP_LEVELS.length; altitude -= TOPS_STEP_M) {
        const dbz = echo(lon, lat, altitude);
        if (dbz === null) continue;
        read = true;
        while (wanted < TOP_LEVELS.length && dbz >= TOP_LEVELS[wanted]) {
          const level = TOP_LEVELS[wanted];
          const topM = altitude + TOPS_STEP_M * (Number.isFinite(above) ? (dbz - level) / (dbz - above) : 0.5);
          if (topM > (best.get(level)?.topM ?? 0)) best.set(level, { dbz: level, topM, lon, lat });
          wanted += 1;
        }
        above = dbz;
      }
    }
  }
  if (!read) return null;
  return TOP_LEVELS.flatMap((level) => best.get(level) ?? []);
}

/** The compass direction the scale stands in from the cut's point: along the cut, to the right of someone looking at its face. */
export const besideDeg = (cut: Pick<FlightCut, "facingDeg">): number => wrap360(cut.facingDeg - 90);

/** A place so far along the cut from its point, km, towards the scale; the other way for less than nothing. */
export function alongCut(cut: Pick<FlightCut, "lon" | "lat" | "facingDeg">, km: number): [number, number] {
  if (km === 0) return [cut.lon, cut.lat];
  return destination(cut.lon, cut.lat, km > 0 ? besideDeg(cut) : wrap360(besideDeg(cut) + 180), Math.abs(km) * 1000);
}

/** How far along the cut a place is, km: where a line from it meets the cut square on. */
export function alongCutKm(cut: Pick<FlightCut, "lon" | "lat" | "facingDeg">, lon: number, lat: number): number {
  const [east, north] = offsetM(cut.lon, cut.lat, lon, lat);
  const way = (besideDeg(cut) * Math.PI) / 180;
  return (east * Math.sin(way) + north * Math.cos(way)) / 1000;
}

/**
 * How far from the cut's point the scale stands, km: `BESIDE_CLEAR_KM` past
 * where the storm's body ends along the cut, followed outwards a kilometre
 * at a time until a gap of `BODY_GAP_KM`; between `BESIDE_LEAST_KM` and
 * `BESIDE_MOST_KM` past which a line of storms is not followed.
 */
export function besideKm(echo: Echo, cut: Pick<FlightCut, "lon" | "lat" | "facingDeg">): number {
  let end = 0;
  for (let km = 1; km <= BESIDE_MOST_KM && km - end <= BODY_GAP_KM; km++) {
    const [lon, lat] = alongCut(cut, km);
    if (BODY_HEIGHTS_M.some((altitude) => (echo(lon, lat, altitude) ?? -Infinity) >= BODY_DBZ)) end = km;
  }
  return Math.min(Math.max(end + BESIDE_CLEAR_KM, BESIDE_LEAST_KM), BESIDE_MOST_KM + BESIDE_CLEAR_KM);
}

/** The scale as it stands in the world. */
export interface StormScale {
  /** Where its foot is, and how far along the cut from the cut's point that is, km. */
  lon: number;
  lat: number;
  km: number;
  /** From how high to how high it stands, true metres above the sea: the ground to a round level over the storm's top. */
  footM: number;
  headM: number;
  /** Its ticks, the lowest first: how high, and whether it is one with its level beside it. */
  ticks: Array<{ heightM: number; named: boolean }>;
  /** The storm's tops, the weakest echo's first, each with where along the cut it stands, km. */
  flags: Array<StormTop & { km: number }>;
}

/**
 * The scale for a storm's tops beside a cut, standing on ground `groundM`
 * high; null for a storm with no top to flag, which is one no volume
 * reaches or one without echo.
 */
export function scaleBeside(
  tops: readonly StormTop[] | null, cut: Pick<FlightCut, "lon" | "lat" | "facingDeg">, km: number, groundM = 0,
): StormScale | null {
  if (!tops?.length) return null;
  const highest = Math.max(...tops.map((top) => top.topM));
  const headFt = Math.max(Math.ceil((highest * FEET + HEAD_ROOM_FT) / TICK_FT) * TICK_FT, HEAD_LEAST_FT);
  const footM = Math.max(groundM, 0);
  const ticks: StormScale["ticks"] = [];
  for (let feet = Math.ceil((footM * FEET) / TICK_FT) * TICK_FT; feet <= headFt; feet += TICK_FT) {
    if (feet > 0) ticks.push({ heightM: feet / FEET, named: feet % TICK_NAMED_FT === 0 });
  }
  const [lon, lat] = alongCut(cut, km);
  return {
    lon, lat, km, footM, headM: headFt / FEET, ticks,
    flags: tops.map((top) => ({ ...top, km: alongCutKm(cut, top.lon, top.lat) })),
  };
}

/** A point on the screen, 0 to 1 across and down it. */
interface Point {
  x: number;
  y: number;
}

/** The scale as an eye sees it. */
export interface ScaleSeen {
  /** The scale itself, as runs of points from its foot (`t` 0) to its head (1). */
  pole: RayPoint[][];
  /** Which way along the screen is up the scale, and which way from it is away from the storm; both of length one, in the picture's own shape. */
  up: Point;
  out: Point;
  /** The ticks that are in the picture, each where it meets the scale. */
  ticks: Array<Point & { heightM: number; named: boolean }>;
  /** The flags that are, the highest first; and from each, the level line along the cut to where its top stands, as runs. */
  flags: Array<Point & { dbz: TopLevel; topM: number; level: RayPoint[][] }>;
}

/** Points sampled along the scale, and along each flag's level line. */
const POLE_SAMPLES = 24;
const LEVEL_SAMPLES = 12;

/**
 * The scale in an eye's picture. `place` puts a place of the world, with a
 * true height, in the eye's frame as the map draws it; `project` puts that
 * on the screen (null behind the eye) and `visible` says whether it can be
 * seen at all (from the seat, through a window). `aspect` is the picture's
 * width over its height, so that directions across it are true ones. Null
 * where the scale is not in the picture.
 */
export function scaleSeen(
  scale: StormScale, cut: Pick<FlightCut, "lon" | "lat" | "facingDeg">,
  place: (lon: number, lat: number, heightM: number) => Vec3,
  project: (point: Vec3) => Point | null,
  visible: (point: Vec3) => boolean = () => true,
  aspect = 1,
): ScaleSeen | null {
  const at = (heightM: number): Point | null => {
    const point = place(scale.lon, scale.lat, heightM);
    return visible(point) ? project(point) : null;
  };
  const [foot, head] = [place(scale.lon, scale.lat, scale.footM), place(scale.lon, scale.lat, scale.headM)];
  const pole = pathRuns(
    (t) => [foot[0] + (head[0] - foot[0]) * t, foot[1] + (head[1] - foot[1]) * t, foot[2] + (head[2] - foot[2]) * t], project, visible, POLE_SAMPLES,
  );
  if (!pole.length) return null;
  // Up the scale as the screen has it, from the lowest of it seen to the highest.
  const [low, high] = [pole[0][0], pole[pole.length - 1][pole[pole.length - 1].length - 1]];
  const length = Math.hypot((high.x - low.x) * aspect, high.y - low.y);
  const up = length > 1e-6 ? { x: ((high.x - low.x) * aspect) / length, y: (high.y - low.y) / length } : { x: 0, y: -1 };
  // Away from the storm: the side of the scale the cut's point is not on, half way up; to the right where that cannot be told.
  const middle = (scale.footM + scale.headM) / 2;
  const [storm, beside] = [project(place(cut.lon, cut.lat, middle)), project(place(scale.lon, scale.lat, middle))];
  const right = { x: -up.y, y: up.x };
  const stormward = storm && beside ? (storm.x - beside.x) * aspect * right.x + (storm.y - beside.y) * right.y : -1;
  const out = stormward > 0 ? { x: -right.x, y: -right.y } : right;
  const ticks = scale.ticks.flatMap(({ heightM, named }) => {
    const point = at(heightM);
    return point ? [{ ...point, heightM, named }] : [];
  });
  const flags = [...scale.flags].sort((a, b) => b.topM - a.topM).flatMap((flag) => {
    const point = at(flag.topM);
    if (!point) return [];
    const [from, to] = [place(scale.lon, scale.lat, flag.topM), place(...alongCut(cut, flag.km), flag.topM)];
    const level = pathRuns(
      (t) => [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t], project, visible, LEVEL_SAMPLES,
    );
    return [{ ...point, dbz: flag.dbz, topM: flag.topM, level }];
  });
  return { pole, up, out, ticks, flags };
}

/**
 * Where labels are written so that none is on another: each as near where
 * it belongs as it can be, `gap` apart at least, in the order given (which
 * is from the top of the screen down). Labels that have to move share the
 * moving, so a pair is written either side of where the two belong.
 */
export function spread(wanted: readonly number[], gap: number): number[] {
  // Runs of labels too close together, each laid out `gap` apart round the middle of where its own belong; a run that meets the one before joins it.
  const runs: Array<{ count: number; sum: number }> = [];
  const edge = (run: { count: number; sum: number }, last: boolean) => run.sum / run.count + (last ? 1 : -1) * ((run.count - 1) / 2) * gap;
  for (const y of wanted) {
    runs.push({ count: 1, sum: y });
    while (runs.length > 1 && edge(runs[runs.length - 1], false) - edge(runs[runs.length - 2], true) < gap) {
      const [before, after] = runs.splice(-2);
      runs.push({ count: before.count + after.count, sum: before.sum + after.sum });
    }
  }
  return runs.flatMap(({ count, sum }) => Array.from({ length: count }, (_unused, index) => sum / count + (index - (count - 1) / 2) * gap));
}
