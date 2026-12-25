/**
 * The air a storm's rain brings down and spreads out along the ground: a
 * downburst under a heavy core, and its outflow out to the gust front a few
 * kilometres beyond it. And the warning an airliner gives of it.
 *
 * Read from the same radar volumes as the rest of the weather (weather.ts),
 * on a grid of columns round the aircraft, so a downburst is only where the
 * radar shows rain heavy enough to make one, reaching down to the ground.
 *
 * What a column of rain is taken to do, a simple model with its numbers
 * below:
 * - Rain is a weight the air has to carry. The water in each kilometre of
 *   the column follows from the echo (Marshall and Palmer's drops, about 2.5
 *   grams a cubic metre at 50 dBZ); together it makes the air heavier than
 *   the air round it, and the air falls as fast as that much weight over
 *   that much height makes it, less what it loses mixing with the air round
 *   it. Echo past 55 dBZ is hail, whose echo grows far faster than its
 *   weight: it adds no more. Evaporation, which drives the dry microbursts
 *   of high plains, is left out: under a storm's own rain the low air is
 *   near saturation. So a deep column of 50 dBZ comes down at about 9 m/s,
 *   one of 55 dBZ and over at about 13.
 * - Only rain that reaches the ground: a column whose lowest echo is light
 *   brings nothing down to it.
 * - What comes down has to go somewhere: it turns, and spreads out along
 *   the ground as fast as it came down over as much area, in a layer a few
 *   hundred metres deep, fastest a hundred metres or so up and slowed by the
 *   ground under that (the shape of Oseguera and Bowles's microburst model,
 *   the one simulators fly). Out from a column the same air spreads round an
 *   ever larger ring, so it slows as it goes.
 * - It stops at the gust front, this far beyond the rain, where it has
 *   pushed the warmer air ahead of it up and over: what reaches the front
 *   goes up there.
 * - However wide the rain, the outflow is a current of cold air under warm,
 *   which runs no faster than its own depth lets it: held to `OUTFLOW_MOST`.
 *
 * So everything comes from one picture, and the air is conserved: what
 * comes down in the core flows out along the ground, and goes up at the
 * front. Flown through low down, that is a headwind, then a downdraft, then
 * a tailwind; a downburst's difference from the one to the other is 10 to
 * 35 m/s, as measured ones are.
 *
 * Pure: the radar is read through the function it is given.
 */
import { offsetM } from "./geo";

const ramp = (value: number, low: number, high: number) => Math.min(Math.max((value - low) / (high - low), 0), 1);
const smoothstep = (low: number, high: number, value: number) => {
  const t = ramp(value, low, high);
  return t * t * (3 - 2 * t);
};

const G = 9.80665;
/** The air's density down low, kg a cubic metre. */
const AIR_DENSITY = 1.1;

/** How far apart the columns are, metres, and how many of them out from the middle each way. */
export const COLUMN_SPACING_M = 750;
export const COLUMNS_OUT = 6;
/**
 * Each column is read every so many metres from the ground up to this
 * height, metres: finer than the radar's own levels, so that a column whose
 * ground is a little higher reads nearly the same rain, not a level less.
 */
export const COLUMN_STEP_M = 200;
const COLUMN_TOP_M = 4000;
export const COLUMN_SAMPLES = COLUMN_TOP_M / COLUMN_STEP_M;
/** How deep the rain reaching the ground is looked for, metres. */
const REACHING_M = 1400;
/** Echo past this is hail, and weighs no more for it, dBZ. */
const HAIL_DBZ = 55;
/** Rain lighter than this weighs nothing worth having; from this, all it weighs, dBZ. */
const RAIN_DBZ = [30, 40] as const;
/** The rain has to reach down: its echo over the lowest `REACHING_M` from which a column brings anything down, and all of it, dBZ. */
const REACHING_DBZ = [35, 45] as const;
/** The share of the speed its weight would give it that falling air keeps, mixing with the air round it. */
const MIXING = 0.7;

/**
 * The outflow's shape with height (Oseguera and Bowles): how deep it is,
 * and how deep the layer the ground slows it in, metres.
 */
