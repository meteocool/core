/**
 * The measured cloud bases and the weather stations' air round a flight,
 * asked of the backend: what cloudBase.ts has the cloud base from.
 */
import { get } from "svelte/store";
import { fetchCloudBases, fetchStationObservations } from "../../../api";
import { archiveStep } from "../../../stores";
import { cloudBase, heightMeant } from "./cloudBase";
import type { CloudBase, MeasuredBase, StationAir } from "./cloudBase";

/** What was reported at a moment, of everywhere at once. */
interface Reports {
  air: StationAir[];
  measured: MeasuredBase[];
}

/**
 * The reports, as last asked, and for which moment (unix seconds, null
 * for now): every station reports at once, so one answer serves a whole
 * flight for a while.
 */
let asked: { askedAt: number; moment: number | null; reports: Promise<Reports> } | null = null;
const ASK_AGAIN_MS = 10 * 60_000;
/** Stations report every ten minutes: past moments this close share one answer, seconds. */
const SAME_MOMENT_S = 10 * 60;

/** Every station's temperature and dew point, at a moment or now; none where the backend has no stations. */
const stationAir = (at: Date | null): Promise<StationAir[]> => (
  fetchStationObservations(["temperature_c", "dew_point_c"], at, 90).then(({ features }) => (
    features.flatMap(({ geometry, properties }): StationAir[] => {
      const { temperature_c: temperature, dew_point_c: dewPoint, elevation_m: elevation } = properties;
      // Not every network says how high its stations stand.
      if (typeof temperature !== "number" || typeof dewPoint !== "number" || typeof elevation !== "number") return [];
      return [{ lon: geometry.coordinates[0], lat: geometry.coordinates[1], elevation, temperature, dewPoint }];
    })
  ), () => [])
);

/** Every measured cloud base, at a moment or now; none where the backend has none, and none of a clear sky. */
const measuredBases = (at: Date | null): Promise<MeasuredBase[]> => (
  fetchCloudBases(at).then(({ features }) => (
    features.flatMap(({ geometry, properties }): MeasuredBase[] => {
      const { source, base_m: base, elevation_m: elevation } = properties;
      if (typeof base !== "number" || typeof elevation !== "number") return [];
      return [{ lon: geometry.coordinates[0], lat: geometry.coordinates[1], base: elevation + heightMeant(source, base) }];
    })
  ), () => [])
);

/** The reports of the moment the map shows: the past window's step where one is open, else now. */
function reports(): Promise<Reports> {
  const step = get(archiveStep);
  const moment = step === null ? null : Math.floor(step / SAME_MOMENT_S) * SAME_MOMENT_S;
  if (asked && asked.moment === moment && (moment !== null || Date.now() - asked.askedAt < ASK_AGAIN_MS)) {
    return asked.reports;
  }
  const at = step === null ? null : new Date(step * 1000);
  const answer = Promise.all([stationAir(at), measuredBases(at)]).then(([air, measured]) => ({ air, measured }));
  asked = { askedAt: Date.now(), moment, reports: answer };
  return answer;
}

/** The cloud base round a place at the moment flown in, measured or worked out; null where nothing there says. */
export async function cloudBaseAt(lon: number, lat: number): Promise<CloudBase | null> {
  const { air, measured } = await reports();
  return cloudBase(air, lon, lat, measured);
}
