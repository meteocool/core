import { fromLonLat } from "ol/proj";
import { containsCoordinate } from "ol/extent";
import type { Extent } from "ol/extent";
import {
  atRadarExtent, beRadarExtent, chRadarExtent, czRadarExtent, dkRadarExtent, eeRadarExtent, esRadarExtent,
  fiRadarExtent, frRadarExtent, hrRadarExtent, huRadarExtent, ieRadarExtent, isRadarExtent, ltRadarExtent,
  mtRadarExtent, nlRadarExtent, noRadarExtent, plRadarExtent, roRadarExtent, seRadarExtent, skRadarExtent,
  usRadarExtent,
} from "./extents";
import { NETWORK_CODES, groundOf } from "./ground";
import type { CountryNetwork } from "../api/events";

/**
 * Whether a point lies inside a set of rings, under the nonzero rule.
 *
 * The coverage is wound for this rule and the canvas clip fills with it, so a
 * point counts as a network's exactly where that network's pixels are drawn.
 */
export function insideRings(rings: number[][][], [x, y]: number[]): boolean {
  let winding = 0;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      // Read by index, and the few edges at the point's height first: a settled pan walks two million
      // edges, and `const [x1, y1] = ring[j]` alone made Chromium take 17 times as long over them.
      const y1 = ring[j][1];
      const y2 = ring[i][1];
      if ((y1 <= y) === (y2 <= y)) continue;
      const x1 = ring[j][0];
      const x2 = ring[i][0];
      const side = (x2 - x1) * (y - y1) - (x - x1) * (y2 - y1);
      if (y1 <= y && y2 > y && side > 0) winding += 1;
      else if (y1 > y && y2 <= y && side < 0) winding -= 1;
    }
  }
  return winding !== 0;
}

/**
 * Which network the map draws at a point, if any draws there but DWD.
 *
 * The forecast strip asks the backend to sample its past from this network,
 * since the bars have to show the radar the map draws under the finger.
 * The coverages overlap by nothing, so at most one matches.
 */
export function networkAt(lat: number, lon: number): CountryNetwork | undefined {
  const point = fromLonLat([lon, lat]);
  return NETWORK_CODES.find((network) => insideRings(groundOf(network), point));
}

/** Each network's grid rectangle, which its coverage lies inside: a cheap first test. */
const EXTENT: Record<CountryNetwork, Extent> = {
  ch: chRadarExtent, fr: frRadarExtent, cz: czRadarExtent, pl: plRadarExtent, be: beRadarExtent, sk: skRadarExtent,
  lt: ltRadarExtent, ee: eeRadarExtent, ie: ieRadarExtent, hr: hrRadarExtent, dk: dkRadarExtent, nl: nlRadarExtent,
  fi: fiRadarExtent, se: seRadarExtent, no: noRadarExtent, hu: huRadarExtent, is: isRadarExtent, mt: mtRadarExtent,
  at: atRadarExtent, ro: roRadarExtent, es: esRadarExtent,
  us: usRadarExtent,
};

/**
 * Whether one of these networks draws at a point, in EPSG:3857: inside the
 * ground its layers are cut to. Where meteocool's nowcast covers, for the
 * player's "no forecast here" (lib/nowcast.ts).
 */
export function drawnByAny(networks: readonly CountryNetwork[], point: number[]): boolean {
  return networks.some((network) => containsCoordinate(EXTENT[network], point) && insideRings(groundOf(network), point));
}
