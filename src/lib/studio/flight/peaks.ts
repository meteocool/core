/**
 * The mountain peaks of a flight, charted as a flight map has them: a small
 * triangle with the peak's name and its height in feet, the unit the
 * instruments read altitude in.
 *
 * Out of VersaTiles' OpenStreetMap tiles (the Shortbread schema), where a
 * peak comes with a name, its translations, a kind (peak, volcano, saddle)
 * and its height in metres, from zoom 10.
 *
 * They stand on the ground and are drawn over the storms, as the place names
 * are: a label writes no depth, so under the storms a cloud behind the
 * mountain covered its name too, cut along the ridge. MapLibre still hides a
 * name whose summit the terrain hides. The 3D map adds
 * them as it takes off (`Stage.setFlying`), again with every new style, and
 * takes them away on landing; it hands over its palette and the reader's
 * language each time, the letters being drawn from local fonts as its place
 * names are (layers/maplibreStyle.ts `placeLabels`).
 */
import type {
  ExpressionSpecification, FilterSpecification, GeoJSONSource, Map as GlMap, MapSourceDataEvent,
} from "maplibre-gl";
import { osmAttribution } from "../../../layers/attributions";
import { LABEL_FAMILY } from "../../../layers/labels";
import type { UnitSystem } from "./settings";
import { heightLabel, onLabels, unitsNow } from "./units";

const SOURCE = "flight-peaks-osm";
/** Nothing to see: a source no layer draws fetches no tiles. */
const TILES = "flight-peaks-tiles";
/** The peaks worth a name, out of those tiles. */
const CHOSEN = "flight-peaks-chosen";
const PEAKS = "flight-peaks";
const PEAK_ICON = "flight-peak";

/** What the map is drawn over: its scheme, and whether that is the satellite imagery. */
export interface ChartLook {
  dark: boolean;
  satellite: boolean;
  /** The name properties to try in turn, as the map's place names have them (`name:de`, …). */
  nameKeys: string[];
}

interface ChartPalette {
  ink: string;
  halo: string;
  haloPx: number;
}

/**
 * A step quieter than the place names (layers/labels.ts), which are the
 * map's, and well under the storms: an ink short of the place names' and a
 * smaller size. The imagery is busy at every scale, light snow beside dark
 * forest, so over it the ink is white and the halo wider and darker.
 */
const PALETTES: Record<"light" | "dark" | "satellite", ChartPalette> = {
  light: { ink: "#2a2f36", halo: "rgba(246, 244, 240, 0.9)", haloPx: 1.2 },
  dark: { ink: "#ccd3dc", halo: "rgba(28, 31, 36, 0.9)", haloPx: 1.2 },
  satellite: { ink: "#f4f6f8", halo: "rgba(10, 12, 16, 0.8)", haloPx: 1.6 },
};

/** The ink and halo for what the map is drawn over: the peaks', and the airports' names beside them. */
export function chartPalette(look: ChartLook): ChartPalette {
  return PALETTES[look.satellite ? "satellite" : look.dark ? "dark" : "light"];
}

/** Which of the tiles' peaks count at all: a hill under these metres is no summit to steer by. */
const LEAST_M = 500;
const PEAK_FILTER = [
  "all",
  ["in", ["get", "kind"], ["literal", ["peak", "volcano"]]],
  ["==", ["typeof", ["get", "name"]], "string"],
  ["==", ["typeof", ["get", "ele"]], "number"],
  [">=", ["get", "ele"], LEAST_M],
] as unknown as FilterSpecification;

/** How far off a higher peak is looked for, km: one with none so near is as good as any. */
const APART_MOST_KM = 12;
/** And how far off it has to be for a peak to be named from anywhere, km. */
const APART_LEAST_KM = 4;

/**
 * Which peaks get a name. The tiles carry no prominence, only the height,
 * and the Alps have a few hundred named summits to a tile at zoom 10: by
 * height alone, every shoulder of a high massif was named and the one
 * mountain of a low range was not. So a peak counts by how far it is to the
 * next higher one (`peaksApart`), a mountain's own summit a long way and a
 * top on its ridge next to nothing. The coarser the tile, which under a
 * flight's tilt is the further off, the further that has to be, so the
 * horizon is not a fringe of them.
 */
const APART_FILTER = [">=", ["get", "apart"], ["step", ["zoom"], 8, 11, 7, 12, 5, 13, APART_LEAST_KM]] as unknown as FilterSpecification;

/** The room round a peak's name no other may take, px. */
const PEAK_ROOM_PX = 60;

/** Peaks further than this from the middle of the map are forgotten, km. */
const KEPT_KM = 250;
/** How long after a tile came the peaks are gone through again, ms: they come in dozens. */
const GATHER_MS = 400;

export interface Peak { lon: number; lat: number; ele: number }

