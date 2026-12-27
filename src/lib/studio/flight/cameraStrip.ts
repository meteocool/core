/**
 * The strip a notch or an island cuts off the side of a phone held on its
 * side, where the flight's round buttons go: how much room it has for them
 * above the camera and under it. The camera is halfway along the screen's
 * side, and the view goes down to the screen's foot; a browser's own bars
 * over the view push its top down towards the camera.
 */

/** How wide the strip has to be to hold a button, CSS pixels: a notch's or an island's, not a rounded corner's. */
const STRIP_LEAST = 40;
/** An island's strip is wider than a notch's; half the length of each, CSS pixels. */
const ISLAND_STRIP = 55;
const ISLAND_HALF = 63;
const NOTCH_HALF = 105;
/** What one button and the licences' link take above the camera, CSS pixels. */
const ONE_OVER = 66;
/** A browser's bars are at least so high, CSS pixels. */
const BARS = 24;

export interface CameraStrip {
  /** How many buttons there is room for above the camera. */
  over: 0 | 1 | 2;
  /** The camera is a notch: longer than an island, it leaves room for two buttons under it, not three. */
  notched: boolean;
}

/** The strip, from the view's inset, its height and the screen's short side, CSS pixels; null where it holds no button. */
export function cameraStrip(inset: number, viewHeight: number, screenSide: number): CameraStrip | null {
  if (!(inset >= STRIP_LEAST)) return null;
  const notched = inset < ISLAND_STRIP;
  if (screenSide - viewHeight < BARS) return { over: 2, notched };
  const room = viewHeight - screenSide / 2 - (notched ? NOTCH_HALF : ISLAND_HALF);
  return { over: room >= ONE_OVER && !notched ? 1 : 0, notched };
}
