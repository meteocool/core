/**
 * A bubble of clear air round the aircraft, for looking at a storm from
 * inside it.
 *
 * In thick cloud there is nothing to see: the eye is in it. With the bubble
 * up the cloud, the rain and the hail are held off as far as it reaches,
 * and where it cuts through a storm the storm's echo is laid bare on its
 * wall, in the radar's colours, all round. Smaller, it shows the echo the
 * aircraft is in; larger, what stands round that. It is a way of looking,
 * and it is not flying: hail does not reach the glass, lightning strikes
 * the bubble and not the aircraft, and a flight that has had it up earns
 * nothing more and is off the board (`Telemetry.bubble.used`, pilot.ts).
 *
 * Here is how big it is, how it grows and goes, and how much it keeps off:
 * pure, for the pilot (pilot.ts) to hold and what draws it to read
 * (layers/weatherPass.ts its film, layers/cellVolumeLayer.ts and
 * layers/scenicPass.ts the clouds it clears).
 */
import type { Vec3 } from "./view";

/** How far it reaches, metres: at the least, at the most, and when first put up. */
export const BUBBLE_M = { least: 400, most: 12_000, usual: 1_500 } as const;
/** What one press makes it larger by; smaller, by as much the other way. */
export const BUBBLE_STEP = 1.25;
/** The sizes a finger goes through, metres: one button, round and round. */
export const BUBBLE_SIZES_M = [500, 1_000, 2_000, 4_000, 8_000] as const;
/** How long it takes to get most of the way to a new size, seconds. */
const GROWS_S = 0.28;
/** Smaller than this it is gone, metres. */
const GONE_M = 3;
/** From how far out it keeps everything off the aircraft, metres: short of that, as much as it has grown. */
const HOLDS_FROM_M = 150;
/** How much further than an eye outside the aircraft it reaches, at the least: the eye is inside it. */
const PAST_EYE = 1.5;
/** How far apart the heights marked on it are, metres: a thousand feet, and five thousand on one too large for those. */
const RUNG_M = { fine: 304.8, coarse: 1524, coarseFrom: 3_000 } as const;
/** How long what a strike leaves on it is seen, seconds. */
export const BUBBLE_STRUCK_S = 1.4;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** A size it can have, metres. */
export const bubbleSize = (metres: number): number => clamp(Number.isFinite(metres) ? metres : BUBBLE_M.usual, BUBBLE_M.least, BUBBLE_M.most);

/** The next size up or down, to two figures: 1,500, 1,900, 2,300. */
export function bubbleStepped(metres: number, larger: boolean): number {
  const next = bubbleSize(metres) * (larger ? BUBBLE_STEP : 1 / BUBBLE_STEP);
  const unit = 10 ** (Math.floor(Math.log10(next)) - 1);
  return bubbleSize(Math.round(next / unit) * unit);
}

/** The size after this one of those a finger goes through; the first again after the last. */
export function bubbleNextSize(metres: number): number {
  return BUBBLE_SIZES_M.find((size) => size > metres * 1.05) ?? BUBBLE_SIZES_M[0];
}

/** Where a size is on a slider, 0 to 1: as far along for each doubling. */
export function bubbleShare(metres: number): number {
  return Math.log(bubbleSize(metres) / BUBBLE_M.least) / Math.log(BUBBLE_M.most / BUBBLE_M.least);
}

/** And the size there, to two figures. */
export function bubbleAt(share: number): number {
  const metres = BUBBLE_M.least * (BUBBLE_M.most / BUBBLE_M.least) ** clamp(share, 0, 1);
  const unit = 10 ** (Math.floor(Math.log10(metres)) - 1);
  return bubbleSize(Math.round(metres / unit) * unit);
}

/** How large it is drawn for an eye `eyeAway` metres from the aircraft: never so small that the eye is outside it. */
export const bubbleRound = (metres: number, eyeAway: number): number => (metres > 0 ? Math.max(metres, eyeAway * PAST_EYE) : 0);

/** How large it is `dt` seconds on, on its way from `now` to `target` metres: quickly at first, and gone once it is next to nothing. */
export function bubbleGrown(now: number, target: number, dt: number): number {
  const next = target + (now - target) * Math.exp(-Math.max(dt, 0) / GROWS_S);
  if (target <= 0) return next < GONE_M ? 0 : next;
  return Math.abs(next - target) < GONE_M ? target : next;
}

/** How much of what is round the aircraft it keeps off it, 0 to 1: all of it once it has grown clear of the aircraft. */
export function bubbleHolds(metres: number): number {
  const t = clamp(metres / HOLDS_FROM_M, 0, 1);
  return t * t * (3 - 2 * t);
}

/** How far apart the heights marked on a bubble this large are, metres. */
export const bubbleRung = (metres: number): number => (metres >= RUNG_M.coarseFrom ? RUNG_M.coarse : RUNG_M.fine);

/**
 * Where a strike lands on it, a unit north, east and down from the
 * aircraft: from over it, mostly, as lightning comes; `a` and `b` are two
 * numbers of chance, 0 to 1.
 */
export function bubbleStruckFrom(a: number, b: number): Vec3 {
  const down = -(0.15 + 0.85 * clamp(b, 0, 1));
  const flat = Math.sqrt(Math.max(0, 1 - down * down));
  const round = 2 * Math.PI * a;
  return [flat * Math.cos(round), flat * Math.sin(round), down];
}

/** How far it reaches, as it is written beside its slider: metres under a kilometre, kilometres from there. */
export function bubbleSaid(metres: number): string {
  if (metres < 1000) return `${Math.round(metres / 10) * 10} m`;
  const km = metres / 1000;
  return `${km < 10 ? Math.round(km * 10) / 10 : Math.round(km)} km`;
}

/** The bubble as it is drawn this frame. */
export interface BubbleNow {
  /** How far it reaches now, metres; growing or going. */
  radius: number;
  /** Where the aircraft is, and how high, metres above the sea and above the ground. */
  lon: number;
  lat: number;
  altitude: number;
  overGround: number;
  /** The eye from the aircraft's middle, metres north, east and up, as it is drawn. */
  eye: { north: number; east: number; up: number };
  /** North, east and down, as the aircraft's own frame has them: the frame the film is drawn in. */
  level: [Vec3, Vec3, Vec3];
  /** How far apart the heights marked on it are, metres. */
  rung: number;
  /** What presses on it from outside, 0 to 1 each: the cloud the aircraft would be in, its rain and its hail. */
  cloud: number;
  rain: number;
  hail: number;
  /** How fast it is changing size, as a share of itself a second: it lights up while it does. */
  moving: number;
  /** A strike it took: how long ago, seconds, where (see `bubbleStruckFrom`), and which. None for a reader who asked for less motion. */
  struck: { age: number; from: Vec3; seed: number } | null;
  /** Seconds, for what moves on it; and whether nothing is to move. */
  time: number;
  still: boolean;
}
