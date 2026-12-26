/**
 * Which of the satellite's clouds a point of the view is on, for the card a
 * click on one opens (components/studio/flight/CloudCard.svelte): the ray
 * through the point is followed to the first cloud of the deck it meets, in
 * the shapes the deck is drawn in (deckShape.ts), and the deck's picture is
 * read there. Worked out on a click and never by a frame.
 *
 * What kind of cloud it is, is the satellite's own class where it has one
 * (cloudTypes.ts). What it would be called is the sort the deck draws there
 * (cloudDeck.ts `deckKinds`), which is an estimate either way.
 */
import { DECK_ASH, DECK_DUST, DECK_STEP_M, deckDepthM, type CloudDeck } from "../../cloudDeck";
import { CLOUD_TYPE, isVeil } from "../../cloudTypes";
import { VERTICAL_SCALE } from "../../../layers/terrain";
import { deckAirAt } from "./deckShape";
import { EARTH_RADIUS_M } from "./geo";
import type { Vec3 } from "./view";

/** How far off a cloud can still be picked, metres. */
export const PICK_REACH_M = 150_000;
/** How long a step along the ray is: so many metres, or this share of how far it has come. */
const PICK_STEP = { m: 80, share: 0.012 } as const;
/** From how much cloud on there is one to pick, of `deckAirAt`'s two. */
const PICKED_FROM = { cloud: 0.1, ice: 0.15 } as const;
/** And how much of what is behind it a haze has to hide, along the ray, to be what was clicked on. */
const HAZE_PICKED_FROM = 0.3;

/** What the deck's sorts of cloud are called (deckShape.ts). */
export const CLOUD_SORTS = [
  "stratus", "stratocumulus", "cumulus", "altostratus", "altocumulus", "cirrus", "cirrostratus", "anvil", "dust", "ash",
] as const;
export type CloudSort = (typeof CLOUD_SORTS)[number];
/** A sort that is no cloud but a haze: it has no top of its own to tell. */
export const isHaze = (sort: CloudSort | null): boolean => sort === "dust" || sort === "ash";

/** The satellite's classes of cloud a card names; the rest say nothing of a cloud a top was measured of. */
export type CloudClass = "very_low" | "low" | "medium" | "high" | "very_high" | "thin_veil" | "mean_veil" | "thick_veil" | "veil_over_cloud" | "fractional"
  | "dust_in_cloud" | "dust" | "ash_in_cloud" | "ash";
const CLASS_NAMES: Readonly<Partial<Record<number, CloudClass>>> = {
  [CLOUD_TYPE.VERY_LOW]: "very_low",
  [CLOUD_TYPE.LOW]: "low",
  [CLOUD_TYPE.MEDIUM]: "medium",
  [CLOUD_TYPE.HIGH]: "high",
  [CLOUD_TYPE.VERY_HIGH]: "very_high",
  [CLOUD_TYPE.THIN_VEIL]: "thin_veil",
  [CLOUD_TYPE.MEAN_VEIL]: "mean_veil",
  [CLOUD_TYPE.THICK_VEIL]: "thick_veil",
  [CLOUD_TYPE.VEIL_OVER_CLOUD]: "veil_over_cloud",
  [CLOUD_TYPE.FRACTIONAL]: "fractional",
  [CLOUD_TYPE.DUST_IN_CLOUD]: "dust_in_cloud",
  [CLOUD_TYPE.ASH_IN_CLOUD]: "ash_in_cloud",
};

export interface PickedCloud {
  /** The satellite's class, or null where it has none and the sort is all there is to say. */
  type: CloudClass | null;
  /**
   * What it is drawn as, or cirrus where its class is a veil's however low its top. An anvil where the satellite saw very high
   * cloud it could not see through, which is drawn as one; null for other high cloud it could not see through, drawn as a
   * thick, even layer that none of the sorts' names is for.
   */
  sort: CloudSort | null;
  /** How high its top is, metres above the sea; null for cloud under a veil, whose top nothing measured, and for a haze, which has one height all over. */
  topM: number | null;
}

