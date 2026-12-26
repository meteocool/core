/**
 * Turning a tapped coordinate into a place name for the forecast strip's
 * title, and a typed place name into coordinates for the place search.
 *
 * One provider: meteocool's own Nominatim (see urls.ts). It holds the OSM
 * planet imported at Nominatim's `admin` style (administrative boundaries and
 * places, no streets and no addresses), which is all a panel title ever
 * wanted, and self-hosting it means no key, no rate limit and no third party
 * watching where people tap.
 *
 * Where it has no answer, nobody else is asked. It returns nothing at all a
 * few kilometres offshore, which on a rain radar is an ordinary place to tap;
 * every caller then shows its title without a place in it.
 *
 * Not Open-Meteo, which was the original ask: their geocoding API only goes
 * forwards. /v1/search wants a `name` and refuses coordinates, /v1/get wants an
 * id, and there is no /v1/reverse. All three answer 404 or "No value found at
 * 'name'". The proximity search exists in their source and is commented out.
 *
 * Everything provider-shaped is in this file: the request, the response
 * shape, and the one function that maps it onto the fields a label is built
 * from. Swapping the provider is those three, and `searchPlaces` at the end.
 */

import { geocodingUrl } from "../urls";
import { tracked } from "./progress";
import { timedFetch } from "./timedFetch";

/** The fields a label is built from, mapped from Nominatim's address in asPlace(). */
interface Place {
  city?: string;
  locality?: string;
  principalSubdivision?: string;
  countryName?: string;
  /** The Landkreis or its equivalent: what a storm tens of kilometres across is over. */
  county?: string;
}

/**
 * Coarse enough that panning a few hundred metres and tapping again is a hit,
 * fine enough that neighbouring towns are separate entries. 3 decimals is
 * roughly 100m at these latitudes.
 */
const cacheKey = (lat: number, lon: number, language: string, scale: string) => (
  `${lat.toFixed(3)},${lon.toFixed(3)},${language},${scale}`
);

const cache = new Map<string, unknown>();
const CACHE_MAX = 200;

/**
 * The one request that matters is the latest one; the rest are stale taps.
 *
 * Per caller, not one for the whole app: the forecast strip, the lightning
 * chart and a storm's panel all look places up, often in the same second
 * (opening a storm moves the camera, which re-titles the lightning chart), and
 * with a single slot each new lookup aborted whichever other panel's was still
 * on its way, and that panel was left without its name.
 */
const inFlight = new Map<string, AbortController>();

/**
 * How much ground the label has to cover.
 *
 * "local" is a point: the city is what someone reading a weather panel wants
 * ("Hanover", not "Mitte, Hanover, Lower Saxony, Germany").
 *
 * The others are for a viewport, where the city under the centre pixel is a
 * poor name for everything on screen. Zoomed out far enough that the box spans
 * a state, the state is the right answer, and further out still, the country.
 */
export type GeocodeScale = "local" | "regional" | "country";

const ORDER: Record<GeocodeScale, Array<keyof Place>> = {
  local: ["city", "locality", "principalSubdivision", "countryName"],
  regional: ["principalSubdivision", "city", "countryName"],
  country: ["countryName", "principalSubdivision"],
};

/**
 * Nominatim answers at whatever level its `zoom` asks for, so asking for the
 * street level it does not have wastes the lookup. These are the three levels
 * ORDER above reads: a settlement, a state, a country.
 */
const NOMINATIM_ZOOM: Record<GeocodeScale, number> = {
  local: 12,
  regional: 8,
  country: 3,
};

function pickLabel(place: Place, scale: GeocodeScale): string | null {
  for (const field of ORDER[scale]) {
    const value = place[field]?.trim();
    if (value) return value;
  }
  return null;
}

/** What Nominatim's jsonv2 format returns, of which this reads the address. */
interface NominatimResponse {
  error?: string;
  address?: NominatimAddress;
}

interface NominatimAddress {
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  hamlet?: string;
  suburb?: string;
  county?: string;
  state?: string;
  country?: string;
}

/**
 * OSM has no single "the settlement here" tag, so a place arrives as whichever
 * of city/town/village/municipality fits its size. They are alternatives, not a
 * hierarchy, and exactly one of them is normally present.
 */
function asPlace(body: NominatimResponse): Place | null {
  const address = body.address;
  if (!address) return null;
  return {
    city: address.city ?? address.town ?? address.village ?? address.municipality,
    locality: address.suburb ?? address.hamlet,
    principalSubdivision: address.state ?? address.county,
    countryName: address.country,
    county: address.county,
  };
}

