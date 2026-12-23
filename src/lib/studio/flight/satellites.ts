/**
 * The weather satellites the flight's clouds are measured from
 * (cloudCover.ts), and where each stands in the sky over a place.
 *
 * All of them are geostationary: over the equator at one longitude, turning
 * with the earth, so where one stands follows from that longitude alone and
 * stays put. An operator holds one within about a tenth of a degree of its
 * slot, and that is how exactly it is placed here. A satellite in a lower
 * orbit would need its orbital elements, and is not one of these.
 */
import type { Vec3 } from "./view";

export interface Satellite {
  name: string;
  /** The longitude it stands over, degrees east. */
  lon: number;
}

const METEOSAT_12: Satellite = { name: "Meteosat-12", lon: 0 };
const GOES_19: Satellite = { name: "GOES-19", lon: -75.2 };

/** By the backend's name for what the clouds were read from (`CloudCoverFrame.source`). */
const BY_SOURCE: Readonly<Partial<Record<string, Satellite>>> = {
  "knmi-mtg-cpp": METEOSAT_12,
  "eumetsat-fci-ct": METEOSAT_12,
  "noaa-goes19-abi": GOES_19,
};

/** The satellite a picture of the clouds is from; null for a source not known here, which is not guessed at. */
export const satelliteOf = (source: string | undefined): Satellite | null => (source && BY_SOURCE[source]) || null;

const RADIANS = Math.PI / 180;
/** A geostationary orbit's radius, from the middle of the earth, km. */
const ORBIT_KM = 42_164.2;
/** The earth's ellipsoid (WGS 84): its radius at the equator, km, and its first eccentricity squared. */
const EQUATOR_KM = 6378.137;
const ECCENTRICITY = 0.00669438;

/** Where a satellite stands in the sky over a place. */
export interface SkyPlace {
  /** Which way, degrees clockwise from north, and how high over the horizon, degrees; below 0 under it. */
  azimuth: number;
  elevation: number;
  /** How far off it is, km. */
  distanceKm: number;
  /** The way to it: a unit north, east and down. */
  way: Vec3;
}

/** Where a satellite stands seen from a place at sea level; an aircraft's height moves it by less than its slot does. */
export function satelliteSeen(satellite: Pick<Satellite, "lon">, lon: number, lat: number): SkyPlace {
  const phi = lat * RADIANS;
  const apart = (satellite.lon - lon) * RADIANS;
  const across = EQUATOR_KM / Math.sqrt(1 - ECCENTRICITY * Math.sin(phi) ** 2);
  // From the place to the satellite, with the place's own meridian as the first axis.
  const x = ORBIT_KM * Math.cos(apart) - across * Math.cos(phi);
  const y = ORBIT_KM * Math.sin(apart);
  const z = -across * (1 - ECCENTRICITY) * Math.sin(phi);
  const distanceKm = Math.hypot(x, y, z);
  const north = (-Math.sin(phi) * x + Math.cos(phi) * z) / distanceKm;
  const east = y / distanceKm;
  const up = (Math.cos(phi) * x + Math.sin(phi) * z) / distanceKm;
  return {
    azimuth: (Math.atan2(east, north) / RADIANS + 360) % 360,
    elevation: Math.asin(Math.min(1, Math.max(-1, up))) / RADIANS,
    distanceKm,
    way: [north, east, -up],
  };
}

/** How far over the straight line to the satellite the beam to it bows, as a share of how far off the cloud is. */
const BOW = 0.3;

/**
 * The beam from a cloud to its satellite, as the eye sees it: `cloud` where
 * the cloud's pin is, metres north, east and down of the eye, and `way` to
 * the satellite. The point `t` of the way along it, 1 at the cloud and 0 at
 * the satellite, as a radar's beam has it (radarRays.ts).
 *
 * The satellite is so far off that every line to it from here is parallel,
 * so the beam ends in the sky exactly where the satellite stands. It leaves
 * the cloud steeper than that and bends over to it: an arc, whose lift is
 * never more than `BOW` of the cloud's distance and so nothing at all by the
 * time it is there. `t` runs evenly across the view, not along the metres.
 */
export function beamToSatellite(cloud: Vec3, way: Vec3): (t: number) => Vec3 {
  const far = Math.hypot(...cloud) || 1;
  return (t) => {
    // Far enough that where the cloud is makes no difference any more: the satellite's own place in the sky.
    if (t <= 0) return [way[0] * 1e12, way[1] * 1e12, way[2] * 1e12];
    const along = (1.5 * far * (1 - t)) / t;
    const lift = BOW * far * (1 - Math.exp(-along / far));
    return [cloud[0] + way[0] * along, cloud[1] + way[1] * along, cloud[2] + way[2] * along - lift];
  };
}
