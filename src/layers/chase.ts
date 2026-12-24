import Feature from "ol/Feature";
import LineString from "ol/geom/LineString";
import Point from "ol/geom/Point";
import VectorSource from "ol/source/Vector";
import VectorLayer from "ol/layer/Vector";
import Style from "ol/style/Style";
import Stroke from "ol/style/Stroke";
import Text from "ol/style/Text";
import Fill from "ol/style/Fill";
import CircleStyle from "ol/style/Circle";
import { fromLonLat } from "ol/proj";
import type { FeatureLike } from "ol/Feature";
import { DARK_CASING, DARK_INK, LIGHT_CASING, LIGHT_INK, isDarkBasemap, watchBasemap } from "./casing";
import { lineFrom, ringAround } from "../lib/greatCircle";
import type { LonLat } from "../lib/greatCircle";
import { groundResolution } from "../lib/rangeRings";
import { tickLabel, tickSpacingPx, trackDetail } from "../lib/stormTrack";
import type { StormTrack } from "../lib/stormTrack";
import { currentLocale } from "../locale/t";

/**
 * What storm chasing mode draws over the radar map (lib/ChaseManager.ts says
 * when): where each storm is headed, with the time at every quarter of an
 * hour; rings of distance round the reader; and a ruler from the reader to a
 * point they chose.
 *
 * The tracks are in the map's ink, dashed, and not in the storms' colours: a
 * storm's path behind it is what the radar saw, and this is only its motion
 * drawn forward. The rings and the ruler are in the blue of the reader's own
 * dot, since they are about the reader.
 */

interface Palette {
  ink: string;
  casing: string;
}

const LIGHT: Palette = { ink: DARK_INK, casing: LIGHT_CASING };
const DARK: Palette = { ink: LIGHT_INK, casing: DARK_CASING };

/** The reader's dot's blue (lib/LayerManager.ts), and its halo for text. */
const READER = "rgba(4, 142, 249, 0.85)";
const READER_TEXT = "#0570c9";
const FONT = "600 11px -apple-system, system-ui, sans-serif";

export interface Ruler {
  /** From the reader, as [lon, lat]. */
  from: LonLat;
  bearingDeg: number;
  groundM: number;
  /** What it says at its far end. */
  label: string;
}

export interface ChaseLayer {
  layers: VectorLayer<VectorSource>[];
  setVisible(visible: boolean): void;
  /** The storms' tracks, replacing those drawn. */
  setTracks(tracks: readonly StormTrack[]): void;
  /** Rings of these radii round a place, or none. */
  setRings(centre: LonLat | null, radiiKm: readonly number[]): void;
  setRuler(ruler: Ruler | null): void;
}

