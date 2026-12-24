/**
 * The storm tour as it plays: which stop it is at, whether it is on its way
 * there or looking at it, and what the map should hold this moment.
 *
 * A tour flies from wherever the camera is to a stop, dwells there while
 * its caption is read, and flies on; paused, it finishes the flight it is
 * on and stays. Next and previous fly from where the camera is by then, so
 * a reader who has turned the storm by hand is not thrown back first. While
 * it dwells and plays the camera drifts a few degrees round its subject,
 * which is what lets an eye read depth in a picture; a cut stays where it
 * is as it does.
 *
 * For a reader who asked for less motion nothing flies or drifts: a stop is
 * cut to.
 *
 * Its clock is handed to it a step at a time, so the tests can run one.
 */
import { destination, wrap180 } from "../flight/geo";
import type { TourCut, TourStop } from "./itinerary";
import { mixView } from "./view";
import type { TourView } from "./view";

/** How long a flight between two stops takes, seconds. */
export const FLY_SECONDS = 3.6;
/** How far the camera drifts round a stop while it dwells there, degrees. */
export const DRIFT_DEG = 14;
/** How far off, towards the camera, a cut comes in from and leaves to, metres. */
const CUT_SLIDE_M = 9000;
/** How far above its height a level cut comes down from and goes back up to, metres. */
const LEVEL_SLIDE_M = 14_000;

export interface TourFrame {
  stop: number;
  /** How much of the way to the stop is flown, 0 to 1: its labels and drawings are shown from the end of it. */
  arrived: number;
  view: TourView;
  cut: TourCut | null;
  peel: number;
}

const ease = (t: number) => t * t * (3 - 2 * t);

/**
 * A cut on its way: in from the camera's side, or back out to it, since the
 * side it faces is the side taken away. A level one comes down from above
 * the storm, and goes back up.
 */
function slid(cut: TourCut, share: number): TourCut {
  if (cut.levelM !== undefined) return { ...cut, levelM: cut.levelM + LEVEL_SLIDE_M * share };
  const [lon, lat] = destination(cut.lon, cut.lat, cut.facingDeg, CUT_SLIDE_M * share);
  return { ...cut, lon, lat };
}

function mixCut(from: TourCut | null, to: TourCut | null, t: number): TourCut | null {
  // One wall to another: the same cut, moved and turned.
  if (from && to && from.levelM === undefined && to.levelM === undefined) {
    return {
      lon: from.lon + (to.lon - from.lon) * t,
      lat: from.lat + (to.lat - from.lat) * t,
      facingDeg: (((from.facingDeg + wrap180(to.facingDeg - from.facingDeg) * t) % 360) + 360) % 360,
    };
  }
  // A wall to a level cut, or back: the one out, then the other in.
  if (from && to) return t < 0.5 ? slid(from, t * 2) : slid(to, (1 - t) * 2);
  if (to) return slid(to, 1 - t);
  if (from && t < 1) return slid(from, t);
  return null;
}

export class TourPlayer {
  /** The stop it is at or on its way to. */
  stop = 0;
  phase: "fly" | "dwell" = "dwell";
  playing: boolean;
  /** Played to the end of its last stop. */
  ended = false;

  private readonly stops: readonly TourStop[];
  private readonly dwell: readonly number[];
  private readonly reduced: boolean;

  /** Seconds into the flight or the dwell. */
  private t = 0;
  /** What a flight sets off from. */
  private origin: { view: TourView; cut: TourCut | null; peel: number };
  /** What of a dwell was already had before the camera was put back on its stop. */
  private dwelt = 0;

  /**
   * `dwell` is how long each stop is looked at, seconds: as long as its
   * caption takes to read. `reduced` is a reader who asked for less motion,
   * whose tour does not start itself either.
   */
  constructor(stops: readonly TourStop[], dwell: readonly number[], from: TourView, reduced = false) {
    this.stops = stops;
    this.dwell = dwell;
    this.reduced = reduced;
    this.playing = !reduced;
    this.origin = { view: from, cut: null, peel: stops[0].peel };
    this.phase = reduced ? "dwell" : "fly";
  }

  /** On to a stop, from where the camera is now. */
  go(stop: number, from: TourView): void {
    const now = this.frame();
    this.origin = { view: from, cut: now.cut, peel: now.peel };
    this.stop = Math.min(Math.max(stop, 0), this.stops.length - 1);
    this.phase = this.reduced ? "dwell" : "fly";
    this.t = 0;
    this.ended = false;
  }

  next(from: TourView): void {
    if (this.stop < this.stops.length - 1) this.go(this.stop + 1, from);
  }

  previous(from: TourView): void {
    if (this.stop > 0) this.go(this.stop - 1, from);
  }

  /** Play on; from the start again once it has ended, and back onto its stop where `moved` says the reader turned the camera away. */
  play(from: TourView, moved = false): void {
    this.playing = true;
    if (this.ended) this.go(0, from);
    else if (moved && this.phase === "dwell") {
      const { t } = this;
      this.go(this.stop, from);
      this.dwelt = t;
    }
  }

  pause(): void {
    this.playing = false;
  }

  /** Whether the map is the tour's to move this moment: on a flight, or drifting. */
  get moving(): boolean {
    return this.phase === "fly" || (this.playing && !this.reduced);
  }

  /** The clock moved on by `dt` seconds. */
  tick(dt: number): void {
    if (!(dt > 0)) return;
    if (this.phase === "fly") {
      this.t += dt;
      if (this.t < FLY_SECONDS) return;
      this.phase = "dwell";
      this.t = this.dwelt;
      this.dwelt = 0;
      return;
    }
    if (!this.playing) return;
    this.t += dt;
    if (this.t < this.dwell[this.stop]) return;
    if (this.stop < this.stops.length - 1) {
      this.go(this.stop + 1, this.frame().view);
    } else {
      this.t = this.dwell[this.stop];
      this.playing = false;
      this.ended = true;
    }
  }

  /** What the map holds this moment. */
  frame(): TourFrame {
    const stop = this.stops[this.stop];
    if (this.phase === "fly") {
      const e = ease(Math.min(this.t / FLY_SECONDS, 1));
      return {
        stop: this.stop, arrived: e, view: mixView(this.origin.view, stop.view, e), cut: mixCut(this.origin.cut, stop.cut, e),
        peel: this.origin.peel + (stop.peel - this.origin.peel) * e,
      };
    }
    const drift = this.reduced ? 0 : DRIFT_DEG * Math.min(this.t / this.dwell[this.stop], 1);
    return { stop: this.stop, arrived: 1, view: { ...stop.view, bearing: stop.view.bearing + drift }, cut: stop.cut, peel: stop.peel };
  }
}