const KM_A_DEGREE = 111.2;

/** How far each peak is from the nearest higher one, km, `APART_MOST_KM` where there is none that near; of two as high, the first is the higher. */
export function peaksApart(peaks: readonly Peak[]): number[] {
  const order = peaks.map((_, at) => at).sort((a, b) => peaks[b].ele - peaks[a].ele || a - b);
  const apart = new Array<number>(peaks.length);
  // The higher ones, by squares as wide as they are looked for in.
  const square = APART_MOST_KM / KM_A_DEGREE;
  const higher = new Map<string, Peak[]>();
  for (const at of order) {
    const peak = peaks[at];
    const narrow = Math.cos((peak.lat * Math.PI) / 180);
    const row = Math.floor(peak.lat / square);
    // Degrees of longitude are shorter: as many more squares each way as it takes.
    const wide = Math.ceil(1 / narrow);
    const column = Math.floor(peak.lon / square);
    let nearest = APART_MOST_KM;
    for (let y = row - 1; y <= row + 1; y += 1) {
      for (let x = column - wide; x <= column + wide; x += 1) {
        for (const other of higher.get(`${x},${y}`) ?? []) {
          nearest = Math.min(nearest, Math.hypot((other.lon - peak.lon) * narrow, other.lat - peak.lat) * KM_A_DEGREE);
        }
      }
    }
    apart[at] = nearest;
    const own = `${column},${row}`;
    const there = higher.get(own);
    if (there) there.push(peak);
    else higher.set(own, [peak]);
  }
  return apart;
}

/** The first of these name properties that is a string and not empty, in the tiles' spelling (`name_de`). */
function peakName(nameKeys: string[]): ExpressionSpecification {
  const keys = [...new Set([...nameKeys.map((key) => key.replace(":", "_")), "name"])];
  return [
    "case",
    ...keys.flatMap((key) => [
      ["all", ["==", ["typeof", ["get", key]], "string"], ["!=", ["get", key], ""]], ["get", key],
    ]),
    "",
  ] as unknown as ExpressionSpecification;
}

/**
 * The peak's triangle as a signed distance field, so one image takes any
 * palette's ink and halo (`icon-color`, `icon-halo-color`). MapLibre's
 * convention: 0.75 at the edge, falling a quarter for every `RADIUS`
 * pixels out. Drawn at twice the size it is shown at.
 */
function peakIcon(): { width: number; height: number; data: Uint8Array } {
  const RADIUS = 6;
  const side = 16;
  const size = side + 2 * RADIUS;
  const tall = (side * Math.sqrt(3)) / 2;
  const top = (size - tall) / 2 + 1;
  const corners: Array<[number, number]> = [[size / 2, top], [RADIUS, top + tall], [size - RADIUS, top + tall]];
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      let nearest = Infinity;
      let inside = true;
      for (let i = 0; i < 3; i += 1) {
        const [ax, ay] = corners[i];
        const [bx, by] = corners[(i + 1) % 3];
        const ex = bx - ax;
        const ey = by - ay;
        const along = Math.min(Math.max(((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey), 0), 1);
        nearest = Math.min(nearest, Math.hypot(px - ax - along * ex, py - ay - along * ey));
        // Wound anticlockwise as seen, rows running down: inside, every edge's cross product is negative.
        if (ex * (py - ay) - ey * (px - ax) > 0) inside = false;
      }
      const distance = inside ? -nearest : nearest;
      const value = Math.round(Math.min(Math.max(0.75 - distance / RADIUS / 4, 0), 1) * 255);
      data.set([255, 255, 255, value], (y * size + x) * 4);
    }
  }
  return { width: size, height: size, data };
}

/** Stops going through the tiles' peaks; null while there are none on the map. */
let stopGathering: (() => void) | null = null;

/**
 * Keep the peaks worth a name up with the tiles that come. All that were
 * seen on the way are kept while they are near, so that a name does not come
 * and go with the tile the higher peak beside it is in.
 */
