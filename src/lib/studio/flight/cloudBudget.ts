/**
 * What the flight's clouds spend this frame, worked out from the fidelity
 * (fidelity.ts): how many steps a ray takes, how many looks towards the sun
 * and up through the cloud each step makes, and how many times its light is
 * taken to have scattered.
 *
 * Kept apart from the shader so that the sums can be tested and read on
 * their own. The reader's switch picks which shader is drawn (`cloudscape`);
 * what is here is how much of its work it does, which falls on a machine
 * that is struggling and never falls to nothing.
 */
import type { Fidelity } from "./fidelity";

/** What the cloud shader is told each frame. */
export interface CloudBudget {
  /** How many of the usual steps a ray takes, as a share: 1 is as many as the flight has always taken. */
  stepShare: number;
  /** How many looks towards the sun a step makes, to find the cloud's own shadow on it, 3 to 6. */
  sunTaps: number;
  /** How many looks straight up and straight down, for the light of the sky above and of the ground below, 2 to 3. */
  skyTaps: number;
  /** How many times the sun's light is taken to have scattered, 2 to 3. */
  octaves: number;
  /** How much of the cloud's edge is eaten away by fine billows, 0 to 1. */
  erosion: number;
}

/** What standard fidelity spends: what the flight did before there was a switch. */
export const STANDARD_BUDGET: CloudBudget = { stepShare: 1, sunTaps: 3, skyTaps: 2, octaves: 2, erosion: 0 };

/** The most each of the dearer ones is, at full extra work; the shader's loops are bounded by these. */
export const SUN_TAPS_MOST = 6;
export const SKY_TAPS_MOST = 3;
export const OCTAVES_MOST = 3;
/** The most steps a ray takes more than it did, as a share, at full extra work. */
export const STEPS_EXTRA = 0.5;

/*
 * How long a ray's steps through the flight's sky are.
 *
 * Measured in kilometres, not in the radar's voxels: a voxel of these tiles
 * is a kilometre or more across, and a cloud whose billows are two or three
 * kilometres across, marched a voxel and a half at a time, comes out as the
 * radar's columns drawn out and smeared. So a step is a few hundred metres
 * beside the eye, where a billow is many pixels across, and grows with the
 * distance, as a billow shrinks on the screen, up to a kilometre and a half
 * far off. The shader (cloudscape.ts) works the growth out at every step from
 * these numbers; the step beside the eye is a uniform, from `skyStepKm`.
 */

/** A ray's step beside the eye, km, in standard fidelity at full sharpness. */
export const SKY_STEP_KM = 0.3;
/** Never finer than this, km, however much is spent: below it a step finds nothing a longer one would not. */
export const SKY_STEP_FINEST_KM = 0.15;
/** The longest a step is beside the eye, km, on a machine that is struggling. */
export const SKY_STEP_COARSEST_KM = 0.6;
/** How far from the eye a step is twice its length beside it, km. */
export const SKY_STEP_GROWS_KM = 5;
/** The longest a step gets far off, km. */
export const SKY_STEP_LONGEST_KM = 1.5;

/**
 * The step beside the eye, km, for the clouds' share of the picture's detail
 * (`detail`, 0 to 1, from the sharpness) and the budget's share of steps: a
 * longer step for less detail, a shorter one for more steps.
 */
export function skyStepKm(detail: number, budget: CloudBudget): number {
  const spent = Math.max(0.25, Math.min(1, detail)) * Math.max(1, budget.stepShare);
  return Math.min(SKY_STEP_COARSEST_KM, Math.max(SKY_STEP_FINEST_KM, SKY_STEP_KM / spent));
}

/** How long a step is `distanceKm` from the eye, for a step of `nearKm` beside it: the sum the shader does. */
export function skyStepAt(nearKm: number, distanceKm: number): number {
  return Math.min(SKY_STEP_LONGEST_KM, nearKm * (1 + Math.max(0, distanceKm) / SKY_STEP_GROWS_KM));
}

/**
 * The budget for a fidelity. Standard fidelity gets the standard one whatever
 * its sharpness; high fidelity gets more of everything in proportion to the
 * extra work there is room for (`Fidelity.extra`), and never less than
 * standard.
 */
export function cloudBudget(fidelity: Fidelity): CloudBudget {
  if (!fidelity.high) return STANDARD_BUDGET;
  const extra = Math.min(1, Math.max(0, fidelity.extra));
  const between = (least: number, most: number): number => Math.round(least + (most - least) * extra);
  return {
    stepShare: 1 + STEPS_EXTRA * extra,
    sunTaps: between(STANDARD_BUDGET.sunTaps, SUN_TAPS_MOST),
    skyTaps: between(STANDARD_BUDGET.skyTaps, SKY_TAPS_MOST),
    octaves: between(STANDARD_BUDGET.octaves, OCTAVES_MOST),
    erosion: 0.4 + 0.6 * extra,
  };
}
