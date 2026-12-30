/**
 * When a flight on the flight's page is flown, as its plan asks
 * (components/studio/flight/Preflight.svelte): the radar's now, a past
 * moment the archive keeps (lib/archive.ts), or the strongest storm of that
 * history (stormOfHistory.ts), which the page is on unasked where the live
 * sky has no thunderstorm (fallback.ts).
 *
 * A past moment, the storm's too, opens a past window ending on it, which
 * the 3D map, its radar and its strikes then answer for; the page says so
 * only in the plan. Nothing is loaded again for it. Such a flight is the
 * pilot's alone, and the plan's multiplayer is off for it (board/config.ts).
 */
import { get } from "svelte/store";
import { archiveWindow } from "../../../stores";
import { onGrid, windowAround } from "../../archive";
import type { ArchiveCoverage, ArchiveWindow } from "../../archive";
import { loadFlightCoverage, loadStormCoverage } from "../../archiveCoverage";
import { showcaseMoment } from "./showcase";
import { findHistoryStorm } from "./stormOfHistory";
import type { HistoryStorm } from "./stormOfHistory";

export type FlightWhen = { kind: "now" } | { kind: "storm" } | { kind: "past"; at: number };

/** The time of day the plan offers on a day picked: late afternoon, when thunderstorms are at their height. */
export const DEFAULT_MINUTE = 16 * 60;

/** When the page's flight is flown, from the window open on it and the history's storm. */
export function whenOf(past: ArchiveWindow | null, step: number | null, storm: HistoryStorm | null = null): FlightWhen {
  if (!past || step === null) return { kind: "now" };
  return storm && step === storm.at && past.end === storm.at ? { kind: "storm" } : { kind: "past", at: step };
}

/**
 * The moment at `minute` of a day's clock, `clock(day, minute)` the
 * reader's calendar handing back unix seconds: on the five-minute grid,
 * kept inside what the archive covers. Null where there is no archive.
 */
export function momentOn(
  day: number,
  minute: number,
  coverage: ArchiveCoverage | null,
  clock: (day: number, minute: number) => number,
): number | null {
  if (!coverage) return null;
  const at = onGrid(clock(day, Math.max(0, Math.min(1435, Math.round(minute / 5) * 5))));
  return Math.min(Math.max(at, coverage.since), onGrid(coverage.until));
}

/**
 * The past window a flight at `at` is flown in opened: two hours ending on
 * it, as the archive keeps it with all a flight draws; a recorded flight's
 * own moment (showcase.ts), wherever it keeps the storms' 3D clouds.
 * Whether it opened.
 */
export async function openPastAt(at: number): Promise<boolean> {
  const coverage = await (showcaseMoment(at) ? loadStormCoverage() : loadFlightCoverage());
  const past = coverage ? windowAround(at, coverage) : null;
  if (!past) return false;
  archiveWindow.set(past);
  return true;
}

/**
 * The past window on the history's strongest storm opened: whether it was.
 * The storm, where there was one, for the plan to fly at.
 */
export async function openHistoryStorm(): Promise<HistoryStorm | null> {
  const storm = await findHistoryStorm();
  if (!storm || !(await openPastAt(storm.at))) return null;
  return storm;
}

/**
 * The page's flight flown at `next`: the window opened or closed. Where it
 * is the history's storm, that storm, for the plan to fly at.
 */
export async function flyWhen(next: FlightWhen): Promise<HistoryStorm | null> {
  if (next.kind === "storm") return openHistoryStorm();
  if (next.kind === "now") {
    if (get(archiveWindow)) archiveWindow.set(null);
    return null;
  }
  await openPastAt(next.at);
  return null;
}
