/**
 * Whether the flight's page keeps the live weather, whatever it is.
 *
 * With no thunderstorm on the radar now, the flight's page flies the
 * strongest storm of the history instead (lib/studio/flight/stormOfHistory.ts).
 * `?weather=live` is the reader's own "the live weather, whatever it is",
 * which the page never overrides.
 *
 * A link shared in flight says whose weather it was flown in, in its
 * snapshot (lib/studio/snapshot.ts, `weather`): `"live"`, or absent. A
 * link from before that says `"demo"`, a recorded storm that is no longer
 * served, is read as saying nothing and opens on the live weather.
 */
import { readSnapshot, SNAPSHOT_KEY } from "./lib/studio/snapshot";

export const WEATHER_KEY = "weather";
export type WeatherChoice = "live" | null;

/** Whether a location is the flight's page: meteoair.html, or a page at `#meteoair` (lib/studio/flightPage.ts). */
export function isFlightPage(location: Pick<Location, "pathname" | "hash">): boolean {
  return /\/meteoair(\.html)?$/i.test(location.pathname) || location.hash.toLowerCase() === "#meteoair";
}

/** What a location asks of the weather, on the flight's page; null anywhere else, or where it asks nothing it can have. */
export function weatherChoice(location: Pick<Location, "pathname" | "hash" | "search">): WeatherChoice {
  if (!isFlightPage(location)) return null;
  const query = new URLSearchParams(location.search);
  const asked = (query.get(WEATHER_KEY) ?? readSnapshot(query.get(SNAPSHOT_KEY))?.weather);
  return typeof asked === "string" && asked.toLowerCase() === "live" ? "live" : null;
}
