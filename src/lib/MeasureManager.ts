import { derived, get } from "svelte/store";
import type { Map as OlMap } from "ol";
import { _, locale } from "svelte-i18n";
import { measureLine, measuring, sectionAiming, sectionLine, sectionPlacing } from "../stores";
import type { SectionLine } from "../layers/sectionLine";
import { dragEnds } from "./handleDrag";
import { haptic } from "./haptics";
import { measuredText } from "./measure";
import { arrivalText } from "./measuredArrival";
import { forgetStorm, letGo, lookForStorm, measuredArrival } from "./measuredStorm";
import { closeSection } from "./SectionManager";

/**
 * The tool rail's Measure, end to end: two taps on the flat map, the line
 * between them with its length and bearing on it, and its ends, which can be
 * dragged. Between the taps the line follows the mouse, so with one it
 * measures before the second. With an end on a storm it also says when the
 * storm gets to the other (lib/measuredStorm.ts).
 *
 * Its state is the stores: `measuring` which end the next tap places, and
 * `measureLine` the line. Only one line at a time is being drawn on the map:
 * a cross-section started puts this one away, and this one that.
 */

/** The manager the page made, for the tool rail to measure through. */
let current: MeasureManager | null = null;

export function measureThrough(manager: MeasureManager): void {
  current = manager;
}

/** The tool rail's Measure: the next two taps are its ends. */
export function startMeasure(): void {
  current?.start();
}

/** Measure pressed again: the line, or the start of one, put away. */
export function clearMeasure(): void {
  current?.clear();
}

export default class MeasureManager {
  constructor(private readonly line: SectionLine) {
    derived([measureLine, measuredArrival, _, locale], (values) => values).subscribe(([ends, arrival, t, language]) => {
      const caption = ends?.to
        ? [measuredText(ends.from, ends.to, t, language), ...(arrival ? [arrivalText(arrival, t, language)] : [])] : [];
      this.line.set(ends?.from ?? null, ends?.to ?? null, caption.join("\n"));
    });
    const giveWay = (section: unknown) => { if (section) this.clear(); };
    sectionAiming.subscribe(giveWay);
    sectionPlacing.subscribe(giveWay);
    sectionLine.subscribe(giveWay);
  }

  /** Whether the next tap on the map is an end of the line. */
  get placing(): boolean {
    return get(measuring) !== null;
  }

  start(): void {
    closeSection();
    forgetStorm();
    measureLine.set(null);
    measuring.set("from");
  }

  clear(): void {
    measuring.set(null);
    forgetStorm();
    measureLine.set(null);
  }

  /** A tap on the map while placing: the next end. */
  tapAt(at: [number, number]): void {
    const ends = get(measureLine);
    haptic("tick");
    if (get(measuring) === "from" || !ends) {
      measureLine.set({ from: at, to: null });
      measuring.set("to");
      void lookForStorm();
      return;
    }
    measuring.set(null);
    measureLine.set({ from: ends.from, to: at });
    void lookForStorm();
  }

  /** The mouse over the map while placing: the line to it, once there is a first end. */
  hoverAt(at: [number, number]): void {
    const ends = get(measureLine);
    if (ends && get(measuring) === "to") measureLine.set({ from: ends.from, to: at });
  }

  /** Whether a press at this pixel lands on an end, for the map's tap to leave alone. */
  handleAt(map: OlMap, pixel: [number, number]): boolean {
    return this.endAt(map, pixel) !== null;
  }

  /** Let the ends be dragged on this map. */
  attach(map: OlMap): () => void {
    return dragEnds(map, {
      endAt: (pixel) => this.endAt(map, pixel),
      take: () => haptic("tick"),
      move: (end, to) => {
        letGo(end);
        measureLine.update((ends) => ends && { ...ends, [end]: to });
      },
      drop: () => void lookForStorm(),
    });
  }

  private endAt(map: OlMap, pixel: [number, number]) {
    return get(measuring) === null && get(measureLine) !== null ? this.line.handleAt(map, pixel) : null;
  }
}
