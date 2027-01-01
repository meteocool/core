/**
 * The backend, as typed calls generated from the backend's OpenAPI schemas.
 *
 * Each wrapper drives the loading bar and reports a failure (to the console,
 * and to apiHealth, which the status pill reads), so a caller cannot forget either.
 * It throws on a non-2xx instead of handing back an error body that reads as
 * a successful response.
 */
import { apiClient, dataClient } from "./client";
import { reportError } from "../lib/Toast";
import { apiHealth, reachability } from "../stores";
import { markAbsent, nextHealth } from "../lib/apiHealth";
import { answered, finished, started, unanswered } from "../lib/reachability";
import { progress } from "../lib/progress";
import { isTransient } from "../lib/timedFetch";
import { noteTransientFailure } from "../lib/recovery";
import type { components as ApiSchemas } from "./generated/api";
import type { components as DataSchemas } from "./generated/data";
import type { CountryNetwork } from "./events";
import type { AlternativeProduct, UsColumnProduct } from "../lib/observedProduct";
import { GROUPS_ABSENT } from "../lib/stormGroups";
import { wholeTimeline } from "../lib/heldTimeline";

type Schemas = ApiSchemas["schemas"];

export type RadarFrame = Schemas["RadarFrame"];
export type RadarFrames = Schemas["RadarFrames"];
export type VectorOverlay = Schemas["VectorOverlay"];
export type PrecipitationTypes = Schemas["PrecipitationTypes"];
export type ClassTiles = Schemas["ClassTiles"];
export type LightningLayerMetadata = Schemas["LightningLayerMetadata"];
export type LightningCollection = Schemas["LightningCollection"];
export type LightningStats = Schemas["LightningStats"];
export type MotionLayer = Schemas["MotionLayer"];
/** The satellites' lightning flashes: the newest tile set, and every flash since it was made. */
export type FlashLayer = Schemas["FlashLayer"];
/** A satellite's picture of the cloud at one time: its cloud tops and how cloudy each place is, as tile sets, and its credit. */
export type CloudCoverFrame = Schemas["CloudCoverFrame"];
export type CloudCover = Schemas["CloudCover"];
/** How much rain fell over each window, each saying what it lacks, and the heavy-rain areas found in them. */
export type RainTotals = Schemas["RainTotals"];
export type RainWindow = Schemas["RainWindow"];
/** One heavy-rain area: a flash flood notice, or one held back with its reasons. An estimate, never an official warning. */
export type HeavyRainArea = Schemas["HeavyRainArea"];
/** The totals at one place, each with what is against it. */
export type RainAt = Schemas["RainAt"];
export type Strike = DataSchemas["schemas"]["Strike"];
export type Mesocyclone = DataSchemas["schemas"]["Mesocyclone"];
export type CellTrack = DataSchemas["schemas"]["TrackFeature"];
export type CellTrackProperties = DataSchemas["schemas"]["TrackProperties"];
export type CellPlacement = DataSchemas["schemas"]["CellPlacement"];
export type CellStep = DataSchemas["schemas"]["CellStep"];
export type CellForecastPoint = DataSchemas["schemas"]["ForecastPoint"];
export type CellCurrent = DataSchemas["schemas"]["CellCurrent"];
export type CellLayer = DataSchemas["schemas"]["CellLayer"];
export type CellVolume = DataSchemas["schemas"]["CellVolume"];
/** A box of sky. Its `feature`, the patch it was cut from, is how it finds its storm. */
export type RadarVolume = DataSchemas["schemas"]["RadarVolume"];
export type CurrentVolumes = DataSchemas["schemas"]["CurrentVolumes"];
export type SiteSweeps = DataSchemas["schemas"]["SiteSweeps"];
export type CurrentSweeps = DataSchemas["schemas"]["CurrentSweeps"];
/** A storm, as a GeoJSON feature at its current centroid; its path is a property. */
export type Storm = DataSchemas["schemas"]["StormFeature"];
export type StormProperties = DataSchemas["schemas"]["StormProperties"];
export type StormStatus = StormProperties["status"];
export type StormCollection = DataSchemas["schemas"]["StormCollection"];
/** One storm with its KONRAD3D tracks and its tracker tracks. */
export type StormDetail = DataSchemas["schemas"]["StormDetail"];
/** A group of storms that are one system, as a GeoJSON feature: the outline of the area they share. */
export type StormGroup = DataSchemas["schemas"]["GroupFeature"];
export type StormGroupCollection = DataSchemas["schemas"]["GroupCollection"];
export type TrackerTrack = DataSchemas["schemas"]["TrackerTrack"];
export type TrackerFeature = DataSchemas["schemas"]["TrackerFeature"];
/** One weather station's newest values, as `/stations/observations` answers them. */
export type ObservedFeature = DataSchemas["schemas"]["ObservedFeature"];
/** One weather station's ten-minute observations over a window, for its charts. */
export type StationSeries = DataSchemas["schemas"]["StationSeries"];
export type ObservationRow = DataSchemas["schemas"]["ObservationRow"];

