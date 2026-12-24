/**
 * The wind high over a flight, as the weather models have it: what blows
 * the storms' anvils out (cloudShape.ts `anvilBlownBy`); and from the same
 * answer how high the air is at freezing, which a storm that is cut open
 * has drawn through it (stormScale.ts). Asked of the
 * backend by quarter-degree cell and by hour, so a flight asks once or
 * twice, and never with where the aircraft is. Quietly: a backend that
 * has none leaves the anvils to the storms' own motion.
 */
import { v3APIBaseUrl } from "../../../urls";
import { timedFetch } from "../../timedFetch";
import type { WindAloft } from "./cloudShape";

/** The wind at one pressure level over a place. */
export interface WindLevel {
  /** Metres above the sea the level lies at there. */
  height_m: number;
  /** Metres a second, and the degrees it blows from, clockwise from north. */
  speed_ms: number;
  from_deg: number;
}

const CELL_DEGREES = 0.25;
const HOUR_SECONDS = 3600;
/** How long a cell that could not be had is left alone, ms. */
const AGAIN_MS = 10 * 60_000;
/** How many answers are kept: a flight crosses a cell in minutes. */
const KEPT = 24;

/** The middle of the cell a place is in. */
export function windCell(lon: number, lat: number): [number, number] {
  const middle = (degrees: number) => (Math.floor(degrees / CELL_DEGREES) + 0.5) * CELL_DEGREES;
  return [middle(lon), middle(lat)];
}

/** A level's wind as metres a second to the east and to the north. */
export function blowing({ speed_ms, from_deg }: WindLevel): [number, number] {
  const from = (from_deg * Math.PI) / 180;
  return [-speed_ms * Math.sin(from), -speed_ms * Math.cos(from)];
}

/** The wind at a height, km, between the levels above and below it; the nearest level's outside them, and null of none. */
export function windAtKm(levels: readonly WindLevel[], km: number): WindAloft | null {
  const sorted = levels.filter((level) => [level.height_m, level.speed_ms, level.from_deg].every(Number.isFinite))
    .sort((a, b) => a.height_m - b.height_m);
  if (!sorted.length) return null;
  const above = sorted.findIndex((level) => level.height_m >= km * 1000);
  if (above <= 0) return blowing(sorted[above < 0 ? sorted.length - 1 : 0]);
  const [low, high] = [sorted[above - 1], sorted[above]];
  const t = (km * 1000 - low.height_m) / Math.max(high.height_m - low.height_m, 1);
  const [a, b] = [blowing(low), blowing(high)];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** The air over a place in one hour, as the answer has it: the wind by height, and how high it is at freezing. */
interface Aloft {
  levels: WindLevel[];
  /** Metres above the sea the air is 0 °C at; null where it is colder all the way down, or the answer does not say. */
  freezingM: number | null;
}

/** The freezing level an answer gives, metres: a height, or null for none, for an answer without one and for anything else. */
export function freezingOf(answer: { freezing_level_m?: unknown }): number | null {
  const height = answer.freezing_level_m;
  return typeof height === "number" && Number.isFinite(height) ? height : null;
}

const kept = new Map<string, { aloft: Promise<Aloft | null>; againAt: number }>();

/** The air over a place at a time, unix seconds; null where there is none to be had. */
function aloftAt(lon: number, lat: number, seconds: number): Promise<Aloft | null> {
  const [east, north] = windCell(lon, lat);
  const at = Math.round(seconds / HOUR_SECONDS) * HOUR_SECONDS;
  const key = `${east},${north},${at}`;
  const held = kept.get(key);
  if (held && Date.now() < held.againAt) return held.aloft;
  // One that was answered is never asked again; one that failed, later.
  const asked = { aloft: Promise.resolve<Aloft | null>(null), againAt: Infinity };
  asked.aloft = timedFetch(`${v3APIBaseUrl}/wind/aloft?latitude=${north}&longitude=${east}&at=${at}`)
    .then(async (response) => (response.ok ? ((await response.json()) as { levels?: WindLevel[]; freezing_level_m?: unknown }) : null))
    .catch(() => null)
    .then((answer) => {
      if (answer?.levels?.length) return { levels: answer.levels, freezingM: freezingOf(answer) };
      asked.againAt = Date.now() + AGAIN_MS;
      return null;
    });
  kept.delete(key);
  kept.set(key, asked);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return asked.aloft;
}

/** The wind by height over a place at a time, unix seconds; null where there is none to be had. */
export const windLevels = (lon: number, lat: number, seconds: number): Promise<WindLevel[] | null> => (
  aloftAt(lon, lat, seconds).then((aloft) => aloft?.levels ?? null)
);

/**
 * How high the air is at freezing over a place at a time, metres above the
 * sea, as the weather models have it: the same answer the wind is from, so
 * a flight that has asked for the one has the other. Null where the air is
 * colder than that all the way down, and where there is no answer.
 */
export const freezingLevelAloft = (lon: number, lat: number, seconds: number): Promise<number | null> => (
  aloftAt(lon, lat, seconds).then((aloft) => aloft?.freezingM ?? null)
);

/** How high the anvils' wind is read, km: about 250 hPa. */
const ANVIL_WIND_KM = 10.5;

/** The wind at the anvils' height over a place at a time, unix seconds. */
export const anvilWindAloft = async (lon: number, lat: number, seconds: number): Promise<WindAloft | null> => {
  const levels = await windLevels(lon, lat, seconds);
  return levels && windAtKm(levels, ANVIL_WIND_KM);
};
