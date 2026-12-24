/**
 * What is falling at the aircraft, and how hard: drizzle, rain, heavy rain,
 * snow, sleet, graupel, hail of a size, and rain that freezes on the glass.
 *
 * Three things are weighed, strongest first. The radar's classification of
 * what reaches the ground there (the map's precipitation types: drizzle,
 * rain, snow, sleet, graupel, hail), the flags of the storm cell nearby
 * (hail, heavy rain), and the air's own temperature at the aircraft's height,
 * which turns what the ground sees into what the aircraft meets: snow that
 * has not melted yet, rain that is below freezing and glazes on contact.
 * Where none of the first two is known the answer is today's inference from
 * the echo alone (weather.ts), unchanged.
 *
 * Nothing here fetches, decodes or draws. The tile maths at the foot says
 * which pixel of a classification tile lies under a point, so that the
 * fetching module (precipitationTiles.ts) and the tests agree on it.
 */
import type { Air } from "./weather";

/** The kinds of precipitation that are told apart, and none. */
export type Kind =
  | "none" | "drizzle" | "rain" | "heavyRain" | "snow" | "sleet" | "graupel" | "smallHail" | "largeHail" | "freezingRain";

/** What is falling, 0 to 1 each (how much of the view is that), and the size of the hail. */
export interface Falling {
  drizzle: number;
  /** All liquid rain, light or heavy. */
  rain: number;
  /** How heavy that rain is, 0 to 1: sheets and curtains from about a half. */
  heavy: number;
  snow: number;
  sleet: number;
  graupel: number;
  hail: number;
  /** Ice crystals, high in the cold: fine, slow, nearly weightless. */
  ice: number;
  /** How much of the liquid freezes where it lands on the glass, 0 to 1. */
  glaze: number;
  /** The hail's stones across, millimetres; 0 with none. */
  hailMm: number;
}

/** What of it reaches an aircraft that only so much of it, 0 to 1, gets to: less of everything, its hail no smaller. */
export function sheltered(falling: Falling, reaches: number): Falling {
  if (reaches >= 1) return falling;
  const out = { ...falling };
  for (const key of Object.keys(falling) as Array<keyof Falling>) if (key !== "hailMm") out[key] = falling[key] * Math.max(reaches, 0);
  return out;
}

/** Nothing falling. */
export const DRY: Falling = { drizzle: 0, rain: 0, heavy: 0, snow: 0, sleet: 0, graupel: 0, hail: 0, ice: 0, glaze: 0, hailMm: 0 };

/** What the nearest storm cell says about the weather under it. */
export interface CellFlags {
  /** 0 none, 1 moderate hail, 2 severe hail. */
  hail: number;
  heavyRain: boolean;
  /** The strongest gust the cell carries, km/h. */
  gustKmh: number;
  /** How far the aircraft is from the cell's middle, km. */
  distanceKm: number;
  /** How far from its middle the cell's weather reaches, km. */
  reachKm: number;
}

/** The classification bytes of the map's precipitation types (hg-class-u8). */
export const CLASS = { unclassifiable: 1, drizzle: 2, rain: 3, snow: 4, sleet: 5, graupel: 6, hail: 7 } as const;

/** How fast each kind falls through still air, m/s; hail depends on its size (`hailFallSpeed`). */
export const FALL_SPEED = { drizzle: 2, rain: 6.5, heavy: 8.5, snow: 1.2, sleet: 4, graupel: 4, ice: 0.8 } as const;

/** Hail from this size up, millimetres, is large: the kind that dents and cracks. */
export const LARGE_HAIL_MM = 20;

const ramp = (value: number, low: number, high: number) => Math.min(Math.max((value - low) / (high - low), 0), 1);
const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1);

/** How fast a hailstone falls, m/s: faster the larger it is, about 14 m/s at 10 mm and 33 m/s at 55 mm. */
export function hailFallSpeed(mm: number): number {
  return 14 * Math.sqrt(Math.max(mm, 1) / 10);
}

/**
 * How large the hail is, millimetres: from the strength of the echo (the
 * hotter the core, the larger the stones), and no less than a cell's own flag
 * says: a severe flag is at least 25 mm, a moderate one at least 12. 5 to 70.
 */