/** The subset of NanobarWrapper these calls need. */
export interface Progress {
  start(id: string): void;
  finish(id: string): void;
}

/**
 * No bar, for a refresh nobody is waiting on: the volumes re-read as each
 * network's runs land, and asked for again until a late scan's are built.
 * Every few seconds on a stormy day, each ran the loading bar across the top
 * of a map that had nothing to wait for.
 */
export const quietly: Progress = { start() {}, finish() {} };

/** Record what an endpoint just did; the rules are in lib/apiHealth.ts. */
function recordOutcome(id: string, error?: unknown) {
  apiHealth.update((health) => nextHealth(health, id, error));
}

/** What `openapi-fetch` hands back, including the response the status is on. */
interface Answer<T> {
  data?: T;
  error?: unknown;
  response?: Response;
}

/**
 * Whether a call may find nothing there without that being a fault.
 *
 * Some of what the map draws is published on a timer that has nothing to do
 * with this app, and answers 404 until its first capture lands. That is the
 * layer working as designed with nothing yet to show, and it was being counted
 * as a failed API call: the map went degraded, "Something went wrong" came up
 * over it, and both stayed for as long as the upstream had nothing. For the
 * Swiss composite that is every restart of its ingest, and on a backend
 * without it at all, forever.
 *
 * `optional` only accepts the one answer that means absence. Anything else
 * from the same endpoint (a 500, a timeout, a body that will not parse) is a
 * failure and is reported as one, so switching this on cannot hide a route
 * that is broken.
 */
interface RequestOptions {
  optional?: boolean;
  /**
   * For an `optional` call, the statuses that mean absence: a 404 unless
   * said otherwise. A route a backend does not have yet can also answer 422,
   * where its path reads as another route's parameter.
   */
  absent?: readonly number[];
}

/** The answer that means "there is nothing here", as opposed to "this broke". */
const isAbsence = (response: Response | undefined, absent: readonly number[] = [404]): boolean => (
  response !== undefined && absent.includes(response.status)
);

/**
 * An `optional` endpoint with nothing published yet.
 *
 * Still thrown, because the caller asked for something that is not there and
 * has nothing to draw either way; every one of these call sites already
 * catches. A class rather than a message, so the wrapper's own handler can
 * tell it apart from a failure without reading strings, and so a caller that
 * wants to say "not captured yet" in its own words can too.
 */
export class NothingPublished extends Error {
  readonly endpoint: string;

  constructor(endpoint: string) {
    super(`${endpoint} has nothing published yet`);
    this.name = "NothingPublished";
    this.endpoint = endpoint;
  }
}

/**
 * How long to wait before each retry of a call that failed for the network's
 * sake. Two, so a blip (a dropped connection, one stalled request, a
 * gateway that hiccupped) is ridden out with the loading bar still moving
 * and nothing else to see. Anything longer is an outage, and lib/recovery.ts
 * is what comes back for it.
 */
export const RETRY_DELAYS_MS = [1000, 4000];

/** An HTTP answer that is not the data, kept with its status so it can be judged. */
export class Refused extends Error {
  readonly status: number | undefined;

  constructor(id: string, status: number | undefined, error: unknown) {
    super(`${id} failed (${status ?? "no status"}): ${JSON.stringify(error)}`);
    this.name = "Refused";
    this.status = status;
  }
}

const transient = (error: unknown): boolean => (
  error instanceof Refused ? isTransient(error, error.status) : isTransient(error)
);

const offline = (): boolean => typeof navigator !== "undefined" && navigator.onLine === false;

/**
 * Send once, and say whether the backend was there: anything that came back
 * with a response was answered, a 500 included. Only a call that got nothing
 * at all (refused by the network, or stalled) counts against it, and only
 * when its caller has given up on it (`noAnswer`): a retry may yet get through.
 */
async function sendOnce<T>(send: () => Promise<Answer<T>>): Promise<Answer<T>> {
  const answer = await send();
  if (answer.response) reachability.update((r) => answered(r, Date.now()));
  return answer;
}

