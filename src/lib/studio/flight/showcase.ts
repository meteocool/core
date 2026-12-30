/**
 * The flight the page goes to unasked: the live sky where that is the
 * better look, else a recorded flight picked by hand.
 *
 * The first flight is the one look most readers take, so it is the best
 * there is to show. `SHOWCASE` is a list of those: each a moment the
 * history keeps, a place, a heading, a level and a view, flown and looked
 * at before it was put here. A storm found by rule (stormOfHistory.ts) is a
 * strong storm; one of these is a strong storm seen from where it looks its
 * best.
 *
 * The live sky is flown in its place where it is as good. How good is its
 * best storm's appeal (`liveAppeal`): a heavy core, lightning going off in
 * it, mountains round it, and the light it stands in, as one number from 0
 * to 1. A recorded flight is worth `FIRST_WORTH` against that to a reader
 * who has never taken off, which only a major thunderstorm beats, and
 * `LATER_WORTH` after, which any real one does: the live weather is what
 * the page is for, once the reader has seen what a flight can be. The two
 * numbers are the whole weighting of live against recorded.
 *
 * The recorded flights are taken in turn (`nextShowcase`): the first of
 * the list not yet flown, and once all are, round again from the one flown
 * longest ago. What has been flown is kept in this browser and nowhere else.
 */
import type { FlightSnapshot, FlightStart } from "../flightLink";
import { inRadarGap } from "./radarGaps";
import { reliefAt } from "./spawn";
import type { StormSystem } from "./spawn";
import { sunAt } from "./sun";

/**
 * Where the aircraft is seen from outside: round from behind it, degrees,
 * down on it (negative) or up at it, and how far off, metres.
 */
export interface ShowcaseCamera {
  yaw: number;
  pitch: number;
  distance: number;
}

/** A recorded flight: the moment, where its storm stands then, the start it is flown from and how it is first seen. */
export interface ShowcaseFlight {
  id: string;
  /** Unix seconds, on the five-minute grid. */
  at: number;
  /** Where the storm flown at stands at that moment, degrees. */
  lon: number;
  lat: number;
  /** The start, whole: where, which way, how high, how fast, and seen from where. */
  start: FlightStart;
  camera: ShowcaseCamera;
}

const FEET = 3.28084;
const moment = (iso: string) => Date.parse(iso) / 1000;

/** A recorded flight as the list writes it: the start as a crew would say it, from outside the aircraft. */
function recorded(
  id: string, iso: string, storm: [lat: number, lon: number],
  from: { lat: number; lon: number; heading: number; level: number; knots: number },
  camera: [yaw: number, pitch: number, distance: number],
): ShowcaseFlight {
  const at = moment(iso);
  return {
    id, at, lat: storm[0], lon: storm[1],
    start: {
      lat: from.lat, lon: from.lon, heading: from.heading, altitude: (from.level * 100) / FEET,
      speed: { knots: from.knots }, view: "outside", at,
    },
    camera: { yaw: camera[0], pitch: camera[1], distance: camera[2] },
  };
}

/**
 * The recorded flights, the best first: a newcomer's first is the first of
 * them the history still keeps. Each was looked at where it starts, in the
 * sky that moment is kept with, before it was put here; several can share
 * a moment, seen from different sides.
 *
 * - provence: an anvil over the Var at sunset, from over Marseille, the coast below;
 * - altus: a line of towers across the horizon in the last sun, from the west, over Oklahoma's fields;
 * - corsica: low over Corsica's ridge, the storms piled up off its west coast beyond the summits;
 * - supercell: one storm alone in a clear afternoon over the Texas plains;
 * - lawton: the same line as altus from the east, dark against the sunset;
 * - anvil: high along that line's anvil, the low sun across it;
 * - dusk: between two storms at nightfall, the stronger lit ahead.
 */
