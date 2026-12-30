/**
 * One pixel of a decoded value tile, and what it says: what the tool rail's
 * readout shows (components/ValueReadout.svelte). Pure; which tile is under
 * the pointer is layers/radarValue.ts's to know.
 */
import { rvp6ToDbz } from "./cmap_utils";
import { columnScale, columnValue, isColumnEncoding } from "./columnValues";
import { RVP6_ENCODING } from "./rvp6";

/**
 * The byte at a pixel of a tile `size` pixels a side, its rows from the
 * north; 0, which draws nothing, where a cut took it away (the second of two
 * bytes a pixel is the coverage left).
 */
export function byteAt(tile: Uint8Array, size: number, column: number, row: number): number {
  const at = row * size + column;
  if (tile.length < size * size * 2) return tile[at] ?? 0;
  return tile[at * 2 + 1] ? tile[at * 2] : 0;
}

/** The pixel of a tile `size` pixels a side that `at` falls in, the tile covering `extent` (west, south, east, north). */
export function pixelIn(extent: readonly number[], size: number, at: readonly number[]): [column: number, row: number] {
  const inside = (share: number) => Math.min(size - 1, Math.max(0, Math.floor(share * size)));
  return [
    inside((at[0] - extent[0]) / (extent[2] - extent[0])),
    inside((extent[3] - at[1]) / (extent[3] - extent[1])),
  ];
}

/** A byte in words, "34.5 dBZ", "8.3 km", "12 kg/m²"; null where it stands for nothing. */
export function valueText(encoding: string, byte: number, locale?: string | null): string | null {
  const say = (value: number, digits: number, unit: string) => `${
    value.toLocaleString(locale ?? "en", { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${unit}`;
  if (encoding === RVP6_ENCODING) return byte > 0 ? say(rvp6ToDbz(byte), 1, "dBZ") : null;
  if (!isColumnEncoding(encoding)) return null;
  const value = columnValue(encoding, byte);
  return value === null ? null : say(value, 1, columnScale(encoding).unit);
}
