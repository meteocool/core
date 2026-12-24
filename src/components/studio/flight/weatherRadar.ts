/**
 * The weather radar of the navigation display (instruments.ts `drawNd`):
 * the radar's own picture of the rain, the one the map drapes on the
 * ground, in the four colours an airliner's radar paints echo in.
 *
 * The map's tiles (layers/maskedTiles.ts), asked for as the map of a flight
 * seen from outside asks for them (minimap.ts), are laid north up into one
 * picture round the aircraft now and then: when a tile has come, when the
 * radar's frame has changed, or when the aircraft has flown so far that the
 * picture's edge comes near the display's rim. Every frame, the display only
 * turns that one picture with the heading and moves it by the way flown
 * since, so a turn is smooth and costs a single drawing.
 */
import { loadMaskedTile } from "../../../layers/maskedTiles";
import type { Rgba } from "../../../colormaps";
import { rvp6ToDbz } from "../../../lib/cmap_utils";
import { RVP6_ENTRIES } from "../../../lib/rvp6";
import { flatOffset } from "../../../lib/studio/flight/marks";
import { TileStore, tileBox, tilesOver, tileUrl, tileZoom } from "./minimap";
import type { Chart, Tile } from "./minimap";

const NM = 1852;

/**
 * An airliner radar's steps, from the echo's dBZ at a point: green for
 * light rain, yellow for moderate, red for heavy, magenta for the
 * strongest. The same hues as a storm's peak is painted in (instruments.ts
 * `radarColour`), but each step stands where an aircraft's radar has it,
 * as this is the echo at a point and not a tile's strongest.
 */
export const WXR_STEPS: ReadonlyArray<readonly [dbz: number, colour: Rgba]> = [
  [20, [61, 220, 132, 255]],
  [30, [255, 214, 10, 255]],
  [40, [255, 69, 58, 255]],
  [50, [255, 79, 216, 255]],
];

let table: Rgba[] | null = null;

/** The radar's steps as a table of the tiles' values (lib/rvp6.ts): nothing below the first, and at 0. */
export function wxrTable(): Rgba[] {
  if (table) return table;
  table = [];
  for (let value = 0; value < RVP6_ENTRIES; value++) {
    const dbz = rvp6ToDbz(value);
    const step = value === 0 ? undefined : [...WXR_STEPS].reverse().find(([from]) => dbz >= from);
    table.push(step ? [...step[1]] : [0, 0, 0, 0]);
  }
  return table;
}

/** The picture as last laid: where its middle is, how many pixels it is across, and how many to a nautical mile. */
export interface RadarPicture {
  canvas: CanvasImageSource;
  lon: number;
  lat: number;
  size: number;
  perNm: number;
}

/** How much further than the display's rim the picture reaches, NM: the way flown before it must be laid again. */
const MARGIN_NM = 8;
/** It is laid again once the aircraft is this share of the margin from its middle. */
const MOVED_SHARE = 0.75;
/** How often the radar's frames are asked for, ms; and laid at most this often, and again this often while tiles are missing. */
const FRAMES_MS = 1000;
const LAY_MS = 250;
const MISSING_MS = 2000;
/** How many tiles are kept, at most, beyond those in use. */
const KEPT_TILES = 64;

/** What a picture was laid from: where, at what scale, from which frames and with what share of their tiles. */
interface Laid {
  lon: number;
  lat: number;
  perNm: number;
  reachNm: number;
  at: number;
  complete: boolean;
}

export interface WeatherRadarOptions<Picture> {
  /** Fetch a tile painted in the radar's steps: null for one with nothing in it. */
  load?: (url: string) => Promise<Picture | null>;
  free?: (picture: Picture) => void;
  canvas?: () => { width: number; height: number; getContext(kind: "2d"): CanvasRenderingContext2D | null };
}

export class WeatherRadar<Picture extends CanvasImageSource = ImageBitmap> {
  private readonly tiles: TileStore<Picture>;
  private readonly makeCanvas: NonNullable<WeatherRadarOptions<Picture>["canvas"]>;
  private canvas: ReturnType<NonNullable<WeatherRadarOptions<Picture>["canvas"]>> | null = null;
  private templates: string[] = [];
  private askedAt = -Infinity;
  private stale = true;
  private laid: Laid | null = null;
  /** The addresses last asked for, and what they were worked out from: the same tiles are under the aircraft for minutes. */
  private wanted: { from: string[]; key: string; urls: Array<{ url: string; tile: Tile }> } | null = null;
  /** The frames last laid whole: drawn until a newer frame's tiles, or another zoom's, have all come. */
  private whole: { templates: string[]; zoom: number } | null = null;