export const SHOWCASE: readonly ShowcaseFlight[] = [
  recorded("provence", "2026-11-25T16:00Z", [43.39, 6.06], { lat: 43.2, lon: 5.35, heading: 70, level: 80, knots: 280 }, [20, 2, 48]),
  recorded("altus", "2026-12-22T23:00Z", [34.81, -98.9], { lat: 34.75, lon: -99.7, heading: 85, level: 80, knots: 280 }, [20, 2, 48]),
  recorded("corsica", "2026-12-18T02:00Z", [42.3, 7.9], { lat: 42.28, lon: 9.16, heading: 262, level: 110, knots: 280 }, [20, 1, 45]),
  recorded("supercell", "2026-12-05T21:45Z", [34.09, -100.1], { lat: 33.7, lon: -100.05, heading: 358, level: 60, knots: 260 }, [20, 3, 45]),
  recorded("lawton", "2026-12-22T23:00Z", [34.81, -98.9], { lat: 34.85, lon: -98.25, heading: 262, level: 80, knots: 280 }, [-20, 2, 48]),
  recorded("anvil", "2026-12-22T23:00Z", [34.23, -98.88], { lat: 33.55, lon: -98.72, heading: 356, level: 340, knots: 270 }, [28, -10, 60]),
  recorded("dusk", "2026-12-06T00:15Z", [35.25, -98.17], { lat: 34.6, lon: -98.72, heading: 48, level: 70, knots: 280 }, [20, 2, 48]),
];

/** Whether a moment is one of the recorded flights': kept as it was looked at, it is flown whatever else of its sky the history has. */
export const showcaseMoment = (at: number): boolean => SHOWCASE.some((flight) => flight.at === at);

/** A core from which a storm counts at all, and from which it counts in full, dBZ. */
const CORE_DBZ: [number, number] = [40, 60];
/** How many strikes in the plan's quarter hour make a storm two thirds as lively as lightning makes one. */
const LIVELY_STRIKES = 50;
/** What a storm over the plains is worth of one in the mountains. */
const PLAINS = 0.8;
/** What a storm where the radar sees little is worth of what it would be. */
const UNSEEN = 0.2;
/** The sun this low or lower is the light a flight looks its best in, degrees; from `HIGH_SUN` up it is plain day. */
const LOW_SUN = 15;
const HIGH_SUN = 30;
/** What plain day is worth of a low sun, and what the dark is, for a flight that has asked for the real night. */
const DAY = 0.85;
const DARK = 0.4;
/** The sun this far under the horizon is night, degrees. */
const NIGHT_SUN = -6;

const share = (value: number, [from, to]: readonly [number, number]) => Math.min(1, Math.max(0, (value - from) / (to - from)));

/** The light a flight is flown in, as the settings that decide it. */
export interface ShownLight {
  /** Whether the sun stands where it stood (settings.ts `realSun`); else it is one afternoon for every flight. */
  realSun: boolean;
  /** Whether the night is dark (`realNight`); else the sun is never let set. */
  realNight: boolean;
}

/**
 * What the light is worth with the sun `elevation` degrees up: most at a
 * low sun, which is every hour from late afternoon to morning for a flight
 * without the real night, since its sun is never let lower than that.
 */
export function lightWorth(elevation: number, light: ShownLight): number {
  if (!light.realSun) return DAY;
  if (light.realNight && elevation < NIGHT_SUN) return DARK;
  if (light.realNight && elevation < 0) return DARK + (1 - DARK) * share(elevation, [NIGHT_SUN, 0]);
  return 1 - (1 - DAY) * share(elevation, [LOW_SUN, HIGH_SUN]);
}

/**
 * How good a look a flight at a system is, 0 to 1, with the sun
 * `elevation` degrees up over it.
 *
 * - the storm: its core by its lightning, as a mean of the two, so that
 *   neither alone is a storm: strong echo without lightning is as often
 *   clutter, and lightning in weak echo is a storm the radar hardly sees;
 * - the place: in full among mountains, less over the plains, little where
 *   the radar sees little;
 * - the light (`lightWorth`).
 */
export function liveAppeal(system: Pick<StormSystem, "lon" | "lat" | "peakDbz" | "strikes">, elevation: number, light: ShownLight): number {
  const core = share(system.peakDbz, CORE_DBZ);
  const lightning = 1 - Math.exp(-system.strikes / LIVELY_STRIKES);
  const place = (PLAINS + (1 - PLAINS) * Math.min(1, reliefAt(system.lon, system.lat))) * (inRadarGap(system.lon, system.lat) ? UNSEEN : 1);
  return Math.sqrt(core * lightning) * place * lightWorth(elevation, light);
}

