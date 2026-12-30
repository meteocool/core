import ValueTileSource from "./valueTiles";
import type { PreviewJob, TileJob } from "./valueTiles";
import LatestFrame from "./latestFrame";
import { radarDrawing } from "./radarDrawing";
import type { RadarDrawing } from "./radarDrawing";
import { compositeDim, unitedStatesServed } from "../stores";
import { createEmpty, extend, getIntersection, isEmpty } from "ol/extent";
import type { Map } from "ol";
import type { Extent } from "ol/extent";
import {
  aemetAttribution, anmAttribution, chmiAttribution, dhmzAttribution, dmiAttribution, dwdAttribution, fmiAttribution,
  geosphereAttribution, hungaroMetAttribution, icelandicMetAttribution, imgwAttribution, kaurAttribution,
  knmiAttribution, lhmtAttribution, maltaMetAttribution, metEireannAttribution, meteoFranceAttribution,
  meteoSwissAttribution, metNorwayAttribution, noaaAttribution, rmiVmmAttribution, shmuAttribution, smhiAttribution,
} from "./attributions";
import {
  atExclusiveCoverage,
  beExclusiveCoverage,
  atRadarExtent,
  beRadarExtent,
  chExclusiveCoverage,
  chRadarExtent,
  czExclusiveCoverage,
  czRadarExtent,
  dkExclusiveCoverage,
  dkRadarExtent,
  dwdRadarExtent,
  eeExclusiveCoverage,
  eeRadarExtent,
  esExclusiveCoverage,
  fiExclusiveCoverage,
  esRadarExtent,
  fiRadarExtent,
  frExclusiveCoverage,
  frRadarExtent,
  hrExclusiveCoverage,
  hrRadarExtent,
  huExclusiveCoverage,
  huRadarExtent,
  ieExclusiveCoverage,
  ieRadarExtent,
  isExclusiveCoverage,
  isRadarExtent,
  ltExclusiveCoverage,
  ltRadarExtent,
  mtExclusiveCoverage,
  mtRadarExtent,
  nlExclusiveCoverage,
  nlRadarExtent,
  noExclusiveCoverage,
  noRadarExtent,
  plExclusiveCoverage,
  plRadarExtent,
  roExclusiveCoverage,
  seExclusiveCoverage,
  roRadarExtent,
  seRadarExtent,
  skExclusiveCoverage,
  skRadarExtent,
  usExclusiveCoverage,
  usRadarExtent,
} from "./extents";
import { tileSourceUrl } from "./dwd";
import { NETWORK_CODES, groundOf, networkAnswered, networkGround } from "./ground";
import { groundPath } from "./tileMask";
import { RVP6_ENCODING, drawnTileId, encodingOf } from "../lib/rvp6";
import type { Ink } from "../lib/rvp6";
import { trackTileLoads } from "../lib/tileStatus";
import { NOWCAST_OPACITY } from "./ui";
import {
  fetchAustrianRadar, fetchBelgianRadar, fetchCappi, fetchCroatianRadar, fetchCzechRadar, fetchDanishRadar,
  fetchDutchRadar, fetchEchoTop18, fetchEchoTop45, fetchEchoTop50, fetchEstonianRadar, fetchEuropeColumnMaximum,
  fetchEuropeRadar, fetchFinnishRadar, fetchFrenchRadar, fetchHungarianRadar, fetchIcelandicRadar, fetchIrishRadar,
  fetchLithuanianRadar, fetchMalteseRadar, fetchNorwegianRadar, fetchPolishRadar, fetchRomanianRadar,
  fetchSlovakRadar, fetchSpanishRadar, fetchSwedishRadar, fetchSwissRadar, fetchUsColumnMaximum, fetchUsEchoTop18,
  fetchUsRadar, fetchUsVerticallyIntegratedLiquid, fetchVerticallyIntegratedLiquid,
} from "../api";
import type { Progress, RadarFrame } from "../api";
import { CAPPI_HEIGHTS_KM, cappiAt, type CappiProduct } from "../lib/observedProduct";
import type { NetworkCode } from "./networkHoles";

