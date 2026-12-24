import { fromLonLat } from "ol/proj";
import { containsCoordinate } from "ol/extent";
import {
  atRadarExtent4326, beRadarExtent4326, chRadarExtent4326, czRadarExtent4326, dkRadarExtent4326, dwdCoverageInv,
  dwdRadarExtent4326, eeRadarExtent4326, esRadarExtent4326, fiRadarExtent4326, frRadarExtent4326, hrRadarExtent4326,
  huRadarExtent4326, ieRadarExtent4326, isRadarExtent4326, ltRadarExtent4326, mtRadarExtent4326, nlRadarExtent4326,
  noRadarExtent4326, plRadarExtent4326, roRadarExtent4326, seRadarExtent4326, skRadarExtent4326, usRadarExtent4326,
} from "./extents";
import { groundOf } from "./ground";
import { insideRings, networkAt } from "./networkAt";
import type { CountryNetwork } from "../api/events";
import type { Coverage, DomainCoverage, Extent4326 } from "../lib/status";

/**
 * Each domain's ground, as lib/status.ts asks for it: the ground the map
 * draws that domain's radar on. A network's is its exclusive coverage, the
 * shape its layer is cut to (ground.ts); Germany's
 * is DWD's reach less every network's, which is where DWD's tiles draw.
 */
const ground = (extent: Extent4326, network: CountryNetwork): DomainCoverage => {
  const box = fromExtent4326(extent);
  return {
    extent,
    covers: (lon, lat) => {
      const point = fromLonLat([lon, lat]);
      return containsCoordinate(box, point) && insideRings(groundOf(network), point);
    },
  };
};

function fromExtent4326([west, south, east, north]: Extent4326): number[] {
  return [...fromLonLat([west, south]), ...fromLonLat([east, north])];
}

const box = (extent: Extent4326): DomainCoverage => ({ extent, covers: () => true });

/* DWD's reach, the hole in the wash a forecast step draws (dwd.ts). */
const dwdReach = [dwdCoverageInv.getLinearRing(1)!.getCoordinates()];

export const STATUS_COVERAGE: Coverage = {
  de: {
    extent: dwdRadarExtent4326,
    covers: (lon, lat) => insideRings(dwdReach, fromLonLat([lon, lat])) && networkAt(lat, lon) === undefined,
  },
  ch: ground(chRadarExtent4326, "ch"),
  fr: ground(frRadarExtent4326, "fr"),
  cz: ground(czRadarExtent4326, "cz"),
  pl: ground(plRadarExtent4326, "pl"),
  be: ground(beRadarExtent4326, "be"),
  sk: ground(skRadarExtent4326, "sk"),
  lt: ground(ltRadarExtent4326, "lt"),
  ee: ground(eeRadarExtent4326, "ee"),
  ie: ground(ieRadarExtent4326, "ie"),
  hr: ground(hrRadarExtent4326, "hr"),
  dk: ground(dkRadarExtent4326, "dk"),
  nl: ground(nlRadarExtent4326, "nl"),
  fi: ground(fiRadarExtent4326, "fi"),
  se: ground(seRadarExtent4326, "se"),
  no: ground(noRadarExtent4326, "no"),
  hu: ground(huRadarExtent4326, "hu"),
  is: ground(isRadarExtent4326, "is"),
  mt: ground(mtRadarExtent4326, "mt"),
  at: ground(atRadarExtent4326, "at"),
  ro: ground(roRadarExtent4326, "ro"),
  es: ground(esRadarExtent4326, "es"),
  us: ground(usRadarExtent4326, "us"),
  // The boxes the satellites' flashes are shown in.
  "satellite_lightning/eu": box([-30, 27, 45, 72]),
  "satellite_lightning/us": box([-131, 20, -60, 55]),
};

/** Whether one of these domains' ground is at a point: the networks' own, or Germany's. */
export function drawnByDomains(domains: readonly string[], lon: number, lat: number): boolean {
  return domains.some((domain) => STATUS_COVERAGE[domain]?.covers(lon, lat) ?? false);
}
