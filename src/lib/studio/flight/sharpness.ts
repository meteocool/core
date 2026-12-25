/**
 * How sharply a flight is drawn, kept to what the machine can draw fast
 * enough: counting the frames, and where there have been too few of them
 * for a moment, a step less; more again, slowly, once there have been
 * plenty for a while. Thirty a second is the least a flight should have.
 *
 * A phone is asked for more. The first of the sharpness is only the clouds',
 * and the next two a fifth of the map's points each way, and none of it is
 * much seen on a small screen, where forty frames a second are: as long as there
 * is some of that to give up, fifty is the least. A phone that has grown
 * warm needs those as well: it draws the same frame at half the speed.
 * And each is given up at once, not step by step: a phone's sharpness is
 * raised until it is a little too much, which is mostly found out inside a
 * cloud, and four steps down again were six seconds at thirty frames.
 *
 * Less sharpness only helps when the flight's own drawing is what is slow.
 * Another tab or program can be using the GPU, and then a flight is as slow
 * at a tenth of its sharpness as at all of it: when half the work has been
 * given up without the frames coming a quarter faster, it is given back,
 * and nothing more is given up for a while, longer each time that happens.
 *
 * What a phone has left at its last stop is seen when it goes, and a phone
 * that has slowed its own GPU down draws thirty frames a second without it
 * as with it. So that is given up only while it brings frames: tried once,
 * given back where it brought none, and not tried again until the frames
 * are other than they were; and where it did bring some, tried now and then
 * whether the flight can do with it again.
 */

/** The fewest frames a second a flight should have, and how many are plenty. */
export const FPS_LEAST = 30;
export const FPS_PLENTY = 47;
/** The same while there is sharpness over `smoothAbove` to give up: next to all of a screen's sixty. */
export const FPS_SMOOTH = 50;
export const FPS_SMOOTH_PLENTY = 55;
/** With fewer than this in a phone's hand, all of the sharpness down to its next stop goes in one step. */
export const FPS_ROUGH = 42;
/** How long frames have to be too few before sharpness is given up, seconds; and how long over `smoothAbove`. */
const SLOW_S = 1.5;
const SLOW_SMOOTH_S = 1.2;
/**
 * How much of that one long frame may count for, seconds: never enough alone. Less on a phone, where new storms
 * coming in are a few of a second each in a row, and took a smooth flight down to the least there is.
 */
const HITCH_S = 0.5;
const HITCH_PHONE_S = 0.2;
/** How long after a step down the next step up is, seconds; doubled each time one had to be taken back, up to the most. */
export const RAISE_S = 25;
export const RAISE_MOST_S = 400;
/** A step up followed by a step down within this long was one too many, seconds. */
const RAISE_TRIED_S = 20;
/** Frames too few this long after a step up are its doing, seconds, and then for how long takes it back: seen as a stumble otherwise. */
const RAISE_FELT_S = 5;
const SLOW_RAISED_S = 0.4;
/** How long into a flight its frames begin to count, seconds drawn. */
export const SETTLE_S = 6;
/** The least sharpness a flight is drawn at. */
export const QUALITY_LEAST = 0.1;
/** The longest a frame is taken to have been, seconds: a gap as long as that is a tab that was away, not a frame. */
export const LONGEST_FRAME_S = 8;
/**
 * A way down that has given up at least half of where it began, with the
 * frames not this much faster than they were there, has not been the
 * flight's own doing.
 */
export const HELPED = 1.25;
/** The same for the last step there is, down to the least: it is only half the work, and may end at a screen held to thirty. */
export const HELPED_LAST = 1.15;
/** Frames this many times fewer than where that last step did not help are another scene, and it is tried again: less than that is only unsteady frames. */
const FEWER = 1.2;
/** How long nothing is given up after a way down that did not help, seconds; doubled each time, up to the most. */
export const HOLD_S = 20;
export const HOLD_MOST_S = 160;
/** Frames enough for this long and the way down has worked: the next slow stretch starts a new one. */
const DESCENT_DONE_S = 3;

export class Sharpness {
  /** Frames a second, smoothed. */
  fps = 60;
  quality: number;
  /** The most frames a second the flight is drawn at (settings.ts `frameLimit`): that many are enough, however few. */
  most = Infinity;
  private readonly smoothAbove: number | null;
  private readonly stops: readonly number[];
  private drawn = 0;
  private tooSlow = 0;
  private plenty = 0;
  private enough = 0;
  private sinceLowered = Infinity;
  private sinceRaised = Infinity;
  private raiseS = RAISE_S;
  /** Where the way down under way began: the sharpness, and the frames there. */
  private descent: { quality: number; fps: number } | null = null;
  private held = 0;
  private holdS = HOLD_S;
  /** The frames a second at which a phone's last stop was found to cost none, and how long there have been fewer since, seconds. */
  private heldFps = 0;
  private fewer = 0;

  /**
   * `stops`: where a phone's way down halts to see whether that has been enough, the highest first; smooth frames come
   * first over the last of them (`smoothAbove`). None for a flight that is only kept moving.
   */
  constructor(quality: number, stops: readonly number[] = []) {
    this.quality = quality;
    this.stops = stops;
    this.smoothAbove = stops.at(-1) ?? null;
  }

  /** Whether there is sharpness that is only given for smooth frames. */
  private get smooth(): boolean {
    return this.smoothAbove !== null && this.quality > this.smoothAbove;
  }

  /** Whether a phone has gone under its last stop, which is only for keeping the flight moving. */
  private get under(): boolean {
    return this.smoothAbove !== null && this.quality < this.smoothAbove - 1e-6;
  }