/** A call sent at `sentAt` has had its last try and got nothing back; see lib/reachability.ts. */
function noAnswer(error: unknown, sentAt: number) {
  if (!(error instanceof Refused) && transient(error)) {
    reachability.update((r) => unanswered(r, sentAt, Date.now()));
  }
}

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * The same call once more, quietly: no loading bar, no retries, no report.
 * True when it answered, which is recorded as the endpoint recovering.
 */
async function probe<T>(
  id: string,
  send: () => Promise<Answer<T>>,
  optional: boolean,
  absent?: readonly number[],
): Promise<boolean> {
  const sentAt = Date.now();
  reachability.update(started);
  try {
    const { data, error, response } = await sendOnce(send);
    if (error === undefined && data !== undefined) {
      recordOutcome(id);
      return true;
    }
    if (optional && isAbsence(response, absent)) {
      apiHealth.update((health) => markAbsent(health, id));
      return true;
    }
  } catch (error) {
    // Still down; the next probe asks again.
    noAnswer(error, sentAt);
  } finally {
    reachability.update(finished);
  }
  return false;
}

async function request<T>(
  nanobar: Progress | undefined,
  id: string,
  send: () => Promise<Answer<T>>,
  { optional = false, absent }: RequestOptions = {},
): Promise<T> {
  // The shared bar unless a caller brings its own: every request shows.
  const bar = nanobar ?? progress();
  bar.start(id);
  reachability.update(started);
  try {
    for (let attempt = 0; ; attempt += 1) {
      const sentAt = Date.now();
      try {
        const { data, error, response } = await sendOnce(send);
        if (error === undefined && data !== undefined) {
          recordOutcome(id);
          return data;
        }
        if (optional && isAbsence(response, absent)) {
          apiHealth.update((health) => markAbsent(health, id));
          throw new NothingPublished(id);
        }
        throw new Refused(id, response?.status, error);
      } catch (error) {
        // An absence has already been recorded, and nobody is told the backend is
        // broken over it.
        if (error instanceof NothingPublished) throw error;
        /* Asked again only for what the network did, and not while the browser
           knows it is offline: that ends with an `online` event, and the wake
           it brings refetches everything anyway. */
        const again = RETRY_DELAYS_MS[attempt];
        if (again !== undefined && transient(error) && !offline()) {
          await pause(again);
          continue;
        }
        // Unreachable before failing, so the machine goes straight to offline
        // rather than by way of degraded (lib/connectionState.ts).
        noAnswer(error, sentAt);
        recordOutcome(id, error);
        if (transient(error)) {
          // The reader's network, not a fault of ours: a warning rather than an
          // error, and asked again until it answers (lib/recovery.ts).
          console.warn(error);
          noteTransientFailure(id, () => probe(id, send, optional, absent));
        } else {
          reportError(error);
        }
        throw error;
      }
    }
  } finally {
    bar.finish(id);
    reachability.update(finished);
  }
}

/**
 * What `/v3/radar/timeseries?products=` may ask for: another observed
 * product's past, the United States' own column products', or `nowcast`,
 * meteocool's own run for each network around DWD (lib/nowcast.ts).
 */
export type TimeseriesProduct = AlternativeProduct | UsColumnProduct | "nowcast";

/**
 * Radar and nowcast tile metadata for each timestep in the current window,
 * or, with `past`, for each step of a past window (lib/archive.ts): observed
 * steps only, unix seconds on the five-minute grid.
 *
 * `held` is the last live answer: a run lands somewhere every few seconds,
 * and what it did not change is taken from there rather than sent again.
 */
export function fetchRadarTimeseries(
  nanobar?: Progress,
  position?: { lat: number; lon: number; network?: CountryNetwork },
  products: readonly TimeseriesProduct[] = [],
  past?: { start: number; end: number },
  held: RadarFrames | null = null,
) {
  // The chosen product's own past, beside HX's and the networks': asked for,
  // since every frame carries its tile index (lib/observedProduct.ts). And
  // outside a past window, every network's nowcast run.
  const query = {
    ...position,
    ...(products.length ? { products: [...products] } : {}),
    ...(past ? { start: past.start, end: past.end } : { known: held?.version ?? "" }),
  };
  return request(nanobar, "/v3/radar/timeseries", () =>
    apiClient.GET("/v3/radar/timeseries", { params: { query } })).then((answer) => wholeTimeline(answer, held));
}

/**
 * The networks the backend serves, and the ground each draws on
 * (layers/ground.ts). `optional`: one from before this route answers 404.
 */
export function fetchRadarCoverage(nanobar?: Progress) {
  return request(nanobar, "/v3/radar/coverage", () => apiClient.GET("/v3/radar/coverage", {}), { optional: true });
}

/**
 * The most recent snowfield vector tile set. `optional`: the backend answers
 * 404 until its first snowfield is in, which outside winter is for weeks.
 */
