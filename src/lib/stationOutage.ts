import type { components } from "../api/generated/data";
import type { StationChoice, StationParameter } from "./stations";

/**
 * Which weather stations have stopped reporting, and which countries' have.
 *
 * The stations' values come from many weather services, and one of them, or
 * the feed they share, can stop while the rest keep going. The service goes
 * on listing a station for days after its last report, so one that is listed
 * and has reported nothing lately is down. That is no fault of the map's or
 * of the radar's: it is told where the reader looks for it (the status
 * sheet, the station's own), and changes nothing about the pill.
 *
 * Pure: lib/stationOutageFeed.ts asks for the two answers it is made of.
 */

export type StationFeature = components["schemas"]["StationFeature"];
type StationInfo = components["schemas"]["StationInfo"];

/**
 * How long a station has said nothing before it counts as down: two hourly
 * reports missed, and the half hour one takes to arrive.
 */
export const SILENT_AFTER_MINUTES = 150;

/** What a station is asked for to tell whether it reports at all: every one listed measures one of these, but for a few. */
export const VITAL_PARAMETERS: readonly StationParameter[] = [
  "temperature_c", "wind_speed_m_s", "precipitation_mm", "precipitation_1h_mm",
];

/** The datasets those come from, as both of the services name them; a station with none of them is not judged. */
const VITAL_DATASETS = ["air_temperature", "wind", "wind_speed", "precipitation", "precipitation_amount"];

/** The datasets each choice is measured in, as both of the services name them. */
const DATASETS: Record<StationChoice, readonly string[]> = {
  wind: ["wind", "wind_speed"],
  gusts: ["extreme_wind", "wind_speed_of_gust"],
  temperature: ["air_temperature"],
  precipitation: ["precipitation", "precipitation_amount"],
  humidity: ["air_temperature", "relative_humidity"],
  pressure: ["air_temperature", "air_pressure_at_mean_sea_level"],
};

/** Whether a station measures what a choice shows, so a gauge that is down is not missed on a map of the wind. */
export function measures(choice: StationChoice, station: Pick<StationInfo, "source" | "datasets">): boolean {
  // Germany's service has humidity and pressure in one series with the temperature; the others name each.
  const names = station.source === "esoh" ? DATASETS[choice].slice(-1) : DATASETS[choice].slice(0, 1);
  return names.some((name) => station.datasets.includes(name));
}

/** The stations listed that are not among those `reporting`. */
export function silentStations(listed: readonly StationFeature[], reporting: ReadonlySet<string>): StationFeature[] {
  return listed.filter(({ properties }) => !reporting.has(properties.station)
    && properties.datasets.some((name) => VITAL_DATASETS.includes(name)));
}

/** Fewer stations than this say nothing about their country's. */
const MIN_STATIONS = 3;

/** More than this share of a country's stations silent, and it is the country's, not theirs. */
const MOSTLY = 0.5;

/** The countries most of whose stations are silent, ISO 3166-1 alpha-2. */
export function silentCountries(listed: readonly StationFeature[], silent: readonly StationFeature[]): string[] {
  const count = (stations: readonly StationFeature[]) => {
    const by = new Map<string, number>();
    for (const { properties: { country } } of stations) if (country) by.set(country, (by.get(country) ?? 0) + 1);
    return by;
  };
  const missing = count(silent);
  return [...count(listed)]
    .filter(([country, all]) => all >= MIN_STATIONS && (missing.get(country) ?? 0) / all > MOSTLY)
    .map(([country]) => country);
}

/** The stations that are down, and the countries most of whose are. */
export interface StationOutage {
  silent: StationFeature[];
  countries: string[];
}

export function outageOf(listed: readonly StationFeature[], reporting: ReadonlySet<string>): StationOutage {
  const silent = silentStations(listed, reporting);
  return { silent, countries: silentCountries(listed, silent) };
}

/** Whether a country that is silent has stations on this screen: west, south, east, north. */
export function silentInView(outage: StationOutage, [west, south, east, north]: readonly [number, number, number, number]): boolean {
  return outage.silent.some(({ properties, geometry: { coordinates: [lon, lat] } }) => (
    lon >= west && lon <= east && lat >= south && lat <= north
      && properties.country != null && outage.countries.includes(properties.country)
  ));
}
