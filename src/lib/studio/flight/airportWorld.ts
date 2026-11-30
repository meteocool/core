/**
 * The airports round the aircraft, kept up as it flies: the basemap's
 * tiles about it are fetched, what they hold of airports is taken out
 * (airports.ts), and the tiles themselves are let go of again.
 *
 * At one zoom, whatever the map itself is drawing the ground from: the
 * coarsest whose tiles carry every runway, a tile some 25 km across in
 * central Europe. The nine about the aircraft are held, so every airport
 * within a tile's width of it is known, and its lights are there to be seen
 * long before it is reached; a few more are kept behind it, and the
 * furthest dropped. What is kept of a tile is a few hundred numbers.
 *
 * The deck's charts (the map from outside, the captain's tablet) reach
 * further than the ground is drawn lit: for them a ring of tiles more is
 * fetched where asked (`look`'s reach), and `charted` is every airport a
 * chart marks in all that is held. Those further out are only marked: their
 * runways are not joined up, nor lit, before the aircraft is near.
 *
 * One of these for the page (`airportWorld`): the layer that draws the
 * airports and the flight deck that names the nearest read the same.
 */
import { mapEndpoint } from "../../../layers/protomaps";
import { airportsInTile, airportsOf, chartAirports } from "./airports";
import type { Airport, ChartAirport, TileAirports } from "./airports";

/** The zoom the airports are read at. */
export const AIRPORT_ZOOM = 10;
/** How many tiles are kept: those about the aircraft, and those last flown over. */
const KEPT_TILES = 80;
/** The tiles whose airports are joined up and lit: from this many tiles off the aircraft's own, and until they are that far behind it. */
const NEAR_FROM = 1;
const NEAR_UNTIL = 2;
/**
 * How far the charts' airports are looked for, in tiles off the aircraft's
 * own: as far as the map from outside reaches as it opens, some 75 km in
 * central Europe; a tile less on a phone, which may be paying for them.
 */
export const CHART_REACH = { desk: 3, touch: 2 };
/** How many tiles are fetched at once. */
const AT_ONCE = 2;
/** How long a tile that would not load is left alone, ms. */
const RETRY_MS = 30_000;

/** The tile a place is in, at `zoom`: across and down, fractional. */
function tileAt(lon: number, lat: number, zoom: number): [number, number] {
  const n = 2 ** zoom;
  const down = ((1 - Math.asinh(Math.tan((Math.min(Math.max(lat, -89), 89) * Math.PI) / 180)) / Math.PI) / 2) * n;
  return [((lon + 180) / 360) * n, Math.min(Math.max(down, 0), n - 1e-6)];
}

/**
 * The tile a place is in and the eight round it (or so many more, for a
 * longer `reach`), the nearest to the place first: round the earth east and
 * west, and none past its top or bottom.
 */
export function tilesRound(lon: number, lat: number, zoom = AIRPORT_ZOOM, reach = 1): Array<[number, number]> {
  const n = 2 ** zoom;
  const [fx, fy] = tileAt(lon, lat, zoom);
  const found: Array<{ tile: [number, number]; distance: number }> = [];
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      const [x, y] = [Math.floor(fx) + dx, Math.floor(fy) + dy];
      if (y < 0 || y >= n) continue;
      found.push({ tile: [((x % n) + n) % n, y], distance: Math.hypot(x + 0.5 - fx, y + 0.5 - fy) });
    }
  }
  return found.sort((a, b) => a.distance - b.distance).map(({ tile }) => tile);
}

/** A tile's bytes, or null for a tile there is none of. Throws if it could not be had. */
export type TileLoader = (zoom: number, x: number, y: number) => Promise<ArrayBuffer | null>;

const fetchTile: TileLoader = async (zoom, x, y) => {
  const response = await fetch(`${mapEndpoint}/${zoom}/${x}/${y}.mvt`);
  if (response.status === 404 || response.status === 204) return null;
  if (!response.ok) throw new Error(`basemap tile ${zoom}/${x}/${y}: ${response.status}`);
  return response.arrayBuffer();
};

interface Held {
  x: number;
  y: number;
  /** What it holds; null while it is being fetched, or after it would not load. */
  found: TileAirports | null;
  /** When it may be asked for again, ms on the page's clock, after it would not load. */
  retryAt: number;
  loading: boolean;
}

export class AirportWorld {
  /** Every airport known near the aircraft now. A new array whenever it changes, and `version` one more. */
  airports: Airport[] = [];
  version = 0;
  /** The near tiles, by their keys, and the aircraft's own. */
  private near = new Set<string>();
  private own: [number, number] = [NaN, NaN];
  private chart: ChartAirport[] | null = [];
  private readonly tiles = new Map<string, Held>();
  private loading = 0;
  private wanted: Array<[number, number]> = [];

