/**
 * The recorded storm: a past moment of the radar's own weather to fly at,
 * where the live sky is not the better look (showcase.ts), or where the
 * reader asks for it in the plan (when.ts; the "Recorded storm" button by
 * its days). A flight picked by hand where the history keeps one of those
 * (showcase.ts, `SHOWCASE`), taken in turn; else the history's strongest
 * storm, found by rule.
 *
 * The backend keeps a continuous history (`/v3/archive`), so the storm is
 * just a past window on the page's own weather: nothing is loaded again to
 * go onto it or off it.
 *
 * Found from the storms the history lists over all it keeps, the severe
 * ones only: those that lived long enough to be weather rather than
 * clutter, ranked by how much they mattered and how long they lasted. The
 * best few are looked at in their middle, and the first one with a
 * thunderstorm there, a heavy core with lightning (fallback.ts), is it;
 * where none has, the best of them with 3D clouds there all the same. One
 * without any is never it: the radar's history can reach further back than
 * its 3D clouds do.
 *
 * The storms are asked for over the last few weeks of it at most
 * (`stormListWindow`): the storm list refuses a window that reaches further back
 * than a month, however much further the radar's history goes.
 */
import { writable } from "svelte/store";
import { fetchStorms, quietly } from "../../../api";
import type { Storm } from "../../../api";
import { loadFlightCoverage, loadStormCoverage } from "../../archiveCoverage";
import { onGrid, STEP_S, windowAround } from "../../archive";
import type { ArchiveCoverage } from "../../archive";
import { distanceM } from "./geo";
import { skyAt, systemsAt, worthy, WORTHY_DBZ } from "./fallback";
import { flown, SHOWCASE, showcaseTurn } from "./showcase";
import type { ShowcaseCamera, ShowcaseFlight } from "./showcase";
import type { PastSky } from "./skies";
import { stormSystems, withStrikes } from "./spawn";
import type { StormSystem } from "./spawn";
import type { FlightStart } from "../flightLink";

/**
 * The storm, at its moment: unix seconds on the five-minute grid, and where
 * it stood then, degrees. Where it is a flight picked by hand, that
 * flight's name and the start it is flown from.
 */
export interface HistoryStorm {
  at: number;
  lon: number;
  lat: number;
  picked?: { id: string; start: FlightStart; camera: ShowcaseCamera };
}

/** Everywhere the radar sees, west, south, east, north, degrees. */
const EUROPE: [number, number, number, number] = [-30, 25, 50, 75];
/** The severity the storms are listed from: severe, as the storm list grades them. */
const MIN_SEVERITY = 2;
/** And for the skies N goes on to, of which there should be several: a quiet week has a severe storm or none. */
const SKY_SEVERITY = 1;
/** A storm shorter-lived than this is most often clutter, however strong it looked, minutes. */
const MIN_LIFE_MIN = 30;
/** A storm lasting this long or more counts in full; a shorter one for as much of it as it lasted, minutes. */
const FULL_LIFE_MIN = 90;
/** How many of the best are looked at for lightning. */
const LOOKED_AT = 6;
/** A system whose edge is this near where the storm stood holds the storm, km. */
const SAME_STORM_KM = 30;
/** How far back the storms are asked for at most: inside the storm list's month, with a day to spare, seconds. */
export const STORMS_BACK_S = 29 * 86_400;

const seconds = (iso: string) => Date.parse(iso) / 1000;

/** Where a storm stood at `at`: on its path, as far along as `at` is through its life; else where it was last. */
function whereAt(storm: Storm, fraction: number): [number, number] {
  const path = storm.properties.path;
  if (path.type === "LineString" && path.coordinates.length) {
    const point = path.coordinates[Math.min(path.coordinates.length - 1, Math.round(fraction * (path.coordinates.length - 1)))];
    return [point[0], point[1]];
  }
  const [lon, lat] = storm.geometry.coordinates;
  return [lon, lat];
}

/**
 * The storms worth looking at, best first, each at the middle of its life
 * where the history still keeps it.
 */
export function historyCandidates(storms: readonly Storm[], coverage: ArchiveCoverage): HistoryStorm[] {
  return storms
    .flatMap((storm) => {
      const born = seconds(storm.properties.born_at);
      const last = seconds(storm.properties.last_seen);
      const lifeMin = (last - born) / 60;
      if (!Number.isFinite(lifeMin) || lifeMin < MIN_LIFE_MIN) return [];
      if ((storm.properties.peak_dbz ?? 0) < WORTHY_DBZ) return [];
      const at = onGrid((born + last) / 2);
      // The flight's window ends on its moment: one step in at least, and not past what the history keeps.
      if (at < coverage.since + STEP_S || at > coverage.until) return [];
      const [lon, lat] = whereAt(storm, 0.5);
      const score = (storm.properties.rating ?? 0) * Math.min(1, lifeMin / FULL_LIFE_MIN);
      return [{ at, lon, lat, score }];
    })
    .sort((a, b) => b.score - a.score)
    .map(({ at, lon, lat }) => ({ at, lon, lat }));
}

