/**
 * One line's cross-sections over time, as a reel the panel plays on its own.
 *
 * The map's player shows the rain from above and goes on into the forecast;
 * a section is only of what the radars saw, and on a phone its sheet covers
 * the map's player. So the panel has its own steps, its own play button and
 * its own place in time, and neither player moves the other, unless the reader
 * ties the two together: then the reel goes along with the map (`follow`).
 *
 * A step is one request, and one nobody asked for before takes a second or
 * more. Until it is first played only the step on screen is asked for. Then they
 * come coarse to fine, a few at a time: every fourth step first, so there is
 * motion within seconds rather than after all of them, then the ones between.
 * Each stays on screen for as long as the gap to the next one is, so the rain
 * moves at one pace while the gaps fill. What has come is kept for as long as
 * the line stays where it is, and the second time round plays from memory.
 * Paused or scrubbed it goes on loading, one at a time, until all are here.
 *
 * A step that could not be had is passed over, and two in a row stop it: it
 * is not the steps then. An answer of "not just now" is neither: it is asked
 * for again, less and less often, for over a minute.
 *
 * Knows nothing of sections, stores or fetch, so the unit tests can run it.
 */

/** What the reel shows and where it is. */
export interface ReelState<T> {
  /** The steps it can show, unix seconds, oldest first. */
  steps: number[];
  /** The one it is at; 0 without any. */
  step: number;
  playing: boolean;
  /** The steps already here. */
  loaded: ReadonlySet<number>;
  /** What is on screen: the step's own picture, or the one before it while that is on its way. */
  frame: T | null;
  /** Whether the step, or while playing the one after it, is still on its way. */
  waiting: boolean;
  /** Why the step has no picture: no longer kept, or it could not be had. */
  trouble: "gone" | "failed" | null;
}

/** What a loader throws for a step that is no longer kept: nothing to try again for. */
export class StepGone extends Error {}

/** What a loader throws for an answer of "not just now": worth a longer wait than any other failure. */
export class StepBusy extends Error {}

export interface ReelTiming {
  /** How long a step stays on screen while playing, all of them here. */
  frameMs: number;
  /** How long the last one does before the reel starts over. */
  lastMs: number;
  /** How long before a step that failed is tried again; doubled each time, up to four times it. */
  retryMs: number;
  /** How long the scrubber rests on a step before it is asked for: a scrub passes many. */
  settleMs: number;
}

const TIMING: ReelTiming = { frameMs: 450, lastMs: 1200, retryMs: 2000, settleMs: 150 };
/** How many steps are asked for at once while playing; the one being waited for is asked for alone, so it comes soonest. */
const AT_ONCE = 2;
const TRIES = 2;
const BUSY_TRIES = 10;
/** How many steps in a row may fail before it stops. */
const FAILURES = 2;
/** How coarse the reel starts, in steps of what it ends at, halved each time round. */
const PASSES = [4, 2, 1];
/** The most it plays: a past window of a day is played at half hours, and scrubbed at every step. */
const MOST = 48;

export default class SectionReel<T> {
  private steps: number[] = [];
  private step = 0;
  private playing = false;
  private frame: T | null = null;
  private readonly held = new Map<number, T>();
  private readonly lost = new Map<number, "gone" | "failed">();
  private readonly coming = new Map<number, AbortController>();
  /** To the next step while playing; to asking for the one scrubbed to while not. */
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the step on screen has had its time, and the next is all that is missing. */
  private due = false;
  /** The steps that failed since the last that came. */
  private failures = 0;
  /** Going along with another player that is playing. */
  private riding = false;
  /** Played since the line was drawn: the rest is worth having, playing or not. */
  private started = false;

  private readonly load: (step: number, signal: AbortSignal) => Promise<T>;
  private readonly publish: (state: ReelState<T>) => void;
  private readonly timing: ReelTiming;

