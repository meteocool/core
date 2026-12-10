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
