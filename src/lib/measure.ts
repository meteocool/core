/**
 * What the tool rail's Measure says of a line: how far, and in which
 * direction from its first point. Pure; the line itself is
 * MeasureManager.ts's.
 */
import { compassPoint } from "./cellPlacement";
import type { Translate } from "./cellPlacement";
import { distanceM } from "./section";
import { fromSite } from "./sweepGeometry";

/** From here up a distance is in whole kilometres; under it, in tenths. */
const WHOLE_KM_FROM = 20;

/** The ground between two `[lon, lat]`s in metres, and the bearing of the second from the first, in whole degrees from north. */
export function measured(from: [number, number], to: [number, number]): { metres: number; bearing: number } {
  const { azimuthDeg } = fromSite(from[0], from[1], to[0], to[1]);
  return { metres: distanceM(from, to), bearing: Math.round(azimuthDeg) % 360 };
}

/** It in words: "42 km · 235° SW". */
export function measuredText(from: [number, number], to: [number, number], t: Translate, locale?: string | null): string {
  const { metres, bearing } = measured(from, to);
  const digits = metres < WHOLE_KM_FROM * 1000 ? 1 : 0;
  const km = (metres / 1000).toLocaleString(locale ?? "en", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${km} km · ${bearing}° ${t(`compass_${compassPoint(bearing)}`)}`;
}

/** A letter of the caption, a line of it, and its pill's padding on both sides, in CSS pixels, about. */
const LETTER_PX = 7.5;
const ROW_PX = 16;
const PILL_PX = 18;
/** The room a handle takes round its middle, with a little air. */
const HANDLE_PX = 11;

/**
 * How far to move a line's caption from its middle, in pixels, up being
 * negative: 0 where the pill leaves both ends to be seen, else to over the
 * upper of them. `span` is how wide and how high the line is on the screen.
 */
export function captionLift(caption: string, [width, height]: readonly [number, number]): number {
  const rows = caption.split("\n");
  const pillWidth = Math.max(...rows.map((row) => row.length)) * LETTER_PX + PILL_PX;
  const pillHeight = rows.length * ROW_PX + PILL_PX;
  const covers = width < pillWidth + 2 * HANDLE_PX && height < pillHeight + 2 * HANDLE_PX;
  return covers ? -(height + pillHeight) / 2 - HANDLE_PX : 0;
}