export function fetchSnowOverlay(nanobar?: Progress, at?: number) {
  return request(
    nanobar,
    "/v3/radar/snow",
    () => apiClient.GET("/v3/radar/snow", at === undefined ? {} : { params: { query: { at } } }),
    { optional: true },
  );
}

/**
 * What the archive covers (lib/archive.ts): its oldest and newest observed
 * step. `optional`: 404 while nothing is kept yet, which is an empty
 * archive, not a broken backend.
 */
export function fetchArchive(nanobar?: Progress) {
  return request(nanobar, "/v3/archive", () => apiClient.GET("/v3/archive", {}), { optional: true });
}

/**
 * The strikes of `[since, until)`, unix seconds at most three hours apart,
 * oldest first, in projected metres as `/baseline` gives them: a past
 * window's (lib/archive.ts).
 */
export function fetchLightningStrikes(since: number, until: number, nanobar?: Progress) {
  return request(nanobar, "/v3/lightning/strikes", () =>
    apiClient.GET("/v3/lightning/strikes", { params: { query: { since, until } } }));
}

/**
 * The most recent Swiss reflectivity composite: one frame, not a timeseries.
 *
 * 404s until the first composite lands, same as `fetchPrecipitationTypes`
 * before anything has rendered; callers catch that the same way. `optional`,
 * because that 404 is the ingest's schedule rather than a broken backend and
 * has no business putting the map in its degraded state. Without it, a
 * backend with no Swiss capture at all reported a permanent fault.
 */
export function fetchSwissRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/switzerland",
    () => apiClient.GET("/v3/radar/switzerland", {}),
    { optional: true },
  );
}

/** The most recent French reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchFrenchRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/france",
    () => apiClient.GET("/v3/radar/france", {}),
    { optional: true },
  );
}

/** The most recent Czech reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchCzechRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/czechia",
    () => apiClient.GET("/v3/radar/czechia", {}),
    { optional: true },
  );
}

/** The most recent Polish reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchPolishRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/poland",
    () => apiClient.GET("/v3/radar/poland", {}),
    { optional: true },
  );
}

/** The most recent Belgian reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchBelgianRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/belgium",
    () => apiClient.GET("/v3/radar/belgium", {}),
    { optional: true },
  );
}

/** The most recent Slovak reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchSlovakRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/slovakia",
    () => apiClient.GET("/v3/radar/slovakia", {}),
    { optional: true },
  );
}

/** The most recent Lithuanian reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchLithuanianRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/lithuania",
    () => apiClient.GET("/v3/radar/lithuania", {}),
    { optional: true },
  );
}

/** The most recent Estonian reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchEstonianRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/estonia",
    () => apiClient.GET("/v3/radar/estonia", {}),
    { optional: true },
  );
}

/** The most recent Irish reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchIrishRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/ireland",
    () => apiClient.GET("/v3/radar/ireland", {}),
    { optional: true },
  );
}

/** The most recent Croatian reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchCroatianRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/croatia",
    () => apiClient.GET("/v3/radar/croatia", {}),
    { optional: true },
  );
}

/**
 * The most recent Danish reflectivity composite; `optional` for the reason
 * Switzerland's is. DMI's is composited every ten minutes, and the timeseries
 * gives each five-minute step the nearest, so two steps show one frame.
 */
export function fetchDanishRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/denmark",
    () => apiClient.GET("/v3/radar/denmark", {}),
    { optional: true },
  );
}

/** The most recent Dutch reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchDutchRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/netherlands",
    () => apiClient.GET("/v3/radar/netherlands", {}),
    { optional: true },
  );
}

/** The most recent Finnish reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchFinnishRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/finland",
    () => apiClient.GET("/v3/radar/finland", {}),
    { optional: true },
  );
}

/** The most recent Swedish reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchSwedishRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/sweden",
    () => apiClient.GET("/v3/radar/sweden", {}),
    { optional: true },
  );
}

/** The most recent Norwegian reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchNorwegianRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/norway",
    () => apiClient.GET("/v3/radar/norway", {}),
    { optional: true },
  );
}

/** The most recent Hungarian reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchHungarianRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/hungary",
    () => apiClient.GET("/v3/radar/hungary", {}),
    { optional: true },
  );
}

/** The most recent Icelandic reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchIcelandicRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/iceland",
    () => apiClient.GET("/v3/radar/iceland", {}),
    { optional: true },
  );
}

/** The most recent Maltese reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchMalteseRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/malta",
    () => apiClient.GET("/v3/radar/malta", {}),
    { optional: true },
  );
}

/** The most recent Austrian reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchAustrianRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/austria",
    () => apiClient.GET("/v3/radar/austria", {}),
    { optional: true },
  );
}

/** The most recent Romanian reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchRomanianRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/romania",
    () => apiClient.GET("/v3/radar/romania", {}),
    { optional: true },
  );
}

/** The most recent Spanish reflectivity composite; `optional` for the reason Switzerland's is. */
export function fetchSpanishRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/spain",
    () => apiClient.GET("/v3/radar/spain", {}),
    { optional: true },
  );
}

