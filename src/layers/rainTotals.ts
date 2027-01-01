import Feature from "ol/Feature";
import MultiPolygon from "ol/geom/MultiPolygon";
import Point from "ol/geom/Point";
import type BaseLayer from "ol/layer/Base";
import VectorLayer from "ol/layer/Vector";
import { fromLonLat } from "ol/proj";
import VectorSource from "ol/source/Vector";
import CircleStyle from "ol/style/Circle";
import Fill from "ol/style/Fill";
import Stroke from "ol/style/Stroke";
import Style from "ol/style/Style";
import TileLayer, { webglSupported } from "./webglTile";
import { paintedLayer } from "./paintedTiles";
import ValueTileSource, { staleOnlyWhileLoading } from "./valueTiles";
import { satelliteAttribution } from "./attributions";
import { tileSourceUrl } from "./dwd";
import { trackTileLoads } from "../lib/tileStatus";
import { radarTileCache } from "../lib/gpuBudget";
import { isNotice, rainTotalStyle, rainTotalTable } from "../lib/rainTotals";
import type { HeavyRainAreaLike } from "../lib/rainTotals";
import type { TileIndex } from "../lib/tileIndex";

/** A window's total as the API hands it: where its tiles are, and which of them it has. */
export interface RainPicture {
  tile_id: string;
  tiles?: TileIndex | null;
  values?: { tile_id: string } | null;
}

/** Under the labels, over the base map; see through to the ground the rain fell on. */
const RAIN_TOTAL_OPACITY = 0.85;

/**
 * One window's total: a byte a place, coloured on the GPU, or here where
 * there is no WebGL. Its tiles end at zoom 7, about a kilometre a pixel,
 * as fine as the total is.
 */
export function rainTotalLayer(picture: RainPicture, credit: string, bucket = "meteoradar"): BaseLayer {
  const source = trackTileLoads(new ValueTileSource({
    url: tileSourceUrl(bucket, picture.values?.tile_id ?? picture.tile_id),
    index: picture.tiles,
    attributions: [satelliteAttribution(credit)],
    minZoom: 3,
    maxZoom: 7,
    transition: 300,
    tileSize: 512,
    // Steps of a scale that is not even: a blend of two bytes is not the total between them.
    interpolate: false,
  }));
  const options = { zIndex: 3, opacity: RAIN_TOTAL_OPACITY };
  if (!webglSupported()) return paintedLayer(source, rainTotalTable(), options).layer;
  return staleOnlyWhileLoading(new TileLayer({ ...options, source, style: rainTotalStyle(), cacheSize: radarTileCache(64) }));
}

/** An area as it is drawn: what `lib/rainTotals.ts` judges, and its outline, longitude first. */
export interface DrawnArea extends HeavyRainAreaLike {
  outline: number[][][][];
}

const CASING = "rgba(255, 255, 255, 0.95)";
/** A notice: a solid line, cased in white so it stands on any total's colour. */
const NOTICE = [
  new Style({ stroke: new Stroke({ color: CASING, width: 5 }), fill: new Fill({ color: "rgba(255, 255, 255, 0.01)" }) }),
  new Style({ stroke: new Stroke({ color: "#b3124f", width: 2.5 }) }),
];
/** An area held back: a thin broken line, which claims less than a solid one. */
const HELD = [
  new Style({ stroke: new Stroke({ color: "rgba(17, 24, 39, 0.5)", width: 3 }), fill: new Fill({ color: "rgba(255, 255, 255, 0.01)" }) }),
  new Style({ stroke: new Stroke({ color: "rgba(255, 255, 255, 0.92)", width: 1.5, lineDash: [5, 5] }) }),
];
const ASKED = new Style({
  image: new CircleStyle({
    radius: 6,
    fill: new Fill({ color: "#ffffff" }),
    stroke: new Stroke({ color: "#111827", width: 2.5 }),
  }),
});

/** The heavy-rain areas of the window on screen, and the place asked about. */
export interface RainAreas<A extends DrawnArea> {
  layer: VectorLayer<VectorSource>;
  show(areas: readonly A[]): void;
  /** The area drawn at a pixel of the map this layer is on, if one is. */
  at(pixel: number[]): A | null;
  mark(place: { lat: number; lon: number } | null): void;
}

export function makeRainAreas<A extends DrawnArea>(): RainAreas<A> {
  const source: VectorSource = new VectorSource({ features: [] });
  const layer = new VectorLayer({
    source,
    zIndex: 90,
    style: (feature) => {
      if (feature.get("asked")) return ASKED;
      return isNotice(feature.get("area") as A) ? NOTICE : HELD;
    },
  });
  let marker: Feature | null = null;
  return {
    layer,
    show(areas) {
      source.clear(true);
      // Notices last, so theirs is the line on top where two areas touch.
      for (const area of [...areas].sort((a, b) => Number(isNotice(a)) - Number(isNotice(b)))) {
        const geometry = new MultiPolygon(area.outline).transform("EPSG:4326", "EPSG:3857");
        source.addFeature(new Feature({ geometry, area }));
      }
      if (marker) source.addFeature(marker);
    },
    at(pixel) {
      const map = layer.getMapInternal();
      if (!map) return null;
      const found = map.forEachFeatureAtPixel(pixel, (feature) => feature.get("area") as A | undefined, {
        layerFilter: (candidate) => candidate === layer,
        hitTolerance: 4,
      });
      return found ?? null;
    },
    mark(place) {
      if (marker) source.removeFeature(marker);
      marker = place ? new Feature({ geometry: new Point(fromLonLat([place.lon, place.lat])), asked: true }) : null;
      if (marker) source.addFeature(marker);
    },
  };
}
