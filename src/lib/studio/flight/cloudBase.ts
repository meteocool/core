/**
 * How high the clouds of a flight begin: as measured round it, else worked
 * out from the weather stations there, where there are any.
 *
 * Measured by ceilometers, which look straight up, and by weather stations
 * that report it: Germany, Denmark and the Netherlands have them close
 * enough together. The middle one of a place's neighbours is 0.12 km off what
 * is measured there, half the time, and what is worked out 0.22 km (four hours
 * of one winter's day, 350 places).
 *
 * Elsewhere it is worked out. Air lifted from the ground cools until its
 * water condenses, and how far up that is depends on how dry it was: about
 * 125 metres for every degree between its temperature and its dew point.
 * That height over a station is where a cumulus over it has its base. So the
 * stations near a flight say where its clouds begin, lower on a damp day and
 * higher on a dry one, which a radar cannot. Where no station reports (most
 * of the world the radars cover), the flight keeps a usual base
 * (`USUAL_BASE_KM`).
 *
 * The arithmetic is here; asking for the measurements is stationAir.ts.
 */
import { distanceM } from "./geo";

/** Where cloud begins when nothing says, kilometres above the sea. */
export const USUAL_BASE_KM = 1.5;
/** As low and as high as a base worked out is believed, kilometres above the sea. */
export const BASE_RANGE_KM: [number, number] = [0.5, 3.6];
/** How far round a place its stations count, km, and how few of them are still an answer. */
export const BASE_REACH_KM = 160;
export const BASE_STATIONS_MIN = 3;
/** How far round a place the measured bases count, km: the near ones, or where they are too few, those as far as the stations'. */
const MEASURED_REACH_KM = [100, BASE_REACH_KM];
/** How far a flight's base is off before its clouds are drawn again from another, km: less is within what the measurements differ by, and each is a new shader. */
const BASE_STEP_KM = 0.15;
/** Metres of lift to a degree between temperature and dew point. */
const LIFT_M_PER_DEGREE = 125;
/**
 * A station this close to saturated is in the rain or in fog: its base is
 * the ground, and says nothing of the towers round it.
 */
const SATURATED_DEGREES = 1;

/** As much of a station's report as this needs. */
export interface StationAir {
  lon: number;
  lat: number;
  elevation: number;
  temperature: number;
  dewPoint: number;
}

/** A place that measures its clouds, and where the lowest begins, metres above the sea. */
export interface MeasuredBase {
  lon: number;
  lat: number;
  base: number;
}

/** The classes Denmark's weather service gives most of its bases in, by their lower bounds, metres above ground. */
const DMI_CLASSES = [0, 50, 100, 200, 300, 600, 1000, 1500, 2000, 2500];

/** A base as its source gives it, metres above ground: the middle of its class where the number is a class's lower bound. */
export function heightMeant(source: string, base: number): number {
  const at = source === "dmi" ? DMI_CLASSES.indexOf(base) : -1;
  return at < 0 || at === DMI_CLASSES.length - 1 ? base : (base + DMI_CLASSES[at + 1]) / 2;
}

/** Where air lifted from a station condenses, metres above the sea. */
export const condensationLevel = (station: Pick<StationAir, "elevation" | "temperature" | "dewPoint">): number => (
  station.elevation + Math.max(station.temperature - station.dewPoint, 0) * LIFT_M_PER_DEGREE
);

/**
 * The measured bases round a place, metres above the sea, lowest first; none
 * where they are too few. Only those rain could fall from: a site
 * under nothing but high cloud says nothing of where the towers begin.
 */
function measuredNear(measured: readonly MeasuredBase[], lon: number, lat: number): number[] {
  const low = measured
    .filter(({ base }) => base <= BASE_RANGE_KM[1] * 1000)
    .map((site) => ({ base: site.base, km: distanceM(lon, lat, site.lon, site.lat) / 1000 }));
  for (const reach of MEASURED_REACH_KM) {
    const near = low.filter(({ km }) => km <= reach);
    if (near.length >= BASE_STATIONS_MIN) return near.map(({ base }) => base).sort((a, b) => a - b);
  }
  return [];
}

/**
 * The cloud base round a place: the middle one of those measured there, or
 * else of those worked out for the stations within reach that are not in
 * the rain. The middle one, so one valley's fog or one dry summit does not
 * set it. Null with too few of either to say.
 */
export function cloudBase(
  stations: readonly StationAir[], lon: number, lat: number, measured: readonly MeasuredBase[] = [],
): CloudBase | null {
  // A station that does not say how high it stands says nothing of heights above the sea: left out, as one number that is none would make every answer none.
  const near = stations.filter((station) => (
    Number.isFinite(station.elevation) && Number.isFinite(station.temperature) && Number.isFinite(station.dewPoint)
    && distanceM(lon, lat, station.lon, station.lat) <= BASE_REACH_KM * 1000
  ));
  const seen = measuredNear(measured, lon, lat);
  const levels = seen.length ? seen : near
    .filter((station) => station.temperature - station.dewPoint >= SATURATED_DEGREES)
    .map(condensationLevel)
    .sort((a, b) => a - b);
  if (levels.length < BASE_STATIONS_MIN) return null;
  // How much warmer than a standard atmosphere the air is at the stations, each at its own height.
  const warmer = near.length < BASE_STATIONS_MIN ? null
    : middle(near.map((station) => station.temperature - (15 - (6.5 * station.elevation) / 1000)).sort((a, b) => a - b));
  return {
    km: Math.min(Math.max(middle(levels) / 1000, BASE_RANGE_KM[0]), BASE_RANGE_KM[1]),
    stations: levels.length, measured: seen.length > 0, warmer,
  };
}

/** Whether clouds drawn from one base, km, are drawn again for another. */
export const baseMoved = (drawn: number, found: number): boolean => Math.abs(found - drawn) >= BASE_STEP_KM;

/** The middle one of a sorted list, or between the middle two. */
const middle = (sorted: number[]): number => (
  sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
);

/** Where the clouds begin, and what else the stations there say of the air. */
export interface CloudBase {
  /** Kilometres above the sea. */
  km: number;
  /** How many stations it is the middle of. */
  stations: number;
  /** Whether they measured it, rather than it being worked out from their air. */
  measured: boolean;
  /** How many degrees warmer than a standard atmosphere the air is there: what puts the freezing level higher or lower. Null with too few stations to say. */
  warmer: number | null;
}

/** Where the air is at freezing, metres above the sea, in a standard atmosphere `warmer` degrees warmer. */
export const freezingLevel = (warmer = 0): number => Math.max(0, ((15 + warmer) / 6.5) * 1000);
