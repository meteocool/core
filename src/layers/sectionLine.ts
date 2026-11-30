import Feature from "ol/Feature";
import LineString from "ol/geom/LineString";
import Point from "ol/geom/Point";
import VectorSource from "ol/source/Vector";
import VectorLayer from "ol/layer/Vector";
import Style from "ol/style/Style";
import Stroke from "ol/style/Stroke";
import Fill from "ol/style/Fill";
import CircleStyle from "ol/style/Circle";
import Text from "ol/style/Text";
import { fromLonLat } from "ol/proj";
import type { FeatureLike } from "ol/Feature";
import type { Map as OlMap } from "ol";
import { isDarkBasemap, watchBasemap } from "./casing";

/**
 * The line a cross-section is taken along, with a handle at each end.
 *
 * Drawn over everything on the flat map, since it is the reader's own mark:
 * a line in the section's accent, cased so it reads on radar and basemap
 * alike, and two discs labelled A and B that a finger can take hold of
 * (lib/SectionManager.ts moves them). While only the first point is placed,
 * one disc and no line: the next tap is the other end.
 */

/** Pixels from a handle's centre a press still takes hold of it: a thumb. */
export const HANDLE_HIT_PX = 22;

interface Palette {
  line: string;
  casing: string;
  fill: string;
  ink: string;
}

const LIGHT: Palette = { line: "#2a6fdb", casing: "rgba(255, 255, 255, 0.9)", fill: "#2a6fdb", ink: "#ffffff" };
const DARK: Palette = { line: "#5b9bff", casing: "rgba(17, 20, 26, 0.85)", fill: "#5b9bff", ink: "#ffffff" };

export interface SectionLine {
  layer: VectorLayer<VectorSource>;
  /** Show a line between two `[lon, lat]`s, or one end alone, or nothing. */
  set(from: [number, number] | null, to: [number, number] | null): void;
  /** Which handle, if any, is under a pixel of the map. */
  handleAt(map: OlMap, pixel: [number, number]): "from" | "to" | null;
}

export default function makeSectionLine(): SectionLine {
  const source: VectorSource = new VectorSource({ features: [] });
  let palette = LIGHT;
  let ends: { from: [number, number] | null; to: [number, number] | null } = { from: null, to: null };

  const lineStyle = (): Style[] => [
    new Style({ stroke: new Stroke({ color: palette.casing, width: 6, lineCap: "round" }) }),
    new Style({ stroke: new Stroke({ color: palette.line, width: 2.5, lineCap: "round" }) }),
  ];
  const handleStyle = (label: string): Style => new Style({
    image: new CircleStyle({
      radius: 11,
      fill: new Fill({ color: palette.fill }),
      stroke: new Stroke({ color: palette.casing, width: 2.5 }),
    }),
    text: new Text({ text: label, font: "600 11px system-ui, sans-serif", fill: new Fill({ color: palette.ink }) }),
    zIndex: 1,
  });

  const style = (feature: FeatureLike): Style | Style[] => {
    const handle = feature.get("handle") as "from" | "to" | undefined;
    return handle ? handleStyle(handle === "from" ? "A" : "B") : lineStyle();
  };

  const fill = () => {
    source.clear(true);
    const features: Feature[] = [];
    if (ends.from && ends.to) {
      features.push(new Feature({ geometry: new LineString([fromLonLat(ends.from), fromLonLat(ends.to)]) }));
    }
    for (const handle of ["from", "to"] as const) {
      const end = ends[handle];
      if (end) features.push(new Feature({ geometry: new Point(fromLonLat(end)), handle }));
    }
    source.addFeatures(features);
  };

  const layer = new VectorLayer({
    source,
    // Over the radar marks at 205: the reader's own line is the thing on top.
    zIndex: 210,
    style,
    updateWhileInteracting: true,
    updateWhileAnimating: true,
  });

  watchBasemap((basemap) => (isDarkBasemap(basemap) ? DARK : LIGHT), (next) => {
    palette = next;
    layer.changed();
  });

  return {
    layer,
    set(from, to) {
      ends = { from, to };
      fill();
    },
    handleAt(map, pixel) {
      let found: "from" | "to" | null = null;
      map.forEachFeatureAtPixel(
        pixel,
        (feature) => {
          const handle = feature.get("handle") as "from" | "to" | undefined;
          if (handle) {
            found = handle;
            return true;
          }
          return undefined;
        },
        { layerFilter: (candidate) => candidate === layer, hitTolerance: HANDLE_HIT_PX },
      );
      return found;
    },
  };
}
