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
import { captionLift } from "../lib/measure";

/**
 * A line the reader draws on the flat map, with a handle at each end: the
 * one a cross-section is taken along, and, in the map's own ink with plain
 * handles and its length written on it, a measured one (`plain`).
 *
 * Drawn over everything on the flat map, since it is the reader's own mark:
 * a line in the section's accent, cased so it reads on radar and basemap
 * alike, and two discs labelled A and B that a finger can take hold of
 * (lib/SectionManager.ts moves them). While only the first point is placed,
 * one disc and no line: the next tap is the other end, anywhere within the
 * dashed ring around it, which is as far as a section goes. A handle pulled
 * past that shows the ring too.
 */

/** Pixels from a handle's centre a press still takes hold of it: a thumb. */
export const HANDLE_HIT_PX = 22;

interface Palette {
  line: string;
  casing: string;
  fill: string;
  ink: string;
  /** The ring, when what was asked for lies outside it. */
  refused: string;
}

const LIGHT: Palette = { line: "#2a6fdb", casing: "rgba(255, 255, 255, 0.9)", fill: "#2a6fdb", ink: "#ffffff", refused: "#d1373f" };
const DARK: Palette = { line: "#5b9bff", casing: "rgba(17, 20, 26, 0.85)", fill: "#5b9bff", ink: "#ffffff", refused: "#ff6b6b" };
const PLAIN_LIGHT: Palette = { ...LIGHT, line: "#1d2129", fill: "#1d2129" };
const PLAIN_DARK: Palette = { ...DARK, line: "#ffffff", fill: "#ffffff", ink: "#1d2129" };

export interface SectionLine {
  layer: VectorLayer<VectorSource>;
  /** Show a line between two `[lon, lat]`s, or one end alone, or nothing; `caption` stands on its middle. */
  set(from: [number, number] | null, to: [number, number] | null, caption?: string): void;
  /** Show the ring a line can end within, `[lon, lat]`s, or none; `refused` when a point outside it was asked for. */
  setReach(ring: [number, number][] | null, refused: boolean): void;
  /** Which handle, if any, is under a pixel of the map. */
  handleAt(map: OlMap, pixel: [number, number]): "from" | "to" | null;
}

export default function makeSectionLine({ plain = false } = {}): SectionLine {
  const source: VectorSource = new VectorSource({ features: [] });
  const [light, dark] = plain ? [PLAIN_LIGHT, PLAIN_DARK] : [LIGHT, DARK];
  let palette = light;
  let caption = "";
  let ends: { from: [number, number] | null; to: [number, number] | null } = { from: null, to: null };
  let reach: [number, number][] | null = null;
  let refused = false;

  const lineStyle = (): Style[] => [
    new Style({ stroke: new Stroke({ color: palette.casing, width: 6, lineCap: "round" }) }),
    new Style({ stroke: new Stroke({ color: palette.line, width: 2.5, lineCap: "round" }) }),
  ];
  const handleStyle = (label: string): Style => new Style({
    image: new CircleStyle({
      radius: plain ? 6 : 11,
      fill: new Fill({ color: palette.fill }),
      stroke: new Stroke({ color: palette.casing, width: 2.5 }),
    }),
    text: plain ? undefined : new Text({ text: label, font: "600 11px system-ui, sans-serif", fill: new Fill({ color: palette.ink }) }),
    zIndex: 1,
  });
  /**
   * The caption in a pill of the line's ink, clear of the line's own strokes:
   * on its middle, or over a line so short on the screen that the pill would
   * cover its ends.
   */
  const captionStyle = (span: [number, number]): Style => new Style({
    text: new Text({
      text: caption,
      offsetY: captionLift(caption, span),
      font: "700 13px system-ui, sans-serif",
      fill: new Fill({ color: palette.ink }),
      backgroundFill: new Fill({ color: palette.fill }),
      backgroundStroke: new Stroke({ color: palette.casing, width: 2, lineJoin: "round" }),
      padding: [5, 8, 4, 8],
      overflow: true,
    }),
    zIndex: 2,
  });

  const reachStyle = (): Style[] => [
    new Style({ stroke: new Stroke({ color: palette.casing, width: 4.5 }) }),
    new Style({
      stroke: new Stroke({ color: refused ? palette.refused : palette.line, width: refused ? 2.5 : 1.5, lineDash: [7, 6] }),
    }),
  ];

  const style = (feature: FeatureLike, resolution: number): Style | Style[] => {
    if (feature.get("reach")) return reachStyle();
    if (feature.get("caption")) {
      const [width, height] = feature.get("span") as [number, number];
      return captionStyle([width / resolution, height / resolution]);
    }
    const handle = feature.get("handle") as "from" | "to" | undefined;
    return handle ? handleStyle(handle === "from" ? "A" : "B") : lineStyle();
  };

  const fill = () => {
    source.clear(true);
    const features: Feature[] = [];
    if (reach) {
      features.push(new Feature({ geometry: new LineString(reach.map((point) => fromLonLat(point))), reach: true }));
    }
    if (ends.from && ends.to) {
      const line = new LineString([fromLonLat(ends.from), fromLonLat(ends.to)]);
      features.push(new Feature({ geometry: line }));
      const [west, south, east, north] = line.getExtent();
      if (caption) {
        features.push(new Feature({ geometry: new Point(line.getCoordinateAt(0.5)), caption: true, span: [east - west, north - south] }));
      }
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

  watchBasemap((basemap) => (isDarkBasemap(basemap) ? dark : light), (next) => {
    palette = next;
    layer.changed();
  });

  return {
    layer,
    set(from, to, text = "") {
      ends = { from, to };
      caption = text;
      fill();
    },
    setReach(ring, outside) {
      if (ring === reach && outside === refused) return;
      reach = ring;
      refused = outside;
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
