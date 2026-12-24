/**
 * The lightning a weather satellite saw in a storm: flashes a minute, up to
 * the time they are known.
 *
 * Over Europe that time is minutes behind the radar, and a minute can be
 * missing. What is not known is left out, never shown as no lightning.
 */
import type { StormDetail, StormProperties } from "../api";

const MINUTE = 60_000;
/** A rate is a mean over this many minutes, so many of them known at least. */
const RATE_MINUTES = 5;
const KNOWN_MINUTES = 3;
/** How far behind the moment looked at a rate may lie and still be its. */
const HOLDS = 30 * MINUTE;

export interface FlashRate {
  /** Flashes a minute. */
  rate: number;
  /** The time it is known up to, unix ms. */
  until: number;
}

type Flashes = StormDetail["flashes"];

const mean = (minutes: readonly (number | null)[]): number | null => {
  const known = minutes.filter((count): count is number => count !== null);
  return known.length < KNOWN_MINUTES ? null : known.reduce((sum, count) => sum + count, 0) / known.length;
};

/**
 * A storm's rate as of `at`, unix ms, or null where it is not known. The
 * storm's own where that is not from after `at`; in the archive, where the
 * record runs on past the step on screen, worked out from the minutes.
 */
export function flashRate(storm: StormProperties | null, flashes: Flashes, at: number): FlashRate | null {
  const until = storm?.flash_rate_at ? Date.parse(storm.flash_rate_at) : null;
  if (until !== null && storm?.flash_rate != null && until <= at) return { rate: storm.flash_rate, until };
  if (!flashes) return null;
  const since = Date.parse(flashes.since);
  let end = Math.min(flashes.minutes.length, Math.floor((at - since) / MINUTE));
  while (end > 0 && flashes.minutes[end - 1] === null) end -= 1;
  if (end <= 0 || at - (since + end * MINUTE) > HOLDS) return null;
  const rate = mean(flashes.minutes.slice(Math.max(0, end - RATE_MINUTES), end));
  return rate === null ? null : { rate, until: since + end * MINUTE };
}

/**
 * The rate over a storm's life, a point every five minutes back from the time
 * it is known up to, so the last is the storm's rate; null where it is not known.
 */
export function flashHistory(flashes: Flashes): Array<{ t: number; v: number | null }> {
  if (!flashes) return [];
  const since = Date.parse(flashes.since);
  const points: Array<{ t: number; v: number | null }> = [];
  for (let end = flashes.minutes.length; end > 0; end -= RATE_MINUTES) {
    points.unshift({ t: since + end * MINUTE, v: mean(flashes.minutes.slice(Math.max(0, end - RATE_MINUTES), end)) });
  }
  return points;
}

/** "0.4/min", "12/min". */
export const perMinute = (rate: number): string => `${rate.toFixed(rate > 0 && rate < 9.95 ? 1 : 0)}/min`;

/** Whose satellite saw them: Meteosat's over Europe, GOES's over the Americas. */
export const flashOperator = (lon: number): string => (lon > -45 ? "EUMETSAT Meteosat" : "NOAA GOES");
