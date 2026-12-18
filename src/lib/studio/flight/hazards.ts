/**
 * Lightning striking the aircraft, and hail striking it.
 *
 * Airliners are struck about once a year, nearly always in cloud near the
 * freezing level, where the air is most charged, and mostly by a flash
 * the aircraft itself sets off. So a strike comes with the charge on the
 * glass (glass.ts's St Elmo's fire), the more often the more there is.
 * It is a flash all round the flight deck and a bang; the surge through the
 * airframe blanks the screens for a few seconds, flickering as they come
 * back, and sometimes drops the autopilot; and now and then it leaves something
 * broken for good: here the flaps' drive, which locks them where they are.
 *
 * Hail does its harm by the energy it strikes with, which goes with the
 * square of the speed it is met at. What it does here is to the windshield:
 * cracks in its outer pane, which stay for the rest of the flight. The
 * pane under it holds; the flight goes on, seen through them.
 *
 * Pure: what chance there is comes in as numbers, so the tests can say.
 */
import { flicker, LEADER_S } from "./lightning";

/** In the most charged air, a strike about this often, seconds. */
export const STRIKE_EVERY_S = 120;
/** The chance a strike drops the autopilot. */
export const STRIKE_DROPS_AP = 0.3;
/** The chance a strike leaves the flaps locked. */
export const STRIKE_DAMAGE = 0.1;
/** How long the screens flicker after a strike, seconds. */
export const SCREENS_OUT_S = 3;

/** The chance of a strike in the next `dt` seconds, in air this charged (0 to 1). */
export function strikeChance(charge: number, dt: number): number {
  const c = Math.min(Math.max(charge, 0), 1);
  return 1 - Math.exp(-(c * c * Math.max(dt, 0)) / STRIKE_EVERY_S);
}

/** A number from 0 to 1 from two others, the same every time. */
function chance(seed: number, n: number): number {
  const x = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * A strike `age` seconds on: how bright its flash is (0 to 1), and whether
 * the screens are dark this moment. They go out at once, then flicker back
 * in twelfths of a second, dark less and less often, and steady after
 * `SCREENS_OUT_S`.
 */
export function strikeNow(age: number, seed: number): { flash: number; dark: boolean } {
  if (!(age >= 0)) return { flash: 0, dark: false };
  // It has struck already: no leader to wait for, only the strokes after it.
  const flash = age < 0.05 ? 1 : flicker(age - 0.05 + LEADER_S);
  if (age >= SCREENS_OUT_S) return { flash, dark: false };
  const slot = Math.floor(age * 12);
  const darkness = 0.95 * (1 - age / SCREENS_OUT_S) ** 1.5;
  return { flash, dark: age < 0.4 || chance(seed, slot) < darkness };
}

/**
 * Hail's harm to the windshield. Its dose is the hail met (0 to 1, as
 * weather.ts has it) by the square of the speed over `HAIL_SPEED_MS`, a
 * second; the outer pane cracks from `HAIL_CRACKS_FROM` of it, and is as
 * cracked as it gets by `HAIL_CRACKED`. Heavy hail at an approach's speed
 * cracks it in about ten seconds, at cruise in two or three.
 */
const HAIL_SPEED_MS = 120;
const HAIL_CRACKS_FROM = 3;
const HAIL_CRACKED = 12;

/** The dose a moment of hail adds, at this airspeed, m/s. */
export const hailDose = (hail: number, tas: number, dt: number): number =>
  Math.max(hail, 0) * (Math.max(tas, 0) / HAIL_SPEED_MS) ** 2 * Math.max(dt, 0);

/** How cracked the windshield is after so much dose, 0 to 1. */
export const cracked = (dose: number): number =>
  dose <= HAIL_CRACKS_FROM ? 0 : Math.min(1, (dose - HAIL_CRACKS_FROM) / (HAIL_CRACKED - HAIL_CRACKS_FROM));
