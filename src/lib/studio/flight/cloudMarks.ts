/**
 * The satellite's clouds marked in the view from a flight, as its storms are
 * (marks.ts): a pin for each sort of cloud there is round the aircraft, on
 * the nearest good stretch of it, so that where two sorts lie side by side,
 * or one over the other, each has its own to be told apart and asked about by;
 * and then a few more ahead, further on in the same sorts, or in the dust or
 * the ash. A pin is the only thing a click asks a cloud by.
 *
 * Not every cloud is marked: a sort has a few pins however much of it there
 * is, a scrap of a few kilometres has none, and neither has cloud the
 * satellite did not see but is taken to go on under a veil. Where a pin goes is read
 * off the deck as it is drawn (cloudDeck.ts), now and then and never by a
 * frame; one that is up stays where it is for as long as its cloud does.
 */
import { DECK_ASH, DECK_DUST, DECK_STEP_M, deckBaseM, deckDepthM, type CloudDeck } from "../../cloudDeck";
import { cloudOf, isHaze, type PickedCloud } from "./cloudPick";
import { deckAcrossM, deckAirAt } from "./deckShape";
import { bearingDeg, distanceM, wrap180 } from "./geo";

type DeckLayer = "water" | "ice" | "haze";

export interface CloudMark {
  lon: number;
  lat: number;
  /** Where its cloud begins and ends there, metres above the sea. */
  baseM: number;
  topM: number;
  /** Which of the deck's layers it is in: the water's, the ice's, or the haze of dust or ash through both. */
  layer: DeckLayer;
  /** What the satellite makes of it, as a click on it would say. */
  cloud: PickedCloud;
}

/** Whether the satellite saw this cloud, or haze: not what is taken to go on under a veil. */
export const measured = (cloud: PickedCloud): boolean => cloud.topM !== null || isHaze(cloud.sort);

/** How many are up at once, and how far off the furthest is, km. */
export const CLOUD_MARKS_SHOWN = 8;
/** How many of them one sort has at the most, and how far apart those are, km. */
const OF_A_SORT = 3;
const SORT_APART_KM = 25;
export const CLOUD_REACH_KM = 90;
/** How far off a pin is best, km: nearer, its cloud is under the nose. */
const BEST_KM = 22;
/** What a place behind the aircraft counts as further off, km: a pin is for what is flown to. Ahead is so far to either side, degrees. */
const BEHIND_KM = 60;
const AHEAD_DEG = 75;
/** The deck is looked through in steps no shorter than this, metres, and a stretch of fewer of them than `LEAST_CELLS` is a scrap. */
const CELL_M = 3000;
const LEAST_CELLS = 8;
/** Two pins are at least this far apart, km; and so are the places tried for one, of which there are at most so many. */
const APART_KM = 9;
const TRIES = 4;
/** Whether a pin's cloud is in sight is looked at in so many places on the way to it, of which the last few are its own. */
const SIGHT_STEPS = 24;
const SIGHT_OWN_KM = 8;
/** How much dust or ash there has to be for it to have a pin, of the most the deck draws. */
const HAZE_LEAST = 0.4;
/** And how much cloud there may be at any of them. */
const SIGHT_CLOUD = 0.5;

/** The name a cloud goes by: its sort, or `thick` for high cloud that has none. */
export const cloudName = (cloud: PickedCloud): string => cloud.sort ?? "thick";

/** How high a pin floats: on the side of its cloud that is seen from `altitude`, and in the middle of it from inside. */
export function pinAltitude({ baseM, topM }: Pick<CloudMark, "baseM" | "topM">, altitude: number): number {
  if (altitude >= topM) return topM + 100;
  return altitude <= baseM ? baseM : (baseM + topM) / 2;
}

/** Where a place is on a deck, 0 to 1 across and down it. */
function onDeck({ bounds: [west, north, east, south] }: CloudDeck, lon: number, lat: number): [number, number] {
  const phi = (lat * Math.PI) / 180;
  return [
    ((lon + 180) / 360 - west) / (east - west),
    ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2 - north) / (south - north),
  ];
}

