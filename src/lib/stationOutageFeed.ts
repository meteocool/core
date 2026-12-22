import { fetchStationObservations, fetchStations, quietly } from "../api";
import { outageOf, SILENT_AFTER_MINUTES, VITAL_PARAMETERS, type StationFeature, type StationOutage } from "./stationOutage";

/**
 * Asking which weather stations are down (lib/stationOutage.ts), for the
 * station map and the status sheet: the stations there are, and those that
 * reported lately. Asked for only by whoever shows it, and kept, so the two
 * share an answer.
 */

/** How long an answer is kept: a station is down after hours, so minutes do not matter. */
const KEPT_MS = 10 * 60_000;
/** How long the list of stations is: it changes by the day. */
const LIST_KEPT_MS = 60 * 60_000;

/** One answer at a time, asked for again once it is older than `keptMs`; a failure is not kept. */
function kept<T>(ask: () => Promise<T>, keptMs: number): () => Promise<T> {
  let held: { answer: Promise<T>; askedMs: number } | null = null;
  return () => {
    if (held && Date.now() - held.askedMs < keptMs) return held.answer;
    const mine = { answer: ask(), askedMs: Date.now() };
    held = mine;
    mine.answer.catch(() => { if (held === mine) held = null; });
    return mine.answer;
  };
}

const listed = kept<StationFeature[]>(() => fetchStations(quietly).then(({ features }) => features), LIST_KEPT_MS);

const outage = kept<StationOutage>(async () => {
  const [stations, reports] = await Promise.all([
    listed(), fetchStationObservations([...VITAL_PARAMETERS], null, SILENT_AFTER_MINUTES, quietly),
  ]);
  return outageOf(stations, new Set(reports.features.map(({ properties }) => properties.station)));
}, KEPT_MS);

/** The stations that are down now; null where that cannot be told, which is not an outage. */
export const stationOutage = (): Promise<StationOutage | null> => outage().catch(() => null);
