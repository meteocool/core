/**
 * What the player's play button does where the screen has no forecast.
 *
 * Playback runs from the past through the forecast. Where the forecast covers
 * none of the screen (Aquitaine, Poland: radar, but no forecast), the forecast
 * steps are washed out and playing into them shows nothing. So play is off on
 * now and after it, and from the past it loops the past radar instead.
 *
 * With the weather stations on (`pastOnly`), playback stays in the past too,
 * as no station has measured a forecast step; but play is on wherever the
 * needle is, and goes round all of the past, wherever it was pressed.
 *
 * With one radar's sweep open, playback steps only through the steps that
 * radar has a sweep for (`only`), so it never runs over "no sweep", and
 * round all of them, wherever play was pressed.
 */

const STEP_S = 5 * 60;

export interface LoopState {
  /** The frame on screen, epoch seconds. */
  shown: number;
  /** The newest observed frame. */
  latestObservation: number;
  /** The grid's now, where a full playback starts again. */
  now: number;
  /** The last frame playback may reach: the forecast's end. */
  lastStep: number;
  /** The grid's first frame. */
  start: number;
  /** Where playback was started from. */
  loopFrom: number;
  /** The "play from the start" setting. */
  fromStart: boolean;
  /** The forecast covers none of the screen. */
  noForecast: boolean;
  /** Playback keeps to the past, whatever the forecast covers: the weather stations are on. */
  pastOnly?: boolean;
  /** The only steps playback may land on, oldest first: an open radar's, with a sweep. */
  only?: number[] | null;
}

/** Whether play can be pressed: there is anything on screen to play. */
export function canPlay({ outOfRadar, noForecast, pastOnly, shown, latestObservation, only }: {
  outOfRadar: boolean;
  noForecast: boolean;
  pastOnly?: boolean;
  shown: number;
  latestObservation: number;
  only?: number[] | null;
}): boolean {
  if (only) return only.some((step) => step !== shown);
  if (outOfRadar) return false;
  return pastOnly || !noForecast || shown < latestObservation;
}

/** The frame after `shown`, wrapping round at the end of what is worth playing. */
export function nextFrame(state: LoopState): number {
  const { shown, latestObservation, now, lastStep, start, loopFrom, fromStart, noForecast, pastOnly, only } = state;
  if (only?.length) {
    const next = only.find((step) => step > shown);
    if (next !== undefined) return next;
    // Past the last: back to the first, so every round shows all of them.
    return only[0];
  }
  if (noForecast || pastOnly) {
    if (shown < latestObservation) return shown + STEP_S;
    // Back to where play was pressed, unless that was no earlier than now.
    return pastOnly || fromStart || loopFrom >= latestObservation ? start : loopFrom;
  }
  if (shown >= lastStep) return fromStart ? start : now;
  return shown + STEP_S;
}

/** The step in `only` nearest `t`, the earlier of two as near. */
export function nearestStep(only: number[], t: number): number {
  return only.reduce((best, step) => (Math.abs(step - t) < Math.abs(best - t) ? step : best));
}
