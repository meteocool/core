/**
 * Whether it is raining at a point, and when that changes: what the line at
 * the top of the player says, read off the same steps its bars are drawn from
 * (lib/timeline.ts).
 *
 * One point's readings jump about: a shower has a dry pixel in it, a dry hour
 * a stray wet one. The bars show all of that; a sentence that followed it
 * would change its mind with every scan. So the steps are first read as
 * spells of rain, bridging short breaks and dropping echoes too brief to
 * mention, the more so the further ahead they are, and the times are rounded
 * to what a forecast that far out can support.
 *
 * Pure, and without words: the component picks the sentence
 * (src/components/RainHeadline.svelte). Null means there is nothing honest to
 * say, and the player says nothing.
 */
import { hasEcho, type TimelineStep } from "./timeline";

/** What the rain does next. Every duration is in minutes, rounded for reading. */
export type RainOutlook =
  /** Raining, and over in `minutes`. */
  | { kind: "stops"; minutes: number }
  /** Raining, over in `minutes`, and back in `backIn`. */
  | { kind: "pauses"; minutes: number; backIn: number }
  /** Raining for `horizon`, and not known to end by the forecast's end: `broken` with dry breaks in it, `heavy` if some of it is. */
  | { kind: "lasts"; horizon: number; broken: boolean; heavy: boolean }
  /**
   * Dry, with rain in `minutes`: heavy for `heavyFor` of it, or null if it never is; `lasting` is null
   * when the forecast ends before the rain does.
   */
  | { kind: "starts"; minutes: number; light: boolean; heavyFor: number | null; lasting: number | null }
  /** Dry until the forecast ends, `horizon` away; `trace` with echo too weak or too brief to be called rain. */
  | { kind: "dry"; horizon: number; trace: boolean };

const STEP_S = 5 * 60;

/**
 * The weakest echo called rain: 0.2 mm/h, the line the dry outlook draws for
 * its models too (`RAIN_LIKELY_MM`). Under it is a few drops at most.
 */
const RAIN_DBZ = 12;

/** Rain at 2.5 and 10 mm/h, in dBZ (Marshall-Palmer): where light rain ends, and heavy rain begins. */
const MODERATE_DBZ = 29;
const HEAVY_DBZ = 39;

/** A newest scan older than this says nothing about now. */
const STALE_AFTER_S = 20 * 60;

/** A forecast that ends sooner than this is too short to speak of. */
const MIN_HORIZON_MIN = 25;

/** From here on, a time is a likelihood rather than an appointment. */
export const LIKELY_FROM_MIN = 60;

/**
 * The longest dry break still part of the rain around it, in steps, by how far
 * off it begins: a shower's ragged middle, not its end.
 */
function stepsToBridge(leadMin: number): number {
  if (leadMin <= 30) return 3;
  return leadMin <= 60 ? 4 : 6;
}

/** How many wet steps a spell needs before it is worth announcing, by how far off it starts. */
function stepsToMention(leadMin: number): number {
  if (leadMin <= 30) return 2;
  return leadMin <= 60 ? 3 : 5;
}

/** A time to the nearest five minutes, or past an hour to the nearest half: never less than five. */
export function roundMinutes(minutes: number): number {
  const by = minutes > 57.5 ? 30 : 5;
  return Math.max(5, Math.round(minutes / by) * by);
}

/**
 * How far the forecast reaches, in half hours. The two hours are published a
 * little behind the clock, so an end up to a fifth short of one still counts
 * as it; otherwise the line would change with every scan.
 */
function roundHorizon(minutes: number): number {
  return Math.max(30, Math.floor((minutes * 6) / 5 / 30) * 30);
}

/**
 * How many steps before the newest scan count towards a spell: rain of ten
 * minutes ago that is back in five has not stopped, it had a gap in it.
 */
const LOOK_BACK_STEPS = 3;

/** Rain with less of its time wet than this comes and goes. */
const UNBROKEN_SHARE = 0.8;

/** A spell of rain, as indices into the steps: `from` up to and including `to`. */
interface Spell {
  from: number;
  to: number;
  wet: number;
}

/** The spells of rain among `steps`, short breaks bridged (`stepsToBridge`). */
function spellsOf(steps: readonly TimelineStep[], minutesTo: (index: number) => number): Spell[] {
  const spells: Spell[] = [];
  steps.forEach((step, i) => {
    if (step.dbz === null || step.dbz < RAIN_DBZ) return;
    const last = spells[spells.length - 1];
    if (last && i - last.to - 1 <= stepsToBridge(minutesTo(last.to) + 5)) {
      last.to = i;
      last.wet += 1;
    } else spells.push({ from: i, to: i, wet: 1 });
  });
  return spells;
}

