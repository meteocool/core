import { fromLonLat } from "ol/proj";
import { unByKey } from "ol/Observable";
import type { EventsKey } from "ol/events";
import type { Map } from "ol";
import { get } from "svelte/store";
import { followState, pointMenuAt, readerMotion, sharedActiveCap } from "../stores";
import { t } from "../locale/t";
import { courseOf, motionOf, panned, pannedAway, rotationFor, toggled, turns } from "./follow";
import type { FollowState } from "./follow";
import { GEOLOCATION_OPTIONS, extractLocationFix, failureReasonFromCode, geolocationToastKey } from "./geolocation";
import type { LayerManager } from "./LayerManager";
import { reportToast } from "./Toast";

/**
 * Following the reader on the radar map, in storm chasing mode: the browser's
 * positions as they come, the map kept on them with their course at the top,
 * and the screen kept awake meanwhile. The rules are lib/follow.ts's.
 *
 * Every position moves the blue dot through `updateLocation`, the path the
 * one-shot locate takes. The map itself is moved only while following and
 * only where the radar map is showing: a pan by hand pauses it, a point menu
 * holds it still (a move would put the menu away), and the button resumes.
 */

/** How long the map takes to catch up with a position, ms: under the second most devices report at. */
const CATCH_UP_MS = 600;
/** The least zoom following starts at: a region is no view to drive by. */
const START_ZOOM = 10;
/** A position this fresh will do; following wants the device's best. */
const WATCH_OPTIONS: PositionOptions = { ...GEOLOCATION_OPTIONS, enableHighAccuracy: true, maximumAge: 2000 };

interface WakeLockLike {
  release(): Promise<void>;
}

export default class FollowController {
  private watch: number | null = null;

  private wakeLock: WakeLockLike | null = null;

  /** Bumped by every request for the wake lock, so one that lands after it was given up is released. */
  private wakeGeneration = 0;

  /** The map watched for pans, and its listeners. */
  private keys: EventsKey[] = [];

  /** Whether a finger has dragged the map since it last came to rest. */
  private dragged = false;

  /** Whether a position has been followed since following began: the first also zooms in. */
  private placed = false;

  /** Whether a move of the map to the reader is under way, and which: each move has a number. */
  private moving = false;

  private move = 0;

  /** Where the reader was last, in map coordinates. */
  private last: number[] | null = null;

  /** Whether the map was let turn for this, and is to be set north again after. */
  private turned = false;

  private readonly lm: LayerManager;

  constructor(lm: LayerManager) {
    this.lm = lm;
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => this.holdAwake());
  }

  /** The button: start following, stop, or pick it up again after a pan. */
  toggle(): void {
    const next = toggled(get(followState));
    if (next === "off") this.stop();
    else if (this.watch === null) this.start();
    else {
      // Picked up again: back to where the reader was last, without waiting for the next position.
      this.set("following");
      this.centre(null);
    }
  }

  /** Stop following and give everything back: the watch, the wake lock, the map's north. */
  stop(): void {
    if (this.watch !== null) navigator.geolocation.clearWatch(this.watch);
    this.watch = null;
    unByKey(this.keys);
    this.keys = [];
    this.placed = false;
    this.last = null;
    readerMotion.set(null);
    this.set("off");
    if (this.turned) {
      this.turned = false;
      this.lm.setRotationEnabled(this.lm.settings.getBoolean("mapRotation"));
    }
  }

  private start(): void {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      reportToast(t(geolocationToastKey("unsupported")), "warning", "exclamation-triangle");
      return;
    }
    const map = this.lm.getCapability("radar")?.getMap();
    if (map) this.watchPans(map);
    // Heading up turns the map, which a map set never to rotate cannot do.
    if (!this.lm.rotationEnabled) {
      this.turned = true;
      this.lm.setRotationEnabled(true);
    }
    this.set("following");
    this.watch = navigator.geolocation.watchPosition(
      (position) => this.located(position),
      (error) => {
        // A position that could not be had this once is not the end of
        // following; being refused is.
        if (error.code !== 1) return;
        reportToast(t(geolocationToastKey(failureReasonFromCode(error.code))), "warning", "exclamation-triangle");
        this.stop();
      },
      WATCH_OPTIONS,
    );
  }

  private set(state: FollowState): void {
    if (get(followState) !== state) followState.set(state);
    this.holdAwake();
  }

  private located(position: GeolocationPosition): void {
    const fix = extractLocationFix(position);
    if (!fix || this.watch === null) return;
    this.lm.updateLocation(fix.lat, fix.lon, fix.accuracy, false, false);
    readerMotion.set(motionOf(position.coords));
    this.last = fromLonLat([fix.lon, fix.lat]);
    this.centre(courseOf(position.coords));
  }

  /** Put the reader in the middle, their course at the top, if the map is theirs to move just now. */
  private centre(course: number | null): void {
    if (get(followState) !== "following" || !this.last) return;
    if (get(sharedActiveCap) !== "radar" || get(pointMenuAt) !== null) return;
    const view = this.lm.getCapability("radar")?.getMap().getView();
    if (!view || view.getInteracting()) return;
    // A move still under way is dropped for the new one. Left to run beside
    // it, the two can end in the same frame, and then the older has the last
    // word: the map comes to rest where the reader was a position ago.
    this.move += 1;
    const mine = this.move;
    if (this.moving) view.cancelAnimations();
    const rotation = view.getRotation();
    const zoom = view.getZoom();
    this.moving = true;
    view.animate({
      center: this.last,
      ...(course !== null && turns(course, rotation) ? { rotation: rotationFor(course, rotation) } : {}),
      ...(!this.placed && zoom !== undefined && zoom < START_ZOOM ? { zoom: START_ZOOM } : {}),
      duration: CATCH_UP_MS,
    }, () => {
      // Dropped for a newer move: that one still owes the first zoom.
      if (this.move !== mine) return;
      this.moving = false;
      this.placed = true;
    });
  }

  /** A drag that leaves the reader away from the middle is a pan away from them. */
  private watchPans(map: Map): void {
    this.keys = [
      map.on("pointerdrag", () => { this.dragged = true; }),
      map.on("moveend", () => {
        const dragged = this.dragged;
        this.dragged = false;
        if (!dragged || !this.last || get(followState) !== "following") return;
        const at = map.getPixelFromCoordinate(this.last);
        const middle = map.getPixelFromCoordinate(map.getView().getCenter() ?? this.last);
        if (at && middle && pannedAway(Math.hypot(at[0] - middle[0], at[1] - middle[1]))) this.set(panned("following"));
      }),
    ];
  }

  /**
   * The screen stays on while the map follows and the page is looked at, where
   * the browser has a wake lock to give; it is given back the moment either
   * stops being so. The browser drops it by itself when the page is hidden,
   * which is why it is asked for again on coming back.
   */
  private holdAwake(): void {
    const wanted = get(followState) === "following" && document.visibilityState === "visible";
    const generation = ++this.wakeGeneration;
    if (!wanted) {
      void this.wakeLock?.release().catch(() => undefined);
      this.wakeLock = null;
      return;
    }
    if (this.wakeLock) return;
    const source = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<WakeLockLike> } }).wakeLock;
    if (!source) return;
    source.request("screen").then((lock) => {
      if (generation !== this.wakeGeneration) void lock.release().catch(() => undefined);
      else this.wakeLock = lock;
    }, () => undefined);
  }
}
