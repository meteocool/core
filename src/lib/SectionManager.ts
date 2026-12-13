import { get } from "svelte/store";
import DragPan from "ol/interaction/DragPan";
import { fromLonLat, toLonLat } from "ol/proj";
import { boundingExtent } from "ol/extent";
import type { Map as OlMap } from "ol";
import {
  NO_SECTION, capLatestObservation, capTimeIndicator, sectionLine, sectionPlacing, sectionTooFar, sectionView,
} from "../stores";
import type { SectionEnds } from "../stores";
import { dataUrl } from "../urls";
import {
  decodeSection, momentFor, reachRing, reachTowards, sectionFits, sectionKept, sectionQuery, withinReach,
} from "./section";
import { isAbort, timedFetch } from "./timedFetch";
import { haptic } from "./haptics";
import { HANDLE_HIT_PX, type SectionLine } from "../layers/sectionLine";

/**
 * The cross-section, end to end: the line on the map, the handles that move
 * it, and the section fetched for it at the timeline's step.
 *
 * What it decides is in `section.ts`, pure; this is the plumbing between the
 * point menu (which places the first end), the map's tap (the second), the
 * handles, the timeline and the panel. Its state is the stores: `sectionLine`
 * the line, `sectionPlacing` a first end waiting for its second, and
 * `sectionView` what the panel shows.
 *
 * ## Why the section is fetched, not built here
 *
 * The section is sampled on the server from every tilt of every radar that
 * reaches the line, as the cutaway's boxes are; a phone would need every one
 * of those sweeps to do the same. A section is one small object, tens of
 * kilobytes, and a line redrawn or a step scrubbed is another request, the
 * one before it abandoned.
 *
 * ## How long a line gets
 *
 * A section has a longest line (`SECTION_MAX_M`), and the map never draws a
 * longer one: the ring around the first end shows how far it reaches, a tap
 * outside it places nothing and the bar says why, and a handle pulled further
 * stops there.
 *
 * ## In a past window
 *
 * The step on screen is the moment, as it is live. The backend keeps the
 * radars' sweeps a day (`SECTION_PAST_S`), so a step older than that is not
 * asked for: the panel says the sweeps are no longer kept, and a step within
 * the day is drawn as the radars saw it then.
 */

/** The answer for a moment whose sweeps are no longer kept. */
const GONE = 410;
/** Room kept clear of the map's buttons along the top and the side, in CSS pixels. */
const TOP_CLEAR_PX = 80;
const SIDE_CLEAR_PX = 64;

/** A box on the page, in CSS pixels: what covers the map. */
export interface Covering {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** How long a handle must rest before the section is asked for again: a drag is many moves. */
const SETTLE_MS = 150;
/** How far east of a placed first end the warming line reaches, in kilometres: past the shortest line the server answers. */
const WARM_KM = 1.5;

/** The manager the page made, for the point menu to start a line through (`startSectionAt`). */
let current: SectionManager | null = null;

/** Make `manager` the one the point menu starts lines through. */
export function sectionsThrough(manager: SectionManager): void {
  current = manager;
}

/** The point menu's choice: start a cross-section at this point. */
export function startSectionAt(lat: number, lon: number): void {
  current?.startAt(lon, lat);
}

export default class SectionManager {
  private controller: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dragging: "from" | "to" | null = null;
  /** The flat map the handles were attached to, for `keepInSight`. */
  private map: OlMap | null = null;
  /** The line the last answer was for, so a step change over the same line still asks. */
  private asked = "";
  /** The ring around the first end while placing, or around the other end while a handle is pulled past it. */
  private ring: [number, number][] | null = null;

  constructor(private readonly line: SectionLine) {
    sectionLine.subscribe((ends) => {
      this.line.set(ends?.from ?? get(sectionPlacing), ends?.to ?? null);
      if (ends) this.schedule();
    });
    sectionPlacing.subscribe((first) => {
      if (first) this.line.set(first, null);
      this.ring = first && reachRing(first);
      sectionTooFar.set(false);
      this.line.setReach(this.ring, false);
    });
    sectionTooFar.subscribe((tooFar) => {
      if (this.placing) this.line.setReach(this.ring, tooFar);
    });
    capTimeIndicator.subscribe(() => this.schedule());
    capLatestObservation.subscribe(() => this.schedule());
  }

