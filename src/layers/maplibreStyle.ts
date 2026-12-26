import { mapEndpoint, MAP_MAX_ZOOM } from "./protomaps";
import { imprintAttribution, osmAttribution, protomapsAttribution } from "./attributions";
import type { BasemapTheme } from "./protomaps";
import { LABEL_FAMILY, LABEL_TIERS, TIER_OF_DETAIL } from "./labels";
import type { LabelPalette, LabelTier } from "./labels";
import type {
  StyleSpecification, LayerSpecification, ExpressionSpecification, SymbolLayerSpecification,
} from "maplibre-gl";

/**
 * The same basemap, described for MapLibre instead of OpenLayers.
 *
 * Both renderers read meteocool's own Protomaps tiles, and both take their
 * colours from the same `BasemapTheme` objects, so the 3D map is the flat map
 * seen from a different angle rather than a second basemap that drifts away
 * from it. Only the dialect differs: OpenLayers calls a style function
 * per feature, MapLibre wants the whole thing declared up front.
 */

/** The basemap tiles' source, which the flight's water is drawn from as well. */
export const BASEMAP_SOURCE = "basemap";
const SOURCE = BASEMAP_SOURCE;

/** #rrggbb to its three channels. */
function channels(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

const hex = (rgb: number[]): string => (
  `#${rgb.map((c) => Math.round(Math.min(Math.max(c, 0), 255)).toString(16).padStart(2, "0")).join("")}`
);

/**
 * One colour, drained towards a backdrop.
 *
 * Desaturated first, then mixed towards `into`. Both steps are needed: mixing
 * alone leaves a pale version of the same hue, and the hues are the problem,
 * since the 3D map's storms are green through magenta and so is a basemap
 * with forests, farmland and motorways on it.
 */
function drain(colour: string, into: [number, number, number], amount: number): string {
  if (!colour.startsWith("#") || colour.length !== 7) return colour;
  const rgb = channels(colour);
  const grey = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return hex(rgb.map((c, i) => {
    const flat = c + (grey - c) * DESATURATE;
    return flat + (into[i] - flat) * amount;
  }));
}

/**
 * How much of each colour's own hue is given up before it is mixed away.
 *
 * Lowered along with the mix below, for the reason spelled out on `muteTheme`.
 * At 0.72 this flattened the theme to near-greyscale before the mix even ran,
 * which is why raising the mix alone changed almost nothing: forest came out
 * #eeefeb against an earth of #f6f4f0, a difference of four values, so the
 * only thing left distinguishing a map from a blank sheet was the dashed
 * borders. Enough hue survives now to tell water from farmland from forest.
 */
const DESATURATE = 0.35;

/**
 * The same theme with some of the life drained out of it.
 *
 * The 3D map is the one view where the basemap is not the subject. Its storms
 * are coloured by reflectivity (a ramp that runs green, yellow, orange, red),
 * and they stand on a map whose forests are green, whose farmland is yellow,
 * and whose motorways are orange. At a tilt, with a translucent envelope over
 * it, the two are hard to tell apart.
 *
 * Draining the theme rather than dropping the basemap's opacity, because the
 * fills overlap: landcover over earth over background, all semi-transparent,
 * comes out blotchy where they stack and lets the sky through where they do
 * not. Mixing the colours leaves every surface opaque and evenly quiet.
 *
 * The first version of this drained 0.55 of every surface into the earth
 * colour, which was too much and aimed at the wrong layer. What competes with
 * the storms there is the flat reflectivity raster under them, which covers
 * the same ground in the same ramp; the basemap was being quietened to make
 * room for a layer that was itself the problem. With the raster down to
 * RADAR_OPACITY in Cells3DCapability the extrusions are the only saturated
 * thing left, and the basemap can keep towns, water and roads legible enough
 * to say where a storm is.
 */
export function muteTheme(theme: BasemapTheme, amount = 0.2): BasemapTheme {
  const into = channels(theme.earth);
  const one = (colour: string) => drain(colour, into, amount);
  const each = (kinds: Record<string, string>) => Object.fromEntries(
    Object.entries(kinds).map(([kind, colour]) => [kind, one(colour)]),
  );
  return {
    ...theme,
    earth: theme.earth,
    water: one(theme.water),
    landcover: each(theme.landcover),
    landuse: each(theme.landuse),
    buildingFill: one(theme.buildingFill),
    buildingStroke: theme.buildingStroke ? one(theme.buildingStroke) : undefined,
    roads: Object.fromEntries(Object.entries(theme.roads).map(([kind, road]) => [kind, {
      ...road,
      color: one(road.color),
      casing: road.casing ? one(road.casing) : undefined,
    }])),
    // Borders stay as they are. They are thin dashed lines in a colour nothing
    // else on this map uses, and they are the only thing left telling you
    // which country a storm is over.
    boundaryCountry: theme.boundaryCountry,
    boundaryRegion: theme.boundaryRegion,
    waterway: one(theme.waterway),
  };
}


/** Matches `roadWidth` in protomaps.ts: half weight at z6, 2.2x at z14. */
function widthByZoom(base: number): ExpressionSpecification {
  return ["interpolate", ["linear"], ["zoom"], 6, base * 0.5, 14, base * 2.2];
}

/**
 * Protomaps tags features with the zoom they are meant to appear at, and a
 * tile carries features for deeper zooms than it is drawn at. Honouring the
 * tag is what stops a z6 view drawing every hamlet in the tile.
 */
const ABOVE_MIN_ZOOM: ExpressionSpecification = [
  "any",
  ["!", ["has", "min_zoom"]],
  [">=", ["zoom"], ["get", "min_zoom"]],
];

/** A `kind` -> colour map becomes one `match` expression over that property. */
function matchKind(kinds: Record<string, string>, fallback: string): ExpressionSpecification | string {
  const entries = Object.entries(kinds);
  if (!entries.length) return fallback;
  // A `match` of arbitrary length is built at runtime, so its shape cannot be
  // checked against the spec's fixed-arity tuple; the pairs are strings either way.
  return [
    "match",
    ["get", "kind"],
    ...entries.flatMap(([kind, colour]) => [kind, colour]),
    fallback,
  ] as unknown as ExpressionSpecification;
}

/**
 * Raster imagery in place of the theme's fills: the satellite basemap. The
 * theme then only draws its lines over it.
 */
export interface BasemapImagery {
  tiles: string;
  maxzoom: number;
  attribution: string;
}

/** The satellite imagery's source and layer; a flight lays a coarser copy under it (farGround.ts). */
export const IMAGERY = "imagery";

/**
 * The tiles' water, read by nothing drawn over the imagery but kept in them:
 * a flight's water is cut from it (flight/water.ts). Past the tiles' last
 * zoom MapLibre cuts each tile from the last zoom's, with only the layers of
 * it a layer of the style reads; with none reading the water, the sea under
 * a low aircraft came without it, and was not drawn. Never drawn itself: no
 * map is ever that close.
 */
const WATER_KEPT: LayerSpecification = {
  id: "water-kept",
  type: "fill",
  source: SOURCE,
  "source-layer": "water",
  minzoom: 23,
  maxzoom: 24,
  paint: { "fill-opacity": 0 },
};

/**
 * The imagery, drained as `muteTheme` drains a theme and for the same reason:
 * forests and fields in full colour are the storms' green and yellow.
 */
const IMAGERY_PAINT = {
  "raster-saturation": -0.55,
  "raster-contrast": -0.1,
  "raster-brightness-max": 0.85,
};

export function basemapStyle(theme: BasemapTheme, imagery?: BasemapImagery): StyleSpecification {
  const layers: LayerSpecification[] = [
    { id: "background", type: "background", paint: { "background-color": theme.earth } },
  ];
  if (imagery) {
    layers.push({ id: IMAGERY, type: "raster", source: IMAGERY, paint: IMAGERY_PAINT }, WATER_KEPT);
  } else {
    pushFills(layers, theme);
  }
  pushLines(layers, theme, !imagery);
  if (!imagery) pushBuildings(layers, theme);
  pushBoundaries(layers, theme);

  return {
    version: 8,
    // No glyph or sprite endpoint: meteocool hosts neither, and pointing at
    // one would fail on every tile. With no glyphs URL, MapLibre draws the
    // place names' letters itself, from the fonts the browser has; see
    // `placeLabels`.
    sources: {
      [SOURCE]: {
        type: "vector",
        tiles: [`${mapEndpoint}/{z}/{x}/{y}.mvt`],
        maxzoom: MAP_MAX_ZOOM,
        attribution: [osmAttribution, protomapsAttribution, imprintAttribution].join(" "),
      },
      ...(imagery ? {
        [IMAGERY]: {
          type: "raster" as const,
          tiles: [imagery.tiles],
          tileSize: 512,
          maxzoom: imagery.maxzoom,
          attribution: imagery.attribution,
        },
      } : {}),
    },
    layers,
  };
}

function pushFills(layers: LayerSpecification[], theme: BasemapTheme): void {
  layers.push({
    id: "earth",
    type: "fill",
    source: SOURCE,
    "source-layer": "earth",
    paint: { "fill-color": theme.earth },
  });

  if (Object.keys(theme.landcover).length) {
    layers.push({
      id: "landcover",
      type: "fill",
      source: SOURCE,
      "source-layer": "landcover",
      paint: { "fill-color": matchKind(theme.landcover, "transparent"), "fill-antialias": false },
    });
  }

  if (Object.keys(theme.landuse).length) {
    layers.push({
      id: "landuse",
      type: "fill",
      source: SOURCE,
      "source-layer": "landuse",
      paint: { "fill-color": matchKind(theme.landuse, "transparent"), "fill-antialias": false },
    });
  }

  layers.push({
    id: "water",
    type: "fill",
    source: SOURCE,
    "source-layer": "water",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": theme.water },
  });
}

/** Rivers (unless the imagery has them) and roads, weakest class first so a motorway is drawn over a track. */
function pushLines(layers: LayerSpecification[], theme: BasemapTheme, rivers: boolean): void {
  if (rivers) {
    layers.push({
      id: "waterway",
      type: "line",
      source: SOURCE,
      "source-layer": "water",
      filter: ["==", ["geometry-type"], "LineString"],
      paint: { "line-color": theme.waterway, "line-width": widthByZoom(1.2) },
    });
  }

  const ordered = ["ferry", "rail", "path", "minor_road", "major_road", "highway"];
  ordered
    .filter((kind) => theme.roadKinds.includes(kind) && theme.roads[kind])
    .forEach((kind) => {
      const spec = theme.roads[kind];
      layers.push({
        id: `road-${kind}`,
        type: "line",
        source: SOURCE,
        "source-layer": "roads",
        filter: ["all", ["==", ["get", "kind"], kind], ABOVE_MIN_ZOOM],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": spec.color, "line-width": widthByZoom(spec.width) },
      });
    });
}

/**
 * Flat, as on the 2D map: under a radar overlay they are texture, and
 * extruding them would compete with the storms this map exists to show.
 */
function pushBuildings(layers: LayerSpecification[], theme: BasemapTheme): void {
  layers.push({
    id: "buildings",
    type: "fill",
    source: SOURCE,
    "source-layer": "buildings",
    minzoom: 14,
    paint: {
      "fill-color": theme.buildingFill,
      ...(theme.buildingStroke ? { "fill-outline-color": theme.buildingStroke } : {}),
    },
  });
}

function pushBoundaries(layers: LayerSpecification[], theme: BasemapTheme): void {
  layers.push({
    id: "boundary-country",
    type: "line",
    source: SOURCE,
    "source-layer": "boundaries",
    filter: ["any", ["==", ["get", "kind"], "country"], ["==", ["get", "kind"], "unrecognized_country"]],
    paint: { "line-color": theme.boundaryCountry, "line-width": 1.2, "line-dasharray": [6, 4] },
  });

  if (theme.boundaryRegion) {
    layers.push({
      id: "boundary-region",
      type: "line",
      source: SOURCE,
      "source-layer": "boundaries",
      minzoom: 5,
      filter: ["==", ["get", "kind"], "region"],
      paint: { "line-color": theme.boundaryRegion, "line-width": 0.8, "line-dasharray": [4, 4] },
    });
  }
}

/** The id of the place names' layer, which the 3D map adds over everything it draws. */
export const PLACE_LABELS = "place-labels";

/** A place's tier, as ./labels decides it, for the expressions below. */
const TIER: ExpressionSpecification = [
  "case",
  ["==", ["get", "kind"], "country"], "country",
  ["match", ["get", "kind_detail"], ...Object.entries(TIER_OF_DETAIL).flat(), "locality"],
] as unknown as ExpressionSpecification;

/** One value per tier, as an expression over the feature's tier. */
function byTier(value: (tier: LabelTier) => unknown): ExpressionSpecification {
  return [
    "match",
    TIER,
    ...Object.entries(LABEL_TIERS).flatMap(([name, tier]) => [name, value(tier)]),
    value(LABEL_TIERS.locality),
  ] as unknown as ExpressionSpecification;
}

/**
 * The first of these name properties that is a string and not empty, as
 * `placeNameForLocale` picks it. Not a `coalesce`, which takes an empty
 * string for a name.
 */
const firstName = (keys: string[]): ExpressionSpecification => [
  "case",
  ...keys.flatMap((key) => [
    ["all", ["==", ["typeof", ["get", key]], "string"], ["!=", ["get", key], ""]], ["get", key],
  ]),
  "",
] as unknown as ExpressionSpecification;

/**
 * The 3D map's own floor under the smaller places, in MapLibre's levels.
 *
 * A tilted view takes in far more ground than the flat map does at the same
 * zoom, and with the flat map's thresholds every village, suburb and city
 * quarter in it stood in front of the clouds: around Munich at a regional
 * zoom, dozens of names over the storms. Countries, regions and
 * cities as on the flat map; towns from a regional zoom; villages, quarters
 * and suburbs only close in; hamlets, neighbourhoods and the rest only at the
 * top of the 3D map's range (13), where little but them is on screen. A filter's
 * zoom is the tile's, so under a tilt the far ground, drawn from coarser
 * tiles, stays clear of them for longer still.
 */
const LABEL_FLOOR: ExpressionSpecification = [
  "case",
  ["in", ["get", "kind"], ["literal", ["country", "region"]]], 0,
  ["match", ["get", "kind_detail"], "city", 0, "town", 10, ["village", "suburb", "quarter"], 12, 13],
] as unknown as ExpressionSpecification;

/**
 * The place names, set as the flat map sets them (./vector): the same tiers,
 * family, inks and halos, out of the same tiles, in the same language order.
 *
 * Drawn locally rather than from a glyphs server: the style has no `glyphs`,
 * so MapLibre rasterises every letter from the browser's own fonts: the
 * same `Calibri, sans-serif` the flat map's canvas falls back through, with
 * the weight read off the font name.
 *
 * Shown from the zoom the flat map shows them at (Protomaps' `min_zoom` is
 * in the flat map's levels, one above MapLibre's for the same view), and no
 * sooner than `LABEL_FLOOR` lets the smaller places in.
 */
export function placeLabels(palette: LabelPalette, nameKeys: string[]): SymbolLayerSpecification {
  return {
    id: PLACE_LABELS,
    type: "symbol",
    source: SOURCE,
    "source-layer": "places",
    filter: [
      "all",
      ["any", ["!", ["has", "min_zoom"]], [">=", ["+", ["zoom"], 1], ["get", "min_zoom"]]],
      [">=", ["zoom"], LABEL_FLOOR],
    ],
    layout: {
      "text-field": firstName(nameKeys),
      "text-font": byTier(({ bold }) => ["literal", [bold ? `${LABEL_FAMILY} Bold` : LABEL_FAMILY, "sans-serif"]]),
      "text-size": byTier(({ size }) => size),
      // One line, as the flat map draws them.
      "text-max-width": 30,
      // Placed first wins: countries, then cities, then the rest.
      "symbol-sort-key": byTier(({ rank }) => -rank),
    },
    paint: {
      "text-color": byTier(({ muted }) => (muted ? palette.mutedInk : palette.ink)),
      "text-halo-color": palette.halo,
      // MapLibre's halo grows outwards from the glyph; OpenLayers' is centred
      // on its outline, so half of it shows.
      "text-halo-width": byTier(({ halo }) => (halo / 2) * palette.haloScale),
    },
  };
}