/**
 * The most recent composite of the United States: NOAA's MRMS mosaic, a
 * frame every four minutes, its tiles to zoom 7. `optional` for the reason
 * Switzerland's is, and because an environment may not serve it at all.
 */
export function fetchUsRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/us",
    () => apiClient.GET("/v3/radar/us", {}),
    { optional: true },
  );
}

/** The most recent column maximum of the United States, RVP6 as Europe's; `optional` as `fetchUsRadar`'s. */
export function fetchUsColumnMaximum(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/us/colmax",
    () => apiClient.GET("/v3/radar/us/colmax", {}),
    { optional: true },
  );
}

/** The most recent 18 dBZ echo top of the United States, `height-250m-u8` as Europe's; `optional` as `fetchUsRadar`'s. */
export function fetchUsEchoTop18(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/us/echotop18",
    () => apiClient.GET("/v3/radar/us/echotop18", {}),
    { optional: true },
  );
}

/** The most recent vertically integrated liquid of the United States, `vil-0.5kg-u8` as Europe's; `optional` as `fetchUsRadar`'s. */
export function fetchUsVerticallyIntegratedLiquid(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/us/vil",
    () => apiClient.GET("/v3/radar/us/vil", {}),
    { optional: true },
  );
}

/**
 * The most recent merged European composite (every network's lowest tilts
 * on one grid, a product behind a setting); `optional` for the reason
 * Switzerland's is, and because an environment may not build it at all.
 */
export function fetchEuropeRadar(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/europe",
    () => apiClient.GET("/v3/radar/europe", {}),
    { optional: true },
  );
}

/**
 * DWD's most recent column maximum, DMAX: the strongest echo over every tilt,
 * on HX's grid, a product the reader can draw instead of HX; `optional` for
 * the reason Switzerland's is, and because a replay renders none.
 */
export function fetchColumnMaximum(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/dmax",
    () => apiClient.GET("/v3/radar/dmax", {}),
    { optional: true },
  );
}

/**
 * The most recent column maximum of every network (meteocool's, from every
 * tilt of every radar), a product the reader can draw; `optional` for the
 * reason Switzerland's is, and because a replay builds none.
 */
export function fetchEuropeColumnMaximum(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/colmax",
    () => apiClient.GET("/v3/radar/colmax", {}),
    { optional: true },
  );
}

/**
 * The most recent 18 dBZ echo top of every network: how high above sea level
 * each cell's echo reaches 18 dBZ, from the column maximum's pass, its tiles
 * `height-250m-u8`. `optional` for the reason the column maximum's is, and
 * because a backend that does not make them yet answers 404 too.
 */
export function fetchEchoTop18(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/echotop18",
    () => apiClient.GET("/v3/radar/echotop18", {}),
    { optional: true },
  );
}

/** The most recent 45 dBZ echo top of every network, as `fetchEchoTop18`'s. */
export function fetchEchoTop45(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/echotop45",
    () => apiClient.GET("/v3/radar/echotop45", {}),
    { optional: true },
  );
}

/** The most recent 50 dBZ echo top of every network, as `fetchEchoTop18`'s. */
export function fetchEchoTop50(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/echotop50",
    () => apiClient.GET("/v3/radar/echotop50", {}),
    { optional: true },
  );
}

/**
 * The most recent vertically integrated liquid of every network, kg m⁻², from
 * the same pass, its tiles `vil-0.5kg-u8`; `optional` as `fetchEchoTop18`'s.
 */
export function fetchVerticallyIntegratedLiquid(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/radar/vil",
    () => apiClient.GET("/v3/radar/vil", {}),
    { optional: true },
  );
}

/** Each height's route: the reflectivity at that height above sea level of every network. */
const CAPPI_ROUTES = {
  2: "/v3/radar/cappi2km",
  3: "/v3/radar/cappi3km",
  5: "/v3/radar/cappi5km",
  8: "/v3/radar/cappi8km",
} as const;

/**
 * The most recent reflectivity at a height above sea level, km, of every
 * network, from the column maximum's pass, its tiles `rvp6-u8`; `optional`
 * as `fetchEchoTop18`'s.
 */
