/**
 * The flat map of clouds: what a satellite saw of them, drawn as one of two
 * pictures, the kind of cloud each place has (cloudTypes.ts) or how high its
 * top is (cloudDeck.ts `DECK_ENCODING`). The colours of both, and the legend
 * of each.
 */
import type { Rgba } from "../colormaps";
import { CLOUD_TYPE } from "./cloudTypes";
import { DECK_STEP_M } from "./cloudDeck";
import { ECHO_TOP_SCALE, colourAt, legendPosition } from "./columnValues";
import type { ColumnScale } from "./columnValues";

/** Which picture the clouds' map draws. */
export type CloudMapProduct = "type" | "height";

export const CLOUD_MAP_PRODUCTS: readonly CloudMapProduct[] = ["type", "height"];

/** A byte for every value a tile can hold. */
const ENTRIES = 256;

const hex = (colour: string): Rgba => [
  parseInt(colour.slice(0, 2), 16), parseInt(colour.slice(2, 4), 16), parseInt(colour.slice(4, 6), 16), 255,
];

/**
 * The legend's groups, in the order they are drawn: low cloud in ochre,
 * through green and blue as the top gets higher, the veils in violet, and
 * what is no cloud of water or ice in brown and grey.
 */
export const CLOUD_TYPE_LEGEND = {
  low: "dcc04a",
  medium: "7fbf5a",
  high: "4a90d9",
  very_high: "1f3a93",
  veil: "b48ad9",
  veil_over_cloud: "e377c2",
  broken: "a8d8d0",
  dust: "d2691e",
  ash: "4a4a4a",
} as const;

/**
 * Each class's colour by its byte. Clear ground, snow and sea ice draw
 * nothing: the map under them says what is there. Two classes of one group
 * are two shades of its colour, the legend's the one between.
 */
const CLOUD_TYPE_COLOURS: Readonly<Partial<Record<number, string>>> = {
  [CLOUD_TYPE.VERY_LOW]: "c9a227",
  [CLOUD_TYPE.LOW]: CLOUD_TYPE_LEGEND.low,
  [CLOUD_TYPE.MEDIUM]: CLOUD_TYPE_LEGEND.medium,
  [CLOUD_TYPE.HIGH]: CLOUD_TYPE_LEGEND.high,
  [CLOUD_TYPE.VERY_HIGH]: CLOUD_TYPE_LEGEND.very_high,
  [CLOUD_TYPE.THIN_VEIL]: "d9c2f0",
  [CLOUD_TYPE.MEAN_VEIL]: CLOUD_TYPE_LEGEND.veil,
  [CLOUD_TYPE.THICK_VEIL]: "8a4fc7",
  [CLOUD_TYPE.VEIL_OVER_CLOUD]: CLOUD_TYPE_LEGEND.veil_over_cloud,
  [CLOUD_TYPE.FRACTIONAL]: CLOUD_TYPE_LEGEND.broken,
  [CLOUD_TYPE.DUST_IN_CLOUD]: "c98a5a",
  [CLOUD_TYPE.DUST]: CLOUD_TYPE_LEGEND.dust,
  [CLOUD_TYPE.ASH_IN_CLOUD]: "7a7a7a",
  [CLOUD_TYPE.ASH]: CLOUD_TYPE_LEGEND.ash,
};

/**
 * A cloud top, 0 to 16 km above the sea, in the echo tops' colours: one
 * height is one colour whichever top it is. Not their fade over the lowest
 * 2 km, though: a low top is a sheet of stratus, as much cloud as any.
 */
export const CLOUD_TOP_SCALE: ColumnScale = {
  ...ECHO_TOP_SCALE,
  step: DECK_STEP_M / 1000,
  stops: ECHO_TOP_SCALE.stops.map(([value, [r, g, b]]) => [value, [r, g, b, 255]] as const),
};

let typeTable: Rgba[] | null = null;
let topTable: Rgba[] | null = null;

/** Byte to RGBA for a picture's tiles; a byte that is no cloud is transparent. */
export function cloudMapTable(product: CloudMapProduct): Rgba[] {
  if (product === "type") {
    typeTable ??= Array.from({ length: ENTRIES }, (_, byte) => {
      const colour = CLOUD_TYPE_COLOURS[byte];
      return colour ? hex(colour) : [0, 0, 0, 0];
    });
    return typeTable;
  }
  // 0 is no cloud top; every other byte is a height.
  topTable ??= Array.from({ length: ENTRIES }, (_, byte) => (
    byte === 0 ? [0, 0, 0, 0] : colourAt(CLOUD_TOP_SCALE, byte * CLOUD_TOP_SCALE.step)
  ));
  return topTable;
}

/** The WebGLTile style that draws a picture's tiles: an exact step per byte. */
export function cloudMapStyle(product: CloudMapProduct) {
  const colours = cloudMapTable(product).map(([r, g, b, a]) => [r, g, b, a / 255]);
  return { color: ["palette", ["*", ["band", 1], 255], colours] };
}

const toHex = (c: number) => c.toString(16).padStart(2, "0");

/** The heights' legend: the strip as ScaleLine takes it, and each tick where it falls on it. */
export function cloudTopLegend(samples = 64): { palette: string; ticks: { value: number; at: number }[]; min: number; max: number } {
  const { stops, ticks } = CLOUD_TOP_SCALE;
  const [min, max] = [stops[0][0], stops[stops.length - 1][0]];
  const entries: string[] = [];
  for (let i = 0; i <= samples; i++) {
    // The stops are evenly spaced, in value as along the strip.
    const colour = colourAt(CLOUD_TOP_SCALE, min + (i / samples) * (max - min));
    entries.push(`${i}:${colour.slice(0, 3).map(toHex).join("")}`);
  }
  return {
    palette: entries.join(";"),
    ticks: ticks.map((value) => ({ value, at: legendPosition(CLOUD_TOP_SCALE, value) })),
    min,
    max,
  };
}
