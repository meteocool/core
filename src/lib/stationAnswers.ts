/**
 * The weather stations' answers, kept by the time they were asked for, so a
 * scrub or a playback over the past draws each step's at once.
 *
 * One parameter's at a time (StationManager empties it on another): kept
 * parsed, a time is a few hundred kilobytes. No DOM and no requests.
 */
import { STATIONS_MAX_AGE_MINUTES, STATIONS_REFRESH_MS } from "./stations";

/** How often a station measures: every step between two of them has the same answer. */
const MEASURED_EVERY_MS = 10 * 60_000;

/**
 * The most past times loaded ahead, at 10 to 45 KB each: the live timeline's
 * two hours are thirteen, and a long past window loads only the nearest.
 */
const PRELOAD_MAX = 37;

/** The time a step's stations are asked for at: the last one they measured. */
export function measuredTime(at: Date): Date {
  return new Date(Math.floor(at.getTime() / MEASURED_EVERY_MS) * MEASURED_EVERY_MS);
}

/**
 * The times to load ahead for these past steps, epoch seconds: each once,
 * nearest the needle first, the later of two as near.
 */
export function timesToLoad(steps: readonly number[], shown: number): Date[] {
  const times = new Set(steps.map((step) => measuredTime(new Date(step * 1000)).getTime()));
  const needle = shown * 1000;
  return [...times]
    .sort((a, b) => Math.abs(a - needle) - Math.abs(b - needle) || b - a)
    .slice(0, PRELOAD_MAX)
    .map((time) => new Date(time));
}

/** The answers held, by their time; null is the newest. */
export class StationAnswers<T> {
  private readonly answers = new Map<number | null, { answer: T; askedMs: number }>();

  get(at: Date | null): T | undefined {
    return this.answers.get(at?.getTime() ?? null)?.answer;
  }

  /**
   * Whether the answer for a time need not be asked for again: it is recent,
   * or was asked for once everything measured by then had been published.
   */
  fresh(at: Date | null, nowMs: number): boolean {
    const held = this.answers.get(at?.getTime() ?? null);
    if (!held) return false;
    if (at && held.askedMs - at.getTime() >= STATIONS_MAX_AGE_MINUTES * 60_000) return true;
    return nowMs - held.askedMs < STATIONS_REFRESH_MS;
  }

  /** Keep an answer, asked for at `askedMs`; those far behind the timeline go. */
  put(at: Date | null, answer: T, askedMs: number): void {
    const key = at?.getTime() ?? null;
    this.answers.delete(key);
    this.answers.set(key, { answer, askedMs });
    // Twice what is loaded ahead, the oldest kept first out: a page open for days holds no more.
    for (const oldest of this.answers.keys()) {
      if (this.answers.size <= PRELOAD_MAX * 2) break;
      this.answers.delete(oldest);
    }
  }

  clear(): void {
    this.answers.clear();
  }
}