/**
 * The part of the history the storms are asked for over: all of it, but no
 * further back from `now` (unix seconds) than STORMS_BACK_S. Null where
 * nothing of it is left that recent.
 */
export function stormListWindow(coverage: ArchiveCoverage, now: number): ArchiveCoverage | null {
  // The first step after the cut-off: a window starting on it is inside the limit.
  const since = Math.max(coverage.since, onGrid(now - STORMS_BACK_S) + STEP_S);
  return since < coverage.until ? { ...coverage, since } : null;
}

/** The history's storms worth looking at, best first (`historyCandidates`); empty where there are none, or they did not come. */
async function candidates(minSeverity = MIN_SEVERITY): Promise<HistoryStorm[]> {
  const kept = await loadFlightCoverage();
  const coverage = kept && stormListWindow(kept, Date.now() / 1000);
  if (!coverage) return [];
  try {
    const answer = await fetchStorms(EUROPE, { since: coverage.since, until: coverage.until }, quietly, { minSeverity });
    return historyCandidates(answer.features ?? [], coverage);
  } catch {
    return [];
  }
}

/** The systems a storm of the history may be one of: those that reach to where it stood. */
const about = (storm: HistoryStorm, systems: readonly StormSystem[]) => systems.filter((system) => (
  distanceM(storm.lon, storm.lat, system.lon, system.lat) / 1000 <= system.radiusKm + SAME_STORM_KM
));

/** The recorded flights the history keeps, in the order given. */
export function keptFlights(flights: readonly ShowcaseFlight[], coverage: ArchiveCoverage): ShowcaseFlight[] {
  // The flight's window ends on its moment: one step in at least.
  return flights.filter((flight) => flight.at >= coverage.since + STEP_S && flight.at <= coverage.until);
}

/**
 * The reader's next recorded flight (showcase.ts, `showcaseTurn`) that the
 * history keeps with its 3D clouds; null where it keeps none of them.
 */
async function pickedFlight(coverage: ArchiveCoverage): Promise<HistoryStorm | null> {
  for (const flight of showcaseTurn(keptFlights(SHOWCASE, coverage), flown().seen)) {
    const systems = await systemsAt(flight.at);
    // The lists did not come: nothing is known of any of them.
    if (!systems) return null;
    const storm = { at: flight.at, lon: flight.lon, lat: flight.lat };
    if (about(storm, systems).length) return { ...storm, picked: { id: flight.id, start: flight.start, camera: flight.camera } };
  }
  return null;
}

async function find(): Promise<HistoryStorm | null> {
  // A flight picked by hand was looked at as its moment is kept: flown wherever the history has its 3D clouds.
  const withStorms = await loadStormCoverage();
  const picked = withStorms && await pickedFlight(withStorms);
  if (picked) return picked;
  let clouded: HistoryStorm | null = null;
  for (const candidate of (await listed()).slice(0, LOOKED_AT)) {
    const near = about(candidate, (await systemsAt(candidate.at)) ?? []);
    if (near.some(worthy)) return candidate;
    // A moment with no 3D clouds there is no flight, whatever the radar kept of it.
    if (near.length) clouded ??= candidate;
  }
  return clouded;
}

/**
 * Whether this build offers the history's storm: one with a backend of its
 * own, not a dev server's proxy.
 */
export const historyStormBuild = !import.meta.env?.DEV;

/** The storm, once found; null until then, and where the history has none. */
export const historyStorm = writable<HistoryStorm | null>(null);

let listing: Promise<HistoryStorm[]> | null = null;

/** `candidates`, asked for once a page; again where there were none, which may be the backend's moment. */
export function listed(): Promise<HistoryStorm[]> {
  listing ??= candidates().then((storms) => {
    if (!storms.length) listing = null;
    return storms;
  });
  return listing;
}

/** The storms whose skies a flight goes on to (skies.ts), best first: the severe ones, and after them the lesser. */
export async function listedSkies(): Promise<HistoryStorm[]> {
  const [severe, lesser] = await Promise.all([listed(), candidates(SKY_SEVERITY)]);
  return [...severe, ...lesser];
}

/**
 * A storm of the history's sky, to go on to in a flight (skies.ts): null
 * where it has no 3D clouds there and no thunderstorm anywhere, or its lists
 * did not come. Without a thunderstorm it will do: it is another time's
 * clouds, and in winter there is often no more.
 */
export async function pastSkyOf(storm: HistoryStorm): Promise<PastSky | null> {
  const [coverage, sky] = await Promise.all([loadFlightCoverage(), skyAt(storm.at)]);
  const window = coverage && windowAround(storm.at, coverage);
  if (!window || !sky) return null;
  const systems = withStrikes(stormSystems(sky.tiles), sky.strikes);
  if (!about(storm, systems).length && !systems.some(worthy)) return null;
  return { ...storm, ...sky, window };
}

let asked: Promise<HistoryStorm | null> | null = null;

/** Find the recorded storm, once a page: it is looked for from the same few lists each time. */
export function findHistoryStorm(): Promise<HistoryStorm | null> {
  asked ??= find().then((found) => {
    historyStorm.set(found);
    // None found may be the backend's moment: asked again next time.
    if (!found) asked = null;
    return found;
  });
  return asked;
}