  constructor({
    load = (url) => loadMaskedTile(url, undefined, wxrTable()).then(({ data }) => data as Picture | null),
    free = (picture) => (picture as unknown as ImageBitmap).close(),
    canvas = () => document.createElement("canvas"),
  }: WeatherRadarOptions<Picture> = {}) {
    this.tiles = new TileStore<Picture>(load, free, () => { this.stale = true; }, KEPT_TILES);
    this.makeCanvas = canvas;
  }

  /**
   * The picture round the aircraft at `lon`, `lat`, for a display `rimNm`
   * to its rim at `perNm` pixels to a mile: laid again if it is due, null
   * where the map has no radar frame to lay it from. `frames` says which it
   * has (`Pilot.radarTiles`), asked once a second; `now` is in ms.
   */
  update(lon: number, lat: number, perNm: number, rimNm: number, frames: () => string[], now: number): RadarPicture | null {
    if (now - this.askedAt >= FRAMES_MS || now < this.askedAt) {
      this.askedAt = now;
      const next = frames();
      if (next.length !== this.templates.length || next.some((template, i) => template !== this.templates[i])) {
        this.templates = next;
        this.stale = true;
      }
    }
    if (!this.templates.length) return null;
    const { laid } = this;
    const moved = laid ? Math.hypot(...flatOffset(laid.lon, laid.lat, lon, lat)) / NM : Infinity;
    const reachNm = rimNm + MARGIN_NM;
    const due = !laid || laid.perNm !== perNm || laid.reachNm !== reachNm || moved > MARGIN_NM * MOVED_SHARE || now < laid.at
      || (now - laid.at >= LAY_MS && (this.stale || (!laid.complete && now - laid.at >= MISSING_MS)));
    if (due) this.lay(lon, lat, perNm, reachNm, now);
    return this.picture();
  }

  private picture(): RadarPicture | null {
    const { laid, canvas } = this;
    if (!laid || !canvas) return null;
    return { canvas: canvas as unknown as CanvasImageSource, lon: laid.lon, lat: laid.lat, size: canvas.width, perNm: laid.perNm };
  }

  /** Lay the tiles round the aircraft into the picture, north up, the aircraft in its middle. */
  private lay(lon: number, lat: number, perNm: number, reachNm: number, now: number): void {
    const radius = Math.ceil(reachNm * perNm);
    const chart: Chart = { lon, lat, heading: 0, headingUp: false, rangeNm: reachNm, radius };
    const { pictures, complete } = this.over(chart, now);
    this.canvas ??= this.makeCanvas();
    const { canvas } = this;
    const context = canvas.getContext("2d");
    if (!context) return;
    if (canvas.width !== radius * 2) canvas.width = radius * 2;
    if (canvas.height !== radius * 2) canvas.height = radius * 2;
    context.clearRect(0, 0, radius * 2, radius * 2);
    context.imageSmoothingEnabled = true;
    for (const { picture, tile } of pictures) {
      const box = tileBox(chart, tile);
      // A hair over its side: no seam between tiles.
      context.drawImage(picture, radius + box.x, radius + box.y, box.side + 0.5, box.side + 0.5);
    }
    this.laid = { lon, lat, perNm, reachNm, at: now, complete };
    this.stale = false;
  }

  /** The radar's tiles over the picture: the newest frame's once all of them are here, and until then the ones last laid. */
  private over(chart: Chart, now: number): { pictures: Array<{ picture: Picture; tile: Tile }>; complete: boolean } {
    const zoom = tileZoom(chart);
    const addresses = (from: string[], at: number) => {
      const over = tilesOver(chart, at);
      return from.flatMap((template) => over.map((tile) => ({ url: tileUrl(template, tile), tile })));
    };
    const gather = (urls: Array<{ url: string; tile: Tile }>, ask: boolean) => {
      let complete = true;
      const pictures: Array<{ picture: Picture; tile: Tile }> = [];
      for (const { url, tile } of urls) {
        const picture = ask ? this.tiles.get(url, now) : this.tiles.peek(url, now);
        if (picture === undefined) complete = false;
        else if (picture) pictures.push({ picture, tile });
      }
      return { pictures, complete };
    };
    const key = tilesOver(chart, zoom).join(" ");
    if (!this.wanted || this.wanted.from !== this.templates || this.wanted.key !== key) {
      this.wanted = { from: this.templates, key, urls: addresses(this.templates, zoom) };
    }
    const newest = gather(this.wanted.urls, true);
    if (newest.complete || !this.whole) {
      if (newest.complete) this.whole = { templates: this.templates, zoom };
      return newest;
    }
    return { pictures: gather(addresses(this.whole.templates, this.whole.zoom), false).pictures, complete: false };
  }

  dispose(): void {
    this.tiles.dispose();
    this.canvas = null;
    this.laid = null;
  }
}
