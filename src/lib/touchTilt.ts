/**
 * Two fingers tilt the 3D map only when they shove it, as in Google Maps and
 * Apple Maps: both moving straight up or down together, a hand's width apart
 * and staying so. Any other two-finger drag pans, pinches and turns it.
 *
 * MapLibre's own rule takes any two-finger drag that starts more up or down
 * than sideways, in the same direction, for a tilt, and a tilt holds the
 * gesture to the end: a two-finger pan up the screen, or a pinch drifting
 * upwards, tilted the map and never moved it.
 *
 * The verdict is MapLibre's still, made stricter. It waits for more travel
 * than MapLibre's 2 px, since a few pixels of a real finger say little about
 * where it is going, and while it waits the map pans, as it does in MapLibre.
 */

type Vector = { x: number; y: number };

/** How far both fingers travel before the drag is called a tilt or not, in CSS px. */
export const TILT_DECIDED_AFTER = 8;

/** Within 30° of straight up or down. */
const STEEP = Math.tan((60 * Math.PI) / 180);

/** How much the fingers' spacing may change, as a share of the farther finger's travel. */
const SPACING_GIVE = 0.5;

const length = ({ x, y }: Vector) => Math.hypot(x, y);

/**
 * Whether two fingers that have moved by `a` and `b` since they came down
 * are shoving the map: true, false, or undefined while they have not gone far
 * enough to tell.
 */
export function shoves(a: Vector, b: Vector): boolean | undefined {
  if (length(a) < TILT_DECIDED_AFTER || length(b) < TILT_DECIDED_AFTER) return undefined;
  const steep = (v: Vector) => Math.abs(v.y) >= STEEP * Math.abs(v.x);
  const together = a.y > 0 === b.y > 0;
  // Each finger's travel is also how far it went from the other, so their
  // difference is the change in spacing: a pinch's, or a turn's.
  const spacing = length({ x: b.x - a.x, y: b.y - a.y });
  return steep(a) && steep(b) && together && spacing <= SPACING_GIVE * Math.max(length(a), length(b));
}

/** The part of MapLibre's `TwoFingersTouchPitchHandler` this reads and replaces. */
export type TouchPitch = {
  _valid?: boolean;
  gestureBeginsVertically(vectorA: Vector, vectorB: Vector, timeStamp: number): boolean | undefined;
};

/**
 * Have `touchPitch` (a map's `touchPitch`) tilt only for a shove. MapLibre's
 * own verdict comes first, for its one-finger timeout; a tilt it would have
 * is then held to `shoves`.
 */
export function tiltOnlyOnShove(touchPitch: TouchPitch): void {
  const own = touchPitch.gestureBeginsVertically;
  touchPitch.gestureBeginsVertically = function (this: TouchPitch, a, b, timeStamp) {
    if (this._valid !== undefined) return this._valid;
    const verdict = own.call(this, a, b, timeStamp);
    return verdict === true ? shoves(a, b) : verdict;
  };
}