/** One network, as the map draws it: a EUMETNET member's, a product of all of theirs, or the United States'. */
export interface Network {
  /** What the backend files it under: the socket event's `network`, the `reflectivity_{code}` collection. */
  code: NetworkCode;
  fetch: (nanobar?: Progress) => Promise<RadarFrame | null | undefined>;
  attribution: string;
  /** The composite grid's rectangle: a cheap first cut, not the coverage claim. */
  extent: Extent;
  /** Where this network may draw; see `extents.ts` for who draws where, and `coverageOf` for where it does now. Null draws everywhere. */
  coverage: number[][][] | null;
  /** The bucket its frames' tiles are in: `meteoradar` unless said otherwise. */
  bucket?: string;
  /**
   * The deepest zoom its tiles are cut to: 8 unless said otherwise. Deeper,
   * the map overzooms these rather than asking for tiles that do not exist.
   */
  maxZoom?: number;
}

/**
 * Where a network draws now: a country's own ground as it stands
 * (ground.ts), or the ground a product of several is cut to.
 */
export function coverageOf({ code, coverage }: Network): number[][][] | null {
  const country = NETWORK_CODES.find((known) => known === code);
  return coverage && country ? groundOf(country) : coverage;
}

/** The zoom the networks' tiles are cut to unless one says otherwise (`Network.maxZoom`). */
export const NETWORK_MAX_ZOOM = 8;

export const SWITZERLAND: Network = {
  code: "ch",
  fetch: fetchSwissRadar,
  attribution: meteoSwissAttribution,
  extent: chRadarExtent,
  coverage: chExclusiveCoverage,
};

export const FRANCE: Network = {
  code: "fr",
  fetch: fetchFrenchRadar,
  attribution: meteoFranceAttribution,
  extent: frRadarExtent,
  coverage: frExclusiveCoverage,
};

export const CZECHIA: Network = {
  code: "cz",
  fetch: fetchCzechRadar,
  attribution: chmiAttribution,
  extent: czRadarExtent,
  coverage: czExclusiveCoverage,
};

export const POLAND: Network = {
  code: "pl",
  fetch: fetchPolishRadar,
  attribution: imgwAttribution,
  extent: plRadarExtent,
  coverage: plExclusiveCoverage,
};

export const BELGIUM: Network = {
  code: "be",
  fetch: fetchBelgianRadar,
  attribution: rmiVmmAttribution,
  extent: beRadarExtent,
  coverage: beExclusiveCoverage,
};

export const SLOVAKIA: Network = {
  code: "sk",
  fetch: fetchSlovakRadar,
  attribution: shmuAttribution,
  extent: skRadarExtent,
  coverage: skExclusiveCoverage,
};

export const LITHUANIA: Network = {
  code: "lt",
  fetch: fetchLithuanianRadar,
  attribution: lhmtAttribution,
  extent: ltRadarExtent,
  coverage: ltExclusiveCoverage,
};

export const ESTONIA: Network = {
  code: "ee",
  fetch: fetchEstonianRadar,
  attribution: kaurAttribution,
  extent: eeRadarExtent,
  coverage: eeExclusiveCoverage,
};

export const IRELAND: Network = {
  code: "ie",
  fetch: fetchIrishRadar,
  attribution: metEireannAttribution,
  extent: ieRadarExtent,
  coverage: ieExclusiveCoverage,
};

export const CROATIA: Network = {
  code: "hr",
  fetch: fetchCroatianRadar,
  attribution: dhmzAttribution,
  extent: hrRadarExtent,
  coverage: hrExclusiveCoverage,
};

export const DENMARK: Network = {
  code: "dk",
  fetch: fetchDanishRadar,
  attribution: dmiAttribution,
  extent: dkRadarExtent,
  coverage: dkExclusiveCoverage,
};

export const NETHERLANDS: Network = {
  code: "nl",
  fetch: fetchDutchRadar,
  attribution: knmiAttribution,
  extent: nlRadarExtent,
  coverage: nlExclusiveCoverage,
};

export const FINLAND: Network = {
  code: "fi",
  fetch: fetchFinnishRadar,
  attribution: fmiAttribution,
  extent: fiRadarExtent,
  coverage: fiExclusiveCoverage,
};

export const SWEDEN: Network = {
  code: "se",
  fetch: fetchSwedishRadar,
  attribution: smhiAttribution,
  extent: seRadarExtent,
  coverage: seExclusiveCoverage,
};

export const NORWAY: Network = {
  code: "no",
  fetch: fetchNorwegianRadar,
  attribution: metNorwayAttribution,
  extent: noRadarExtent,
  coverage: noExclusiveCoverage,
};

