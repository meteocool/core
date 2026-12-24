/**
 * The middle of the map element, as opposed to the View's centre.
 *
 * The flat maps' shared View carries the bottom tray as padding, so its centre
 * is the middle of what the tray leaves visible. It moves whenever the tray
 * changes height, because OpenLayers keeps what is on screen in place and
 * moves the centre instead. That makes it the wrong thing to write down or to hand
 * across. A page is built with no tray, the tray arrives, and the centre the
 * View then reports is half a tray from the one it was given, so every reload
 * of a URL moved the map by that much. The 3D map, which has no tray, took the
 * View's centre for the middle of its own element and shifted the same way on
 * every switch.
 *
 * The element's middle stays put through all of that, and it is what MapLibre
 * calls its centre, so it is the one both maps and the URL agree on.
 */
import type View from "ol/View";
import type { Coordinate } from "ol/coordinate";

/**
 * What OpenLayers moves the View's centre by when `padding` goes to none, in
 * map units at `resolution` (the arithmetic of its own padding setter). Added
 * to the View's centre it gives the element's middle; subtracted, back again.
 */
export function paddingOffset(padding: number[] | undefined, resolution: number): Coordinate {
  const [top, right, bottom, left] = padding ?? [0, 0, 0, 0];
  return [(resolution / 2) * (right - left), -(resolution / 2) * (bottom - top)];
}

/** Where the middle of the map element is, or undefined before the View has a centre. */
export function elementCentre(view: View): Coordinate | undefined {
  const centre = view.getCenter();
  if (!centre) return undefined;
  const [dx, dy] = paddingOffset(view.padding, view.getResolution() ?? 0);
  return [centre[0] + dx, centre[1] + dy];
}

/**
 * Put the middle of the map element at `coordinate`.
 *
 * Measured at the current resolution, so a caller changing the zoom as well
 * sets it first.
 */
export function setElementCentre(view: View, coordinate: Coordinate): void {
  const [dx, dy] = paddingOffset(view.padding, view.getResolution() ?? 0);
  view.setCenter([coordinate[0] - dx, coordinate[1] - dy]);
}

/**
 * Give the View its padding without the map reporting a move.
 *
 * OpenLayers keeps what is on screen in place by moving the View's centre by
 * what the padding changed. The two sums do not always cancel to the last
 * bit, and a map drawn around a point one rounding error from the last one
 * has moved as far as OpenLayers is concerned: the tray growing by a line
 * was a `movestart`, which closed the point menu, dropped a finger's hold on
 * the map and loaded again what a move loads again. So the centre is nudged
 * until the map draws around the very point it drew around before.
 */
export function setPadding(view: View, padding: number[]): void {
  if (!view.getCenter() || view.getResolution() === undefined) {
    view.padding = padding;
    return;
  }
  const drawn = view.getState().center;
  view.padding = padding;
  // One nudge settles it; the count is for a sum that rounds back and forth.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const now = view.getState().center;
    const dx = drawn[0] - now[0];
    const dy = drawn[1] - now[1];
    if (dx === 0 && dy === 0) return;
    const centre = view.getCenter()!;
    view.setCenter([centre[0] + dx, centre[1] + dy]);
  }
}
