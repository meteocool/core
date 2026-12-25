/**
 * The wind the aircraft flies in, where the reader has it (settings.ts
 * `realWind`): the weather models' wind at its height over where it is
 * (windAloft.ts). It carries the air, and the aircraft in it, over the
 * ground (physics.ts `Environment.wind`): the airspeed, the lift, the
 * attitude and the gusts are what they were in still air, and only the
 * track and the speed over the ground are another.
 *
 * Asked for at the moment the flight shows (a past window's step, or now)
 * by quarter-degree cell and hour, never by where the aircraft is: again
 * once it is in another cell or the hour has moved on, and looked at every
 * few seconds for that, not every frame. A new answer is eased into over
 * twenty seconds, and so is a wind no longer known, so the ground never
 * jumps under the aircraft.
 *
 * Near the ground it dies away: all of it from 600 m over the ground, none
 * on it. Real wind slows towards the ground and does not stop there; this
 * is a simplification, kept so that the taxiing, the take-off roll and the
 * touchdown are as they were in still air.
 */
import { wrap360 } from "./geo";
import type { AircraftState } from "./physics";
import { windAtKm, windCell, windLevels, type WindLevel } from "./windAloft";

/**
 * Whether the real wind is on offer. There is no wind by height to be had
 * for now, so it has no switch, and the aircraft flies in still air: also
 * where somebody's kept settings have the wind on.
 */
export const REAL_WIND_OFFERED: boolean = false;

/** A wind, m/s to the east and to the north. */
export type Wind = readonly [number, number];

/** How high over the ground the wind is all there, m. */
export const WIND_FULL_ABOVE_M = 600;
/** How long a new answer, or none, takes to ease into, seconds. */
export const WIND_EASE_S = 20;
/** How often the cell and the hour are looked at, seconds of the flight. */
const LOOK_S = 5;
/** How long a cell with no wind is left before it is asked again, seconds of the flight: as long as windAloft.ts leaves it. */
const AGAIN_S = 10 * 60;
const KNOTS = 1.943844;
const RADIANS = Math.PI / 180;

const smoothstep = (t: number) => {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * (3 - 2 * x);
};

/** How much of the wind there is this high over the ground, m: none on it, all of it from `WIND_FULL_ABOVE_M`, smoothly between. */
export const groundShare = (aboveM: number): number => smoothstep(aboveM / WIND_FULL_ABOVE_M);

/**
 * The wind in use, as the answers it is made of: the newest, eased in
 * since `since` (seconds of the flight), and the ones before it, each with
 * the share it had when the newest came. An answer of none is no wind, and
 * the share it has is that much less of any.
 */
export interface WindMix {
  before: ReadonlyArray<{ levels: readonly WindLevel[]; share: number }>;
  newest: readonly WindLevel[] | null;
  since: number;
}

/** No wind, and none on its way. */
export const STILL_MIX: WindMix = { before: [], newest: null, since: -Infinity };

/** How far the newest answer has been eased in, 0 to 1, at `time`. */
const easedIn = (mix: WindMix, time: number): number => smoothstep((time - mix.since) / WIND_EASE_S);

/** The mix eased on towards a new answer (`levels`, none for null) from `time`, from whatever it was then. */
export function mixTowards(mix: WindMix, levels: readonly WindLevel[] | null, time: number): WindMix {
  const t = easedIn(mix, time);
  const before = [
    ...mix.before.map(({ levels: those, share }) => ({ levels: those, share: share * (1 - t) })),
    ...(mix.newest ? [{ levels: mix.newest, share: t }] : []),
  ].filter(({ share }) => share > 1e-3);
  return { before, newest: levels, since: time };
}

/** The mix's wind at a height, km above the sea, at `time`; null where it has none. */
export function mixedWind(mix: WindMix, km: number, time: number): Wind | null {
  const t = easedIn(mix, time);
  const parts = [
    ...(t < 1 ? mix.before.map(({ levels, share }) => ({ levels, share: share * (1 - t) })) : []),
    ...(mix.newest && t > 0 ? [{ levels: mix.newest, share: t }] : []),
  ];
  let [east, north, any] = [0, 0, false];
  for (const { levels, share } of parts) {
    const wind = windAtKm(levels, km);
    if (!wind) continue;
    east += wind[0] * share;
    north += wind[1] * share;
    any = true;
  }
  return any ? [east, north] : null;
}