export const HUNGARY: Network = {
  code: "hu",
  fetch: fetchHungarianRadar,
  attribution: hungaroMetAttribution,
  extent: huRadarExtent,
  coverage: huExclusiveCoverage,
};

export const ICELAND: Network = {
  code: "is",
  fetch: fetchIcelandicRadar,
  attribution: icelandicMetAttribution,
  extent: isRadarExtent,
  coverage: isExclusiveCoverage,
};

export const MALTA: Network = {
  code: "mt",
  fetch: fetchMalteseRadar,
  attribution: maltaMetAttribution,
  extent: mtRadarExtent,
  coverage: mtExclusiveCoverage,
};

export const AUSTRIA: Network = {
  code: "at",
  fetch: fetchAustrianRadar,
  attribution: geosphereAttribution,
  extent: atRadarExtent,
  coverage: atExclusiveCoverage,
};

export const ROMANIA: Network = {
  code: "ro",
  fetch: fetchRomanianRadar,
  attribution: anmAttribution,
  extent: roRadarExtent,
  coverage: roExclusiveCoverage,
};

export const SPAIN: Network = {
  code: "es",
  fetch: fetchSpanishRadar,
  attribution: aemetAttribution,
  extent: esRadarExtent,
  coverage: esExclusiveCoverage,
};

/**
 * The United States: NOAA's MRMS mosaic of every NEXRAD radar and of
 * Canada's in the south, on its own 0.01° grid, a frame every four minutes. About a kilometre a cell, a pixel
 * at zoom 7, so its tiles stop there and zoom 8 overzooms them. Not one of
 * Europe's: no product of every network's (`EUROPE` and those after it)
 * holds it, so it draws beside them as beside the networks' own.
 */
export const UNITED_STATES: Network = {
  code: "us",
  fetch: fetchUsRadar,
  attribution: noaaAttribution,
  extent: usRadarExtent,
  coverage: usExclusiveCoverage,
  maxZoom: 7,
};

/** The European networks, in the coverage document's priority order (`spec/coverage.json`), after DWD. */
const EUROPEAN_NETWORKS: Network[] = [
  SWITZERLAND, FRANCE, CZECHIA, POLAND, BELGIUM, SLOVAKIA, LITHUANIA, ESTONIA, IRELAND, CROATIA, DENMARK, NETHERLANDS,
  FINLAND, SWEDEN, NORWAY, HUNGARY, ICELAND, MALTA, AUSTRIA, ROMANIA, SPAIN,
];

/** Every network with a composite of its own, in the coverage document's priority order: Europe's, then the United States. */
export const NETWORKS: Network[] = [...EUROPEAN_NETWORKS, UNITED_STATES];

/**
 * Every network's lowest tilts on one grid, DWD's included: the merged
 * composite the backend builds. Not one of
 * `NETWORKS`: it is not cut to a country and it stands in for all their
 * products at once, on the live step, when the reader asks for it.
 */
export const EUROPE: Network = {
  code: "eu",
  fetch: fetchEuropeRadar,
  attribution: [dwdAttribution, ...EUROPEAN_NETWORKS.map((network) => network.attribution)].join(" "),
  // The merged composite's grid is the union of every European network's.
  extent: [dwdRadarExtent, ...EUROPEAN_NETWORKS.map((network) => network.extent)].reduce(
    (whole, one) => extend(whole, one), createEmpty(),
  ),
  coverage: null,
};

/**
 * The column maximum of every network, on the merged composite's kind of
 * grid: every tilt of every radar rather than the lowest. Drawn
 * like `EUROPE`, whole and in place of the others, when the reader asks.
 */
export const EUROPE_COLUMN_MAXIMUM: Network = {
  ...EUROPE,
  code: "colmax",
  fetch: fetchEuropeColumnMaximum,
};

/**
 * What the column maximum's pass reads up each column of it: how high the
 * echo reaches 18, 45 and 50 dBZ, and its vertically integrated liquid. Each
 * on the column maximum's grid and drawn like it, whole and in place of the
 * others, when the reader asks; their tiles hold heights and kilograms rather
 * than RVP6, drawn by their encoding (`valueStyle`).
 */
export const EUROPE_ECHO_TOP_18: Network = { ...EUROPE_COLUMN_MAXIMUM, code: "echotop18", fetch: fetchEchoTop18 };

