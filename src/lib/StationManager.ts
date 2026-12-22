import { derived, get } from "svelte/store";
import { fetchStationObservations, NothingPublished, quietly } from "../api";
import type { ObservedFeature, Progress } from "../api";
import {
  archiveWindow, capLatestObservation, capTimeIndicator, live, radarColorScheme, selectedStation, sharedActiveCap, stationChoice,
  stationLayerVisible, stationSteps, stationView, zoomlevel,
} from "../stores";
import type { StationLayer } from "../layers/stations";
import {
  parametersFor, STATIONS_MAX_AGE_MINUTES, STATIONS_REFRESH_MS, STATIONS_SCRUB_DEBOUNCE_MS, stationsAt, stationsShown, stationsStale,
} from "./stations";
import type { StationChoice } from "./stations";
import { StationAnswers, measuredTime, timesToLoad } from "./stationAnswers";
import { stationOutage } from "./stationOutageFeed";
import type { StationFeature } from "./stationOutage";
import { whenVisible } from "./wakeup";
import { windowStep } from "./archive";

/**
 * The weather stations over the radar map, end to end: what to ask for, when,
 * and what the tray and the sheet read of it.
 *
 * Everything it decides is in `stations.ts`, pure; this is the plumbing
 * between the toggle (`stationLayerVisible`), the tray's choice
 * (`stationChoice`), the timeline and the layer. It asks only while the
 * stations are shown (`stationsShown`): when they come on, every five minutes
 * while the page is visible, on a wake, and when the choice or the
 * timeline's frame changes. An empty answer, or a backend without stations,
 * is an empty overlay and nothing more.
 *
 * With the newest it also marks the stations that are down
 * (lib/stationOutage.ts), so one can be tapped and say so; not in the past,
 * whose silent stations are not known.
 *
 * Once the reader moves through the timeline (`stationSteps`), the chosen
 * parameter is loaded for every past step ahead of the needle and kept
 * (lib/stationAnswers.ts), so the stations move with the radar.
 */

/** How many times are loaded ahead at once: few enough that the one on screen is not kept waiting. */
const PRELOAD_PARALLEL = 3;

export default class StationManager {
  private choice: StationChoice = get(stationChoice);

  /** The time to ask about; null for the newest. */
  private at: Date | null = null;

  /** The choice the stations on the map were asked for, null before any were. */
  private drawnChoice: StationChoice | null = null;

  private shown = false;

  /** The answer the stations on the map were drawn from; null before any. */
  private answer: ObservedFeature[] | null = null;

  /** Whether a question is out whose answer will replace `answer`. */
  private asking = false;

  /** `find`s waiting for that answer. */
  private waiting: (() => void)[] = [];

  /** The choice's answers, by time. */
  private readonly answers = new StationAnswers<ObservedFeature[]>();

  /** The questions out, by choice and time: one the map and the preload both want is asked once. */
  private readonly loading = new Map<string, Promise<ObservedFeature[]>>();

  /** Bumped by every preload, which ends the one before. */
  private preloads = 0;

  /** Bumped by every fetch, so an answer that lands after a newer question is dropped. */
  private generation = 0;

  private refreshTimer: ReturnType<typeof setInterval> | undefined;

  private scrubTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly unsubscribers: (() => void)[] = [];

  constructor(private readonly layer: StationLayer, private readonly bar: Progress) {
    this.unsubscribers.push(radarColorScheme.subscribe((palette) => layer.setPalette(palette)));
    this.unsubscribers.push(derived([stationLayerVisible, sharedActiveCap], ([on, cap]) => stationsShown(on, cap))
      .subscribe((shown) => this.showChanged(shown)));
    this.unsubscribers.push(stationChoice.subscribe((choice) => {
      if (choice === this.choice) return;
      this.choice = choice;
      this.answers.clear();
      // The sheet's values are the last choice's.
      selectedStation.set(null);
      if (!this.shown) return;
      void this.fetch();
      void this.preload();
    }));
    // The timeline's frame: at once where its stations are held, else once
    // it comes to rest: a scrub passes through
    // dozens, and only the one it stops on is worth asking about. Following
    // live is the newest whatever the two say: a new grid moves the newest
    // observation a moment before the player moves onto it, and in between
    // the frame on screen reads as the past. In a past window, the window's
    // step: its end until the player is on one of its frames.
    this.unsubscribers.push(derived(
      [capTimeIndicator, capLatestObservation, live, archiveWindow],
      ([shown, newest, following, past]) => (past ? stationsAt(windowStep(past, shown), newest, true) : following ? null : stationsAt(shown, newest)),
    )
      .subscribe((at) => {
        const time = at && measuredTime(at);
        clearTimeout(this.scrubTimer);
        const move = () => {
          if (time?.getTime() === this.at?.getTime()) return;
          this.at = time;
          if (this.shown) this.showAt();
        };
        if (this.answers.get(time)) move();
        else this.scrubTimer = setTimeout(move, STATIONS_SCRUB_DEBOUNCE_MS);
      }));
    this.unsubscribers.push(stationSteps.subscribe(() => void this.preload()));
    // Greyed on a forecast frame at once, not once the scrub rests: the
    // first forecast frame scrubbed past is already not what they measured.
    this.unsubscribers.push(derived(
      [capTimeIndicator, capLatestObservation, live, archiveWindow],
      ([shown, newest, following, past]) => !past && !following && stationsStale(shown, newest),
    )
      .subscribe((stale) => layer.setStale(stale)));
    // Thinned for the zoom the map came to rest at.
    this.unsubscribers.push(zoomlevel.subscribe((zoom) => layer.thin(zoom)));
  }