  constructor(
    load: (step: number, signal: AbortSignal) => Promise<T>,
    publish: (state: ReelState<T>) => void,
    timing: ReelTiming = TIMING,
  ) {
    this.load = load;
    this.publish = publish;
    this.timing = timing;
  }

  /** The step it is at; 0 without any. */
  get at(): number {
    return this.step;
  }

  /** A new line, or other steps altogether: forget every picture and stand still at `step`. The one on screen stays until its own is here. */
  show(steps: number[], step: number): void {
    this.forget();
    this.steps = steps;
    this.step = step;
    this.fill();
    this.tell();
  }

  /** Nothing to show: no line. */
  clear(): void {
    this.forget();
    this.steps = [];
    this.step = 0;
    this.frame = null;
    this.tell();
  }

  /** The newest step moved on. At the newest and standing still the reel goes with it; anywhere else it stays. */
  extend(steps: number[]): void {
    if (!steps.length || !this.steps.length) return;
    const atEnd = this.step === this.steps[this.steps.length - 1];
    this.steps = steps;
    for (const step of [...this.held.keys()]) if (step < steps[0]) this.held.delete(step);
    if (atEnd && !this.playing) this.move(steps[steps.length - 1]);
    else if (this.step < steps[0]) this.move(steps[0]);
    this.fill();
    this.tell();
  }

  /** The reader's hand on the scrubber: there, and standing still. */
  seek(step: number): void {
    this.stop();
    if (step !== this.step) this.move(step);
    // What is on its way makes room for this one, if this one is missing.
    if (!this.started || !this.held.has(step)) this.drop();
    this.timer = setTimeout(() => this.fill(), this.timing.settleMs);
    this.tell();
  }

  /**
   * Go where another player is: to its step, or the nearest there is. While
   * that one is `running` the rest is asked for ahead of it, as when playing;
   * a step it passes before its picture is here keeps the one before it.
   */
  follow(to: number, running: boolean): void {
    if (!this.steps.length) return;
    const step = this.steps.filter((one) => one <= to).at(-1) ?? this.steps[0];
    if (step === this.step && running === this.riding && !this.playing) return;
    if (!running) {
      this.seek(step);
      return;
    }
    if (!this.riding) {
      this.pardon();
      this.stop();
      this.riding = true;
      this.started = true;
    }
    if (step !== this.step) this.move(step);
    this.fill();
    this.tell();
  }

  play(): void {
    if (this.playing || this.steps.length < 2) return;
    // Pressed again after a run that lost some: they are worth another try.
    this.pardon();
    this.stop();
    this.playing = true;
    this.started = true;
    this.advance();
  }

  pause(): void {
    if (!this.playing) return;
    this.stop();
    this.fill();
    this.tell();
  }

  /** The panel's retry. */
  retry(): void {
    this.pardon();
    this.failures = 0;
    this.fill();
    this.tell();
  }

  private pardon(): void {
    for (const [step, why] of this.lost) if (why === "failed") this.lost.delete(step);
  }

  private forget(): void {
    this.stop();
    this.started = false;
    for (const controller of this.coming.values()) controller.abort();
    this.coming.clear();
    this.held.clear();
    this.lost.clear();
  }