export const EUROPE_ECHO_TOP_45: Network = { ...EUROPE_COLUMN_MAXIMUM, code: "echotop45", fetch: fetchEchoTop45 };

export const EUROPE_ECHO_TOP_50: Network = { ...EUROPE_COLUMN_MAXIMUM, code: "echotop50", fetch: fetchEchoTop50 };

export const EUROPE_VIL: Network = { ...EUROPE_COLUMN_MAXIMUM, code: "vil", fetch: fetchVerticallyIntegratedLiquid };

/**
 * The reflectivity at each height above sea level, from the same pass: on
 * the column maximum's grid, drawn like it, and RVP6 like it.
 */
export const EUROPE_CAPPIS = Object.fromEntries(CAPPI_HEIGHTS_KM.map((km) => [
  cappiAt(km),
  { ...EUROPE_COLUMN_MAXIMUM, code: cappiAt(km), fetch: (nanobar?: Progress) => fetchCappi(km, nanobar) },
])) as Record<CappiProduct, Network>;

/**
 * The column maximum of every network, cut to the ground the networks draw
 * on: what surrounds DMAX, Germany's own column maximum, in place of the
 * networks' lowest scans. Each network's coverage is wound to nest (its
 * holes for another country's islands against it) and no two overlap, so
 * their rings traced as one path are their union. Its frames are handed to it (`show`), never fetched: they are the
 * whole column maximum's.
 */
export const AROUND_DMAX: Network = {
  ...EUROPE_COLUMN_MAXIMUM,
  extent: EUROPEAN_NETWORKS.map((network) => network.extent).reduce((whole, one) => extend(whole, one), createEmpty()),
  coverage: EUROPEAN_NETWORKS.flatMap((network) => network.coverage ?? []),
};

/**
 * The United States' own column maximum, and the 18 dBZ echo top and VIL
 * read up the same columns: drawn over its ground where Europe's are drawn
 * over Europe, cut to its coverage as its composite is. It has no 45 or 50
 * dBZ echo top.
 */
export const US_COLUMN_MAXIMUM: Network = { ...UNITED_STATES, code: "us_colmax", fetch: fetchUsColumnMaximum };

export const US_ECHO_TOP_18: Network = { ...UNITED_STATES, code: "us_echotop18", fetch: fetchUsEchoTop18 };

export const US_VIL: Network = { ...UNITED_STATES, code: "us_vil", fetch: fetchUsVerticallyIntegratedLiquid };

/** For a layer that is only ever handed its frames. */
const handedFrames = async (): Promise<null> => null;

/**
 * Each network's run of meteocool's own nowcast, drawn on the
 * forecast steps it has a lead for while the experimental setting is on:
 * cut to the same ground as the network's composite, so WN, holed for it on
 * those steps (`networkHoles.ts`), and the run never draw on one pixel. Its
 * tiles are in the nowcast bucket, as WN's are; its frames come with the
 * timeseries (lib/nowcast.ts) and are handed to it, never fetched.
 */
export const NOWCAST_NETWORKS: Network[] = NETWORKS.map((network) => ({
  ...network,
  fetch: handedFrames,
  bucket: "meteonowcast",
}));

/**
 * One network's composite, drawn on its own (layers/radarDrawing.ts).
 *
 * Two frames, from two places. The live frame is its own: fetched here and
 * replaced whenever a radar reports, on the network's own socket event, which
 * lands every minute or two, far more often than DWD's grid is refetched.
 * Every other past step shows the composite the grid carries for it
 * (`RadarFrames.networks`), which `RadarCapability` hands over as the
 * scrubber moves. The networks have no forecast, so on a forecast step this
 * is hidden and DWD is the radar: see `show`.
 */
export default class NetworkRadarLayer {
  readonly network: Network;

  private readonly map: Map;

  /** Where its frames' tiles come from, made with the first frame. */
  private source: ValueTileSource | null = null;

  /** How it is drawn, from the first frame on: a slot of the map's frame layer, or a tile layer. */
  private layer: RadarDrawing | null = null;

  /** The URL the layer's source is on, so an unchanged step costs nothing. */
  private url = "";

  private live = true;

  /** The newest composite, from `refresh`. */
  private readonly latest: LatestFrame;

  /** This network's composite for the step on screen, when that is not the live one. */
  private stepFrame: RadarFrame | null = null;