/** The best of the sky's systems at `ms`, as its appeal; 0 for a sky with none. */
export function skyAppeal(systems: readonly Pick<StormSystem, "lon" | "lat" | "peakDbz" | "strikes">[], ms: number, light: ShownLight): number {
  return systems.reduce((best, system) => Math.max(best, liveAppeal(system, sunAt(system.lon, system.lat, ms).elevation, light)), 0);
}

/**
 * What a recorded flight is worth against the live sky's appeal. To a
 * reader who has never taken off, more than all but a major thunderstorm
 * well placed: 60 dBZ with a few hundred strikes among mountains or in a
 * low sun, or 55 with a hundred where it is both. The live flight's way in
 * is chosen by rule and nobody has looked at it, so it has to promise more
 * than a flight somebody has. After that, less than any thunderstorm with a
 * heavy core and lightning going on (50 dBZ, 25 strikes).
 */
export const FIRST_WORTH = 0.75;
export const LATER_WORTH = 0.25;

/** Whether a recorded flight is the better look than a live sky of `appeal`. */
export function recordedWins(appeal: number, newcomer: boolean): boolean {
  return appeal < (newcomer ? FIRST_WORTH : LATER_WORTH);
}

/** What this browser keeps of the reader's flights from the plan. */
export interface Flown {
  /** How many flights were taken off on from the plan. */
  flights: number;
  /** The recorded flights flown, by id, each once, the one flown longest ago first. */
  seen: string[];
}

export const FLOWN_KEY = "meteoair.flown";

/** What was kept, read: nothing flown for anything unreadable. */
export function readFlown(kept: string | null): Flown {
  try {
    const parsed: unknown = kept === null ? null : JSON.parse(kept);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { flights: 0, seen: [] };
    const { flights, seen } = parsed as Record<string, unknown>;
    return {
      flights: typeof flights === "number" && Number.isFinite(flights) && flights > 0 ? Math.floor(flights) : 0,
      seen: Array.isArray(seen) ? [...new Set(seen.filter((id): id is string => typeof id === "string"))] : [],
    };
  } catch {
    return { flights: 0, seen: [] };
  }
}

/** How a recorded flight is first seen, as the moment a flight takes off from has it (lib/studio/flightLink.ts, `FlightSnapshot`). */
export const cameraSnapshot = ({ yaw, pitch, distance }: ShowcaseCamera): FlightSnapshot => ({ v: 1, view: "outside", orbit: { yaw, pitch }, distance });

/** A take-off noted: one more flight, and the recorded flight it was, if it was one, as the last flown. */
export function withTakeoff(flown: Flown, id: string | null): Flown {
  return { flights: flown.flights + 1, seen: id === null ? flown.seen : [...flown.seen.filter((seen) => seen !== id), id] };
}

/**
 * The recorded flights in the order they are offered: those not yet flown,
 * as the list has them, then those flown, the one flown longest ago first.
 */
export function showcaseTurn(flights: readonly ShowcaseFlight[], seen: readonly string[]): ShowcaseFlight[] {
  const when = (flight: ShowcaseFlight) => seen.indexOf(flight.id);
  return [...flights.filter((flight) => when(flight) < 0), ...flights.filter((flight) => when(flight) >= 0).sort((a, b) => when(a) - when(b))];
}

function kept(): Flown {
  try {
    return readFlown(localStorage.getItem(FLOWN_KEY));
  } catch {
    return { flights: 0, seen: [] };
  }
}

/** What this browser's reader has flown. */
export const flown = (): Flown => kept();

/** Whether the reader has never taken off from the plan. */
export const newcomer = (): boolean => kept().flights === 0;

/** A take-off from the plan, kept: on the recorded flight `id`, or on none. */
export function noteTakeoff(id: string | null): void {
  try {
    localStorage.setItem(FLOWN_KEY, JSON.stringify(withTakeoff(kept(), id)));
  } catch {
    // Storage blocked: every flight is a first one.
  }
}
