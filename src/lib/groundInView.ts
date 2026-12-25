import type { Map as GlMap } from "maplibre-gl";
import { fromLonLat, get as getProjection } from "ol/proj";
import { wrapAndSliceX, type Extent } from "ol/extent";

/** The most the ground on screen can stand above or below the ground in its middle, metres: Everest over the sea. */
const RELIEF_M = 9000;

const RAD = Math.PI / 180;

/**
 * How far above the middle of the screen MapLibre draws ground, radians, and
 * its bounds reach: 0.85 of the way to the horizon, and not within 0.75
 * degrees of it.
 */
const toHorizon = (pitch: number) => Math.atan(Math.min(0.85 * Math.tan((90 - pitch) * RAD), Math.tan((89.25 - pitch) * RAD)));

type Camera = Pick<GlMap, "isMoving" | "getRoll" | "getPitch" | "getVerticalFieldOfView" | "getBounds">;

/**
 * The ground a 3D map can have on screen, and a good deal round it, in
 * EPSG:3857 metres; null where that is not certain: a camera on the move or
 * rolled over, or one that looks up.
 *
 * MapLibre's own bounds are of flat ground at the height of the middle of the
 * screen. A valley beyond the top edge, or a peak below the bottom one,
 * stands off it by its height times the slant it is looked at with, which is
 * the border here, half as much again for the corners of a wide screen. A
 * tenth of the view more is for a mark's own size.
 */
export function groundInView(gl: Camera, verticalScale: number): Extent[] | null {
  const pitch = gl.getPitch();
  if (gl.isMoving() || Math.abs(gl.getRoll()) > 0.01 || pitch >= 88) return null;
  const bounds = gl.getBounds();
  const [south, north] = [bounds.getSouth(), bounds.getNorth()].map((lat) => Math.max(-85, Math.min(85, lat)));
  const [left, bottom] = fromLonLat([bounds.getWest(), south]);
  const [right, top] = fromLonLat([bounds.getEast(), north]);
  const slant = 1.5 / Math.cos(pitch * RAD + Math.min(toHorizon(pitch), (gl.getVerticalFieldOfView() / 2) * RAD));
  const stretch = 1 / Math.cos(Math.max(Math.abs(south), Math.abs(north)) * RAD);
  const border = RELIEF_M * verticalScale * slant * stretch + 0.1 * Math.max(right - left, top - bottom);
  return wrapAndSliceX([left - border, bottom - border, right + border, top + border], getProjection("EPSG:3857")!);
}