  /** Told after every new live frame; the 3D map drapes the same one. */
  private readonly onLiveFrame: (() => void) | undefined;

  /** The palette the reader chose: the layer's look, so a change reloads nothing. */
  private palette = "classic";

  /** Grey in this ink under an open radar's sweep (`setPalette`), else null. */
  private ink: Ink | null = null;

  /** The weakest reflectivity drawn, in dBZ (`setPalette`), or null for all of it. */
  private floor: number | null = null;

  /**
   * What the bytes of the frame on screen mean, which the look follows
   * (`valueStyle`): RVP6 for every network's composite, a height or a weight
   * for an echo top's or VIL's.
   */
  private encoding = RVP6_ENCODING;

  /** How strongly it is drawn: the radar map's own, unless a map lays it under something else. */
  private readonly opacity: number;

  /** Dimmed under an open radar's own sweep (`compositeDim`, site mode). */
  private dim = 1;

  /** Faded further by the map it is drawn on, as the radar map fades it under an open storm (`setFade`). */
  private fade = 1;

  private readonly unsubscribe: Array<() => void>;

  /** The ground the layer on the map is cut to. */
  private ground: number[][][] | null;

  /** `dims`: whether it is dimmed under an open radar's sweep; not on a map that sweep is not drawn on. */
  constructor(map: Map, network: Network, onLiveFrame?: () => void, opacity = NOWCAST_OPACITY, dims = true) {
    this.map = map;
    this.network = network;
    this.latest = new LatestFrame(network.fetch);
    this.onLiveFrame = onLiveFrame;
    this.opacity = opacity;
    this.ground = coverageOf(network);
    this.unsubscribe = [
      ...(dims ? [compositeDim.subscribe((value) => {
        this.dim = value;
        this.layer?.setOpacity(this.strength());
      })] : []),
      networkGround.subscribe(() => this.recut()),
    ];
  }

  /** Fade it by `factor` of its own strength, 1 for none. */
  setFade(factor: number) {
    this.fade = factor;
    this.layer?.setOpacity(this.strength());
  }

  private strength(): number {
    return this.opacity * this.dim * this.fade;
  }

  /** Fetch the newest composite and show it, creating the layer on first use. */
  async refresh(nanobar?: Progress) {
    const frame = await this.latest.refresh(nanobar);
    if (!frame) return; // nothing composited yet, or the request failed
    // The environment serves the United States: its ground is radar's now.
    if (this.network.code === UNITED_STATES.code) unitedStatesServed.set(true);
    networkAnswered(this.network.code);

    this.apply();
    this.onLiveFrame?.();
  }

  /**
   * The newest composite, if it is still worth drawing: what the live step
   * shows, and what the 3D map drapes. Judged against now rather than at
   * `refresh`, so a frame left to age on a map nobody touched is not handed
   * on as current.
   */
  current(): RadarFrame | null {
    return this.latest.current();
  }

  /** Whether the backend has answered for this product yet, with a frame or with none. */
  answered(): boolean {
    return this.latest.answered;
  }

  /**
   * What the map is showing: the live frame, or another step and this
   * network's composite for it (null when the grid has none, which is every
   * forecast step and any gap in the network's ingest).
   *
   * Without one the layer steps aside and DWD, whole on that step (see
   * `networkHoles.ts`), is the radar there. Drawing the nearest frame instead
   * would put now's weather beside an hour-ago label, or over DWD's forecast,
   * blending the two.
   */
  show(live: boolean, frame: RadarFrame | null) {
    this.live = live;
    this.stepFrame = frame;
    this.apply();
  }

  /**
   * Have the layer on `frame`, hidden, where it has none yet, so that a step
   * to come can be asked for its tiles (`tileJobs`) before the first is shown.
   */
  prepare(frame: RadarFrame) {
    if (this.layer) return;
    this.encoding = encodingOf(frame);
    this.url = this.urlOf(frame);
    this.createLayer(this.url, frame);
    this.layer!.setVisible(false);
  }

  /**
   * Draw this network in a palette from now on; in grey with an ink, under an
   * open radar's sweep. An echo top or VIL keeps its own colours whatever the
   * palette, but takes the ink like reflectivity (`valueStyle`). With a
   * floor, in dBZ, only the reflectivity from it up.
   */
  setPalette(palette: string, ink: Ink | null = null, floor: number | null = null) {
    this.palette = palette;
    this.ink = ink;
    this.floor = floor;
    this.layer?.setLook({ encoding: this.encoding, palette, ink, floor });
  }

