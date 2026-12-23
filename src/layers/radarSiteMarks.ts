import Feature from "ol/Feature";
import Point from "ol/geom/Point";
import VectorSource from "ol/source/Vector";
import VectorLayer from "ol/layer/Vector";
import Style from "ol/style/Style";
import Icon from "ol/style/Icon";
import { fromLonLat } from "ol/proj";
import type { FeatureLike } from "ol/Feature";
import { isDarkBasemap, watchBasemap } from "./casing";
import { RADAR_SITES, countryOf } from "../lib/radarSites";
import { isAbsent } from "./ground";
import type { ListedSite } from "../lib/siteSweeps";

/**
 * A mark on every radar there is: the way into site mode.
 *
 * Those the `/sweeps` listing names have sweeps to open, and tapping one
 * opens that radar's own sweep (App.svelte). Every other radar in the table
 * of them (`lib/radarSites.ts`) inside the listed box is drawn greyed: not
 * every network's sweeps are offered, and a radar can go quiet, so it has
 * nothing to open. Tapped, a greyed mark opens the radar's page, which says
 * so, rather than nothing at all.
 *
 * A small disc with a radar's dish drawn in it, unlike anything else on the
 * map, and decluttered among themselves only: France's and Germany's radars
 * stand closer than a finger at the zoom they appear from. The open site's
 * mark is drawn filled, so it reads as the one the map is showing.
 */

/** Below this the marks are clutter: a whole network fits in a thumb's width. */
export const MIN_ZOOM = 6;

/** Drawn at twice its size and scaled down, so it stays crisp on a retina screen. */
const RENDER_SCALE = 2;

interface Palette {
  fill: string;
  edge: string;
  ink: string;
  open: string;
  /** A greyed mark's dish: a radar with no sweeps to open. */
  muted: string;
}

const LIGHT: Palette = {
  fill: "rgba(255, 255, 255, 0.94)", edge: "rgba(17, 20, 26, 0.35)", ink: "#11141a", open: "#2a6fdb", muted: "rgba(17, 20, 26, 0.38)",
};
const DARK: Palette = {
  fill: "rgba(24, 28, 36, 0.92)", edge: "rgba(255, 255, 255, 0.35)", ink: "#f2f4f7", open: "#5b9bff", muted: "rgba(242, 244, 247, 0.4)",
};

/** How faint a greyed mark is: there, but plainly not like the others. */
const MUTED_OPACITY = 0.7;

/** A mark's look: the radar open in site mode, one with sweeps to open, or one with none. */
type Look = "open" | "listed" | "unavailable";

let palette = LIGHT;
const styles = new Map<string, Style>();

/** The mark as an SVG, 22x22 at 1x: a disc, a dish and its beam. */
function markSvg(look: Look): string {
  const s = RENDER_SCALE;
  const disc = look === "open" ? palette.open : palette.fill;
  const ink = { open: "#ffffff", listed: palette.ink, unavailable: palette.muted }[look];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${22 * s}" height="${22 * s}" viewBox="0 0 22 22">`
    + `<circle cx="11" cy="11" r="10" fill="${disc}" stroke="${palette.edge}"/>`
    + `<path d="M6 14.5 A6 6 0 0 1 14.5 6" fill="none" stroke="${ink}" stroke-width="1.8" stroke-linecap="round"/>`
    + `<path d="M8.5 13.5 L14 8" stroke="${ink}" stroke-width="1.6" stroke-linecap="round"/>`
    + `<circle cx="14.6" cy="7.4" r="1.4" fill="${ink}"/>`
    + `<path d="M7 16.5 L12 16.5" stroke="${ink}" stroke-width="1.6" stroke-linecap="round"/>`
    + "</svg>";
}

function markStyle(feature: FeatureLike): Style {
  const look: Look = feature.get("open") === true ? "open" : feature.get("unavailable") === true ? "unavailable" : "listed";
  const key = `${palette.fill}:${look}`;
  let style = styles.get(key);
  if (!style) {
    style = new Style({
      image: new Icon({
        src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markSvg(look))}`,
        scale: 1 / RENDER_SCALE,
        opacity: look === "unavailable" ? MUTED_OPACITY : 1,
      }),
      // The open site above the rest, so it never gives way in the declutter,
      // and a greyed one under them all, so it never hides one to open.
      zIndex: { open: 1, listed: 0, unavailable: -1 }[look],
    });
    styles.set(key, style);
  }
  return style;
}

export interface RadarSiteMarks {
  layer: VectorLayer<VectorSource>;
  /**
   * Replace the sites with the newest listing's, of this box (west, south,
   * east, north): every other radar inside it is drawn greyed.
   */
  setSites(sites: ListedSite[], bbox: readonly [number, number, number, number]): void;
  /** Which site is open, if any. */
  setOpen(site: string | null): void;
  /** A site the listing holds, by its code. */
  site(code: string): ListedSite | undefined;
}

export default function makeRadarSiteMarks(): RadarSiteMarks {
  const source: VectorSource = new VectorSource({ features: [] });
  const bySite = new Map<string, ListedSite>();
  /** The radars in the listed box that it does not name, by code. */
  let unlisted: [string, { lat: number; lon: number }][] = [];
  let open: string | null = null;

  const fill = () => {
    source.clear(true);
    source.addFeatures([
      ...[...bySite.values()].map((site) => new Feature({
        geometry: new Point(fromLonLat([site.lon, site.lat])),
        radarSite: site.site,
        open: site.site === open,
      })),
      ...unlisted.map(([code, site]) => new Feature({
        geometry: new Point(fromLonLat([site.lon, site.lat])),
        radarSite: code,
        unavailable: true,
      })),
    ]);
  };

  const layer = new VectorLayer({
    source,
    // Over the cloud tags at 203 and the tracked cells at 202: a radar is a
    // fixed place, and the open one is what the tray is about.
    zIndex: 205,
    minZoom: MIN_ZOOM,
    declutter: "radar-sites",
    style: markStyle,
  });

  watchBasemap((basemap) => (isDarkBasemap(basemap) ? DARK : LIGHT), (next) => {
    palette = next;
    styles.clear();
    layer.changed();
  });

  return {
    layer,
    setSites(sites, [west, south, east, north]) {
      bySite.clear();
      for (const site of sites) bySite.set(site.site, site);
      unlisted = Object.entries(RADAR_SITES).filter(([code, site]) => !bySite.has(code) && !isAbsent(countryOf(code))
        && site.lon >= west && site.lon <= east && site.lat >= south && site.lat <= north);
      fill();
    },
    setOpen(site) {
      if (site === open) return;
      open = site;
      fill();
    },
    site(code) {
      return bySite.get(code);
    },
  };
}
