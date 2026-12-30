import { get } from "svelte/store";
import { fromLonLat } from "ol/proj";
import { boundingExtent } from "ol/extent";
import type { Map as OlMap } from "ol";
import {
  NO_SECTION, archiveWindow, capLatestObservation, capTimeIndicator, playbackRunning, sectionAiming, sectionLead, sectionLine,
  sectionPlacing, sectionSync, sectionTooFar, sectionView, smallScreen,
} from "../stores";
import { dataUrl } from "../urls";
import { networkAt } from "../layers/networkAt";
import { windowStep } from "./archive";
import { dragEnds } from "./handleDrag";
import {
  decodeSection, lineThrough, openingStep, reachRing, reachTowards, sectionFits, sectionQuery, sectionSteps, withinReach,
} from "./section";
import type { Section } from "./section";
import SectionReel, { StepBusy, StepGone } from "./sectionReel";
import { headingOf, positionOf } from "./stormSelection";
import type { StormSelection } from "./stormSelection";
import { railBox } from "./toolRail";
import { timedFetch } from "./timedFetch";
import { haptic } from "./haptics";
import { HANDLE_HIT_PX, type SectionLine } from "../layers/sectionLine";

/**
 * The cross-section, end to end: the line on the map, the handles that move
 * it, and the sections fetched for it, which the panel plays.
 *
 * What it decides is in `section.ts`, pure; this is the plumbing between the
 * point menu (which places the first end), the tool rail (which leaves both
 * ends to taps, or draws the line through the selected storm), the map's
 * tap, the handles and the panel. Its state is the stores: `sectionLine`
 * the line, `sectionAiming` that the next tap is the first end,
 * `sectionPlacing` a first end waiting for its second, and `sectionView`
 * what the panel shows.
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
 * ## Its own time
 *
 * A line opens at the step the map is on, and from there the panel keeps its
 * own time (`sectionReel.ts`): its play button and scrubber move the section
 * and not the map, and the map's player leaves the section where it is. Its
 * steps are observed ones only. In a past window they are the window's, as
 * far as the radars' sweeps are kept (`SECTION_PAST_S`).
 *
 * Beside the map rather than over it, the reader can tie the two together
 * (`sectionSync`). Whichever is moved or played, the other goes along. Played
 * from the panel the section leads: the map shows each step as the section
 * does, so it stays in the past. Played from the map it runs as ever, and
 * the section stays on its newest step while the map is in the forecast.
 */

/** The answer for a moment whose sweeps are no longer kept. */
const GONE = 410;
/** The answers that say "not just now": too many at once, or nobody there for the moment. */
const BUSY = [429, 502, 503, 504];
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

/** The manager the page made, for the point menu and the tool rail to start a line through. */
let current: SectionManager | null = null;

/** Make `manager` the one the point menu and the tool rail start lines through. */
export function sectionsThrough(manager: SectionManager): void {
  current = manager;
}

/** The point menu's choice: start a cross-section at this point. */
export function startSectionAt(lat: number, lon: number): void {
  current?.startAt(lon, lat);
}

/** The tool rail's choice: a cross-section through this storm, or with none along a line the reader taps out. */
export function startSection(storm: StormSelection | null): void {
  const centre = storm && positionOf(storm);
  if (centre) current?.through(centre, headingOf(storm));
  else current?.aim();
}

/** The tool rail's cross-section pressed again: the line, or the start of one, put away. */
export function closeSection(): void {
  current?.close();
}

export default class SectionManager {
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The flat map the handles were attached to, for `keepInSight`. */
  private map: OlMap | null = null;
  private readonly reel = new SectionReel<Section>(
    (step, signal) => this.load(step, signal),
    (state) => {
      sectionView.set({ ...state, unfit: false });
      this.lead(state);
    },
  );
  /** Whether the panel is playing and the map goes along with it. */
  private leading = false;
  /** The ring around the first end while placing, or around the other end while a handle is pulled past it. */
  private ring: [number, number][] | null = null;

