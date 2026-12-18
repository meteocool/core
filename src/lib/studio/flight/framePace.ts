/**
 * How often a flight is drawn: no more than about sixty times a second,
 * whatever the screen can show.
 *
 * A browser asks for a frame every time the screen is about to be drawn
 * again, 144 or 240 times a second on a fast one, and a flight's frame is
 * all the graphics card can do. Past sixty a second it looks no better, and
 * the card runs flat out for it. So on a faster screen only every second,
 * third or fourth of its frames is a flight's: a whole number of them, since
 * a frame held for two of the screen's and then for three is seen as a
 * stutter where one held for two every time is not. A screen of up to a
 * hundred a second is drawn every time: half of ninety would be too few.
 */

/** What a flight is drawn at, at the most, frames a second. */
export const FRAMES_MOST = 60;
/** The fastest screen there is taken to be, frames a second: a shorter gap than its is two calls for one frame. */
const SCREEN_MOST = 500;
/** How much of the way from one whole number of the screen's frames to the next the most must be past, to be held for the next. */
const ROUNDED_UP_FROM = 0.7;

/** Of how many of a screen's frames one is a flight's, where the screen draws `hz` a second. */
export function everyOf(hz: number): number {
  return everyAt(hz, FRAMES_MOST);
}
/** The same for a flight drawn at `most` a second at the most: every one of them where there is no most. */
export function everyAt(hz: number, most: number): number {
  return Math.max(1, Math.floor(hz / most + 1 - ROUNDED_UP_FROM));
}

export class FramePace {
  /** What the flight is drawn at, at the most, frames a second (settings.ts `frameLimit`): Infinity for every frame the screen has. */
  most = FRAMES_MOST;
  /** How long the screen takes over a frame, ms, as far as has been seen: the shortest gap between two calls. */
  private screenMs = 1000 / FRAMES_MOST;
  private asked: number | null = null;
  private drawn: number | null = null;

  /** Asked for a frame at `now`, ms: whether it is one to draw. */
  draws(now: number): boolean {
    const gap = this.asked === null ? null : now - this.asked;
    this.asked = now;
    if (gap !== null && gap >= 1000 / SCREEN_MOST) {
      // The shortest seen, let go of slowly: a screen can be changed for a slower one, or the window moved to it.
      this.screenMs = gap < this.screenMs ? gap : this.screenMs + (Math.min(gap, 100) - this.screenMs) * 0.002;
    }
    const every = everyAt(1000 / this.screenMs, this.most);
    // Half a frame of the screen's early is on time: its frames do not come to the millisecond.
    if (this.drawn !== null && now - this.drawn < (every - 0.5) * this.screenMs) return false;
    this.drawn = now;
    return true;
  }

  /** The flight stood still, or was away: the next frame asked for is drawn. */
  rest(): void {
    this.asked = null;
    this.drawn = null;
  }
}
