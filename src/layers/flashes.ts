import MVT from "ol/format/MVT";
import Feature from "ol/Feature";
import type { FeatureLike } from "ol/Feature";
import Point from "ol/geom/Point";
import type { SimpleGeometry } from "ol/geom";
import VectorLayer from "ol/layer/Vector";
import VectorTileLayer from "ol/layer/VectorTile";
import { fromLonLat, toLonLat } from "ol/proj";
import VectorSource from "ol/source/Vector";
import VectorTileSource from "ol/source/VectorTile";
import { Circle, Fill, Stroke, Style } from "ol/style";
import type { FlashLayer } from "../api";
import { flashRadius, flashStrength } from "../lib/flashes";
import { tileBaseUrl } from "../urls";
import { imprintAttribution, satelliteAttribution } from "./attributions";
import { isDarkBasemap, watchBasemap } from "./casing";

/**
 * The satellites' lightning flashes over the radar map: a disc as large as
 * the ground each lit, fading over half an hour (lib/flashes.ts). Violet:
 * the strikes are yellow bolts, and the radar has it for the heaviest hail
 * alone, never as a ringed disc.
 *
 * Two layers hold them, each flash in one: a vector tile set the server
 * makes every few minutes, and the flashes that came since. A storm's discs
 * overlap by the hundred, so the layers are half transparent and not only the
 * discs: however many lie on each other, the radar shows through.
 */

/** The tile set's deepest zoom: past it, its tiles are drawn bigger. */
const TILE_MAX_ZOOM = 7;
/** Over the radar and one site's sweep (80 to 85), under every strike (90 to 120). */
const Z_INDEX = 87;
const OPACITY = 0.6;

interface Palette {
  fill: string;
  ring: string;
}

const LIGHT: Palette = { fill: "124, 77, 255", ring: "74, 30, 190" };
const DARK: Palette = { fill: "160, 130, 255", ring: "214, 200, 255" };

export interface FlashMapLayer {
  layers: [VectorTileLayer, VectorLayer<VectorSource>];
  setVisible(visible: boolean): void;
  /** Draw the newest answer, or nothing. */
  show(answer: FlashLayer | null): void;
}

export default function makeFlashLayer(): FlashMapLayer {
  let palette = LIGHT;
  let tileId: string | null = null;
  const styles = new Map<string, Style>();

  const style = (feature: FeatureLike, resolution: number): Style | undefined => {
    const strength = flashStrength(Date.now() - Number(feature.get("time")) * 1000);
    if (strength === 0) return undefined;
    const [x, y] = (feature.getGeometry() as SimpleGeometry).getFlatCoordinates();
    const radius = flashRadius(Number(feature.get("area")), resolution, toLonLat([x, y])[1]);
    const key = `${radius}:${strength}`;
    let found = styles.get(key);
    if (!found) {
      found = new Style({
        image: new Circle({
          radius,
          fill: new Fill({ color: `rgba(${palette.fill}, ${0.35 * strength})` }),
          stroke: new Stroke({ color: `rgba(${palette.ring}, ${strength})`, width: 1.25 }),
        }),
        // The newest on top.
        zIndex: Math.round(strength * 100),
      });
      styles.set(key, found);
    }
    return found;
  };

  const shared = { zIndex: Z_INDEX, opacity: OPACITY, visible: false, style };
  const newer = new VectorSource();
  const tiles = new VectorTileLayer({ ...shared, declutter: false });
  const latest = new VectorLayer({ ...shared, source: newer });
  const both = [tiles, latest] as const;

  watchBasemap((basemap) => (isDarkBasemap(basemap) ? DARK : LIGHT), (next) => {
    palette = next;
    styles.clear();
    both.forEach((layer) => layer.changed());
  });

  return {
    layers: [tiles, latest],
    setVisible(visible) {
      both.forEach((layer) => layer.setVisible(visible));
    },
    show(answer) {
      const credits = [...(answer?.sources ?? []).map(({ credit }) => satelliteAttribution(credit)), imprintAttribution];
      const next = answer?.tile_id ?? null;
      if (next !== tileId) {
        tileId = next;
        tiles.setSource(next
          ? new VectorTileSource({
            format: new MVT(),
            url: `${tileBaseUrl}/meteoradar/${next}/{z}/{x}/{y}.pbf`,
            maxZoom: TILE_MAX_ZOOM,
          })
          : null);
      }
      tiles.getSource()?.setAttributions(credits);
      newer.setAttributions(credits);
      newer.clear(true);
      const { time_ms: times, lon, lat, area_km2: areas } = answer?.newer ?? { time_ms: [], lon: [], lat: [], area_km2: [] };
      newer.addFeatures(times.map((time, i) => new Feature({
        geometry: new Point(fromLonLat([lon[i], lat[i]])), time: time / 1000, area: areas[i],
      })));
      // The same tiles again, a little older.
      tiles.changed();
    },
  };
}