export function fetchCappi(km: keyof typeof CAPPI_ROUTES, nanobar?: Progress) {
  const route = CAPPI_ROUTES[km];
  return request(
    nanobar,
    route,
    () => apiClient.GET(route, {}),
    { optional: true },
  );
}

/**
 * The satellites' newest cloud cover, a frame per satellite, or with `at`
 * (unix seconds) the one seen at or before it: where there is cloud, its
 * top's height (`height-64m-u8`), and the words its licence asks to be shown
 * with it; and what kind of cloud it is, `kind`, where that is known, a
 * source with a credit of its own. `optional`: 404 on a backend that does not make it, and before
 * it began.
 */
export function fetchCloudCover(nanobar?: Progress, at?: number) {
  return request(
    nanobar,
    "/v3/radar/cloudcover",
    () => apiClient.GET("/v3/radar/cloudcover", at === undefined ? {} : { params: { query: { at } } }),
    { optional: true },
  );
}

/**
 * The newest rain totals and the heavy-rain areas found in them. `optional`:
 * 404 on a backend that does not make them, and while there are none up to now.
 */
export function fetchRainTotals(nanobar?: Progress) {
  return request(nanobar, "/v3/rain/totals", () => apiClient.GET("/v3/rain/totals"), { optional: true });
}

/** The newest rain totals at one place. `optional`: 404 outside the area they cover, and while there are none. */
export function fetchRainTotalAt(latitude: number, longitude: number, nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/rain/totals/at",
    () => apiClient.GET("/v3/rain/totals/at", { params: { query: { latitude, longitude } } }),
    { optional: true },
  );
}

/** The most recent precipitation-type tile set, absent until one has rendered. */
export function fetchPrecipitationTypes(nanobar?: Progress, at?: number) {
  return request(
    nanobar,
    "/v3/radar/classification",
    () => apiClient.GET("/v3/radar/classification", at === undefined ? {} : { params: { query: { at } } }),
    { optional: true },
  );
}

/**
 * The most recent lightning vector tile set. `optional`: 404 until the first
 * set is built, which on a backend without a strike feed is never.
 */
export function fetchLightningLayer(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/lightning/layer",
    () => apiClient.GET("/v3/lightning/layer", {}),
    { optional: true },
  );
}

/**
 * The newest tile set of the rain's motion arrows. `optional`: 404 until a
 * motion field has been found anywhere.
 */
export function fetchMotionLayer(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/motion/layer",
    () => apiClient.GET("/v3/motion/layer", {}),
    { optional: true },
  );
}

/**
 * The satellites' newest lightning flashes. `optional`: 404 from a backend
 * that has none.
 */
export function fetchFlashLayer(nanobar?: Progress) {
  return request(
    nanobar,
    "/v3/lightning/flashes/layer",
    () => apiClient.GET("/v3/lightning/flashes/layer", {}),
    { optional: true },
  );
}

/** Every strike recorded since `baseline`, as a unix timestamp in seconds. */
export function fetchLightningSince(baseline: number, nanobar?: Progress) {
  return request(nanobar, "/v3/lightning/baseline", () =>
    apiClient.GET("/v3/lightning/baseline", { params: { query: { baseline } } }));
}

/**
 * Per-minute strike counts inside `polygon`, for the last half hour.
 *
 * The endpoint takes the polygon as a JSON-encoded string rather than a
 * structured parameter, so the encoding lives here instead of at every call.
 */
export function fetchLightningStats(polygon: number[][], nanobar?: Progress, until?: number) {
  return request(nanobar, "/v3/lightning/stats", () =>
    apiClient.GET("/v3/lightning/stats", {
      params: { query: { bbox: JSON.stringify({ coordinates: polygon }), ...(until === undefined ? {} : { until }) } },
    }));
}

/**
 * What the backend judges late, and its notices (lib/status.ts). `optional`:
 * a backend without the route answers 404, which leaves the map to its own
 * rules rather than calling the API broken.
 */
export function fetchStatus(nanobar?: Progress) {
  return request(nanobar, "/v3/status", () => apiClient.GET("/v3/status", {}), { optional: true });
}

/** Recent strikes, so a map that has just loaded can backfill. */
export function fetchLightningCache(nanobar?: Progress) {
  return request(nanobar, "/lightning_cache", () => dataClient.GET("/lightning_cache", {}));
}

/** Every currently active mesocyclone detection. */
export function fetchMesocyclones(nanobar?: Progress) {
  return request(nanobar, "/mesocyclones/all/", () => dataClient.GET("/mesocyclones/all/", {}));
}

