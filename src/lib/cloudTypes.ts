/**
 * What kind of cloud a satellite saw, a class a byte (`values.encoding`
 * `cloud-type-u8`), and what each class says of the deck a flight draws
 * (cloudDeck.ts `deckKinds`).
 *
 * The one place the classes' numbers are written. A byte keeps its class for
 * good; one not listed here is taken as not classified. The classes are
 * heights and thicknesses and not names of clouds: which of them is a cumulus
 * or a stratus the tops' shape says, but for `FRACTIONAL`, broken cloud.
 */

/** `values.encoding` of a frame whose tiles hold these classes. */
export const CLOUD_TYPE_ENCODING = "cloud-type-u8";

export const CLOUD_TYPE = {
  NONE: 0,
  CLEAR_LAND: 1,
  CLEAR_SEA: 2,
  SNOWY_LAND: 3,
  ICY_SEA: 4,
  VERY_LOW: 5,
  LOW: 6,
  MEDIUM: 7,
  HIGH: 8,
  VERY_HIGH: 9,
  THIN_VEIL: 10,
  MEAN_VEIL: 11,
  THICK_VEIL: 12,
  /** A veil with low or medium cloud under it. */
  VEIL_OVER_CLOUD: 13,
  /** Broken cloud smaller than the satellite's cell. */
  FRACTIONAL: 14,
  DUST_IN_CLOUD: 15,
  DUST: 16,
  ASH_IN_CLOUD: 17,
  ASH: 18,
} as const;

/** Cloud the satellite saw through, high up: cirrus of some sort, wherever its top was put. */
export const isVeil = (type: number): boolean => type >= CLOUD_TYPE.THIN_VEIL && type <= CLOUD_TYPE.VEIL_OVER_CLOUD;
/** The satellite saw the ground there, and no cloud. */
export const isClear = (type: number): boolean => type >= CLOUD_TYPE.CLEAR_LAND && type <= CLOUD_TYPE.ICY_SEA;
/** It saw the ground there, all of it or past broken cloud: what cloud there is is thin or small, however high its top was put. */
export const isOpen = (type: number): boolean => isClear(type) || type === CLOUD_TYPE.FRACTIONAL;
/** High cloud, thick or a veil: its top is no low or middle cloud's, though it may be in the deck's layer of water. */
export const isHigh = (type: number): boolean => type === CLOUD_TYPE.HIGH || type === CLOUD_TYPE.VERY_HIGH || isVeil(type);

/**
 * What a class says of the two amounts `deckKinds` makes, each 0 to 1: how
 * `heaped` the cloud is (in the layer of ice, how streaked); how much of a
 * cloudy place the cloud `covers`, where that is not all of it; and how far
 * it is a veil that `closes` over the gaps the tops have. What it leaves out,
 * the tops' shape says.
 */
export interface CloudLook {
  heaped?: number;
  covers?: number;
  closes?: number;
}

/** A look by its class's byte; a class not here leaves the deck as the tops have it. */
export type CloudLooks = Readonly<Partial<Record<number, CloudLook>>>;

/**
 * Of the deck's layer of water: broken cloud is cumulus. The opaque classes
 * tell only how high the top is, which the top itself says better.
 */
export const WATER_LOOKS: CloudLooks = {
  [CLOUD_TYPE.FRACTIONAL]: { heaped: 1, covers: 0.5 },
};

/** Of its layer of ice: from thin, fibrous cirrus to the even veil of cirrostratus, which has the halo. */
export const ICE_LOOKS: CloudLooks = {
  [CLOUD_TYPE.THIN_VEIL]: { heaped: 1 },
  [CLOUD_TYPE.MEAN_VEIL]: { heaped: 0.5, closes: 0.5 },
  [CLOUD_TYPE.THICK_VEIL]: { heaped: 0, closes: 1 },
};

/**
 * What a class has drawn of its own, which the deck's two layers have no
 * look for (cloudDeck.ts `deckLooks`), each 0 to 1: how far high cloud is
 * `thick`, at 1 with no seeing through it, and how far that is an `anvil`, a
 * storm's top spread out flat with its edge drawn into fibres. Thick and no
 * anvil is an even, dense layer of high cloud. And how much `dust` there is
 * in the air, or a volcano's `ash`, each drawn as a haze in a layer of its
 * own and as a tint on the cloud it is in.
 */
export interface CloudDrawn {
  thick?: number;
  anvil?: number;
  dust?: number;
  ash?: number;
}

/** What is drawn so by its class's byte; of a class not here, nothing is. */
export const DRAWN_LOOKS: Readonly<Partial<Record<number, CloudDrawn>>> = {
  // Some of it thick: a veil is seen through as far as the satellite saw through it. As sheer as the thinnest, a grey sky under the thick ones was blue.
  [CLOUD_TYPE.MEAN_VEIL]: { thick: 0.25 },
  [CLOUD_TYPE.THICK_VEIL]: { thick: 0.65 },
  [CLOUD_TYPE.HIGH]: { thick: 1 },
  [CLOUD_TYPE.VERY_HIGH]: { thick: 1, anvil: 1 },
  [CLOUD_TYPE.DUST_IN_CLOUD]: { dust: 0.4 },
  [CLOUD_TYPE.DUST]: { dust: 1 },
  [CLOUD_TYPE.ASH_IN_CLOUD]: { ash: 0.4 },
  [CLOUD_TYPE.ASH]: { ash: 1 },
};

/** What the satellite saw is no cloud, whatever top was put there: the deck has none of it. */
export const isCloudless = (type: number): boolean => type === CLOUD_TYPE.DUST || type === CLOUD_TYPE.ASH;

/**
 * Cloud the satellite saw through a veil over it (`VEIL_OVER_CLOUD`) has no
 * top and no shape of its own measured. It is drawn as the low cloud measured
 * beside it is; with none near, as this: how heaped and how covering, as
 * `deckKinds` has them, a sheet of heaps grown together with gaps in it, and
 * how high its top is, metres above the sea, between low cloud and middle.
 * A guess, as all of that layer is.
 */
export const UNDER_VEIL = { heaped: 0.5, covers: 0.8, topM: 2600 } as const;

/** How far a class is believed over the tops' shape, where a place is all of it. */
export const TYPE_TRUST = 0.8;