  constructor(private readonly line: SectionLine) {
    sectionLine.subscribe((ends) => {
      this.line.set(ends?.from ?? get(sectionPlacing), ends?.to ?? null);
      if (ends) {
        this.reel.pause();
        this.schedule();
      }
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
    capLatestObservation.subscribe((newest) => {
      if (!get(sectionLine) || get(archiveWindow)) return;
      if (this.reel.at) this.reel.extend(sectionSteps(null, newest, Date.now()));
      else this.schedule();
    });
    capTimeIndicator.subscribe(() => this.followMap());
    playbackRunning.subscribe(() => this.followMap());
    let tied = this.tied;
    const tie = () => {
      if (this.tied === tied) return;
      tied = this.tied;
      if (tied) this.join();
      else this.part();
    };
    sectionSync.subscribe(tie);
    smallScreen.subscribe(tie);
    // Into a past window or out of it: other steps, from where the map opens.
    archiveWindow.subscribe(() => {
      if (!get(sectionLine)) return;
      this.reel.clear();
      this.schedule();
    });
  }

  /** Whether the next tap on the map ends a line. */
  get placing(): boolean {
    return get(sectionPlacing) !== null;
  }

  /** Whether the next tap on the map starts a line. */
  get aiming(): boolean {
    return get(sectionAiming);
  }

  /** The next tap starts a line, wherever it is. */
  aim(): void {
    this.close();
    sectionAiming.set(true);
  }

  /** A line through a storm, along the way it is going. */
  through(centre: [number, number], headingDeg: number | null): void {
    this.close();
    sectionLine.set(lineThrough(centre, headingDeg));
  }

  /** A tap on the map while aiming: the first end, except over the United States, whose radars no section reads. */
  aimedAt(lon: number, lat: number): void {
    if (networkAt(lat, lon) === "us") {
      haptic("bump");
      return;
    }
    haptic("tick");
    this.startAt(lon, lat);
  }

  /** The point menu's choice: the line starts here, and the next tap ends it. */
  startAt(lon: number, lat: number): void {
    this.reel.clear();
    sectionAiming.set(false);
    sectionLine.set(null);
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
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    sectionAiming.set(false);
    sectionPlacing.set(null);
    sectionLine.set(null);
    this.line.set(null, null);
    this.reel.clear();
  }

  /** Ask again for what is on screen: the panel's retry. */
  retry(): void {
    this.reel.retry();
  }

  /** The panel's play button: while the map plays and the section goes along, it stops the map. */
  playPause(): void {
    if (this.tied && !this.leading && get(playbackRunning)) {
      sectionLead.set({ step: null, playing: false });
      return;
    }
    if (get(sectionView).playing) this.reel.pause();
    else {
      this.leading = this.tied;
      this.reel.play();
    }
  }

  /** The panel's scrubber. */
  seek(step: number): void {
    this.leading = false;
    this.reel.seek(step);
    if (this.tied) sectionLead.set({ step, playing: false });
  }

  /** Whether the map's player and the panel's go together: asked for, and the panel beside the map rather than over it. */
  private get tied(): boolean {
    return get(sectionSync) && !get(smallScreen);
  }

  /** Tied together: the section goes along with a map that plays, else the map comes to the section. */
  private join(): void {
    if (!this.reel.at) return;
    const { playing, step } = get(sectionView);
    if (playing) {
      this.leading = true;
      sectionLead.set({ step, playing: true });
    } else if (get(playbackRunning)) this.followMap();
    else sectionLead.set({ step, playing: false });
  }

  /** Each on its own again, both standing still if the two were playing as one. */
  private part(): void {
    if (this.leading) this.reel.pause();
    else if (get(playbackRunning)) this.reel.follow(this.reel.at, false);
  }

  /** The reel moved: the map with it, while the panel is what plays. */
  private lead(state: { step: number; playing: boolean }): void {
    if (!this.leading) return;
    this.leading = state.playing;
    sectionLead.set({ step: state.step || null, playing: state.playing });
  }

  /** The map's player moved, started or stopped. */
  private followMap(): void {
    if (!this.tied || !this.reel.at) return;
    const running = get(playbackRunning);
    if (this.leading) {
      // Its own steps coming back; stopped over there, it stops here.
      if (running) return;
      this.leading = false;
    }
    this.reel.follow(get(capTimeIndicator), running);
  }

  /**
   * Let the handles be dragged on this map. A press on one takes hold of it
   * instead of panning the map, and the section is asked for once it rests.
   * The line grows no longer than a section goes: a handle pulled further
   * stays on the ring around the other end, shown while it is.
   */
  attach(map: OlMap): () => void {
    this.map = map;
    const detach = dragEnds(map, {
      endAt: (pixel) => (get(sectionLine) ? this.line.handleAt(map, pixel) : null),
      take: () => haptic("tick"),
      move: (end, to) => {
        const ends = get(sectionLine);
        if (!ends) return;
        const other = end === "from" ? ends.to : ends.from;
        const held = !withinReach(other, to);
        if (held && !this.ring) {
          this.ring = reachRing(other);
          haptic("detent");
        } else if (!held) this.ring = null;
        this.line.setReach(this.ring, held);
        sectionLine.set({ ...ends, [end]: reachTowards(other, to) });
      },
      drop: () => {
        this.ring = null;
        this.line.setReach(null, false);
      },
    });
    return () => {
      if (this.map === map) this.map = null;
      detach();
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
    // Beside the tool rail, too, where there is one.
    const left = margin + Math.max(0, (railBox()?.right ?? box.left) - box.left);
    const padding = below
      ? [TOP_CLEAR_PX, SIDE_CLEAR_PX, Math.max(margin, box.bottom - covering.top + margin), left]
      : [TOP_CLEAR_PX, Math.max(SIDE_CLEAR_PX, box.right - covering.left + margin), margin, left];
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
      this.show();
    }, SETTLE_MS);
  }

  /** The line as it now lies, at the step the panel was on, or the map's for a new one. */
  private show(): void {
    const ends = get(sectionLine);
    if (!ends) return;
    if (!sectionFits(ends.from, ends.to)) {
      this.reel.clear();
      sectionView.set({ ...NO_SECTION, unfit: true });
      return;
    }
    const past = get(archiveWindow);
    const steps = sectionSteps(past, get(capLatestObservation), Date.now());
    if (past && !steps.length) {
      this.reel.clear();
      sectionView.set({ ...NO_SECTION, trouble: "gone" });
      return;
    }
    this.reel.show(steps, openingStep(steps, this.reel.at || this.mapStep()));
  }

  /** The step on the map, or the one a past window opens at while the player is still on its way there. */
  private mapStep(): number {
    const past = get(archiveWindow);
    return past ? windowStep(past, get(capTimeIndicator)) : get(capTimeIndicator);
  }

  private async load(step: number, signal: AbortSignal): Promise<Section> {
    const ends = get(sectionLine);
    if (!ends) throw new Error("no line");
    const response = await timedFetch(
      `${dataUrl}/sections?${sectionQuery(ends.from, ends.to, new Date(step * 1000))}`, { signal },
    );
    if (response.status === GONE) throw new StepGone();
    if (BUSY.includes(response.status)) throw new StepBusy(`${response.status}`);
    if (!response.ok) throw new Error(`${response.status}`);
    return decodeSection(await response.arrayBuffer());
  }

  private async warm(point: [number, number]): Promise<void> {
    const steps = sectionSteps(get(archiveWindow), get(capLatestObservation), Date.now());
    if (!steps.length) return;
    const east = WARM_KM / (111.32 * Math.cos((point[1] * Math.PI) / 180));
    const query = sectionQuery(point, [point[0] + east, point[1]], new Date(openingStep(steps, this.mapStep()) * 1000));
    try {
      // Read to the end, or the browser drops the answer half-way and logs it.
      await (await timedFetch(`${dataUrl}/sections?${query}`)).arrayBuffer();
    } catch {
      // Only a warming; the real request says what went wrong.
    }
  }
}
