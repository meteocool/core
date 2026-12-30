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
