/**
 * What a flight's drawing may spend this frame: whether the reader asked for
 * high fidelity (settings.ts), how sharply the flight is being drawn
 * (sharpness.ts), and from the two how much of high fidelity's extra work
 * there is room for. Every pass that has a dearer way of drawing something
 * reads this one value, so none of them has to know of the setting or of the
 * machine.
 *
 * A pass chooses its shader by `high`, and scales what it spends (steps
 * marched, particles drawn) by `extra`. Nothing here draws, and nothing here
 * remembers: the pilot makes a new one whenever the setting or the sharpness
 * changes and hands it to every pass (`Pilot`, `Stage.setFlightFidelity`).
 */
import { QUALITY_LEAST } from "./sharpness";

/** What the drawing may spend this frame. */
export interface Fidelity {
  /** Whether the reader chose high fidelity (settings.ts). */
  high: boolean;
  /** The flight's sharpness, 0.1 to 1 (sharpness.ts): what the machine is keeping up with. */
  quality: number;
  /** How much of high fidelity's extra work there is room for, 0 to 1: none with it off, and less of it as the sharpness falls. */
  extra: number;
}

/** What a view is drawn with where no flight is behind it, and what a flight is drawn with that has high fidelity off. */
export const STANDARD: Fidelity = { high: false, quality: 1, extra: 0 };

/** From this sharpness up, all of the extra work is done. */
export const EXTRA_FULL_FROM = 0.7;
/** At this sharpness and below, the least of it is: a reader who asked for it keeps some on a machine that is struggling. */
export const EXTRA_LEAST_AT = 0.3;
/** How much of the extra work is left at that least, 0 to 1. */
export const EXTRA_LEAST = 0.25;

/**
 * Fidelity for a setting and a sharpness. The extra work is none with high
 * fidelity off. With it on it is all of it from a sharpness of 0.7 up, and
 * falls from there to a quarter of it at 0.3 along a smooth S (smoothstep,
 * so it has no corner for a flight hovering at either end to flicker
 * across), and stays at a quarter below that. It never rises as the
 * sharpness falls. A sharpness out of range is held to the flight's own
 * range, 0.1 to 1.
 */
export function fidelityOf(high: boolean, quality: number): Fidelity {
  const held = Number.isFinite(quality) ? Math.min(1, Math.max(QUALITY_LEAST, quality)) : 1;
  if (!high) return { high, quality: held, extra: 0 };
  const along = Math.min(1, Math.max(0, (held - EXTRA_LEAST_AT) / (EXTRA_FULL_FROM - EXTRA_LEAST_AT)));
  const extra = EXTRA_LEAST + (1 - EXTRA_LEAST) * along * along * (3 - 2 * along);
  return { high, quality: held, extra };
}

/** Whether two are the same: what a pass that only stores one need not be told twice. */
export function sameFidelity(a: Fidelity, b: Fidelity): boolean {
  return a.high === b.high && a.quality === b.quality && a.extra === b.extra;
}