export const OUTFLOW_DEPTH_M = 400;
const GROUND_LAYER_M = 30;
/** How far out one column's air is followed, metres: by then it is the front's, and it fades out over the rest of the way. */
const COLUMN_REACH_M = [3000, 4000] as const;
/** The gust front: how far beyond the rain, metres, and how wide a band it ends over. */
export const FRONT_M = 2500;
export const FRONT_BAND_M = 1000;
/** The fastest an outflow runs, m/s, however wide the rain behind it. */
export const OUTFLOW_MOST = 17;
/** The downdraft fades out over this kilometre above the ground, where the columns are no longer read. */
export const OUTFLOW_TOP_M = [3000, 4000] as const;

/** The outflow at a height, before it is scaled to its fastest (`PEAK`): nothing on the ground, most low over it. */
const profile = (height: number) => (height <= 0 ? 0 : Math.exp(-height / OUTFLOW_DEPTH_M) - Math.exp(-height / GROUND_LAYER_M));
/** The height the outflow is fastest at, metres over the ground. */
export const PEAK_HEIGHT_M = (Math.log(OUTFLOW_DEPTH_M / GROUND_LAYER_M) * OUTFLOW_DEPTH_M * GROUND_LAYER_M) / (OUTFLOW_DEPTH_M - GROUND_LAYER_M);
const PEAK = profile(PEAK_HEIGHT_M);
/** How deep the outflow is, run at its fastest: what the air coming down is spread through, metres. */
const SPREAD_M = (OUTFLOW_DEPTH_M - GROUND_LAYER_M) / PEAK;

/** How much of the outflow there is at a height over the ground, 0 to 1: all of it at its fastest. */
export const outflowShare = (height: number): number => profile(height) / PEAK;

/**
 * How much of the air coming down above is still coming down at a height,
 * 0 to 1: none on the ground, where all of it has turned to go out along it,
 * and all of it from over the outflow up to where the columns are read.
 */
export function downShare(height: number): number {
  if (height <= 0) return 0;
  const turned = (OUTFLOW_DEPTH_M * (1 - Math.exp(-height / OUTFLOW_DEPTH_M)) - GROUND_LAYER_M * (1 - Math.exp(-height / GROUND_LAYER_M)))
    / (OUTFLOW_DEPTH_M - GROUND_LAYER_M);
  return turned * (1 - smoothstep(OUTFLOW_TOP_M[0], OUTFLOW_TOP_M[1], height));
}

/** The water in rain of this echo, kg a cubic metre (Marshall and Palmer). */
export function rainWater(dbz: number): number {
  const z = 10 ** (Math.min(dbz, HAIL_DBZ) / 10);
  return 3.44e-6 * z ** (4 / 7);
}

/**
 * How fast the air in a column comes down, m/s, from its echo every
 * `COLUMN_STEP_M` from the ground up, the lowest first: null where the radar
 * has none, which near the ground, under its lowest beam, it often has not.
 * The rain reaching the ground is the echo over the lowest `REACHING_M`
 * where it was measured.
 */
export function columnDown(samples: ReadonlyArray<number | null>): number {
  const low = samples.slice(0, Math.round(REACHING_M / COLUMN_STEP_M)).filter((dbz): dbz is number => dbz !== null);
  if (!low.length) return 0;
  const reaching = ramp(low.reduce((sum, dbz) => sum + Math.max(dbz, -30), 0) / low.length, REACHING_DBZ[0], REACHING_DBZ[1]);
  if (reaching <= 0) return 0;
  // The weight of the water held up in the column: as much as so many metres of air lifted this much heavier.
  const load = samples.reduce<number>((sum, dbz) => (dbz === null || !Number.isFinite(dbz) ? sum
    : sum + (rainWater(dbz) / AIR_DENSITY) * ramp(dbz, RAIN_DBZ[0], RAIN_DBZ[1]) * COLUMN_STEP_M), 0);
  return MIXING * Math.sqrt(2 * G * load) * reaching;
}

/** The columns round a place: where each stands, metres east and north of the grid's own corner, and how fast its air comes down. */
export interface OutflowField {
  lon: number;
  lat: number;
  columns: Float64Array;
}

