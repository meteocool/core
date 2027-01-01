import { get } from "svelte/store";
import { toLonLat } from "ol/proj";
import {
  archiveWindow, capDescription, rainAsked, rainTotals, rainWindow, showForecastPlaybutton,
} from "../stores";
import type { Map, MapBrowserEvent } from "ol";
import type BaseLayer from "ol/layer/Base";
import type NanobarWrapper from "../lib/NanobarWrapper";
import type { CapabilityOptions } from "./options";
import Capability from "./Capability";
import { NothingPublished, fetchRainTotalAt, fetchRainTotals } from "../api";
import type { HeavyRainArea, RainTotals } from "../api";
import { makeRainAreas, rainTotalLayer } from "../layers/rainTotals";
import { areasOf, windowOf } from "../lib/rainTotals";

/** How often the newest totals are asked for while this map is on screen: a new one comes every ten minutes. */
const REFRESH_MS = 120_000;
/** A tapped place is asked about to a hundred metres: the totals are a kilometre to a square. */
const PLACE_DECIMALS = 3;

/**
 * How much rain fell, on a flat map: the total of the last hour, six hours or
 * day, whichever the reader picked, and the heavy-rain areas found in it. A
 * tap asks what fell at a place, and about the area it is in.
 */
export default class RainTotalsCapability extends Capability {
  private picture: BaseLayer | null = null;
  private drawn = "";
  private readonly areas = makeRainAreas<HeavyRainArea>();
  private nb?: NanobarWrapper;
  /** Numbers each request, so an answer left behind by a newer one is dropped. */
  private asked = 0;
  private askedPlace = 0;
  private refreshTimer: number | undefined;
  private readonly unsubscribe: Array<() => void> = [];

  constructor(map: Map, additionalLayers: BaseLayer[], args: CapabilityOptions) {
    super(map, "rainTotals", () => {
      capDescription.set("rainTotals");
      showForecastPlaybutton.set(false);
      void this.fetchTotals();
    }, additionalLayers);
    this.nb = args.nanobar;
    map.addLayer(this.areas.layer);

    let hours = get(rainWindow);
    this.unsubscribe.push(rainWindow.subscribe((picked) => {
      if (picked === hours) return;
      hours = picked;
      const totals = get(rainTotals);
      if (typeof totals !== "string") this.show(totals);
      // The place stays asked: its card names every window. Its area was the other window's.
      rainAsked.update((place) => (place ? { ...place, area: null } : place));
    }));
    /* A past window has no totals: they are of the hours up to now. */
    let past = get(archiveWindow) !== null;
    this.unsubscribe.push(archiveWindow.subscribe((window) => {
      if ((window !== null) === past) return;
      past = window !== null;
      if (this.showing()) void this.fetchTotals();
    }));
    this.unsubscribe.push(rainAsked.subscribe((place) => this.areas.mark(place)));

    const tapped = (event: MapBrowserEvent) => void this.ask(event);
    map.on("singleclick", tapped);
    this.unsubscribe.push(() => map.un("singleclick", tapped));

    if (!args.screenshot) {
      this.refreshTimer = window.setInterval(() => {
        if (this.showing() && !document.hidden) void this.fetchTotals();
      }, REFRESH_MS);
    }
  }

  protected preview() {
    void this.fetchTotals(true);
  }

  /** Without this it only fetches when shown, so a failed first fetch would stay failed. */
  resync() {
    void this.fetchTotals();
  }

  willLoseFocus() {
    rainAsked.set(null);
    super.willLoseFocus();
  }

  destroy() {
    window.clearInterval(this.refreshTimer);
    this.unsubscribe.forEach((stop) => stop());
  }

  /** `quiet`: for a thumbnail, no loading bar. */
  async fetchTotals(quiet = false) {
    this.asked += 1;
    const asked = this.asked;
    if (get(archiveWindow) !== null) {
      rainTotals.set("past");
      this.draw("", null, []);
      return;
    }
    const data = await fetchRainTotals(quiet ? undefined : this.nb).catch((error) => {
      // None up to now: the map shows none, and says so, not the last ones as though they were.
      if (error instanceof NothingPublished && asked === this.asked) {
        rainTotals.set("none");
        this.draw("", null, []);
      }
      return null;
    });
    if (!data || asked !== this.asked) return;
    rainTotals.set(data);
    this.show(data);
  }

  /** Put the picked window's total and its areas on the map, unless they are the ones on it. */
  private show(totals: RainTotals) {
    const hours = get(rainWindow);
    const frame = windowOf(totals.windows, hours)?.frame ?? null;
    const areas = areasOf(totals.areas, hours);
    const key = `${hours}:${totals.end}:${frame?.tile_id ?? ""}:${areas.length}`;
    if (key === this.drawn) return;
    this.draw(key, frame ? rainTotalLayer(frame, totals.credit) : null, areas);
  }

  private draw(key: string, picture: BaseLayer | null, areas: HeavyRainArea[]) {
    const map = super.getMap();
    if (picture) map.addLayer(picture);
    if (this.picture) {
      map.removeLayer(this.picture);
      // Removed is not released: its renderer, tiles and GPU target stayed.
      this.picture.dispose();
    }
    this.picture = picture;
    this.areas.show(areas);
    this.drawn = key;
  }

  /** A tap: what fell at the place, and the area drawn there if there is one. */
  private async ask(event: MapBrowserEvent) {
    // Not a tap on the layer switcher's thumbnail of this map, and not before there are totals to ask about.
    if (!this.showing() || typeof get(rainTotals) === "string") return;
    const round = (degrees: number) => Number(degrees.toFixed(PLACE_DECIMALS));
    const [lon, lat] = toLonLat(event.coordinate).map(round);
    const area = this.areas.at(event.pixel);
    this.askedPlace += 1;
    const asked = this.askedPlace;
    rainAsked.set({ lat, lon, area, at: "loading" });
    // No totals there is an answer; an answer that did not come is not.
    const at = await fetchRainTotalAt(lat, lon, this.nb)
      .catch((error) => (error instanceof NothingPublished ? "outside" as const : "failed" as const));
    if (asked !== this.askedPlace || get(rainAsked) === null) return;
    rainAsked.set({ lat, lon, area, at });
  }
}
