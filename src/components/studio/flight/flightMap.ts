/**
 * What the map of a flight (minimap.ts) is drawn from, gathered as it goes:
 * the way come, the lightning, the storms marked, and the tiles of the
 * radar and of the ground. One for a flight, whichever shows it: the round
 * map outside (FlightMinimap.svelte), or the first officer's tablet in the
 * cockpit (cockpitScreens.ts).
 *
 * The radar on it is the picture the map drapes on the ground, in the same
 * tiles (layers/maskedTiles.ts), a handful at a time and kept while they
 * are under the aircraft; where there is none to draw, the listed storms as
 * the navigation display paints them. Under it the shores and the borders,
 * so that a map with no rain on it still says where it is.
 */
import { loadMaskedTile } from "../../../layers/maskedTiles";
import { distanceM } from "../../../lib/studio/flight/geo";
import { airportWorld } from "../../../lib/studio/flight/airportWorld";
import { coresOf } from "../../../lib/studio/flight/marks";
import type { StormMark } from "../../../lib/studio/flight/marks";
import type { Pilot, Telemetry } from "../../../lib/studio/flight/pilot";
import { drawChart, RANGES_NM, TileStore, tilesOver, tileUrl, tileZoom } from "./minimap";
import type { Chart, ChartContent, ChartOther, ChartStrike, Tile } from "./minimap";
import { freeGroundTile, GROUND_TILES, GROUND_ZOOMS, loadGroundTile } from "./minimapGround";

/** What the reader chose of the map, by its place in `RANGES_NM`: kept from flight to flight, and the same in the seat as outside. */
export const chosenMap = { range: 2, headingUp: true };

/** The range after `range`, round from the last to the first. */
export const rangeAfter = (range: number): number => (range + 1) % RANGES_NM.length;

/** How long a strike on the ground stays on the map, and a flicker in the cloud, seconds flown. */
const STRIKE_S = 45;
const FLICKER_S = 1.2;
/** How far the aircraft goes between two points of the way it has come, metres, and how many are kept. */
const TRACK_STEP_M = 400;
const TRACK_POINTS = 240;
/** A step longer than this is not flown, metres: the flight was cut to another start. */
const TRACK_JUMP_M = 8000;
/** How often the slower things are asked again, ms: which radar is on the ground, which storms are marked. */
const SLOW_MS = 1000;

/**
 * A picture of the map laid from tiles: the newest addresses' once all of
 * them are here, and until then the ones last drawn whole.
 */
function layered<Picture extends CanvasImageSource>(store: TileStore<Picture>, zooms?: [number, number]) {
  /** The addresses last asked for, and what they were worked out from: the same tiles are under the aircraft for minutes. */
  let wanted: { from: string[]; key: string; urls: Array<{ url: string; tile: Tile }> } | null = null;
  /** What was last drawn whole: shown until a newer frame's tiles, or another zoom's, have all come. */
  let whole: { templates: string[]; zoom: number } | null = null;
  return (chart: Chart, from: string[], ratio: number, now: number): ChartContent["radar"] => {
    const zoom = tileZoom(chart, ratio, zooms);
    const addresses = (templates: string[], at: number) => {
      const over = tilesOver(chart, at);
      return templates.flatMap((template) => over.map((tile) => ({ url: tileUrl(template, tile), tile })));
    };
    const gather = (urls: Array<{ url: string; tile: Tile }>, ask: boolean) => {
      let complete = true;
      const pictures: ChartContent["radar"] = [];
      for (const { url, tile } of urls) {
        const picture = ask ? store.get(url, now) : store.peek(url, now);
        if (picture === undefined) complete = false;
        else if (picture) pictures.push({ picture, tile });
      }
      return { pictures, complete };
    };
    const key = tilesOver(chart, zoom).join(" ");
    if (!wanted || wanted.from !== from || wanted.key !== key) wanted = { from, key, urls: addresses(from, zoom) };
    const newest = gather(wanted.urls, true);
    if (newest.complete || !whole) {
      if (newest.complete) whole = { templates: from, zoom };
      return newest.pictures;
    }
    return gather(addresses(whole.templates, whole.zoom), false).pictures;
  };
}