export default function makeChaseLayer(): ChaseLayer {
  let palette = LIGHT;
  const styles = new Map<string, Style | Style[]>();
  const cached = <T extends Style | Style[]>(key: string, make: () => T): T => {
    let found = styles.get(key) as T | undefined;
    if (!found) {
      found = make();
      styles.set(key, found);
    }
    return found;
  };

  const trackStyle = (feature: FeatureLike, resolution: number): Style | Style[] | undefined => {
    if (feature.get("kind") === "line") {
      return cached("line", () => [
        new Style({ stroke: new Stroke({ color: palette.casing, width: 4 }) }),
        new Style({ stroke: new Stroke({ color: palette.ink, width: 1.5, lineDash: [6, 5] }) }),
      ]);
    }
    // A mark: drawn, and labelled, as the scale has room for.
    const spacing = tickSpacingPx(Number(feature.get("speed")), groundResolution(resolution, Number(feature.get("lat"))));
    const detail = trackDetail(spacing);
    if (!detail.ticks) return undefined;
    const label = detail.labelled.includes(Number(feature.get("lead"))) ? String(feature.get("label")) : "";
    return cached(`tick:${label}`, () => new Style({
      image: new CircleStyle({
        radius: 3,
        fill: new Fill({ color: palette.ink }),
        stroke: new Stroke({ color: palette.casing, width: 2 }),
      }),
      text: label ? new Text({
        text: label,
        font: FONT,
        fill: new Fill({ color: palette.ink }),
        stroke: new Stroke({ color: palette.casing, width: 3 }),
        offsetY: -11,
      }) : undefined,
    }));
  };

  const readerStyle = (feature: FeatureLike): Style | Style[] => {
    const label = feature.get("label") as string | undefined;
    if (label) {
      return cached(`reader:${label}`, () => new Style({
        text: new Text({
          text: label,
          font: FONT,
          fill: new Fill({ color: isDarkPalette() ? "#8cc8ff" : READER_TEXT }),
          stroke: new Stroke({ color: palette.casing, width: 3 }),
          offsetY: feature.get("kind") === "ruler" ? -12 : 0,
        }),
      }));
    }
    if (feature.get("kind") === "ruler") {
      return cached("ruler", () => [
        new Style({ stroke: new Stroke({ color: palette.casing, width: 5 }) }),
        new Style({ stroke: new Stroke({ color: READER, width: 2 }) }),
      ]);
    }
    return cached("ring", () => new Style({ stroke: new Stroke({ color: READER, width: 1.25, lineDash: [4, 4] }) }));
  };
  const isDarkPalette = () => palette === DARK;

  const trackSource = new VectorSource();
  const ringSource = new VectorSource();
  const rulerSource = new VectorSource();
  // The rings and the ruler with the beam rings (86), under the radars' marks;
  // the tracks just under the storms' own marks, which start at 200.
  const rings = new VectorLayer({ source: ringSource, zIndex: 87, style: readerStyle, visible: false });
  const ruler = new VectorLayer({ source: rulerSource, zIndex: 88, style: readerStyle, visible: false });
  const tracks = new VectorLayer({
    source: trackSource, zIndex: 195, style: trackStyle, visible: false, updateWhileAnimating: true, updateWhileInteracting: true,
  });
  const layers = [rings, ruler, tracks];
  rings.set("kind", "chaseRings");
  ruler.set("kind", "chaseRuler");
  tracks.set("kind", "chaseTracks");

  watchBasemap((basemap) => (isDarkBasemap(basemap) ? DARK : LIGHT), (next) => {
    palette = next;
    styles.clear();
    layers.forEach((layer) => layer.changed());
  });

  let ringKey = "";

  return {
    layers,
    setVisible(visible) {
      layers.forEach((layer) => layer.setVisible(visible));
    },
    setTracks(drawn) {
      // Asked for on every frame of a playback, where there are none.
      if (!drawn.length && !trackSource.getFeatures().length) return;
      // The labels are of the moment: none is worth keeping past its drawing.
      for (const key of [...styles.keys()]) if (key.startsWith("tick:")) styles.delete(key);
      trackSource.clear(true);
      const locale = currentLocale();
      const features: Feature[] = [];
      for (const track of drawn) {
        features.push(new Feature({ kind: "line", geometry: new LineString(track.line.map((point) => fromLonLat(point))) }));
        for (const tick of track.ticks) {
          features.push(new Feature({
            kind: "tick",
            lead: tick.leadMinutes,
            label: tickLabel(tick.at, locale),
            speed: track.speedKmh,
            lat: tick.coordinates[1],
            geometry: new Point(fromLonLat(tick.coordinates)),
          }));
        }
      }
      trackSource.addFeatures(features);
      trackSource.changed();
    },
    setRings(centre, radiiKm) {
      const key = centre ? `${centre[0].toFixed(5)}:${centre[1].toFixed(5)}:${radiiKm.join(",")}` : "";
      if (key === ringKey) return;
      ringKey = key;
      ringSource.clear(true);
      if (centre) {
        for (const km of radiiKm) {
          const points = ringAround(centre[0], centre[1], km * 1000).map((point) => fromLonLat(point));
          ringSource.addFeature(new Feature({ kind: "ring", geometry: new LineString(points) }));
          // Labelled at the ring's northernmost point, as the beam rings are.
          ringSource.addFeature(new Feature({ kind: "ring", geometry: new Point(points[0]), label: `${km} km` }));
        }
      }
      ringSource.changed();
    },
    setRuler(next) {
      rulerSource.clear(true);
      if (next) {
        const points = lineFrom(next.from[0], next.from[1], next.bearingDeg, next.groundM).map((point) => fromLonLat(point));
        rulerSource.addFeature(new Feature({ kind: "ruler", geometry: new LineString(points) }));
        rulerSource.addFeature(new Feature({ kind: "ruler", geometry: new Point(points[points.length - 1]), label: next.label }));
      }
      rulerSource.changed();
    },
  };
}