/**
 * The sort of cloud a place of the deck is drawn as: its top, and the two
 * amounts of `deckKinds` there, 0 to 1. The middles of what deckShape.ts and
 * the deck's shader ease between.
 */
export function cloudSort(topM: number, [heaped, covers]: readonly [number, number], ice: boolean): CloudSort {
  if (ice) return heaped < 0.5 && covers > 0.8 ? "cirrostratus" : "cirrus";
  const heaps = heaped >= 0.4;
  if (topM >= 2800) return heaps ? "altocumulus" : "altostratus";
  if (!heaps) return "stratus";
  return covers < 0.74 ? "cumulus" : "stratocumulus";
}

/** The sort a class all but names by itself: the others' leave it to the tops' shape. */
const NAMED_BY_CLASS: Readonly<Partial<Record<CloudClass, CloudSort>>> = {
  very_high: "anvil", thin_veil: "cirrus", thick_veil: "cirrostratus", fractional: "cumulus",
};

/**
 * How sure the name a card gives a cloud is, the surest last:
 * - `guess`: nothing of the cloud itself says it. It is under a veil that hides it, it has no class, or its class is another
 *   kind of cloud than its top makes it.
 * - `estimated`: its height and its kind were measured, and the name is made out from the shape of the tops.
 * - `likely`: its class is one that all but names it.
 * - `measured`: the name is the class's own.
 */
export const CLOUD_CERTAINTIES = ["guess", "estimated", "likely", "measured"] as const;
export type CloudCertainty = (typeof CLOUD_CERTAINTIES)[number];
export function cloudCertainty({ type, sort, topM }: PickedCloud): CloudCertainty {
  if (type !== null && (isHaze(sort) || sort === null)) return "measured";
  if (type === null || topM === null) return "guess";
  if (NAMED_BY_CLASS[type] === sort) return "likely";
  return type === "high" || type === "very_high" ? "guess" : "estimated";
}

/** What the deck has at a place, `u` and `v` across and down it, 0 to 1, at a height; null where it has no cloud. */
export function cloudOf(deck: CloudDeck, u: number, v: number, altitude: number): PickedCloud | null {
  const texel = (size: number) => Math.min(Math.floor(v * size), size - 1) * size + Math.min(Math.floor(u * size), size - 1);
  const at = texel(deck.size);
  const top = (layer: Uint8Array) => layer[at * 2] * DECK_STEP_M;
  const [water, veil] = [top(deck.texels), top(deck.ice)];
  if (!water && !veil) return null;
  // The veil, unless the place is under it, in the layer below.
  const ice = veil > 0 && (!water || altitude > (water + veil - deckDepthM(veil)) / 2);
  const topM = ice ? veil : water;
  const kinds = ice ? deck.iceKinds : deck.kinds;
  const kind = texel(deck.kindSize) * 2;
  const under = !ice && veil > 0;
  const seen = deck.classes?.[at] ?? CLOUD_TYPE.NONE;
  // Where there is ice the class is the ice's: of the cloud under it, it says something only where the satellite saw that too.
  const type = under && seen !== CLOUD_TYPE.VEIL_OVER_CLOUD ? null : CLASS_NAMES[seen] ?? null;
  const thick = type === "high" || type === "very_high";
  const drawn = (): CloudSort | null => {
    if (thick && ice) return type === "very_high" ? "anvil" : null;
    return cloudSort(topM, [kinds[kind] / 255, kinds[kind + 1] / 255], ice || (!under && isVeil(seen)));
  };
  return {
    type,
    sort: drawn(),
    // Under a veil the layer below goes on as high as it is taken to be, not as it was measured.
    topM: under ? null : topM,
  };
}