/**
 * The grid the columns stand on, fixed to the ground: its corner nearest a
 * place, and how far apart its columns are, degrees. A place a little way
 * on has the same corner, and so the same columns.
 */
export function outflowGrid(lon: number, lat: number): { lon: number; lat: number; lonStep: number; latStep: number } {
  const perDegree = 111_195;
  const latStep = COLUMN_SPACING_M / perDegree;
  const cornerLat = Math.round(lat / latStep) * latStep;
  const lonStep = COLUMN_SPACING_M / (perDegree * Math.cos((cornerLat * Math.PI) / 180));
  return { lon: Math.round(lon / lonStep) * lonStep, lat: cornerLat, lonStep, latStep };
}

/**
 * Read the columns round a place: on a grid fixed to the ground (so moving
 * on reads the same columns again, not new ones half a step over), with the
 * aircraft near its middle. `echo` is the radar's reflectivity at a place
 * and height over the sea, `ground` how high the ground is at a place,
 * metres. So a column is the same column whenever it is read, from wherever.
 * Null where no column brings anything down. `out` is how many columns out
 * from the middle are read each way: what an aircraft flies in is made
 * within the usual few, and a look at a whole storm's (outflowView.ts) reads
 * the same columns and more round them; and `rows` which rows of them, from
 * the southernmost up, for a reading taken a few rows at a time: all of
 * them where not said.
 */
export function readOutflow(
  echo: (lon: number, lat: number, altitude: number) => number | null, ground: (lon: number, lat: number) => number | null,
  lon: number, lat: number, out = COLUMNS_OUT, rows: readonly [number, number] = [-out, out],
): OutflowField | null {
  const { lon: cornerLon, lat: cornerLat, lonStep, latStep } = outflowGrid(lon, lat);
  const found: number[] = [];
  for (let row = Math.max(rows[0], -out); row <= Math.min(rows[1], out); row++) {
    for (let col = -out; col <= out; col++) {
      const [at, on] = [cornerLon + col * lonStep, cornerLat + row * latStep];
      const floor = Math.max(ground(at, on) ?? 0, 0);
      const down = columnDown(Array.from({ length: COLUMN_SAMPLES }, (_, i) => echo(at, on, floor + (i + 0.5) * COLUMN_STEP_M)));
      if (down > 0) found.push(col * COLUMN_SPACING_M, row * COLUMN_SPACING_M, down);
    }
  }
  return found.length ? { lon: cornerLon, lat: cornerLat, columns: Float64Array.from(found) } : null;
}

/** The air of an outflow at a place: m/s to the east, to the north, and up. */
export type OutflowAir = readonly [number, number, number];

export const STILL_OUTFLOW: OutflowAir = [0, 0, 0];

/**
 * The outflow over a place, whatever the height: m/s to the east and to the
 * north where it is fastest (`outflowShare` of it at a height), and the
 * air's rise where none of it has turned yet (`downShare` of it at a
 * height), under 0 where it comes down; and how far off the nearest column
 * is, metres, which is what the front is measured from: endless where none
 * is near enough to add anything, which is well past the front.
 */
export interface OutflowOver {
  east: number;
  north: number;
  up: number;
  nearest: number;
}

const NOTHING_OVER: OutflowOver = { east: 0, north: 0, up: 0, nearest: Infinity };

/**
 * The outflow over a place `x` metres east and `y` north of the field's own
 * corner. Each column's air comes down over about its own square and goes
 * out round it, slower the further it has spread; summed over the columns
 * and held to `OUTFLOW_MOST`. It ends at the front, `FRONT_M` beyond the
 * nearest column, and what it brings there goes up.
 */