  private stop(): void {
    this.playing = false;
    this.riding = false;
    this.due = false;
    this.failures = 0;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private move(step: number): void {
    this.step = step;
    this.frame = this.lost.has(step) ? null : this.held.get(step) ?? this.frame;
  }

  /** How many steps apart the ones played are once all are here. */
  private get finest(): number {
    return Math.max(1, Math.ceil((this.steps.length - 1) / MOST));
  }

  /** The steps after the one on screen, round the end, every `stride`th counted back from the newest, that may still have a picture. */
  private ahead(stride: number): number[] {
    const at = this.steps.indexOf(this.step);
    const last = this.steps.length - 1;
    const order = [...this.steps.keys()].map((i) => (at + 1 + i) % this.steps.length).slice(0, last);
    return order.filter((i) => (last - i) % stride === 0).map((i) => this.steps[i]).filter((step) => !this.lost.has(step));
  }

  /** The step to play next: the first that is here, but none of the coarse ones left out. */
  private next(): number | undefined {
    const coarse = new Set(this.ahead(this.finest * PASSES[0]));
    return this.ahead(this.finest).find((step) => this.held.has(step) || coarse.has(step));
  }

  /** To the next step, if it is here; else as soon as it is. */
  private advance(): void {
    if (!this.ahead(this.finest).length) {
      this.stop();
      this.tell();
      return;
    }
    const next = this.next();
    this.due = next === undefined || !this.held.has(next);
    if (next !== undefined && !this.due) {
      this.move(next);
      this.timer = setTimeout(() => this.advance(), this.dwell());
    }
    this.fill();
    this.tell();
  }

  /** How long the step on screen stays: the gap to the next one, at the pace the whole reel plays. */
  private dwell(): number {
    const next = this.next();
    const gap = next === undefined ? 0 : this.steps.indexOf(next) - this.steps.indexOf(this.step);
    if (gap <= 0) return this.timing.lastMs;
    return this.timing.frameMs * Math.min(Math.max(gap / this.finest, 1), PASSES[0]);
  }

  /** Standing still, a step scrubbed or played past is not worth finishing. */
  private drop(): void {
    for (const [step, controller] of this.coming) {
      if (step === this.step) continue;
      controller.abort();
      this.coming.delete(step);
    }
  }

  /** Ask for what is missing: the step on screen, and once played the others, coarse to fine. */
  private fill(): void {
    if (!this.steps.length) return;
    const moving = this.playing || this.riding;
    if (!this.started) this.drop();
    // Not playing, it has nothing to stop when they fail: it only asks for no more.
    const rest = this.started && (this.playing || this.failures < FAILURES);
    const wanted = rest ? [this.step, ...PASSES.flatMap((pass) => this.ahead(this.finest * pass))] : [this.step];
    for (const step of wanted) {
      if (this.coming.size >= (moving && !this.due ? AT_ONCE : 1)) return;
      if (!this.held.has(step) && !this.lost.has(step) && !this.coming.has(step)) void this.ask(step);
    }
  }

  private async ask(step: number): Promise<void> {
    const controller = new AbortController();
    this.coming.set(step, controller);
    try {
      const frame = await this.attempt(step, controller.signal);
      if (controller.signal.aborted) return;
      this.held.set(step, frame);
      this.failures = 0;
      if (step === this.step) this.frame = frame;
    } catch (error) {
      if (controller.signal.aborted) return;
      const gone = error instanceof StepGone;
      this.lost.set(step, gone ? "gone" : "failed");
      // Not the picture before it: that was another line's, or another step's.
      if (step === this.step) this.frame = null;
      if (!gone) this.failures += 1;
      if (this.playing && this.failures >= FAILURES) {
        this.stop();
        this.started = false;
        this.move(step);
      }
    }
    this.coming.delete(step);
    if (this.playing && this.due) this.advance();
    else {
      this.fill();
      this.tell();
    }
  }

  private async attempt(step: number, signal: AbortSignal): Promise<T> {
    for (let tries = 1; ; tries += 1) {
      try {
        return await this.load(step, signal);
      } catch (error) {
        const most = error instanceof StepBusy ? BUSY_TRIES : TRIES;
        if (signal.aborted || error instanceof StepGone || tries >= most) throw error;
        await new Promise((resolve) => { setTimeout(resolve, this.timing.retryMs * Math.min(2 ** (tries - 1), 4)); });
        if (signal.aborted) throw error;
      }
    }
  }

  private tell(): void {
    const trouble = this.lost.get(this.step) ?? null;
    this.publish({
      steps: this.steps,
      step: this.step,
      playing: this.playing || this.riding,
      loaded: new Set(this.held.keys()),
      frame: this.frame,
      waiting: this.steps.length > 0 && !trouble && (this.due || !this.held.has(this.step)),
      trouble,
    });
  }
}
