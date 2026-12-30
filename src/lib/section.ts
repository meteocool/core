/**
 * A vertical cross-section of reflectivity along a line the reader drew.
 *
 * The cutaway (`cellCutaway.ts`) is one storm's box, built in advance; this
 * is one line of sky, anywhere, sampled when it is asked for from every tilt
 * of every radar whose reach covers it, the same way. The map draws the
 * line; the panel draws what came back: reflectivity against height, with
 * the cells no beam crossed shown as unseen rather than as clear air (the cone
 * of silence over a radar, the shadow behind a ridge, the air past the last
 * radar's range).
 *
 * ## The Wire Format
 *
 * `MCXS`, a version, a JSON header, then `nz x n x 2` bytes, levels outermost
 * from the ground up, the first point's column first, each cell its
 * reflectivity byte then its confidence byte, gzipped whole and served with
 * `Content-Encoding: gzip`, so the browser has unwrapped it by the time this
 * sees it, as the volumes are. Reflectivity is `byte / dbz_scale + dbz_floor`
 * dBZ and 0 where nothing was measured; confidence is `byte / 255`, 0 where
 * no beam reached the cell.
 *
 * Pure: no fetch and nothing of Vite's, so the unit tests can run it.
 */
import type { Rgba } from "../colormaps";
import { windowSteps } from "./archive";
import type { ArchiveWindow } from "./archive";
import type { paths as DataPaths } from "../api/generated/data";

/** What `/sections` takes, as the backend's schema has it. */
type SectionParams = NonNullable<DataPaths["/sections"]["get"]["parameters"]["query"]>;

/**
 * How far back the backend keeps the radars' own sweeps a section is sampled
 * from: a day. A step older than that, in a past window, has no section, and
 * the backend says so (410) rather than answering an empty one.
 */
export const SECTION_PAST_S = 24 * 60 * 60;

/** The longest and the shortest line a section is drawn along, in metres. */
export const SECTION_MAX_M = 400_000;
export const SECTION_MIN_M = 1_000;
/**
 * How far short of the longest line the app stops: more than what rounding
 * the ends to five decimals and `distanceM` can be out by together, so a line
 * held at the limit is never a metre over it.
 */
const SLACK_M = 100;

const MAGIC = 0x5358434d; // "MCXS", little-endian

/** What the header says of the section. */
export interface SectionHeader {
  /** The line's ends, `[lon, lat]`. */
  from: [number, number];
  to: [number, number];
  /** The moment it is of, ISO. */
  at: string;
  length_m: number;
  /** Columns along the line, and levels up. */
  n: number;
  nz: number;
  /** A column's length along the line, and a level's height, in metres. */
  step_m: [number, number];
  dbz_floor: number;
  dbz_scale: number;
  /** The radars that reached the line, by node code. */
  sites: string[];
  /** Mean confidence over the whole section, 0 to 1. */
  coverage: number;
  scanned_at: string | null;
  oldest_scan_at: string | null;
}

export interface Section {
  header: SectionHeader;
  /** `nz x n` cells, two bytes each, levels outermost from the ground up. */
  cells: Uint8Array;
}

/** Unpack one object, already gunzipped by the browser. Throws on anything that is not a section. */
export function decodeSection(buffer: ArrayBuffer): Section {
  if (buffer.byteLength < 12) throw new Error("not a section");
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== MAGIC) throw new Error("not a section");
  const version = view.getUint32(4, true);
  if (version !== 1) throw new Error(`unknown section version ${version}`);
  const headerLength = view.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 12, headerLength))) as SectionHeader;
  const cells = new Uint8Array(buffer, 12 + headerLength);
  const wanted = header.n * header.nz * 2;
  if (cells.length !== wanted) throw new Error(`section is ${cells.length} bytes, header wants ${wanted}`);
  return { header, cells };
}

/** The query `/sections` takes for a line at a moment. */
export function sectionQuery(from: [number, number], to: [number, number], at: Date): string {
  const point = ([lon, lat]: [number, number]) => `${lon.toFixed(5)},${lat.toFixed(5)}`;
  const params: SectionParams = { from: point(from), to: point(to), at: at.toISOString() };
  return Object.entries(params).map(([key, value]) => `${key}=${encodeURIComponent(value as string)}`).join("&");
}

const RADIANS = Math.PI / 180;
/** WGS84: the equatorial radius in metres, and the flattening. */
const EQUATOR_M = 6_378_137;
const FLATTENING = 1 / 298.257223563;