async function fromNominatim(
  lat: number,
  lon: number,
  language: string,
  zoom: number,
  signal: AbortSignal,
): Promise<Place | null> {
  if (!geocodingUrl) return null;
  const query = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    format: "jsonv2",
    zoom: String(zoom),
    "accept-language": language,
  });
  const response = await timedFetch(`${geocodingUrl}/reverse?${query}`, { signal });
  // Thrown, not null: a null answer is cached as "nothing here", and a 502 or
  // a 429 is not that, and the place would have stayed nameless all session.
  if (!response.ok) throw new Error(`nominatim ${response.status}`);
  // A point with nothing around it is a 200 carrying `{"error": "Unable to
  // geocode"}`, not a 404, so the body has to be read to know there was a miss.
  return asPlace(await response.json() as NominatimResponse);
}

/**
 * One lookup, cached, on its caller's own slot, never rejecting.
 *
 * `read` turns the place into the answer, or null when that place does not
 * hold what the caller wants. A miss is cached like an answer; a failed
 * request is not, so the next tap there asks again.
 */
async function lookUp<T>(
  lat: number,
  lon: number,
  language: string,
  kind: string,
  zoom: number,
  channel: string,
  read: (place: Place) => T | null,
): Promise<T | null> {
  // Some locales arrive as "de-DE"; the API takes the bare language.
  const lang = language.slice(0, 2).toLowerCase();
  const key = cacheKey(lat, lon, lang, kind);
  const cached = cache.get(key);
  if (cached !== undefined) return cached as T | null;

  inFlight.get(channel)?.abort();
  const controller = new AbortController();
  inFlight.set(channel, controller);

  return tracked("geocode", async () => {
    try {
      const place = await fromNominatim(lat, lon, lang, zoom, controller.signal);
      const answer = place ? read(place) : null;

      // Oldest out first. A session that taps 200 distinct places has long since
      // stopped caring about the first one.
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
      cache.set(key, answer);
      return answer;
    } catch {
      // Aborted, offline, rate-limited, malformed: all the same to the caller,
      // and none of them cached.
      return null;
    } finally {
      if (inFlight.get(channel) === controller) inFlight.delete(channel);
    }
  });
}

/**
 * The place at these coordinates, or null when there is no answer worth
 * showing. Never throws and never rejects: a missing label is a cosmetic loss,
 * and the strip has a title without one.
 *
 * `channel` names the caller: a newer lookup cancels an older one on the same
 * channel only.
 */
export function reverseGeocode(
  lat: number,
  lon: number,
  language = "en",
  scale: GeocodeScale = "local",
  channel = "place",
): Promise<string | null> {
  return lookUp(lat, lon, language, scale, NOMINATIM_ZOOM[scale], channel, (place) => pickLabel(place, scale));
}

/** Where someone is: the settlement, and the district of it they are in. */
export interface NearPlace {
  name: string;
  /** The suburb or quarter; null in a village, or where there is none to name. */
  district: string | null;
}

/**
 * The player's title: the settlement, and the district under it for a panel
 * with room to say so. Not the street: the geocoder is imported without
 * streets, so the district is as close as a lookup gets.
 */
export function nearPlace(
  lat: number,
  lon: number,
  language = "en",
  channel = "place",
): Promise<NearPlace | null> {
  return lookUp(lat, lon, language, "near", NOMINATIM_ZOOM.local, channel, (place) => {
    const name = pickLabel(place, "local");
    if (!name) return null;
    const district = place.locality?.trim();
    return { name, district: district && district !== name ? district : null };
  });
}

/**
 * The settlement and its country, "Munich, Germany", for a flight that
 * crosses borders. One of them alone where that is all there is.
 */
export function placeInCountry(
  lat: number,
  lon: number,
  language = "en",
  channel = "place",
): Promise<string | null> {
  return lookUp(lat, lon, language, "in-country", NOMINATIM_ZOOM.local, channel, (place) => {
    const name = pickLabel(place, "local");
    const country = place.countryName?.trim();
    return name && country && country !== name ? `${name}, ${country}` : name;
  });
}

/** Where a storm is: the settlement under its peak, and the county and state it is in. */
export interface StormPlace {
  name: string;
  /** The Landkreis and state, or whichever of them there is; null for neither. */
  area: string | null;
}