  /**
   * A station, by its id, as the map has it: from the answer on its way if
   * one is, so it is for the parameter on show, else from the one drawn.
   * Before the first answer (on load the stations are only asked for once
   * the radar map is up), from that one, waiting `patienceMs` at most. Null
   * for one that is not in it. What a link to a station's sheet opens: one
   * that is down as well, which is in no answer.
   */
  async find(id: string, patienceMs = 15_000): Promise<ObservedFeature | StationFeature | null> {
    const reporting = await this.findReporting(id, patienceMs);
    if (reporting || this.at) return reporting;
    return (await stationOutage())?.silent.find((station) => station.properties.station === id) ?? null;
  }

  private findReporting(id: string, patienceMs: number): Promise<ObservedFeature | null> {
    return new Promise((resolve) => {
      const look = () => resolve(this.answer?.find((station) => station.properties.station === id) ?? null);
      if (!this.asking && this.answer !== null) {
        look();
        return;
      }
      const wait = () => {
        clearTimeout(timer);
        look();
      };
      const timer = setTimeout(() => {
        this.waiting = this.waiting.filter((other) => other !== wait);
        resolve(null);
      }, patienceMs);
      this.waiting.push(wait);
    });
  }

  /** Coming back to the page: the newest stations, if they are shown, and the rest of what was being loaded ahead. */
  resync() {
    if (!this.shown) return;
    void this.fetch();
    void this.preload();
  }

  private showChanged(shown: boolean) {
    if (shown === this.shown) return;
    this.shown = shown;
    this.layer.layer.setVisible(shown);
    clearInterval(this.refreshTimer);
    this.refreshTimer = undefined;
    if (!shown) {
      selectedStation.set(null);
      this.preloads += 1;
      this.answers.clear();
      return;
    }
    this.refreshTimer = setInterval(() => whenVisible("stations", () => { if (this.shown) void this.fetch(); }), STATIONS_REFRESH_MS);
    void this.fetch();
  }

  /** The stations of the time now on screen: those held at once, and asked for where there are none or they may have moved on. */
  private showAt() {
    void this.markSilent();
    const held = this.answers.get(this.at);
    if (held) {
      // Whatever is still out is for a time left behind.
      this.generation += 1;
      this.asking = false;
      this.draw(held, this.choice);
    }
    if (!this.answers.fresh(this.at, Date.now())) void this.fetch();
  }

  /** One choice's stations at one time, asked for and kept while it is the choice. */
  private load(choice: StationChoice, at: Date | null, bar: Progress): Promise<ObservedFeature[]> {
    const key = `${choice}|${at?.getTime() ?? ""}`;
    const running = this.loading.get(key);
    if (running) return running;
    const askedMs = Date.now();
    const load = fetchStationObservations(parametersFor(choice), at, STATIONS_MAX_AGE_MINUTES, bar)
      .then(({ features }) => features, (error: unknown) => {
        // No stations served here (a backend without them yet) is an empty overlay.
        if (error instanceof NothingPublished) return [];
        throw error;
      })
      .then((features) => {
        if (choice === this.choice && this.shown) this.answers.put(at, features, askedMs);
        return features;
      })
      .finally(() => this.loading.delete(key));
    this.loading.set(key, load);
    return load;
  }

  /** Load the choice for every step in `stationSteps`, nearest the needle first; those held are not asked for again. */
  private async preload() {
    this.preloads += 1;
    const run = this.preloads;
    const { choice } = this;
    if (!this.shown) return;
    const times = timesToLoad(get(stationSteps), get(capTimeIndicator));
    const next = async (): Promise<void> => {
      // A hidden page fetches nothing more; the next plan takes it up again.
      while (run === this.preloads && document.visibilityState !== "hidden") {
        const at = times.shift();
        if (!at) return;
        // One that fails is asked for again by the next plan, or when the needle gets there.
        if (!this.answers.fresh(at, Date.now())) await this.load(choice, at, quietly).catch(() => undefined);
      }
    };
    await Promise.all(Array.from({ length: PRELOAD_PARALLEL }, next));
  }

  /** Mark the stations that are down, beside the newest alone. */
  private async markSilent() {
    if (this.at) {
      this.layer.showSilent([]);
      return;
    }
    const outage = await stationOutage();
    // One that cannot be told keeps what is marked.
    if (outage && this.shown && !this.at) this.layer.showSilent(outage.silent);
  }

  private async fetch() {
    const generation = ++this.generation;
    const { choice, at } = this;
    this.asking = true;
    let stations: ObservedFeature[] | null;
    try {
      stations = await this.load(choice, at, this.bar);
    } catch {
      // A failure keeps what is drawn, unless it was drawn for another choice
      // and would now read as this one.
      stations = this.drawnChoice !== choice ? [] : null;
    }
    if (generation !== this.generation) return;
    this.asking = false;
    if (stations === null) this.waiting.splice(0).forEach((look) => look());
    else this.draw(stations, choice);
    // After the stations themselves, which the reader is waiting for.
    void this.markSilent();
  }

  private draw(stations: ObservedFeature[], choice: StationChoice) {
    // Steps between two measurements share one answer.
    const same = stations === this.answer && choice === this.drawnChoice;
    this.answer = stations;
    const waiting = this.waiting.splice(0);
    if (same) {
      waiting.forEach((look) => look());
      return;
    }
    this.layer.show(stations, choice);
    this.drawnChoice = choice;
    const newest = stations.reduce<number>((latest, station) => Math.max(latest, Date.parse(station.properties.observed_at)), 0);
    stationView.set({ count: stations.length, observedAt: newest > 0 ? new Date(newest) : null });
    waiting.forEach((look) => look());
  }

  destroy() {
    clearInterval(this.refreshTimer);
    clearTimeout(this.scrubTimer);
    this.unsubscribers.forEach((unsubscribe) => unsubscribe());
  }
}
