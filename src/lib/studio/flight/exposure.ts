/**
 * How far a flight's picture is opened up under thick cloud, as a camera
 * opens up, or an eye: a storm's underside is a tenth as bright as its top,
 * and is no black sky to whoever stands under it. Measured against webcams:
 * their skies are much the same brightness under a storm as beside it, and
 * the exposure written beside the pictures says why.
 *
 * What is metered is the sky as it was drawn (layers/lightMeter.ts), and
 * opened are the clouds, the clear sky between them and the haze. Not the
 * ground, whose picture is opened up where it is shaded already (light.ts),
 * nor the radar's colours. Only ever opened: what is bright stays as it is.
 *
 * Not after sunset, when it is to get dark (night.ts).
 */

/**
 * - `level`: how bright a sky is left alone, 0 to 1 as it is shown: a plain
 *   overcast is over it, a storm's underside well under. And how much of what
 *   is missing to it is made up for (`makesUp`), up to how many times the
 *   light (`most`).
 * - `least`: how much of the picture has to be sky for all of that, or a
 *   strip of it at the top would say how bright the whole is.
 * - `adaptS`: how long it takes, as an eye needs a moment.
 * - `goneS`: after this long without a picture the next is as it is to be at once.
 */
export const EXPOSED = { level: 0.58, makesUp: 0.9, most: 3, least: 0.1, adaptS: 0.9, goneS: 2 } as const;

/**
 * How bright the sky is, from the meter's points: of each, four bytes, how
 * bright its cloud is, how much of it is cloud, and how much is open sky.
 * Open sky counts as bright enough whatever its colour. Null with too little
 * of either to say.
 */
export function skyLevel(points: Uint8Array): number | null {
  let [light, cloud, open] = [0, 0, 0];
  for (let at = 0; at < points.length; at += 4) {
    light += points[at];
    cloud += points[at + 1];
    open += points[at + 2];
  }
  const sky = cloud + open, whole = (points.length / 4) * 255;
  if (sky < 0.01 * whole) return null;
  const level = (light + open * EXPOSED.level) / sky;
  return EXPOSED.level + (level - EXPOSED.level) * Math.min(1, sky / (EXPOSED.least * whole));
}

/** How many times the light a sky so bright is shown with, 1 for a bright one; `day`, how much of the day there is, 0 to 1. */
export function openedFor(level: number | null, day: number): number {
  if (level === null || level >= EXPOSED.level) return 1;
  const wanted = level + EXPOSED.makesUp * (EXPOSED.level - level);
  const times = Math.log(1 - wanted) / Math.log(1 - Math.max(level, 0.01));
  return 1 + (Math.min(times, EXPOSED.most) - 1) * Math.min(Math.max(day, 0), 1);
}

/** From how far it is opened to how far it is to be, so many seconds on. */
export function adapted(from: number, to: number, seconds: number): number {
  if (seconds > EXPOSED.goneS) return to;
  const next = from + (to - from) * (1 - Math.exp(-Math.max(seconds, 0) / EXPOSED.adaptS));
  return Math.abs(next - to) < 0.004 ? to : next;
}

/** GLSL for a colour as shown, with so many times the light: what was white stays white, as on film. */
export const OPENED_GLSL = `
vec3 openedUp(vec3 shown, float times) {
  return 1.0 - pow(1.0 - clamp(shown, 0.0, 0.998), vec3(times));
}
`;