export function outflowOver(field: OutflowField | null, x: number, y: number): OutflowOver {
  if (!field) return NOTHING_OVER;
  const { columns } = field;
  const a2 = COLUMN_SPACING_M * COLUMN_SPACING_M;
  const reach = COLUMN_REACH_M[1];
  let east = 0;
  let north = 0;
  let down = 0;
  let nearest = Infinity;
  for (let i = 0; i < columns.length; i += 3) {
    const dx = x - columns[i];
    const dy = y - columns[i + 1];
    // Further off than a column's air is followed, which is further than the front: it adds nothing here, and is not the nearest that matters.
    if (dx >= reach || dx <= -reach || dy >= reach || dy <= -reach) continue;
    const r = Math.max(Math.hypot(dx, dy), 1);
    nearest = Math.min(nearest, r);
    if (r >= reach) continue;
    // The air coming down, m^3 a second; and how much of it has turned out by this far.
    const flux = columns[i + 2] * a2;
    const inner = Math.exp(-(r * r) / a2);
    const out = (flux * (1 - inner) * (1 - smoothstep(COLUMN_REACH_M[0], reach, r))) / (2 * Math.PI * r * SPREAD_M);
    east += (out * dx) / r;
    north += (out * dy) / r;
    // What comes down over the column's square: as much as turns out round it.
    down += (flux * inner) / (Math.PI * a2);
  }
  const raw = Math.hypot(east, north);
  const speed = OUTFLOW_MOST * Math.tanh(raw / OUTFLOW_MOST);
  // The front: the outflow ends over its band, and what it carries there, all of its depth, goes up over the same band.
  const t = (nearest - (FRONT_M - FRONT_BAND_M / 2)) / FRONT_BAND_M;
  const kept = t <= 0 ? 1 : t >= 1 ? 0 : 1 - t * t * (3 - 2 * t);
  const ending = t <= 0 || t >= 1 ? 0 : (6 * t * (1 - t)) / FRONT_BAND_M;
  const along = raw > 0 ? (kept * speed) / raw : 0;
  return { east: east * along, north: north * along, up: speed * SPREAD_M * ending - down, nearest };
}

/** The outflow at a place and a height over the ground (`outflowOver`, at that height). */
export function outflowAt(field: OutflowField | null, lon: number, lat: number, height: number): OutflowAir {
  if (!field || !Number.isFinite(height) || height >= OUTFLOW_TOP_M[1]) return STILL_OUTFLOW;
  const [x, y] = offsetM(field.lon, field.lat, lon, lat);
  const over = outflowOver(field, x, y);
  const share = outflowShare(height);
  return [over.east * share, over.north * share, over.up * downShare(height)];
}

/* ---- The windshear warning ---- */

/**
 * The reactive windshear warning, as certified aircraft have it: the shear
 * measured by the energy it takes, the F-factor, a share of the weight (the
 * tailwind's growth over g, and the air's fall over the airspeed). From this
 * much of it, averaged over about a kilometre flown, the shear is one an
 * aircraft may not climb out of; it is warned of below this height over the
 * ground (1,500 ft), and once warned of, for at least this long, seconds.
 */
export const SHEAR_F = 0.105;
export const SHEAR_BELOW_M = 450;
const SHEAR_OVER_M = 1000;
const SHEAR_HELD_S = 3;

/** The F-factor of a moment, positive where it takes energy: `tailRate` the tailwind's growth, m/s a second, `up` the air's rise, m/s. */
export function fFactor(tailRate: number, up: number, tas: number): number {
  return tailRate / G - up / Math.max(tas, 1);
}

/** What the warning carries from one moment to the next: the F-factor averaged, and how long the warning still stands, seconds. */
export interface ShearMemory {
  f: number;
  held: number;
}

export const NO_SHEAR: ShearMemory = { f: 0, held: 0 };

/** The warning a moment on: the F-factor averaged over a kilometre at the airspeed, and whether it stands. `height` is over the ground, metres. */
export function shearStep(
  memory: ShearMemory, moment: { tailRate: number; up: number; tas: number; height: number }, dt: number,
): { memory: ShearMemory; warning: boolean } {
  if (!(dt > 0)) return { memory, warning: memory.held > 0 };
  const over = SHEAR_OVER_M / Math.max(moment.tas, 10);
  const f = memory.f + (fFactor(moment.tailRate, moment.up, moment.tas) - memory.f) * (1 - Math.exp(-dt / over));
  const raised = f >= SHEAR_F && moment.height < SHEAR_BELOW_M;
  const held = raised ? SHEAR_HELD_S : Math.max(0, memory.held - dt);
  return { memory: { f, held }, warning: held > 0 };
}