  /**
   * The tiles to decode ahead of playback for `frame` where the map is
   * looking, at the view's `resolution`, as this layer's loader will be
   * handed them; at most `max`. None until the layer exists, which it does
   * from the first composite on, and none where the map is away from this
   * network's ground.
   */
  tileJobs(frame: RadarFrame, viewExtent: Extent, resolution: number, max: number): TileJob[] {
    const { source } = this;
    if (!source) return [];
    const extent = getIntersection(viewExtent, this.network.extent);
    if (isEmpty(extent)) return [];
    return source.tileJobs(this.urlOf(frame), frame.tiles, extent, resolution, max);
  }

  /** The pieces of `frame`'s coarse preview where the map is looking (`ValueTileSource.previewJobs`). */
  previewJobs(frame: RadarFrame, viewExtent: Extent, resolution: number): PreviewJob[] {
    const { source } = this;
    if (!source) return [];
    const extent = getIntersection(viewExtent, this.network.extent);
    if (isEmpty(extent)) return [];
    return source.previewJobs(this.urlOf(frame), frame.tiles, extent, resolution);
  }

  /** The frame `show` would put on screen now: the live one, the step's, or none. */
  shownFrame(): RadarFrame | null {
    return this.live ? this.latest.current() : this.stepFrame;
  }

  /** What a frame's tiles are fetched by: its template. */
  private urlOf(frame: RadarFrame): string {
    return tileSourceUrl(this.network.bucket ?? "meteoradar", drawnTileId(frame));
  }

  private apply() {
    const frame = this.shownFrame();
    if (!frame) {
      this.layer?.setVisible(false);
      return;
    }
    const url = this.urlOf(frame);
    const encoding = encodingOf(frame);
    if (!this.layer) {
      this.encoding = encoding;
      this.createLayer(url, frame);
    } else {
      if (encoding !== this.encoding) {
        this.encoding = encoding;
        this.layer.setLook({ encoding, palette: this.palette, ink: this.ink, floor: this.floor });
      }
      if (url !== this.url) this.source?.setUrl(url, frame.tiles);
    }
    this.url = url;
    this.layer!.setVisible(true);
  }

  /**
   * The layer, drawn only over the ground `extents.ts` gives this network.
   *
   * Every network colours dBZ on its own scale and every palette is part
   * transparent, so wherever two are drawn over each other the result is a
   * blend that reads as a third intensity neither measured. So each tile is
   * cut to `coverage` as it loads (`valueTiles.ts`), which keeps exactly one
   * network's colours on any pixel; the holes cut into DWD's tiles
   * (`networkHoles.ts`) are the other half. The radar is not clipped at
   * render time, and nothing outside the coverage is even fetched.
   */
  private createLayer(url: string, frame: RadarFrame) {
    this.source = trackTileLoads(new ValueTileSource({
      url,
      index: frame.tiles,
      keep: this.ground ? groundPath(this.ground) : null,
      attributions: [this.network.attribution],
      minZoom: 3,
      maxZoom: this.network.maxZoom ?? NETWORK_MAX_ZOOM,
      tileSize: 512,
      transition: 0,
      interpolate: false,
    }));
    this.layer = radarDrawing(this.map, this.source, {
      encoding: this.encoding,
      palette: this.palette,
      ink: this.ink,
      floor: this.floor,
      // Just under DWD's 80. The cut means they never cover the same pixel,
      // so this only settles which draws first. Europe's draws above DWD's
      // instead, which is hidden while it shows.
      order: this.network.coverage ? 79 : 81,
      opacity: this.strength(),
      // The rectangle is a cheap first pass; `coverage` is the real edge.
      extent: this.network.extent,
    });
  }

  /** Its ground has changed: the layer again, cut to the new one. */
  private recut() {
    const ground = coverageOf(this.network);
    if (ground === this.ground) return;
    this.ground = ground;
    if (!this.layer) return;
    this.layer.destroy();
    this.layer = null;
    this.source = null;
    this.apply();
  }

  destroy() {
    this.unsubscribe.forEach((stop) => stop());
    this.layer?.destroy();
    this.layer = null;
    this.source = null;
  }
}
