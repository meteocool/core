/**
 * What one of the satellite's clouds is, for its pin in the view
 * (cloudMarks.ts) and the card a click on that opens
 * (components/studio/flight/CloudCard.svelte): read off the deck's picture
 * at a place and a height.
 *
 * The pins are the only way to ask. A click on the cloud itself once was
 * one too, along the ray through it; but the decks lie over one another and
 * their edges are thin, so it answered for a wisp in front as often as for
 * the cloud meant (December 2026).
 *
 * What kind of cloud it is, is the satellite's own class where it has one
 * (cloudTypes.ts). What it would be called is the sort the deck draws there
 * (cloudDeck.ts `deckKinds`), which is an estimate either way.
 */
import { DECK_STEP_M, deckDepthM, type CloudDeck } from "../../cloudDeck";
import { CLOUD_TYPE, isVeil } from "../../cloudTypes";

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
    // And the heaps of a field of showers are drawn lower than they were measured.
    topM: under ? null : Math.max(topM, ice || !deck.measured ? 0 : deck.measured[at] * DECK_STEP_M),
  };
}

/** A cloud that was picked, as its card has it: with the satellite that saw it (satellites.ts), and when, unix seconds; null where that is not known. */
export interface SeenCloud extends PickedCloud {
  satellite: string | null;
  seenAt: number | null;
}
