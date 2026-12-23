/**
 * The weather satellites the clouds' map is made from, for the page about
 * them (components/SatelliteInfo.svelte): what each is, in numbers its
 * operator or builder publishes, and which half of the earth it sees.
 */

export type SatelliteId = "meteosat-12" | "goes-19";

export interface WeatherSatellite {
  id: SatelliteId;
  name: string;
  operator: string;
  builder: string;
  /** The day it was launched, `YYYY-MM-DD`, on what and from where. */
  launched: string;
  rocket: string;
  site: string;
  /** The month its pictures became the ones to use, `YYYY-MM`. */
  service: string;
  /** The longitude it stands over, degrees east. */
  lon: number;
  /** Tonnes at launch, and how many of them were fuel. */
  massT: number;
  fuelT: number;
  /** Metres; `folded` where only its size on the rocket is published. */
  size: readonly [number, number, number];
  folded: boolean;
  powerKw: number;
  /** Its camera, and the smallest thing it tells apart straight below, km: in its sharpest light and in the infrared. */
  camera: string;
  channels: number;
  detailKm: readonly [number, number];
  /** Minutes between two pictures of the whole earth, and of the area this map takes from it where that is seen more often. */
  everyMin: number;
  areaEveryMin: number | null;
  /** The pictures a second of its lightning camera. */
  lightningHz: number;
  lifeYears: number;
  /** Where the numbers are from. */
  sources: readonly { label: string; url: string }[];
}

export const WEATHER_SATELLITES: readonly WeatherSatellite[] = [
  {
    id: "meteosat-12",
    name: "Meteosat-12",
    operator: "EUMETSAT",
    builder: "Thales Alenia Space, OHB",
    launched: "2022-12-13",
    rocket: "Ariane 5",
    site: "Kourou",
    service: "2024-12",
    lon: 0,
    massT: 3.8,
    fuelT: 2,
    size: [2.3, 2.8, 5.2],
    folded: true,
    powerKw: 2,
    camera: "FCI",
    channels: 16,
    detailKm: [1, 2],
    everyMin: 10,
    areaEveryMin: null,
    lightningHz: 1000,
    lifeYears: 8.5,
    sources: [
      { label: "ESA", url: "https://www.esa.int/Applications/Observing_the_Earth/Meteorological_missions/meteosat_third_generation/Facts_and_figures" },
      { label: "WMO OSCAR", url: "https://space.oscar.wmo.int/satellites/view/meteosat_12" },
      { label: "eoPortal", url: "https://www.eoportal.org/satellite-missions/meteosat-third-generation" },
    ],
  },
  {
    id: "goes-19",
    name: "GOES-19",
    operator: "NOAA",
    builder: "Lockheed Martin",
    launched: "2024-06-25",
    rocket: "Falcon Heavy",
    site: "Kennedy Space Center",
    service: "2025-04",
    lon: -75.2,
    massT: 5,
    fuelT: 2.1,
    size: [6.1, 5.6, 3.9],
    folded: false,
    powerKw: 4,
    camera: "ABI",
    channels: 16,
    detailKm: [0.5, 2],
    everyMin: 10,
    areaEveryMin: 5,
    lightningHz: 500,
    lifeYears: 15,
    sources: [
      { label: "NOAA", url: "https://www.nesdis.noaa.gov/our-satellites/currently-flying/goes-east-west/goes-r-series-spacecraft-instruments" },
      { label: "NOAA (ABI)", url: "https://www.nesdis.noaa.gov/our-satellites/currently-flying/goes-east-west/abi-scan-mode-information-and-channel-summary" },
      { label: "WMO OSCAR", url: "https://space.oscar.wmo.int/satellites/view/goes_19" },
      { label: "Wikipedia", url: "https://en.wikipedia.org/wiki/GOES-19" },
    ],
  },
];

/** How far round the earth one longitude is from another, degrees. */
const apart = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/** The satellite that stands nearest to a place, which is the one its clouds are seen by; without a place, the first. */
export function satelliteFor(lon: number | null | undefined): SatelliteId {
  if (lon === null || lon === undefined || !Number.isFinite(lon)) return WEATHER_SATELLITES[0].id;
  return WEATHER_SATELLITES.reduce((best, one) => (apart(one.lon, lon) < apart(best.lon, lon) ? one : best)).id;
}

/** The earth's radius at the equator, and how high over it a satellite keeps pace with its turn, km. */
export const EARTH_KM = 6378;
export const HEIGHT_KM = 35_786;

/** How far from the point below it a geostationary satellite sees, degrees round the earth: to where its line of sight grazes the ground. */
export const SEES_DEG = (Math.acos(EARTH_KM / (EARTH_KM + HEIGHT_KM)) * 180) / Math.PI;

/** The standard atmosphere's temperature, °C, at a height over the sea, km: what the example of a cloud's height is read from. */
export const airAt = (km: number): number => 15 - 6.5 * Math.min(km, 11);

/** The height at which that air is so cold, km. */
export const heightOf = (celsius: number): number => (15 - celsius) / 6.5;