/**
 * The name for a storm, which is not the name for a tapped point.
 *
 * A storm is tens of kilometres across, so the town under its peak alone
 * undersells it and the state alone says nothing; the Landkreis is the
 * scale a reader places a storm by, and it goes under the town. Offshore
 * there is no name, and the storm's panel keeps its own title.
 */
export function stormPlace(lat: number, lon: number, language = "en"): Promise<StormPlace | null> {
  return lookUp(lat, lon, language, "storm", NOMINATIM_ZOOM.local, "storm", (place) => {
    const name = pickLabel(place, "local");
    if (!name) return null;
    // A county named after its town ("Region Hannover" under "Hannover") and a
    // city that is its own county both repeat the name; the state still helps.
    const area = [place.county, place.principalSubdivision]
      .map((part) => part?.trim())
      .filter((part): part is string => Boolean(part) && part !== name && !(part as string).endsWith(` ${name}`));
    return { name, area: [...new Set(area)].join(", ") || null };
  });
}

/** The scale a map at this zoom is showing. */
export function scaleForZoom(zoom: number): GeocodeScale {
  if (zoom >= 9) return "local";
  if (zoom >= 6) return "regional";
  return "country";
}

/** A place a search found. */
export interface FoundPlace {
  name: string;
  /** The county, state and country it is in, to tell one Neustadt from another; empty when unknown. */
  area: string;
  lat: number;
  lon: number;
}

/** One hit of Nominatim's /search, of which this reads these. */
interface NominatimHit {
  lat: string;
  lon: string;
  name?: string;
  addresstype?: string;
  address?: NominatimAddress;
}

/** The parts of the world there is radar for, as west, south, east, north. */
const SEARCHED = {
  europe: [-25, 34, 45, 72],
  northAmerica: [-170, 15, -50, 72],
} as const;

/** West of this the map is over North America, and its places come first. */
const MID_ATLANTIC = -37;

/** Asked for, and shown: some hits are dropped or are the same place twice. */
const HITS_ASKED = 12;
const HITS_SHOWN = 6;

/** A region has no one point to ask the radar about. */
const TOO_WIDE = new Set(["county", "state", "province", "region", "country"]);

const inBox = (lat: number, lon: number, [west, south, east, north]: readonly number[]): boolean => (
  lon >= west && lon <= east && lat >= south && lat <= north
);

/** Nominatim's hits as places, best first: where there is radar, and each once. */
export function asFoundPlaces(hits: readonly NominatimHit[]): FoundPlace[] {
  const found = new Map<string, FoundPlace>();
  for (const hit of hits) {
    const [lat, lon] = [Number(hit.lat), Number(hit.lon)];
    const name = hit.name?.trim();
    if (!name || TOO_WIDE.has(hit.addresstype ?? "")) continue;
    if (!Object.values(SEARCHED).some((box) => inBox(lat, lon, box))) continue;
    const { county, state, country } = hit.address ?? {};
    const area = [...new Set([county, state, country].map((part) => part?.trim()))]
      .filter((part) => part && part !== name)
      .join(", ");
    // A city, its centre and its old town are separate hits under one name.
    const key = `${name}|${area}`;
    if (!found.has(key)) found.set(key, { name, area, lat, lon });
  }
  return [...found.values()].slice(0, HITS_SHOWN);
}

/**
 * The places called `query`, best first, in the reader's language.
 *
 * Those of the continent the map is over come first. Not of the view alone:
 * a hamlet called Paris inside it then hid the city outside it.
 *
 * Whole names only: "Hamb" does not find Hamburg. Rejects when the request
 * fails or is called off, which is not the same as nothing found.
 */
export async function searchPlaces(
  query: string,
  language: string,
  mapLon: number | null,
  signal: AbortSignal,
): Promise<FoundPlace[]> {
  const near = mapLon !== null && mapLon < MID_ATLANTIC ? "northAmerica" : "europe";
  const lang = language.slice(0, 2).toLowerCase();
  const key = `search,${near},${lang},${query.toLowerCase()}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached as FoundPlace[];
  const params = new URLSearchParams({
    q: query,
    format: "jsonv2",
    addressdetails: "1",
    featureType: "settlement",
    limit: String(HITS_ASKED),
    viewbox: SEARCHED[near].join(","),
    "accept-language": lang,
  });
  return tracked("place-search", async () => {
    const response = await timedFetch(`${geocodingUrl}/search?${params}`, { signal });
    if (!response.ok) throw new Error(`nominatim ${response.status}`);
    const places = asFoundPlaces(await response.json() as NominatimHit[]);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, places);
    return places;
  });
}