/**
 * Cell tracks inside a viewport.
 *
 * Both bounds are sent every time. The window keeps a severe afternoon from
 * returning every storm of the day, and the viewport keeps it from returning
 * every storm in the country. Either alone leaves a response that a phone on
 * a mobile connection would rather not have.
 */
export function fetchCellTracks(
  bbox: [number, number, number, number],
  sinceMinutes: number,
  nanobar?: Progress,
) {
  const since = new Date(Date.now() - sinceMinutes * 60_000).toISOString();
  return request(nanobar, "/cells/tracks", () =>
    dataClient.GET("/cells/tracks", {
      params: { query: { bbox: bbox.map((value) => value.toFixed(3)).join(","), since } },
    }));
}

/**
 * `at`, unix seconds, as the data routes that answer for a time take it:
 * ISO 8601 in UTC. Nothing without one, which they answer for now.
 */
function atQuery(at: number | null | undefined): { at?: string } {
  return at ? { at: new Date(at * 1000).toISOString().replace(".000Z", "Z") } : {};
}

/**
 * Every cell in the most recent KONRAD3D run, with its forecast centroids;
 * with `at` (unix seconds), the newest run at or before it, within the half
 * hour: a past window's step.
 */
export function fetchCurrentCells(nanobar?: Progress, at?: number | null) {
  return request(nanobar, "/cells/current", () => dataClient.GET("/cells/current", {
    params: { query: atQuery(at) },
  }));
}

/**
 * Every storm with a radar volume, from the newest composite scan; with
 * `at` (unix seconds), each network's newest scan at or before it, within
 * the half hour: a past window's step.
 *
 * Found in the radar composite rather than in KONRAD3D, so most of these are
 * showers `/cells/current` never mentions. They are the clouds a reader can
 * cut open that no warning product would list.
 */
export function fetchCurrentVolumes(
  nanobar?: Progress,
  { coarse = false, fill = false, at }: { coarse?: boolean; fill?: boolean; at?: number | null } = {},
) {
  return request(nanobar, "/cells/volumes", () => dataClient.GET("/cells/volumes", {
    params: { query: volumesQuery({ coarse, fill, at }) },
  }));
}

/**
 * What `/cells/volumes` is asked with. Coarse tiles only for the 3D map,
 * which draws them in place of the tiles under them when zoomed out;
 * anything else would draw both. Fill tiles, the weak echo between the
 * storms, only for meteoair, whose sky is all of the rain; the map draws
 * storms. Each left out where it is off, so a caller that asks for neither
 * asks exactly what it did before there were any.
 */
export function volumesQuery(
  { coarse = false, fill = false, at }: { coarse?: boolean; fill?: boolean; at?: number | null },
): { coarse?: boolean; fill?: boolean; at?: string } {
  return { ...(coarse ? { coarse: true } : {}), ...(fill ? { fill: true } : {}), ...atQuery(at) };
}

/**
 * Every radar in view that has published sweeps lately, or one radar alone,
 * with each tilt's newest sweeps: what site mode draws (lib/siteSweeps.ts).
 *
 * One request for every site in view, as the volumes are; a sweep itself is
 * fetched from the bucket by its `path`. With `at` (unix seconds), as they
 * were listed then: a past window's step. `brief`: each quantity's lowest
 * tilt and newest sweep alone, a fortieth of the answer, for the marks; a
 * backend that does not know it answers in full. `optional`: a backend from before
 * site sweeps answers 404, which is a map with no radar marks on it.
 */
export function fetchSweeps(
  where: { bbox?: [number, number, number, number]; site?: string; at?: number | null; brief?: boolean },
  nanobar?: Progress,
) {
  const query: { bbox?: string; site?: string; at?: string; brief?: boolean } = atQuery(where.at);
  if (where.bbox) query.bbox = where.bbox.map((value) => value.toFixed(3)).join(",");
  if (where.site) query.site = where.site;
  if (where.brief) query.brief = true;
  return request(nanobar, "/sweeps", () => dataClient.GET("/sweeps", { params: { query } }), { optional: true });
}

/**
 * The weather stations' newest values of `parameters`, at `at` or now, none
 * older than `maxAgeMinutes`.
 *
 * `optional`: a backend that does not serve stations (one not yet
 * updated, or a local replay) answers 404, and that is a map with no
 * stations on it, not a broken backend.
 */
export function fetchStationObservations(
  parameters: string[],
  at: Date | null,
  maxAgeMinutes: number,
  nanobar?: Progress,
) {
  const query: { parameter: string[]; at?: string; max_age_minutes: number } = {
    parameter: parameters, max_age_minutes: maxAgeMinutes,
  };
  if (at) query.at = at.toISOString();
  return request(nanobar, "/stations/observations", () =>
    dataClient.GET("/stations/observations", { params: { query } }), { optional: true });
}