/** The place that is so far across and down a deck. */
function placeOn({ bounds: [west, north, east, south] }: CloudDeck, u: number, v: number): [number, number] {
  const y = north + v * (south - north);
  return [(west + u * (east - west)) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
}

/** The dust or the ash a deck has at a place, 0 to 1 across and down; null for none, or too little to be seen as any. */
function hazeAt({ looks, kindSize, dustM, ashM }: CloudDeck, u: number, v: number): PickedCloud | null {
  if (!looks) return null;
  const at = (Math.floor(v * kindSize) * kindSize + Math.floor(u * kindSize)) * 4;
  if (ashM && looks[at + 3] / 255 >= HAZE_LEAST) return { type: "ash", sort: "ash", topM: null };
  return dustM && looks[at + 2] / 255 >= HAZE_LEAST ? { type: "dust", sort: "dust", topM: null } : null;
}

/** What one of a deck's layers has at a place, 0 to 1 across and down; null where it has none, or none the satellite measured. */
function layerAt(deck: CloudDeck, u: number, v: number, layer: DeckLayer): PickedCloud | null {
  if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) return null;
  if (layer === "haze") return hazeAt(deck, u, v);
  const ice = layer === "ice";
  const { size } = deck;
  const at = (Math.floor(v * size) * size + Math.floor(u * size)) * 2;
  if (!(ice ? deck.ice : deck.texels)[at]) return null;
  // From over everything the veil is what is met first; from under it all, the water.
  const cloud = cloudOf(deck, u, v, ice ? Infinity : -Infinity);
  return cloud && cloud.topM !== null ? cloud : null;
}

/** The pin a place of a layer would have. */
function markAt(deck: CloudDeck, lon: number, lat: number, layer: DeckLayer, cloud: PickedCloud, stationM: number): CloudMark {
  if (layer === "haze") {
    const [topM, { depthM }] = cloud.sort === "ash" ? [deck.ashM, DECK_ASH] : [deck.dustM, DECK_DUST];
    return { lon, lat, layer, cloud, topM, baseM: Math.max(topM - depthM, 0) };
  }
  // As high as it is drawn, which the heaps of a field of showers are not up to their measured tops (cloudDeck.ts `DECK_SHOWERS`).
  const [u, v] = onDeck(deck, lon, lat);
  const drawn = layer === "water" && deck.measured ? deck.texels[(Math.floor(v * deck.size) * deck.size + Math.floor(u * deck.size)) * 2] * DECK_STEP_M : 0;
  const topM = drawn || (cloud.topM ?? DECK_STEP_M);
  return { lon, lat, layer, cloud, topM, baseM: layer === "ice" ? topM - deckDepthM(topM) : deckBaseM(topM, stationM) };
}

/**
 * Whether nothing is between an eye and a pin's cloud: no other cloud of the
 * deck, and nothing `hidden` knows of, the ground or a storm.
 */
export function inSight(
  deck: CloudDeck, from: { lon: number; lat: number; altitude: number }, mark: CloudMark, stationM: number, seconds: number,
  hidden: (lon: number, lat: number, altitude: number) => boolean,
): boolean {
  const own = Math.min(0.5, (SIGHT_OWN_KM * 1000) / Math.max(distanceM(from.lon, from.lat, mark.lon, mark.lat), 1));
  const to = (mark.baseM + mark.topM) / 2;
  for (let step = 1; step < SIGHT_STEPS; step += 1) {
    const t = (step / SIGHT_STEPS) ** 1.5;
    if (t > 1 - own) break;
    const [lon, lat, altitude] = [from.lon + (mark.lon - from.lon) * t, from.lat + (mark.lat - from.lat) * t, from.altitude + (to - from.altitude) * t];
    if (hidden(lon, lat, altitude)) return false;
    const air = deckAirAt(deck, lon, lat, altitude, stationM, seconds);
    if (air.cloud > SIGHT_CLOUD || air.ice > SIGHT_CLOUD) return false;
  }
  return true;
}

/**
 * The pins for a view from `from`: those of `before` whose cloud is still
 * there and still seen, for every other sort the best place that is, and
 * then, while there is room, the best left ahead of a sort that has one.
 * `seen` says whether a pin's cloud is what the eye meets when it looks
 * there: not the ground, a storm or another cloud. `picked` is kept as long
 * as its cloud is there, whether it is seen or not.
 */