  /** Whether the way down under way has given up enough to tell, and has brought next to no frames. */
  private get inVain(): boolean {
    const { descent } = this;
    if (!descent) return false;
    if (this.quality <= QUALITY_LEAST) return this.fps < descent.fps * HELPED_LAST;
    return this.quality <= descent.quality / 2 && this.fps < descent.fps * HELPED;
  }

  /** Nothing given up for a while: on a phone for the longest there is, or until its frames are other than they are now. */
  private hold(): void {
    this.held = this.smoothAbove === null ? this.holdS : HOLD_MOST_S;
    this.holdS = Math.min(HOLD_MOST_S, this.holdS * 2);
    this.heldFps = this.fps;
    this.fewer = 0;
  }

  /** Fewer frames a second than this are too few at the sharpness there is now. */
  private get least(): number {
    return Math.min(this.smooth ? FPS_SMOOTH : FPS_LEAST + 2, this.most * 0.9);
  }

  /** A frame drawn, `elapsed` seconds after the last: the new sharpness when it changed, otherwise null. */
  frame(elapsed: number): number | null {
    // A frame after a pause, or a tab that was away, says nothing of how fast frames come.
    if (elapsed <= 0 || elapsed > LONGEST_FRAME_S) return null;
    // Averaged over half a second, however many frames that is: a flight drawn once a second is told so within two of them.
    this.fps += (1 / elapsed - this.fps) * (1 - Math.exp(-elapsed / 0.5));
    // The first seconds of a flight are the map fetching what it is about to draw, not how fast it draws it.
    this.drawn += elapsed;
    if (this.drawn < SETTLE_S) return null;
    const least = this.least;
    const slow = this.fps < least;
    const { smooth } = this;
    // One long frame is a hitch, not a slow flight: it counts for only so much of one.
    this.tooSlow = slow ? this.tooSlow + Math.min(elapsed, this.smoothAbove === null ? HITCH_S : HITCH_PHONE_S) : 0;
    const plenty = Math.min(this.smoothAbove === null ? FPS_PLENTY : FPS_SMOOTH_PLENTY, this.most * 0.95);
    this.plenty = this.fps > plenty ? this.plenty + elapsed : 0;
    this.enough = slow ? 0 : this.enough + elapsed;
    this.sinceLowered += elapsed;
    this.sinceRaised += elapsed;
    this.held = Math.max(0, this.held - elapsed);
    if (this.enough > DESCENT_DONE_S) this.descent = null;
    // Frames plenty for a while: whatever was in the way has gone.
    if (this.plenty > 6) this.holdS = HOLD_S;
    if (this.smoothAbove !== null && this.held > 0) {
      this.fewer = this.fps * FEWER < this.heldFps ? this.fewer + Math.min(elapsed, HITCH_PHONE_S) : 0;
      if (this.fewer > SLOW_S || this.plenty > 6) this.held = 0;
    }
    const patience = smooth && this.sinceRaised < RAISE_FELT_S ? SLOW_RAISED_S : smooth ? SLOW_SMOOTH_S : SLOW_S;
    const lower = this.tooSlow > patience && this.held === 0;
    if (lower && this.descent && this.inVain) {
      // Given up for nothing: all of it back, but for what a phone only has while its frames are smooth.
      this.quality = Math.min(this.descent.quality, this.smoothAbove ?? 1);
      this.descent = null;
      this.hold();
    } else if (lower && this.quality > QUALITY_LEAST) {
      // Under a phone's last stop, what is given up is judged by what it brings itself, not by what the way there did.
      const last = this.smoothAbove !== null && !smooth;
      if (!this.descent || (last && this.descent.quality > this.quality && !this.under)) this.descent = { quality: this.quality, fps: this.fps };
      // A long way short of enough is made up in one step, not in six.
      // For smoothness alone, no further than where that ends: what is under it is only for keeping the flight moving.
      const floor = this.stops.find((stop) => stop < this.quality - 1e-6) ?? QUALITY_LEAST;
      const step = smooth && this.fps < Math.min(FPS_ROUGH, least) ? 1 : this.fps < least * 0.625 ? 0.3 : 0.15;
      // On the stop itself where it comes to it, not a rounding over it.
      this.quality = this.quality - step < floor + 1e-6 ? floor : this.quality - step;
      this.raiseS = this.sinceRaised < RAISE_TRIED_S ? Math.min(RAISE_MOST_S, this.raiseS * 2) : RAISE_S;
      this.sinceRaised = Infinity;
      this.sinceLowered = 0;
    } else if (this.under && this.plenty <= 6 && this.sinceLowered > this.raiseS) {
      // Back at a phone's last stop, frames plenty or not: whether they are fewer there now is only found out there.
      this.hold();
      this.quality = this.smoothAbove ?? 1;
      this.descent = null;
      this.sinceRaised = 0;
    } else if (this.plenty > 6 && this.quality < 1 && this.sinceLowered > this.raiseS) {
      // Not straight back to where it was just too much: that only goes round again.
      // And no further than the next stop, where the way down would halt.
      const ceiling = [...this.stops].reverse().find((stop) => stop > this.quality + 1e-6) ?? 1;
      this.quality = ceiling - this.quality < 0.15 + 1e-6 ? ceiling : this.quality + 0.15;
      this.sinceRaised = 0;
    } else {
      // The last step down has been worth it: what the frames do from here on is not its doing.
      if (lower) this.descent = null;
      return null;
    }
    this.tooSlow = 0;
    this.plenty = 0;
    return this.quality;
  }
}