/** How much of a haze the deck has in the air at a place and a height, 0 to 1: the byte of its looks that is that haze's, in a layer so deep under topM. */
function hazeAt(deck: CloudDeck, byte: number, topM: number, depthM: number, u: number, v: number, altitude: number): number {
  if (!deck.looks || !topM || altitude > topM || altitude < topM - depthM || u < 0 || u >= 1 || v < 0 || v >= 1) return 0;
  return deck.looks[(Math.floor(v * deck.kindSize) * deck.kindSize + Math.floor(u * deck.kindSize)) * 4 + byte] / 255;
}

/** A cloud that was picked, as its card has it: with the satellite that saw it (satellites.ts), and when, unix seconds; null where that is not known. */
export interface SeenCloud extends PickedCloud {
  satellite: string | null;
  seenAt: number | null;
}

/** A cloud that was picked, and where. */
export interface CloudHit {
  cloud: PickedCloud;
  lon: number;
  lat: number;
  altitude: number;
}

/**
 * The cloud a ray meets first, and where it meets it, from an eye at `from` along `way` (north, east
 * and down in the world as it is drawn, any length), with the stations' base
 * at `stationM` and the flight `seconds` old, as the deck is drawn. Null for
 * none within `PICK_REACH_M`, or where `hidden` says something else is in the
 * way first: the ground, a storm. Dust or ash is what was clicked on where
 * the ray has gone through enough of it before any cloud.
 */
export function cloudHit(
  deck: CloudDeck, from: { lon: number; lat: number; altitude: number }, way: Vec3, stationM: number, seconds: number,
  hidden: (lon: number, lat: number, altitude: number) => boolean,
): CloudHit | null {
  const long = Math.hypot(...way);
  if (!(long > 0)) return null;
  const [north, east, up] = [way[0] / long, way[1] / long, -way[2] / long / VERTICAL_SCALE];
  const radians = Math.PI / 180;
  const across = EARTH_RADIUS_M * Math.cos(from.lat * radians);
  const mercator = Math.log(Math.tan(Math.PI / 4 + (from.lat * radians) / 2));
  const [west, top, right, bottom] = deck.bounds;
  let [dust, ash] = [0, 0];
  let step: number = PICK_STEP.m;
  for (let far = PICK_STEP.m; far < PICK_REACH_M; far += step) {
    step = Math.max(PICK_STEP.m, far * PICK_STEP.share);
    const altitude = from.altitude + up * far;
    if (altitude > deck.highestM + 300 && up >= 0) return null;
    const y = mercator + (north * far) / across;
    const lon = from.lon + (east * far) / across / radians;
    const lat = (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / radians;
    if (hidden(lon, lat, altitude)) return null;
    const air = deckAirAt(deck, lon, lat, altitude, stationM, seconds);
    const u = ((lon + 180) / 360 - west) / (right - west);
    const v = ((1 - y / Math.PI) / 2 - top) / (bottom - top);
    if (air.cloud < PICKED_FROM.cloud && air.ice < PICKED_FROM.ice) {
      dust += (hazeAt(deck, 2, deck.dustM, DECK_DUST.depthM, u, v, altitude) * step) / DECK_DUST.seenM;
      ash += (hazeAt(deck, 3, deck.ashM, DECK_ASH.depthM, u, v, altitude) * step) / DECK_ASH.seenM;
      if (1 - Math.exp(-ash) >= HAZE_PICKED_FROM) return { cloud: { type: "ash", sort: "ash", topM: null }, lon, lat, altitude };
      if (1 - Math.exp(-dust) >= HAZE_PICKED_FROM) return { cloud: { type: "dust", sort: "dust", topM: null }, lon, lat, altitude };
      continue;
    }
    const cloud = cloudOf(deck, u, v, altitude);
    // Smoothed, a cloud reaches a little past its own texels: a step further on it is over one.
    if (cloud) return { cloud, lon, lat, altitude };
  }
  return null;
}

/** `cloudHit`, for what the cloud is alone. */
export const pickCloud = (...asked: Parameters<typeof cloudHit>): PickedCloud | null => cloudHit(...asked)?.cloud ?? null;