/**
 * Metres along the ground between two `[lon, lat]`s, on the ellipsoid
 * (Lambert's formula): within some metres over a section's lengths, where
 * the sphere is out by up to two kilometres in four hundred.
 */
export function distanceM(a: [number, number], b: [number, number]): number {
  const reduced = (lat: number) => Math.atan((1 - FLATTENING) * Math.tan(lat * RADIANS));
  const [beta1, beta2] = [reduced(a[1]), reduced(b[1])];
  const half = Math.sin((beta2 - beta1) / 2) ** 2
    + Math.cos(beta1) * Math.cos(beta2) * Math.sin(((b[0] - a[0]) * RADIANS) / 2) ** 2;
  const angle = 2 * Math.asin(Math.min(1, Math.sqrt(half)));
  if (angle === 0) return 0;
  const mean = (beta1 + beta2) / 2;
  const apart = (beta2 - beta1) / 2;
  const x = (angle - Math.sin(angle)) * (Math.sin(mean) * Math.cos(apart) / Math.cos(angle / 2)) ** 2;
  const y = (angle + Math.sin(angle)) * (Math.cos(mean) * Math.sin(apart) / Math.sin(angle / 2)) ** 2;
  return EQUATOR_M * (angle - (FLATTENING / 2) * (x + y));
}

/** Whether a line from `from` may end at `to`: no longer than a section goes. */
export function withinReach(from: [number, number], to: [number, number]): boolean {
  return distanceM(from, to) <= SECTION_MAX_M - SLACK_M;
}

/** Whether a section can be drawn along the line at all: neither too long nor too short. */
export function sectionFits(from: [number, number], to: [number, number]): boolean {
  return withinReach(from, to) && distanceM(from, to) >= SECTION_MIN_M;
}

/** A latitude's height on the Mercator map and back, in the map's own radians. */
const mercator = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * RADIANS) / 2));
const latitude = (y: number) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RADIANS;

/**
 * The furthest a line from `from` gets towards `to`: `to` itself within
 * reach, else the point on the straight line the map draws between them
 * where the longest section ends, so a handle pulled past the limit stays in
 * the direction it is pulled.
 */
export function reachTowards(from: [number, number], to: [number, number]): [number, number] {
  if (withinReach(from, to)) return to;
  const [y0, y1] = [mercator(from[1]), mercator(to[1])];
  const along = (t: number): [number, number] => [from[0] + (to[0] - from[0]) * t, latitude(y0 + (y1 - y0) * t)];
  let [inside, outside] = [0, 1];
  for (let i = 0; i < 32; i += 1) {
    const middle = (inside + outside) / 2;
    if (withinReach(from, along(middle))) inside = middle;
    else outside = middle;
  }
  return along(inside);
}

/** The ring a line from `from` can end within, closed, `[lon, lat]` each. */
export function reachRing(from: [number, number], points = 96): [number, number][] {
  const y0 = mercator(from[1]);
  // Well past the limit on the map, whose scale grows with the latitude.
  const far = (2 * SECTION_MAX_M) / EQUATOR_M / Math.cos(from[1] * RADIANS);
  return Array.from({ length: points + 1 }, (_, i) => {
    const bearing = (2 * Math.PI * (i % points)) / points;
    return reachTowards(from, [from[0] + (far * Math.sin(bearing)) / RADIANS, latitude(y0 + far * Math.cos(bearing))]);
  });
}

/** How far to either side of a storm's middle a line drawn through it goes, in metres. */
export const STORM_HALF_M = 40_000;

/**
 * The line through a storm at `centre`, along the way it is going, so A is
 * behind it and B ahead; west to east for one whose heading is not known.
 * Long enough for a storm and its anvil, and its ends can be moved.
 */
export function lineThrough(centre: [number, number], headingDeg: number | null): { from: [number, number]; to: [number, number] } {
  const heading = (headingDeg ?? 90) * RADIANS;
  const north = (STORM_HALF_M * Math.cos(heading)) / EQUATOR_M / RADIANS;
  const east = (STORM_HALF_M * Math.sin(heading)) / EQUATOR_M / Math.cos(centre[1] * RADIANS) / RADIANS;
  return { from: [centre[0] - east, centre[1] - north], to: [centre[0] + east, centre[1] + north] };
}

/** Whether the radars' sweeps for `at` are still kept, `nowMs` being now. */
export function sectionKept(at: Date, nowMs: number): boolean {
  return at.getTime() >= nowMs - SECTION_PAST_S * 1000;
}