  /** Whether the next tap on the map ends a line. */
  get placing(): boolean {
    return get(sectionPlacing) !== null;
  }

  /** The point menu's choice: the line starts here, and the next tap ends it. */
  startAt(lon: number, lat: number): void {
    this.controller?.abort();
    sectionLine.set(null);
    sectionView.set(NO_SECTION);
    sectionPlacing.set([lon, lat]);
    // The radars around the first end read now, so the line's near half is
    // warm by the time its other end is placed: a one-kilometre section
    // there, whose answer nobody looks at.
    void this.warm([lon, lat]);
  }

  /** The mouse over the map while placing: whether the line could end there, for the cursor, the bar and the ring. */
  pointAt(lon: number, lat: number): boolean {
    const from = get(sectionPlacing);
    const reached = !from || withinReach(from, [lon, lat]);
    sectionTooFar.set(!reached);
    return reached;
  }

  /**
   * A tap on the map while placing: the other end. One too far from the
   * first places nothing: the bar says so, and waits for another. False when
   * nothing was being placed.
   */
  endAt(lon: number, lat: number): boolean {
    const from = get(sectionPlacing);
    if (!from) return false;
    if (!this.pointAt(lon, lat)) {
      haptic("bump");
      return true;
    }
    sectionPlacing.set(null);
    haptic("tick");
    sectionLine.set({ from, to: [lon, lat] });
    return true;
  }

  close(): void {
    this.controller?.abort();
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    sectionPlacing.set(null);
    sectionLine.set(null);
    this.line.set(null, null);
    sectionView.set(NO_SECTION);
  }

  /** Ask again for what is on screen: the panel's retry. */
  retry(): void {
    this.asked = "";
    this.schedule();
  }

  /**
   * Let the handles be dragged on this map. A press on one takes hold of it
   * instead of panning the map, and the section is asked for once it rests.
   * The line grows no longer than a section goes: a handle pulled further
   * stays on the ring around the other end, shown while it is.
   */
  attach(map: OlMap): () => void {
    this.map = map;
    const viewport = map.getViewport();
    const pan = map.getInteractions().getArray().find((candidate) => candidate instanceof DragPan) as DragPan | undefined;

    const onDown = (event: PointerEvent) => {
      if (event.button > 0 || !event.isPrimary || !get(sectionLine)) return;
      const handle = this.line.handleAt(map, map.getEventPixel(event) as [number, number]);
      if (!handle) return;
      this.dragging = handle;
      pan?.setActive(false);
      viewport.setPointerCapture?.(event.pointerId);
      haptic("tick");
      event.preventDefault();
      event.stopPropagation();
    };
    const onMove = (event: PointerEvent) => {
      if (!this.dragging) return;
      const [lon, lat] = toLonLat(map.getEventCoordinate(event));
      const ends = get(sectionLine);
      if (!ends) return;
      const other = this.dragging === "from" ? ends.to : ends.from;
      const held = !withinReach(other, [lon, lat]);
      if (held && !this.ring) {
        this.ring = reachRing(other);
        haptic("detent");
      } else if (!held) this.ring = null;
      this.line.setReach(this.ring, held);
      sectionLine.set({ ...ends, [this.dragging]: reachTowards(other, [lon, lat]) } as SectionEnds);
      event.preventDefault();
      event.stopPropagation();
    };
    const onUp = (event: PointerEvent) => {
      if (!this.dragging) return;
      this.dragging = null;
      this.ring = null;
      this.line.setReach(null, false);
      pan?.setActive(true);
      viewport.releasePointerCapture?.(event.pointerId);
      event.stopPropagation();
    };

    viewport.addEventListener("pointerdown", onDown, true);
    viewport.addEventListener("pointermove", onMove, true);
    viewport.addEventListener("pointerup", onUp, true);
    viewport.addEventListener("pointercancel", onUp, true);
    return () => {
      if (this.map === map) this.map = null;
      viewport.removeEventListener("pointerdown", onDown, true);
      viewport.removeEventListener("pointermove", onMove, true);
      viewport.removeEventListener("pointerup", onUp, true);
      viewport.removeEventListener("pointercancel", onUp, true);
    };
  }

