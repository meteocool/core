import { derived, get } from "svelte/store";
import {
  archiveWindow, capDescription, capLastUpdated, capTimeIndicator, cloudMapProduct, showForecastPlaybutton,
} from "../stores";
import type { Map } from "ol";
import type BaseLayer from "ol/layer/Base";
import type NanobarWrapper from "../lib/NanobarWrapper";
import type { CapabilityOptions } from "./options";
import Capability from "./Capability";
import { NothingPublished, fetchCloudCover } from "../api";
import type { CloudCover } from "../api";
import { cloudMapLayer } from "../layers/clouds";
import type { CloudMapProduct } from "../lib/cloudMap";

/** How often the newest picture is asked for while this map is on screen: a satellite's comes every five or ten minutes. */
const REFRESH_MS = 120_000;

/**
 * The clouds as a satellite sees them, on a flat map: the kind of cloud each
 * place has or how high its top is (lib/cloudMap.ts), whichever the reader
 * picked, for every area there is a picture of.
 */
export default class CloudsCapability extends Capability {
  /** The layers drawn, one an area, and what tells them apart from the next answer's. */
  private layers: BaseLayer[] = [];

  private drawn = "";

  private nb?: NanobarWrapper;

  /** In a past window (lib/archive.ts), the step whose clouds are drawn; null live, for the newest. */
  private at: number | null = null;

  /** Numbers each request, so an answer for a step or a picture left behind is dropped. */
  private asked = 0;

  private atTimer: number | undefined;

  private refreshTimer: number | undefined;

  private readonly unsubscribe: Array<() => void> = [];

  constructor(map: Map, additionalLayers: BaseLayer[], args: CapabilityOptions) {
    super(map, "clouds", () => {
      capDescription.set("clouds");
      showForecastPlaybutton.set(false);
      void this.fetchClouds();
    }, additionalLayers);

    this.nb = args.nanobar;

    /* A step of a past window, once it rests; live again, the newest. */
    this.unsubscribe.push(derived([archiveWindow, capTimeIndicator], ([past, shown]) => (past ? (shown || past.end) : null))
      .subscribe((at) => {
        if (at === this.at) return;
        const was = this.at;
        this.at = at;
        window.clearTimeout(this.atTimer);
        // Only while this map is the one on screen; switching to it fetches.
        if (!this.showing()) return;
        if (at === null && was === null) return;
        this.atTimer = window.setTimeout(() => void this.fetchClouds(), at === null ? 0 : 300);
      }));

    let product = get(cloudMapProduct);
    this.unsubscribe.push(cloudMapProduct.subscribe((picked) => {
      if (picked === product) return;
      product = picked;
      if (this.showing()) void this.fetchClouds();
    }));

    if (!args.screenshot) {
      this.refreshTimer = window.setInterval(() => {
        if (this.showing() && this.at === null && !document.hidden) void this.fetchClouds();
      }, REFRESH_MS);
    }
  }

  protected preview() {
    void this.fetchClouds(true);
  }

  /** Without this it only fetches when shown, so a failed first fetch would stay failed. */
  resync() {
    void this.fetchClouds();
  }

  destroy() {
    window.clearTimeout(this.atTimer);
    window.clearInterval(this.refreshTimer);
    this.unsubscribe.forEach((stop) => stop());
  }

  /** `quiet`: for a thumbnail, no loading bar. */
  async fetchClouds(quiet = false) {
    this.asked += 1;
    const asked = this.asked;
    const { at } = this;
    const product = get(cloudMapProduct);
    const data = await fetchCloudCover(quiet ? undefined : this.nb, at ?? undefined).catch((error) => {
      // None seen near a past step: the map shows none, not the last step's.
      if (at !== null && error instanceof NothingPublished) this.draw("", []);
      return null;
    });
    if (!data || asked !== this.asked) return;
    this.show(product, data, at === null);
  }

  /** Put an answer's pictures on the map, unless they are the ones on it. */
  private show(product: CloudMapProduct, data: CloudCover, live: boolean) {
    const pictures = data.frames.flatMap((frame) => {
      if (product === "height") return [{ picture: frame.top, credit: frame.credit, seen: frame.upstream_time }];
      // No kind of cloud for an area: nothing is drawn there, and the heights are a pick away.
      return frame.kind ? [{ picture: frame.kind.type, credit: frame.kind.credit, seen: frame.kind.upstream_time }] : [];
    });
    const key = `${product}:${pictures.map(({ picture }) => picture.tile_id).join(",")}`;
    if (key !== this.drawn) this.draw(key, pictures.map(({ picture, credit }) => cloudMapLayer(product, picture, credit)));
    const newest = Math.max(...pictures.map(({ seen }) => seen));
    if (live && this.showing() && Number.isFinite(newest)) capLastUpdated.set(new Date(newest * 1000));
  }

  private draw(key: string, layers: BaseLayer[]) {
    const map = super.getMap();
    layers.forEach((layer) => map.addLayer(layer));
    for (const old of this.layers) {
      map.removeLayer(old);
      // Removed is not released: its renderer, tiles and GPU target stayed.
      old.dispose();
    }
    this.layers = layers;
    this.drawn = key;
  }
}