/**
 * Whether a cross-section can be drawn in this window at all: always live,
 * and in a past window only while its last step is within the day the
 * sweeps are kept. A window that reaches into that day has sections on its
 * later steps; the panel says so on the others.
 */
export function windowHasSections(window: ArchiveWindow | null, nowMs: number): boolean {
  return window === null || window.end * 1000 >= nowMs - SECTION_PAST_S * 1000;
}

/** How far back the panel's own player goes live, in seconds: as far as the map's. */
const REEL_SPAN_S = 2 * 60 * 60;

/**
 * The steps the panel's player has, oldest first: live, the two hours up to
 * the newest observation, and in a past window its own steps, as far as their
 * sweeps are kept. Never a forecast step: a section is of what the radars
 * saw. `newestS` and the steps are in seconds since the epoch.
 */
export function sectionSteps(window: ArchiveWindow | null, newestS: number, nowMs: number): number[] {
  if (!window && !(newestS > 0)) return [];
  return windowSteps(window ?? { start: newestS - REEL_SPAN_S, end: newestS })
    .filter((step) => sectionKept(new Date(step * 1000), nowMs));
}

/** The step a new line's section opens at: the map's, or the nearest there is. 0 without steps. */
export function openingStep(steps: number[], shownS: number): number {
  if (!steps.length) return 0;
  return steps.filter((step) => step <= shownS).at(-1) ?? (shownS > 0 ? steps[0] : steps[steps.length - 1]);
}

/** The ink the unseen cells are hatched in: light on a dark panel, dark on a light one. */
export type Ink = "light" | "dark";

/**
 * The section as pixels, one per cell, `n` wide and `nz` tall with the top
 * level in the first row, so a canvas draws it the right way up.
 *
 * Reflectivity through the map's palette (`rvp6Table`, whose index is the
 * section's own byte: half a dB a step from -32.5), its alpha multiplied by
 * the confidence as the raymarcher does, so a cell the beams barely reached
 * fades rather than ending in a crisp edge. A cell no beam reached is
 * hatched: every other cell along a diagonal in a faint ink, so the cone of
 * silence and the air past the last radar read as "not seen" and never as
 * clear sky.
 */
export function paintSection(section: Section, table: Rgba[], ink: Ink): Uint8ClampedArray<ArrayBuffer> {
  const { n, nz } = section.header;
  const pixels = new Uint8ClampedArray(n * nz * 4);
  const hatch: Rgba = ink === "light" ? [255, 255, 255, 64] : [0, 0, 0, 48];
  for (let level = 0; level < nz; level += 1) {
    const row = nz - 1 - level;
    for (let column = 0; column < n; column += 1) {
      const cell = (level * n + column) * 2;
      const out = (row * n + column) * 4;
      const confidence = section.cells[cell + 1];
      if (confidence === 0) {
        if ((row + column) % 3 === 0) {
          pixels[out] = hatch[0];
          pixels[out + 1] = hatch[1];
          pixels[out + 2] = hatch[2];
          pixels[out + 3] = hatch[3];
        }
        continue;
      }
      const colour = table[section.cells[cell]] ?? table[table.length - 1];
      pixels[out] = colour[0];
      pixels[out + 1] = colour[1];
      pixels[out + 2] = colour[2];
      pixels[out + 3] = Math.round((colour[3] * confidence) / 255);
    }
  }
  return pixels;
}

/** Where round kilometres fall along an axis `length` metres long, 0 at its start and 1 at its end. */
export function axisTicks(lengthM: number, everyKm: number): { km: number; at: number }[] {
  const ticks: { km: number; at: number }[] = [];
  if (!(lengthM > 0)) return ticks;
  for (let km = 0; km * 1000 <= lengthM; km += everyKm) ticks.push({ km, at: (km * 1000) / lengthM });
  return ticks;
}

/** A tick spacing that gives a few labels along `lengthM`: 10, 20, 50 or 100 km. */
export function tickSpacingKm(lengthM: number): number {
  const km = lengthM / 1000;
  if (km <= 60) return 10;
  if (km <= 150) return 20;
  if (km <= 350) return 50;
  return 100;
}

/** The distance along the line in kilometres, for the caption and the handles. */
export function lengthKm(header: SectionHeader): number {
  return Math.round(header.length_m / 1000);
}

/** One end of the line in the panel: "Kassel (A)", or the letter alone where no place is known. */
export function endLabel(name: string | null, letter: "A" | "B"): string {
  return name ? `${name} (${letter})` : letter;
}