  /**
   * Move the map so the line clears what covers it, when an end is under it:
   * the panel opened for a line drawn where the sheet then rises, on a phone,
   * or under the corner drawer. Panned, and zoomed out if it has to be, never
   * in; `below` says the panel rises from the bottom rather than sitting at
   * the side.
   */
  keepInSight(covering: Covering, below: boolean): void {
    const map = this.map;
    const ends = get(sectionLine);
    if (!map || !ends) return;
    const box = map.getViewport().getBoundingClientRect();
    const margin = HANDLE_HIT_PX + 8;
    const covered = [ends.from, ends.to].some((end) => {
      const [x, y] = map.getPixelFromCoordinate(fromLonLat(end));
      const left = box.left + x;
      const top = box.top + y;
      return left > covering.left - margin && left < covering.right + margin
        && top > covering.top - margin && top < covering.bottom + margin;
    });
    if (!covered) return;
    const view = map.getView();
    const padding = below
      ? [TOP_CLEAR_PX, SIDE_CLEAR_PX, Math.max(margin, box.bottom - covering.top + margin), margin]
      : [TOP_CLEAR_PX, Math.max(SIDE_CLEAR_PX, box.right - covering.left + margin), margin, margin];
    view.fit(boundingExtent([fromLonLat(ends.from), fromLonLat(ends.to)]), {
      padding, maxZoom: view.getZoom(), duration: 300,
    });
  }

  /** Whether a press at this pixel lands on a handle, for the map's tap to leave alone. */
  handleAt(map: OlMap, pixel: [number, number]): boolean {
    return get(sectionLine) !== null && this.line.handleAt(map, pixel) !== null;
  }

  private schedule(): void {
    if (!get(sectionLine)) return;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.fetch();
    }, SETTLE_MS);
  }

  private async fetch(): Promise<void> {
    const ends = get(sectionLine);
    const moment = momentFor(get(capTimeIndicator), get(capLatestObservation));
    if (!ends || !moment) return;
    const query = sectionQuery(ends.from, ends.to, moment.at);
    if (query === this.asked) return;
    this.asked = query;
    this.controller?.abort();
    if (!sectionFits(ends.from, ends.to)) {
      this.controller = null;
      sectionView.set({ ...NO_SECTION, observed: moment.observed, unfit: true });
      return;
    }
    if (!sectionKept(moment.at, Date.now())) {
      this.controller = null;
      sectionView.set({ ...NO_SECTION, observed: moment.observed, gone: true });
      return;
    }
    const controller = new AbortController();
    this.controller = controller;
    sectionView.update((view) => ({ ...view, loading: true, failed: null, observed: moment.observed, gone: false, unfit: false }));
    try {
      const response = await timedFetch(`${dataUrl}/sections?${query}`, { signal: controller.signal });
      if (response.status === GONE) {
        if (!controller.signal.aborted) sectionView.set({ ...NO_SECTION, observed: moment.observed, gone: true });
        return;
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(detail.slice(0, 200) || `${response.status}`);
      }
      const section = decodeSection(await response.arrayBuffer());
      if (controller.signal.aborted) return;
      sectionView.set({ ...NO_SECTION, section, observed: moment.observed });
    } catch (error) {
      if (isAbort(error) || controller.signal.aborted) return;
      this.asked = "";
      // Not the picture before it: that was another line's, or another step's.
      sectionView.set({
        ...NO_SECTION, observed: moment.observed, failed: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async warm(point: [number, number]): Promise<void> {
    const moment = momentFor(get(capTimeIndicator), get(capLatestObservation));
    if (!moment || !sectionKept(moment.at, Date.now())) return;
    const east = WARM_KM / (111.32 * Math.cos((point[1] * Math.PI) / 180));
    const query = sectionQuery(point, [point[0] + east, point[1]], moment.at);
    try {
      // Read to the end, or the browser drops the answer half-way and logs it.
      await (await timedFetch(`${dataUrl}/sections?${query}`)).arrayBuffer();
    } catch {
      // Only a warming; the real request says what went wrong.
    }
  }
}