/**
 * Every place's newest measured cloud base, at `at` or now. `optional` for
 * the same reason as the stations' values.
 */
export function fetchCloudBases(at: Date | null, nanobar?: Progress) {
  const query: { at?: string } = at ? { at: at.toISOString() } : {};
  return request(nanobar, "/stations/cloud-bases", () =>
    dataClient.GET("/stations/cloud-bases", { params: { query } }), { optional: true });
}

/**
 * Every weather station there is, where it stands and what it measures,
 * without its values: those that have stopped reporting are listed for days
 * more. `optional` for the same reason as their values.
 */
export function fetchStations(nanobar?: Progress) {
  return request(nanobar, "/stations", () => dataClient.GET("/stations", {}), { optional: true });
}

/**
 * One weather station's ten-minute observations from `since` to `until` (now
 * where null), oldest first: its charts in the station's sheet. A week at
 * most, which the service holds; `optional` for the same reason as the map's.
 */
export function fetchStationHistory(station: string, since: Date, until: Date | null, nanobar?: Progress) {
  const query: { since: string; until?: string } = { since: since.toISOString() };
  if (until) query.until = until.toISOString();
  return request(nanobar, "/stations/{station}/observations", () =>
    dataClient.GET("/stations/{station}/observations", { params: { path: { station }, query } }), { optional: true });
}

/**
 * One cell's complete history, for a detail view.
 *
 * `optional` for a code that came from a link rather than from the map: the
 * backend forgets tracks after a while and answers 404, and a link outliving
 * its storm is not the backend failing.
 */
export function fetchCellTrack(code: string, nanobar?: Progress, options: RequestOptions = {}) {
  return request(nanobar, "/cells/tracks/{code}", () =>
    dataClient.GET("/cells/tracks/{code}", { params: { path: { code } } }), options);
}

/**
 * The window storms are asked for in: since `sinceMinutes` ago, or a past
 * window's (lib/archive.ts), every storm that overlapped it, seen since its
 * start and born by its end, unix seconds.
 */
function stormWindow(sinceMinutes: number | { since: number; until: number }): { since: string; until?: string } {
  return typeof sinceMinutes === "number"
    ? { since: new Date(Date.now() - sinceMinutes * 60_000).toISOString() }
    : { since: new Date(sinceMinutes.since * 1000).toISOString(), until: new Date(sinceMinutes.until * 1000).toISOString() };
}

/**
 * Storms inside a viewport, seen since `sinceMinutes` ago.
 *
 * Bounded both ways for the reason `fetchCellTracks` is. `optional`: a
 * backend that does not serve storms yet answers 404, which is a map with no
 * storms on it, not a broken backend.
 */
export function fetchStorms(
  bbox: [number, number, number, number],
  sinceMinutes: number | { since: number; until: number },
  nanobar?: Progress,
  { minSeverity }: { minSeverity?: number } = {},
) {
  return request(nanobar, "/storms", () =>
    dataClient.GET("/storms", {
      params: { query: {
        bbox: bbox.map((value) => value.toFixed(3)).join(","),
        ...stormWindow(sinceMinutes),
        ...(minSeverity ? { min_severity: minSeverity } : {}),
      } },
    }), { optional: true });
}

/**
 * The groups of two or more storms that are one system, for the same
 * viewport and window as `fetchStorms`: each the outline of the area its
 * storms share.
 *
 * `optional`: a backend from before groups answers 404, or 422 where it
 * reads `groups` as a storm's id. Either is a map with no groups on it, not a
 * broken backend, and neither is retried.
 */
export function fetchStormGroups(
  bbox: [number, number, number, number],
  sinceMinutes: number | { since: number; until: number },
  nanobar?: Progress,
) {
  return request(nanobar, "/storms/groups", () =>
    dataClient.GET("/storms/groups", {
      params: { query: { bbox: bbox.map((value) => value.toFixed(3)).join(","), ...stormWindow(sinceMinutes) } },
    }), { optional: true, absent: GROUPS_ABSENT });
}

/**
 * One storm with its KONRAD3D tracks and tracker tracks, for
 * the panel. `optional`: a storm past the working set answers 404, which a
 * link outliving its storm is, not the backend failing.
 */
export function fetchStorm(id: string, nanobar?: Progress) {
  return request(nanobar, "/storms/{storm_id}", () =>
    dataClient.GET("/storms/{storm_id}", { params: { path: { storm_id: id } } }), { optional: true });
}