export function hailSizeMm(dbz: number | null, flag: number): number {
  const fromEcho = dbz === null || !Number.isFinite(dbz) ? 8 : 10 + (dbz - 55) * 2.2;
  const floor = flag >= 2 ? 25 : flag >= 1 ? 12 : 0;
  return Math.min(70, Math.max(5, fromEcho, floor));
}

/** How much of a cell's flags apply at a distance, 0 to 1: all of it inside its reach, none from twice that. */
export function cellWeight(distanceKm: number, reachKm: number): number {
  if (reachKm <= 0) return 0;
  return clamp01(2 - distanceKm / reachKm);
}

/** The most glaze rain without a class makes: under `kindOf`'s half, so it is felt on the glass but not called freezing rain. */
const UNCLASSED_GLAZE = 0.4;

/**
 * What is falling at the aircraft.
 *
 * `klass` is the radar's class byte under the aircraft (null where there is
 * none, 0 and 1 where it could not say), `cell` the nearest storm cell's
 * flags, `air` the echo and the temperature. The class says what reaches the
 * ground; the temperature changes it on the way, as follows.
 * - Liquid stays liquid down to eight below freezing, and is ice crystals
 *   from fourteen below. Rain in the cold, from a little below freezing, is
 *   rain that glazes on the glass.
 * - Snow melts to rain from a degree or so above freezing, and above five
 *   degrees it is rain. Sleet is sleet within five degrees of freezing.
 *   Graupel and hail melt away in the warm, from twelve and eighteen degrees.
 * - Anything solid in the cold is ice crystals, not flakes, from twelve below.
 * - A cell's hail flag makes hail of its own, inside the cell's reach; its
 *   heavy rain flag makes heavy rain.
 * - Below 22 degrees below freezing the ground's class is not believed.
 * - Glaze is full only where the class says rain or drizzle. Without a class (the tiles cover Germany only) the model's rain
 *   is liquid to far below freezing, so it glazes weakly, and only within a few degrees of freezing.
 */
export function fallingOf({ air, klass, cell }: { air: Air; klass: number | null; cell: CellFlags | null }): Falling {
  const t = air.temperature;
  const amount = clamp01(air.rain + air.ice);
  const known = klass !== null && klass >= CLASS.drizzle && klass <= CLASS.hail && t > -22;
  const weight = cell ? cellWeight(cell.distanceKm, cell.reachKm) : 0;
  const out = { ...DRY, ice: air.ice, rain: air.rain, hail: air.hail };

  if (known) {
    out.rain = 0;
    out.ice = 0;
    out.hail = 0;
    const liquid = ramp(t, -14, -8);
    // What is solid and too cold for flakes is crystals.
    const flakes = ramp(t, -14, -8);
    const solid = (share: number, key: "snow" | "sleet" | "graupel") => {
      out[key] += share * amount * flakes;
      out.ice += share * amount * (1 - flakes);
    };
    switch (klass) {
      case CLASS.drizzle:
        out.drizzle = amount * liquid;
        out.ice += amount * (1 - liquid);
        break;
      case CLASS.rain:
        out.rain = amount * liquid;
        out.ice += amount * (1 - liquid);
        break;
      case CLASS.snow: {
        const melted = ramp(t, 1, 5);
        solid(1 - melted, "snow");
        out.rain += amount * melted;
        break;
      }
      case CLASS.sleet: {
        const warm = ramp(t, 3, 6);
        const cold = ramp(-t, 3, 6);
        solid(1 - warm - cold, "sleet");
        out.rain += amount * warm;
        solid(cold, "snow");
        break;
      }
      case CLASS.graupel: {
        const melted = ramp(t, 8, 12);
        solid(1 - melted, "graupel");
        out.rain += amount * melted;
        break;
      }
      default: {
        const melted = ramp(t, 14, 18);
        out.hail = Math.max(air.hail, amount * 0.7) * (1 - melted);
        out.rain += amount * 0.5 * melted;
        break;
      }
    }
  }

  if (cell && weight > 0 && t < 18) {
    const share = [0, 0.5, 0.9][Math.min(2, Math.max(0, Math.round(cell.hail)))];
    out.hail = Math.max(out.hail, share * weight);
  }
  if (cell?.heavyRain && weight > 0 && t > -8) {
    out.rain = Math.max(out.rain, 0.7 * weight);
    out.heavy = 0.9 * weight;
  }
  out.heavy = Math.max(out.heavy, ramp(out.rain, 0.65, 0.95));
  // Rain that is below freezing and still liquid: it freezes where it lands.
  const liquid = Math.max(out.rain, out.drizzle);
  // The class says it is freezing rain: full glaze. Without it the model's own rain stays liquid well below freezing,
  // which is not freezing rain, so it is the exception there: weak, and only just under freezing.
  const glazing = known && (klass === CLASS.rain || klass === CLASS.drizzle)
    ? ramp(-t, 0.3, 2) * (1 - ramp(-t, 10, 16))
    : UNCLASSED_GLAZE * ramp(-t, 0.3, 2) * (1 - ramp(-t, 2, 4));
  out.glaze = liquid > 0 ? glazing : 0;
  out.hailMm = out.hail > 0 ? hailSizeMm(air.dbz, cell && weight > 0 ? cell.hail : 0) : 0;
  return out;
}