  private readonly load: TileLoader;
  private readonly now: () => number;

  /** The tiles from the basemap, on the page's clock; or from wherever a test says. */
  constructor(load: TileLoader = fetchTile, now: () => number = () => performance.now()) {
    this.load = load;
    this.now = now;
  }

  /** The aircraft is here: fetch what is not yet known of the airports round it, and forget those far behind. */
  look(lon: number, lat: number, reach = NEAR_FROM): void {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
    this.wanted = tilesRound(lon, lat, AIRPORT_ZOOM, reach);
    this.forget(lon, lat);
    this.approach(lon, lat);
    this.fetchNext();
  }

  /** Every airport a chart marks, near the aircraft and further off. The same array until it changes. */
  get charted(): readonly ChartAirport[] {
    this.chart ??= chartAirports(this.airports, [...this.tiles.values()].flatMap(({ found }) => found?.names ?? []));
    return this.chart;
  }

  /** Which tiles are near, the aircraft being here: told anew as it comes to another tile. */
  private approach(lon: number, lat: number): void {
    const [fx, fy] = tileAt(lon, lat, AIRPORT_ZOOM);
    const [x, y] = [Math.floor(fx), Math.floor(fy)];
    if (x === this.own[0] && y === this.own[1]) return;
    this.own = [x, y];
    const before = this.near;
    const kept = new Set(tilesRound(lon, lat, AIRPORT_ZOOM, NEAR_UNTIL).map(([column, row]) => `${column}/${row}`));
    this.near = new Set([
      ...[...before].filter((key) => kept.has(key)),
      ...tilesRound(lon, lat, AIRPORT_ZOOM, NEAR_FROM).map(([column, row]) => `${column}/${row}`),
    ]);
    const changed = (key: string) => before.has(key) !== this.near.has(key) && this.tiles.get(key)?.found?.runways.length;
    if ([...new Set([...before, ...this.near])].some(changed)) this.gather();
  }

  private fetchNext(): void {
    for (const [x, y] of this.wanted) {
      if (this.loading >= AT_ONCE) return;
      const key = `${x}/${y}`;
      let held = this.tiles.get(key);
      if (held && (held.found || held.loading || this.now() < held.retryAt)) continue;
      if (!held) {
        held = { x, y, found: null, retryAt: 0, loading: false };
        this.tiles.set(key, held);
      }
      const tile = held;
      tile.loading = true;
      this.loading += 1;
      this.load(AIRPORT_ZOOM, x, y).then((bytes) => {
        tile.found = bytes ? airportsInTile(bytes, AIRPORT_ZOOM, x, y) : { runways: [], taxiways: [], names: [] };
        // Dropped while it was on its way: not wanted any more.
        if (this.tiles.get(key) !== tile || !(tile.found.runways.length || tile.found.names.length)) return;
        if (this.near.has(key)) this.gather();
        else this.chart = null;
      }, () => {
        tile.retryAt = this.now() + RETRY_MS;
      }).finally(() => {
        tile.loading = false;
        this.loading -= 1;
        this.fetchNext();
      });
    }
  }

  /** Drop the tiles furthest from the aircraft, down to as many as are kept. */
  private forget(lon: number, lat: number): void {
    if (this.tiles.size <= KEPT_TILES) return;
    const n = 2 ** AIRPORT_ZOOM;
    const [fx, fy] = tileAt(lon, lat, AIRPORT_ZOOM);
    const away = ({ x, y }: Held) => {
      const dx = Math.abs(x + 0.5 - fx);
      return Math.hypot(Math.min(dx, n - dx), y + 0.5 - fy);
    };
    const furthest = [...this.tiles.entries()].sort((a, b) => away(b[1]) - away(a[1]));
    let changed = false;
    for (const [key, held] of furthest.slice(0, this.tiles.size - KEPT_TILES)) {
      this.tiles.delete(key);
      if (held.found?.names.length) this.chart = null;
      if (held.found?.runways.length && this.near.has(key)) changed = true;
    }
    if (changed) this.gather();
  }

  private gather(): void {
    const found: TileAirports[] = [];
    for (const [key, held] of this.tiles) if (held.found && this.near.has(key)) found.push(held.found);
    this.airports = airportsOf(found);
    this.chart = null;
    this.version += 1;
  }
}

/** The page's airports. */
export const airportWorld = new AirportWorld();