/** How much of `steps` is at `dbz` or over, first to last, in minutes; null for one stray step, or none. */
function minutesOver(steps: readonly TimelineStep[], dbz: number): number | null {
  const over = steps.flatMap((step, i) => ((step.dbz ?? 0) >= dbz ? [i] : []));
  return over.length < 2 ? null : ((over[over.length - 1] - over[0] + 1) * STEP_S) / 60;
}

/**
 * What the rain does next at the point `steps` were read at.
 *
 * `now` is the grid's own, which the strip's axis counts from, so the line
 * and the axis under it agree; `latest` the newest observation. Null with no
 * reading there, a newest scan too old to speak for now, or no forecast to
 * speak of.
 */
export function rainOutlook(steps: readonly TimelineStep[], now: number, latest: number): RainOutlook | null {
  if (now - latest > STALE_AFTER_S) return null;
  const observed = steps.findIndex((step) => step.t === latest);
  if (observed < 0 || steps[observed].dbz === null) return null;

  // From just before the newest scan to the last step with a forecast at the point.
  const start = Math.max(0, observed - LOOK_BACK_STEPS);
  let end = observed;
  for (let i = observed + 1; i < steps.length; i += 1) if (steps[i].playable && steps[i].dbz !== null) end = i;
  const near = steps.slice(start, end + 1);
  const newest = observed - start;
  const minutesTo = (index: number) => (near[index].t - now) / 60;
  const lastIndex = near.length - 1;
  const reach = minutesTo(lastIndex);
  if (reach < MIN_HORIZON_MIN) return null;

  // Rain as far as the last few steps is not known to have ended by them.
  const openEnded = (spell: Spell) => lastIndex - spell.to <= stepsToBridge(minutesTo(spell.to) + 5);
  // Neither over by the newest scan, nor a single stray step.
  const spells = spellsOf(near, minutesTo).filter((spell) => spell.to >= newest && spell.wet > 1);
  // Under way by the step the clock is on, whichever scan that is.
  const current = spells.find((spell) => minutesTo(spell.from) <= 0);
  const coming = spells.filter((spell) => spell !== current
    && spell.wet >= stepsToMention(minutesTo(spell.from)));

  if (current) {
    if (openEnded(current)) {
      return {
        kind: "lasts",
        // As far as it is seen to rain, which can be a little short of the forecast's end.
        horizon: roundHorizon(minutesTo(current.to)),
        broken: current.wet < UNBROKEN_SHARE * (lastIndex - current.from + 1),
        heavy: minutesOver(near.slice(Math.max(current.from, newest), current.to + 1), HEAVY_DBZ) !== null,
      };
    }
    const minutes = roundMinutes(minutesTo(current.to) + 5);
    const next = coming[0];
    return next
      ? { kind: "pauses", minutes, backIn: roundMinutes(minutesTo(next.from)) }
      : { kind: "stops", minutes };
  }

  const next = coming[0];
  if (next) {
    const rain = near.slice(next.from, next.to + 1);
    const heavyFor = minutesOver(rain, HEAVY_DBZ);
    return {
      kind: "starts",
      minutes: roundMinutes(minutesTo(next.from)),
      light: minutesOver(rain, MODERATE_DBZ) === null,
      heavyFor: heavyFor === null ? null : roundMinutes(heavyFor),
      lasting: openEnded(next) ? null : roundMinutes((rain.length * STEP_S) / 60),
    };
  }
  return { kind: "dry", horizon: roundHorizon(reach), trace: hasEcho(near.slice(newest)) };
}

/** How far off its time the rain of a storm on its way may be forecast. */
const STORM_RAIN_WITHIN_S = 10 * 60;

/**
 * Whether the forecast at the point has rain where a storm is said to bring
 * it, from `from` to `to`: the line over the bars must not promise a
 * thunderstorm they show nothing of. Rain that is over before `from` is not
 * the storm's, and a span of time already starts well before it is due. True
 * with no forecast for then, which says nothing against it.
 */
export function forecastAllows(steps: readonly TimelineStep[], latest: number, from: number, to: number): boolean {
  const sooner = from < to ? 0 : STORM_RAIN_WITHIN_S;
  const then = steps.filter((step) => step.t > latest && step.playable && step.dbz !== null
    && step.t >= from - sooner && step.t <= to + STORM_RAIN_WITHIN_S);
  const wet = then.filter((step) => step.dbz! >= RAIN_DBZ);
  return then.length < 2 || (wet.length >= 2 && wet[wet.length - 1].t >= from);
}