export function cloudMarks(
  deck: CloudDeck, from: { lon: number; lat: number; heading: number }, stationM: number,
  seen: (mark: CloudMark) => boolean, before: readonly CloudMark[] = [], picked: CloudMark | null = null,
): CloudMark[] {
  const away = (lon: number, lat: number) => distanceM(from.lon, from.lat, lon, lat) / 1000;
  const ahead = (lon: number, lat: number) => Math.abs(wrap180(bearingDeg(from.lon, from.lat, lon, lat) - from.heading)) < AHEAD_DEG;
  const cost = (lon: number, lat: number, km: number) => Math.abs(km - BEST_KM) + (ahead(lon, lat) ? 0 : BEHIND_KM);
  const apart = (one: CloudMark, other: CloudMark, leastKm = APART_KM) => distanceM(one.lon, one.lat, other.lon, other.lat) >= leastKm * 1000;

  const kept: CloudMark[] = [];
  const sortsKept = new Set<string>();
  for (const mark of before) {
    const cloud = layerAt(deck, ...onDeck(deck, mark.lon, mark.lat), mark.layer);
    if (!cloud || cloudName(cloud) !== cloudName(mark.cloud)) continue;
    const km = away(mark.lon, mark.lat);
    const now = markAt(deck, mark.lon, mark.lat, mark.layer, cloud, stationM);
    // A sort's second and third are for what is ahead, and make room once they are not.
    const wanted = cost(mark.lon, mark.lat, km) < CLOUD_REACH_KM && (!sortsKept.has(cloudName(cloud)) || ahead(mark.lon, mark.lat));
    const stays = mark === picked ? km < 2 * CLOUD_REACH_KM : wanted && seen(now);
    // The same object, so that whoever picked it still has it.
    if (!stays) continue;
    sortsKept.add(cloudName(cloud));
    kept[mark === picked ? "unshift" : "push"](Object.assign(mark, now));
  }

  // The deck round the aircraft in cells: what each layer has in each.
  const texelM = deckAcrossM(deck) / deck.size;
  const step = Math.max(1, Math.round(CELL_M / texelM));
  const [u, v] = onDeck(deck, from.lon, from.lat);
  const reach = Math.ceil((CLOUD_REACH_KM * 1000) / (texelM * step));
  const across = 2 * reach + 1;
  const places = new Map<string, Array<{ mark: CloudMark; cost: number }>>();
  for (const layer of ["water", "ice", "haze"] as const) {
    const cells: Array<PickedCloud | null> = Array.from({ length: across * across }, (_unused, at) => (
      layerAt(deck, u + (((at % across) - reach) * step) / deck.size, v + ((Math.floor(at / across) - reach) * step) / deck.size, layer)
    ));
    const names = cells.map((cloud) => cloud && cloudName(cloud));
    const done = new Uint8Array(cells.length);
    for (let first = 0; first < cells.length; first += 1) {
      const name = names[first];
      if (done[first] || !name) continue;
      // One stretch of one sort, from cell to cell.
      const stretch = [first];
      done[first] = 1;
      for (let next = 0; next < stretch.length; next += 1) {
        for (const beside of besides(stretch[next], across)) {
          if (done[beside] || names[beside] !== name) continue;
          done[beside] = 1;
          stretch.push(beside);
        }
      }
      if (stretch.length < LEAST_CELLS) continue;
      // In from its edge, where there is any such place: a pin on the edge is as much on what is beside it.
      const inner = stretch.filter((at) => besides(at, across).filter((beside) => names[beside] === name).length === 4);
      for (const at of inner.length ? inner : stretch) {
        const [lon, lat] = placeOn(deck, u + (((at % across) - reach) * step) / deck.size, v + ((Math.floor(at / across) - reach) * step) / deck.size);
        const km = away(lon, lat);
        if (km > CLOUD_REACH_KM) continue;
        const found = places.get(name) ?? [];
        found.push({ mark: markAt(deck, lon, lat, layer, cells[at]!, stationM), cost: cost(lon, lat, km) });
        places.set(name, found);
      }
    }
  }

  // The sort with the best place first, and for each the first of its places that is seen.
  const sorts = [...places.values()].map((found) => found.sort((a, b) => a.cost - b.cost)).sort((a, b) => a[0].cost - b[0].cost);
  const marks = [...kept];
  for (let round = 1; round <= OF_A_SORT; round += 1) {
    for (const found of sorts) {
      if (marks.length >= CLOUD_MARKS_SHOWN) break;
      const name = cloudName(found[0].mark.cloud);
      const own = marks.filter((mark) => cloudName(mark.cloud) === name);
      // Every sort its first before any its second.
      if (own.length >= round) continue;
      const tried: CloudMark[] = [];
      for (const { mark } of found) {
        if (tried.length >= TRIES) break;
        if (own.length && !(ahead(mark.lon, mark.lat) && own.every((other) => apart(mark, other, SORT_APART_KM)))) continue;
        if (!marks.every((other) => apart(mark, other)) || !tried.every((other) => apart(mark, other))) continue;
        tried.push(mark);
        if (!seen(mark)) continue;
        marks.push(mark);
        break;
      }
    }
  }
  return marks.slice(0, CLOUD_MARKS_SHOWN);
}

/** The cells beside one, of so many across. */
function besides(at: number, across: number): number[] {
  const column = at % across;
  return [
    ...(column > 0 ? [at - 1] : []), ...(column < across - 1 ? [at + 1] : []),
    ...(at >= across ? [at - across] : []), ...(at < across * (across - 1) ? [at + across] : []),
  ];
}