function gather(gl: GlMap): void {
  const seen = new Map<string, Peak & { properties: Record<string, unknown> }>();
  let shown = -1;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const choose = () => {
    timer = null;
    const chosen = gl.getSource<GeoJSONSource>(CHOSEN);
    if (!chosen || !gl.getSource(SOURCE)) return;
    const middle = gl.getCenter();
    const narrow = Math.cos((middle.lat * Math.PI) / 180);
    for (const [key, { lon, lat }] of seen) {
      if (Math.hypot((lon - middle.lng) * narrow, lat - middle.lat) * KM_A_DEGREE > KEPT_KM) seen.delete(key);
    }
    const known = seen.size;
    for (const { geometry, properties } of gl.querySourceFeatures(SOURCE, { sourceLayer: "mountain_peaks", filter: PEAK_FILTER })) {
      if (geometry.type !== "Point") continue;
      const [lon, lat] = geometry.coordinates;
      // The same peak out of a coarser tile stands some metres beside itself.
      const key = `${properties.name} ${properties.ele} ${lon.toFixed(2)} ${lat.toFixed(2)}`;
      if (!seen.has(key)) seen.set(key, { lon, lat, ele: properties.ele, properties });
    }
    if (seen.size === known && known === shown) return;
    shown = seen.size;
    const peaks = [...seen.values()];
    const apart = peaksApart(peaks);
    chosen.setData({
      type: "FeatureCollection",
      features: peaks.map(({ lon, lat, properties }, at) => ({
        type: "Feature" as const, geometry: { type: "Point" as const, coordinates: [lon, lat] }, properties: { ...properties, apart: apart[at] },
      })).filter(({ properties }) => properties.apart >= APART_LEAST_KM),
    });
  };
  const came = (event: MapSourceDataEvent) => {
    if (event.sourceId === SOURCE && event.tile) timer ??= setTimeout(choose, GATHER_MS);
  };
  gl.on("sourcedata", came);
  stopGathering = () => {
    gl.off("sourcedata", came);
    if (timer) clearTimeout(timer);
    stopGathering = null;
  };
}

/** A summit's name, and under it how high it is in the reader's units. */
function peakLabel(nameKeys: string[], units: UnitSystem): ExpressionSpecification {
  return [
    "format",
    peakName(nameKeys), {},
    "\n", {},
    heightLabel(["get", "ele"], units),
    { "font-scale": 0.92, "text-font": ["literal", [`${LABEL_FAMILY} Bold`, "sans-serif"]] },
  ] as unknown as ExpressionSpecification;
}

/** Ends the labels' following of the reader's settings, while there are any. */
let stopLabels: (() => void) | null = null;

function remove(gl: GlMap): void {
  stopGathering?.();
  stopLabels?.();
  stopLabels = null;
  for (const layer of [PEAKS, TILES]) if (gl.getLayer(layer)) gl.removeLayer(layer);
  for (const source of [CHOSEN, SOURCE]) if (gl.getSource(source)) gl.removeSource(source);
  if (gl.hasImage(PEAK_ICON)) gl.removeImage(PEAK_ICON);
}

/**
 * Put the peaks on the map, under `before` (the place names, over the
 * storms), in `look`'s palette. Anything left of an
 * earlier call goes first, so a new style or palette is simply added again.
 */
function add(gl: GlMap, look: ChartLook, before?: string): void {
  remove(gl);
  const palette = chartPalette(look);
  gl.addSource(SOURCE, {
    type: "vector",
    tiles: ["https://tiles.versatiles.org/tiles/osm-vector/{z}/{x}/{y}"],
    // No peaks below 10, and the far ground a tilt draws from coarser tiles is left without them.
    minzoom: 10,
    maxzoom: 14,
    attribution: osmAttribution,
  });
  gl.addSource(CHOSEN, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  gl.addImage(PEAK_ICON, peakIcon(), { pixelRatio: 2, sdf: true });
  gl.addLayer({
    id: TILES, type: "circle", source: SOURCE, "source-layer": "mountain_peaks", filter: PEAK_FILTER, paint: { "circle-opacity": 0, "circle-radius": 0 },
  }, before);
  gl.addLayer({
    id: PEAKS,
    type: "symbol",
    source: CHOSEN,
    // None of the far ground a tilt draws from coarser tiles.
    minzoom: 10,
    filter: APART_FILTER,
    layout: {
      "icon-image": PEAK_ICON,
      "text-field": peakLabel(look.nameKeys, unitsNow()),
      "text-font": ["literal", [LABEL_FAMILY, "sans-serif"]] as unknown as string[],
      "text-size": 11,
      "text-anchor": "top",
      "text-offset": [0, 0.55],
      "text-max-width": 30,
      "text-padding": PEAK_ROOM_PX,
      "symbol-sort-key": ["-", ["get", "ele"]],
    },
    paint: {
      "icon-color": palette.ink,
      "icon-halo-color": palette.halo,
      "icon-halo-width": palette.haloPx,
      "text-color": palette.ink,
      "text-halo-color": palette.halo,
      "text-halo-width": palette.haloPx,
    },
  }, before);
  gather(gl);
  stopLabels = onLabels((units, shown) => {
    if (gl.getLayer(PEAKS)) gl.setLayoutProperty(PEAKS, "text-field", peakLabel(look.nameKeys, units));
    // Without names, their tiles are not asked for either.
    for (const layer of [PEAKS, TILES]) if (gl.getLayer(layer)) gl.setLayoutProperty(layer, "visibility", shown ? "visible" : "none");
  });
}

/** Handed to the 3D map with the rest of the flight's code (support.ts). */
export const peaks = { add, remove };