export class FlightMap {
  /** Goes up whenever something on the map is new other than by the aircraft's moving: it wants drawing again. */
  news = 0;
  /** Told of a tile that has come: a paused flight has no frame coming to draw it on. */
  arrived: (() => void) | null = null;
  private readonly pilot: Pick<Pilot, "flashing" | "radarTiles">;
  private track: Array<[number, number]> = [];
  private strikes: Array<{ lon: number; lat: number; born: number; ground: boolean; key: string }> = [];
  private cores: StormMark[] = [];
  private templates: string[] = [];
  private slowAt = -Infinity;
  private readonly come = () => {
    this.news += 1;
    this.arrived?.();
  };
  private readonly tiles = new TileStore<ImageBitmap>(
    (url) => loadMaskedTile(url).then(({ data }) => data),
    (picture) => picture.close(),
    this.come,
  );
  /** The water, its shores and the borders, under the radar (minimapGround.ts). */
  private readonly ground = new TileStore<HTMLCanvasElement>(loadGroundTile, freeGroundTile, this.come);
  private readonly groundTemplates = [GROUND_TILES];
  private readonly radarOver = layered(this.tiles);
  private readonly groundOver = layered(this.ground, GROUND_ZOOMS);

  constructor(pilot: Pick<Pilot, "flashing" | "radarTiles">) {
    this.pilot = pilot;
  }

  /** Note where the aircraft is, and the lightning under way: every frame, drawn or not. */
  follow(telemetry: Telemetry): void {
    const { state, time } = telemetry;
    const last = this.track[this.track.length - 1];
    const gone = last ? distanceM(last[0], last[1], state.lon, state.lat) : Infinity;
    if (gone > TRACK_JUMP_M) this.track = [[state.lon, state.lat]];
    else if (gone >= TRACK_STEP_M) {
      this.track.push([state.lon, state.lat]);
      if (this.track.length > TRACK_POINTS) this.track.shift();
    }
    for (const flash of this.pilot.flashing()) {
      const key = `${flash.born}/${flash.seed}`;
      if (this.strikes.some((strike) => strike.key === key)) continue;
      this.strikes.push({ lon: flash.lon, lat: flash.lat, born: flash.born, ground: flash.ground, key });
      this.news += 1;
    }
    // A flight begun again counts its seconds from the same clock: nothing here is from after now.
    this.strikes = this.strikes.filter((strike) => time - strike.born < (strike.ground ? STRIKE_S : FLICKER_S));
  }

  /** What need not be looked at every frame: asked again once a second at most, before a drawing. */
  look(telemetry: Telemetry, now: number): void {
    if (now - this.slowAt < SLOW_MS) return;
    this.slowAt = now;
    const next = this.pilot.radarTiles();
    if (next.length !== this.templates.length || next.some((template, i) => template !== this.templates[i])) {
      this.templates = next;
      this.news += 1;
    }
    this.cores = coresOf(telemetry.storms);
  }

  /**
   * Draw the map into a square of `2 * chart.radius` (minimap.ts
   * `drawChart`), at `ratio` pixels of the canvas to one of the chart's.
   * How many of the other aircraft are on it.
   */
  draw(
    context: CanvasRenderingContext2D, chart: Chart, telemetry: Telemetry,
    { ratio, now, others = [] }: { ratio: number; now: number; others?: ReadonlyArray<ChartOther> },
  ): number {
    const { time } = telemetry;
    return drawChart(context, chart, {
      ground: this.groundOver(chart, this.groundTemplates, ratio, now),
      radar: this.radarOver(chart, this.templates, ratio, now),
      storms: this.templates.length ? null : telemetry.storms,
      cores: this.cores,
      target: telemetry.target,
      inspected: telemetry.marks.find((seen) => seen.inspected)?.mark ?? null,
      cut: telemetry.cut,
      track: this.track,
      strikes: this.strikes.map((strike): ChartStrike => ({
        lon: strike.lon, lat: strike.lat, ground: strike.ground, age: (time - strike.born) / (strike.ground ? STRIKE_S : FLICKER_S),
      })),
      others,
      airports: airportWorld.charted,
      landAt: telemetry.airport?.airport ?? null,
    });
  }

  dispose(): void {
    this.arrived = null;
    this.tiles.dispose();
    this.ground.dispose();
  }
}