/** The kind that most of what is falling is, or none where almost nothing is. */
export function kindOf(falling: Falling): Kind {
  const glazed = falling.glaze >= 0.5;
  const scores: Array<[Kind, number]> = [
    ["drizzle", glazed ? 0 : falling.drizzle],
    ["rain", glazed ? 0 : falling.rain * (1 - falling.heavy)],
    ["heavyRain", glazed ? 0 : falling.rain * falling.heavy],
    ["freezingRain", glazed ? Math.max(falling.rain, falling.drizzle) : 0],
    ["snow", falling.snow + falling.ice * 0.5],
    ["sleet", falling.sleet],
    ["graupel", falling.graupel],
    // Hail is what a flight remembers of a storm, so it counts half as much again as rain of the same strength.
    ["smallHail", falling.hailMm < LARGE_HAIL_MM ? falling.hail * 1.5 : 0],
    ["largeHail", falling.hailMm >= LARGE_HAIL_MM ? falling.hail * 1.5 : 0],
  ];
  let best: Kind = "none";
  let most = 0.05;
  for (const [kind, score] of scores) {
    if (score > most) {
      best = kind;
      most = score;
    }
  }
  return best;
}

/** `a` moved `k` of the way to `b`, field by field: what the pilot smooths what it sees with. */
export function blend(a: Falling, b: Falling, k: number): Falling {
  const f = clamp01(k);
  const out = { ...a };
  for (const key of Object.keys(a) as Array<keyof Falling>) out[key] = a[key] + (b[key] - a[key]) * f;
  return out;
}

/* ---- Which pixel of a classification tile is under a point ---- */

/** The zoom the classification is read at, and the width of a tile there in pixels. */
export const CLASS_ZOOM = 6;
export const CLASS_TILE_PX = 512;

/** A pixel of a tile: its address as the web (x, y from the top) and the service (y from the bottom) number it. */
export interface TilePixel {
  z: number;
  x: number;
  /** Row from the top, as web maps number them. */
  y: number;
  /** Row from the bottom, which is what the tile service's `{-y}` means. */
  tmsY: number;
  /** Column and row of the pixel inside the tile. */
  px: number;
  py: number;
}

/** The pixel of a zoom-`z` tile that holds a point, in the web mercator the tiles are cut in. */
export function tilePixelOf(lon: number, lat: number, z = CLASS_ZOOM): TilePixel {
  const tiles = 2 ** z;
  const clamped = Math.min(85.0511, Math.max(-85.0511, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  const fx = ((lon + 180) / 360) * tiles;
  const fy = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * tiles;
  const x = Math.min(tiles - 1, Math.max(0, Math.floor(fx)));
  const y = Math.min(tiles - 1, Math.max(0, Math.floor(fy)));
  const px = Math.min(CLASS_TILE_PX - 1, Math.max(0, Math.floor((fx - x) * CLASS_TILE_PX)));
  const py = Math.min(CLASS_TILE_PX - 1, Math.max(0, Math.floor((fy - y) * CLASS_TILE_PX)));
  return { z, x, y, tmsY: tiles - 1 - y, px, py };
}

/** The class byte of a decoded tile at a pixel; null where the tile has no pixel there or the byte is 0 (no precipitation). */
export function classAtPixel(raster: { width: number; height: number; values: Uint8Array }, px: number, py: number): number | null {
  if (px < 0 || py < 0 || px >= raster.width || py >= raster.height) return null;
  const byte = raster.values[py * raster.width + px];
  return byte === 0 ? null : byte;
}
