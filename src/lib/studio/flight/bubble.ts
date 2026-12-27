/**
 * A bubble of clear air round the aircraft, for looking at a storm from
 * inside it.
 *
 * In thick cloud there is nothing to see: the eye is in it. With the bubble
 * up the cloud, the rain and the hail are held off as far as it reaches,
 * and where it cuts through a storm the storm's echo is laid bare on its
 * wall, in the radar's colours, all round. Smaller, it shows the echo the
 * aircraft is in; larger, what stands round that. At its smallest it is as
 * large as the aircraft and no more, and keeps the weather off it without
 * opening the storm: an eye outside the aircraft is then outside it too,
 * and sees it as a ball of glass round the aircraft. It is a way of looking,
 * and it is not flying: hail does not reach the glass, lightning strikes
 * the bubble and not the aircraft, and a flight that has had it up earns
 * nothing more and is off the board (`Telemetry.bubble.used`, pilot.ts).
 *
 * It is round as it is drawn, and its size is its reach as drawn: the
 * world is drawn taller than it is and the aircraft its own size, so a
 * ball that fits the aircraft is a ball on the screen, and less high than
 * wide in the storm's own metres.
 *
 * Here is how big it is, how it grows and goes, and how much it keeps off:
 * pure, for the pilot (pilot.ts) to hold and what draws it to read
 * (layers/weatherPass.ts its film, layers/cellVolumeLayer.ts and
 * layers/scenicPass.ts the clouds it clears).
 */
import type { Vec3 } from "./view";

/**
 * How far it reaches, metres: at the least, at the most, and when first put
 * up. The least is an airliner's size; an aircraft says its own
 * (`bubbleLeast`), and every size here is worked out from that.
 */
export const BUBBLE_M = { least: 22, most: 12_000, usual: 1_500 } as const;
/** How much of an aircraft's length or span, whichever is longer, the smallest reaches: half of it, and a little air round it. */
const ROUND_AIRCRAFT = 0.56;
/** What one press makes it larger by; smaller, by as much the other way. */
export const BUBBLE_STEP = 1.25;
/** The sizes a finger goes through after the smallest, metres: one button, round and round. */
export const BUBBLE_SIZES_M = [500, 1_000, 2_000, 4_000, 8_000] as const;
/** How long it takes to get most of the way to a new size, seconds. */
const GROWS_S = 0.28;
/** Smaller than this it is gone, metres. */
const GONE_M = 3;
/**
 * How large it is before the echo on its wall is drawn in the radar's
 * colours, metres, and from how large in all of them: a small one is all
 * wall, of one colour from side to side, and is left the cloud's own.
 */
const FACE_M = { none: 150, all: 1_200 } as const;
/** How far apart the heights marked on it are, metres: a thousand feet, and five thousand on one too large for those. */
const RUNG_M = { fine: 304.8, coarse: 1524, coarseFrom: 3_000 } as const;
/** How long what a strike leaves on it is seen, seconds. */
export const BUBBLE_STRUCK_S = 1.4;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** The smallest there is round an aircraft so long and so wide, metres: the aircraft just fits in it. */
export const bubbleLeast = (length: number, span: number): number => Math.ceil(Math.max(length, span) * ROUND_AIRCRAFT);

/** A size it can have, metres, round an aircraft whose smallest is `least`. */
export const bubbleSize = (metres: number, least: number = BUBBLE_M.least): number =>
  clamp(Number.isFinite(metres) ? metres : BUBBLE_M.usual, least, BUBBLE_M.most);

/** To two figures, as its sizes are said: 1,500, 1,900, 23. */
function twoFigures(metres: number): number {
  const unit = 10 ** (Math.floor(Math.log10(metres)) - 1);
  return Math.round(metres / unit) * unit;
}

/** The next size up or down, to two figures; the smallest is the aircraft's own, whatever its figures. */
export function bubbleStepped(metres: number, larger: boolean, least: number = BUBBLE_M.least): number {
  return bubbleSize(twoFigures(bubbleSize(metres, least) * (larger ? BUBBLE_STEP : 1 / BUBBLE_STEP)), least);
}

/** The size after this one of those a finger goes through; after the last, the smallest, and on from there. */
export function bubbleNextSize(metres: number, least: number = BUBBLE_M.least): number {
  return BUBBLE_SIZES_M.find((size) => size > metres * 1.05) ?? least;
}

/** Where a size is on a slider, 0 to 1: as far along for each doubling. */
export function bubbleShare(metres: number, least: number = BUBBLE_M.least): number {
  return Math.log(bubbleSize(metres, least) / least) / Math.log(BUBBLE_M.most / least);
}

/** And the size there, to two figures. */
export function bubbleAt(share: number, least: number = BUBBLE_M.least): number {
  return bubbleSize(twoFigures(least * (BUBBLE_M.most / least) ** clamp(share, 0, 1)), least);
}

/** Whether an eye standing so from the aircraft's middle, metres north, east and up as it is drawn, is outside a bubble this large. */
export const bubbleFromOutside = (metres: number, eye: { north: number; east: number; up: number }): boolean =>
  Math.hypot(eye.north, eye.east, eye.up) >= metres;

/** How large it is `dt` seconds on, on its way from `now` to `target` metres: quickly at first, and gone once it is next to nothing. */
export function bubbleGrown(now: number, target: number, dt: number): number {
  const next = target + (now - target) * Math.exp(-Math.max(dt, 0) / GROWS_S);
  if (target <= 0) return next < GONE_M ? 0 : next;
  return Math.abs(next - target) < GONE_M ? target : next;
}

/** How much of what is round the aircraft it keeps off it, 0 to 1: all of it once it has grown to the aircraft's size, its smallest. */
export function bubbleHolds(metres: number, least: number = BUBBLE_M.least): number {
  const t = clamp(metres / least, 0, 1);
  return t * t * (3 - 2 * t);
}

/** How much of the echo on its wall is drawn in the radar's colours, 0 to 1: none of it on a small one. */
export function bubbleFace(metres: number): number {
  const t = clamp((metres - FACE_M.none) / (FACE_M.all - FACE_M.none), 0, 1);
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

/**
 * How thick what the aircraft is in has to be before nothing is seen
 * through it, 0 to 1, and how thin before something is again: the rest
 * between keeps a gap in the cloud from being taken for its end.
 */
const BLIND = { from: 0.85, until: 0.5 } as const;
/** How long the way into it and out of it takes to count for most of what it is, seconds. */
export const MURK_S = { in: 1, out: 2.5 } as const;

/** Whether the aircraft is in cloud, rain or hail too thick to see through (`murk`), which is where a bubble is worth a button of its own; `was`, whether it just was. */
export const bubbleOffered = (murk: number, was: boolean): boolean => murk >= (was ? BLIND.until : BLIND.from);

/** The bubble as it is drawn this frame. */
export interface BubbleNow {
  /** How far it reaches now, metres; growing or going. And how much of it there is yet, 0 to 1 (`bubbleHolds`). */
  radius: number;
  holds: number;
  /** How much of the echo on its wall is in the radar's colours, 0 to 1 (`bubbleFace`). */
  face: number;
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