/**
 * How the aircraft goes over the ground: its speed there, m/s, level; its
 * track, degrees clockwise from north; and its flight path's angle to the
 * ground, degrees. In still air, its own through the air, to the last bit.
 */
export function overGround(
  state: Pick<AircraftState, "tas" | "flightPath" | "track">, wind: Wind | null,
): { speed: number; track: number; path: number } {
  const level = state.tas * Math.cos(state.flightPath * RADIANS);
  if (!wind || (wind[0] === 0 && wind[1] === 0)) return { speed: level, track: state.track, path: state.flightPath };
  const course = state.track * RADIANS;
  const [east, north] = [level * Math.sin(course) + wind[0], level * Math.cos(course) + wind[1]];
  const speed = Math.hypot(east, north);
  return {
    speed,
    track: speed > 1e-9 ? wrap360(Math.atan2(east, north) / RADIANS) : state.track,
    path: Math.atan2(state.tas * Math.sin(state.flightPath * RADIANS), speed) / RADIANS,
  };
}

/** A wind as a navigation display gives it: where it blows from, degrees, and how fast, knots, as `228°/41`; null for none. */
export function windReadout(wind: Wind | null): string | null {
  if (!wind || (wind[0] === 0 && wind[1] === 0)) return null;
  const from = Math.round(wrap360(Math.atan2(-wind[0], -wind[1]) / RADIANS)) || 360;
  return `${String(from).padStart(3, "0")}°/${Math.round(Math.hypot(wind[0], wind[1]) * KNOTS)}`;
}

/**
 * The wind round a flight: asked for as the aircraft goes (`near`), and the
 * share of it at the aircraft's height that carries it (`at`).
 */
export class FlightWind {
  private mix: WindMix = STILL_MIX;
  /** The cell and hour last asked for; when the cell and hour were last looked at, and asked for, seconds of the flight. */
  private asked: string | null = null;
  private lookedAt = -Infinity;
  private askedAt = -Infinity;
  /** Whether the last answer was none; the flight's clock as last seen, which an answer that comes is eased in from. */
  private none = false;
  private clock = 0;
  /** Which asking an answer must be for to count: one asked before a rest or a newer asking is not. */
  private asking = 0;
  private stopped = false;
  private readonly levels: typeof windLevels;

  /** `levels` asks for the wind by height over a place at a time, unix seconds (windAloft.ts's own where not said). */
  constructor(levels: typeof windLevels = windLevels) {
    this.levels = levels;
  }

  /** The aircraft is here, at `time` seconds of the flight, the flight showing `moment` (unix seconds). Called often; does little most times. */
  near(lon: number, lat: number, time: number, moment: number): void {
    this.clock = time;
    if (this.stopped || time - this.lookedAt < LOOK_S) return;
    this.lookedAt = time;
    const key = `${windCell(lon, lat).join(",")},${Math.round(moment / 3600)}`;
    if (key === this.asked && !(this.none && time - this.askedAt >= AGAIN_S)) return;
    this.asked = key;
    this.askedAt = time;
    const asking = ++this.asking;
    void this.levels(lon, lat, moment).then((levels) => {
      if (asking !== this.asking || this.stopped) return;
      this.none = levels === null;
      if (levels === this.mix.newest) return;
      this.mix = mixTowards(this.mix, levels, this.clock);
    });
  }

  /**
   * The wind that carries the aircraft at `altitude` (m above the sea),
   * `aboveGround` m over the ground, at `time`: null where there is none,
   * and never a wind of nothing.
   */
  at(altitude: number, aboveGround: number, time: number): Wind | null {
    this.clock = time;
    const share = groundShare(aboveGround);
    const wind = share > 0 ? mixedWind(this.mix, altitude / 1000, time) : null;
    if (!wind) return null;
    const carried: Wind = [wind[0] * share, wind[1] * share];
    return carried[0] === 0 && carried[1] === 0 ? null : carried;
  }

  /** Switched off: no wind from now on, and an answer on its way is not taken; asked afresh once `near` is called again. */
  rest(): void {
    this.mix = STILL_MIX;
    this.asked = null;
    this.none = false;
    this.lookedAt = -Infinity;
    this.asking += 1;
  }

  /** No more: the flight has landed. */
  stop(): void {
    this.stopped = true;
    this.rest();
  }
}
