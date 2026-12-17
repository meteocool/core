/**
 * Crepuscular rays: shafts of sunlight and of shadow in the hazy air, fanning
 * out from a sun behind or at the edge of a cloud (layers/sunRays.ts draws
 * them). What is worked out once a frame, not for each pixel: where the sun
 * is in the picture, and how strongly the air shows its light, by how high
 * the sun stands and how much hazy air the eye looks through.
 *
 * A trial beside the rest of the flight's light (settings.ts `sunRays`).
 */
import type { FlightLight } from "./light";

type Mat4 = ArrayLike<number>;

/** How far outside the picture the sun may be and still throw rays into it, as a share of the picture's width or height. */
export const RAYS_OUTSIDE = 1 / 3;
/** How far under the horizon the sun's rays are gone, and over it they are whole, degrees. */
export const RAYS_GONE_DEG = -3;
export const RAYS_WHOLE_DEG = 1;
/** How far up most of the haze lies, km: the air's own, thicker near the ground. */
export const HAZE_KM = 2.5;

/**
 * Where a way to the sun (east, north, up) is in a picture drawn with `main`
 * (the map's matrix), in clip space's x and y, -1 to 1 across the picture;
 * null where the sun is behind the eye. The way taken as a point infinitely
 * far off: on the map, where the sun's disc is drawn (scenicPass.ts).
 */
export function sunOnScreen(main: Mat4, toward: readonly [number, number, number]): [number, number] | null {
  const [east, north, up] = toward;
  // The map's y runs south.
  const [x, y, w] = [0, 1, 3].map((row) => main[row] * east - main[4 + row] * north + main[8 + row] * up);
  if (!(w > 1e-12)) return null;
  return [x / w, y / w];
}

const smooth = (from: number, to: number, value: number): number => {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

/** How much of the rays a sun at that place in the picture throws: all of it inside, none from `RAYS_OUTSIDE` outside on. */
export function onScreenShare(at: readonly [number, number]): number {
  const outside = Math.max(Math.abs(at[0]), Math.abs(at[1])) - 1;
  // Clip space is two across the picture.
  return 1 - smooth(0, 2 * RAYS_OUTSIDE, outside);
}

/**
 * How strongly the air shows the sun's light at a height of it, degrees: a
 * low sun's comes through more air and lights the haze along the eye's way
 * to it, a high one's is less seen; none once it is more than a few degrees
 * under the horizon.
 */
export function sunHeightShare(elevation: number): number {
  return smooth(RAYS_GONE_DEG, RAYS_WHOLE_DEG, elevation) * (1 - 0.6 * smooth(12, 50, elevation));
}

/** How much of the haze the rays are seen in there is round an eye so many km up: most of it under the lowest few km. */
export function hazeShare(eyeKm: number): number {
  return 0.45 + 0.55 * Math.exp(-Math.max(eyeKm, 0) / HAZE_KM);
}

/** The way to the sun of a light, east, north and up: the real one under the horizon too, where the night has it. */
export function sunOf(light: Pick<FlightLight, "toward" | "night">): [number, number, number] {
  const [east, north, up] = light.night?.sun ?? light.toward;
  const length = Math.hypot(east, north, up) || 1;
  return [east / length, north / length, up / length];
}

/** How high a way to the sun stands, degrees. */
export const elevationOf = (toward: readonly [number, number, number]): number => (
  (Math.asin(Math.min(1, Math.max(-1, toward[2] / (Math.hypot(...toward) || 1)))) * 180) / Math.PI
);

/**
 * The rays as one frame has them: where the sun is in the picture (clip
 * space), the way to it, and how strong they are, 0 to 1, by how high it
 * stands, how far up the eye is, and how far outside the picture it is;
 * null for none.
 */
export function raysNow(
  main: Mat4, light: Pick<FlightLight, "toward" | "night">, eyeKm: number,
): { at: [number, number]; sun: [number, number, number]; strength: number } | null {
  const sun = sunOf(light);
  const at = sunOnScreen(main, sun);
  if (!at) return null;
  const strength = sunHeightShare(elevationOf(sun)) * hazeShare(eyeKm) * onScreenShare(at);
  return strength > 1e-3 ? { at, sun, strength } : null;
}
