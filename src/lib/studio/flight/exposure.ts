/**
 * An eye that adapts (settings.ts `eyeAdapts`): one exposure over the whole
 * of the flight's outside picture, which follows how bright what is looked
 * at is and eases to it over a second or two (layers/eyePass.ts draws it).
 *
 * Every part of the picture is exposed by itself as film is,
 * `shown = 1 - exp(-FILM * light)` (cloudscape.ts, light.ts), and opened up
 * only for how high the sun stands. So under a storm's dark base the picture
 * stays murky, over a sunlit deck it glares, and nothing settles coming out
 * of cloud. Here what was shown is read back as light, and the same film
 * exposed again by a factor `e`: `shown' = 1 - (1 - shown)^e`, which is
 * exactly `1 - exp(-FILM * e * light)` for everything drawn with that film.
 *
 * How bright the view is: the mean of its light in log space (a geometric
 * mean, so a small sun or a lit town does not own it), the middle of the
 * view counting most. The eye opens up `STRENGTH` of the way to `KEY` from
 * there, never further than `least` to `most`, and quickly to a brighter
 * view, slowly to a darker one, as eyes do.
 *
 * What it is not: one exposure on top of pictures already exposed, not a
 * picture of light kept unclipped. What was white stays white, closed down
 * or not; a stretched dark has only the steps its eight bits had.
 */

/** The film every part of the picture is exposed with, and the brightest it is read back from (light.ts `unexposed`). */
export const FILM = 2.4;
export const FILM_TOP = 0.98;

/**
 * - `key`: the view's mean light the eye leaves as it is, e = 1: an ordinary
 *   clear day at altitude, as measured over the bench views.
 * - `strength`: how much of the way to that the eye goes, as a power.
 * - `least`, `most`: how far it closes down and opens up at all.
 * - `brighterS`, `darkerS`: how soon it takes to a brighter view and to a
 *   darker one, seconds, as the time to come e times nearer.
 * - `nightMost`: how far it opens up once it is night (`lamps` all on): not
 *   much, or the stars and the towns go to a grey picture.
 */
export const EYE = {
  key: 0.32, strength: 0.45, least: 0.6, most: 1.7, brighterS: 0.6, darkerS: 2.5, nightMost: 1.1,
} as const;

/** The view's light as it is kept between frames, as a power of two: from the darkest it is counted at to the brightest there is. */
export const LOG_LOW = -12;
export const LOG_HIGH = 2;

/** The small picture the view is measured in: a cell of it to every so many of the map's pixels each way. */
export const CELLS = { across: 64, up: 36 } as const;
/** And the blocks of those cells summed before the last step, each `block` by `block`. */
export const BLOCK = { across: 8, up: 6 } as const;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The light a shown brightness was exposed from. */
export function lightOf(shown: number): number {
  return -Math.log(1 - Math.min(Math.max(shown, 0), FILM_TOP)) / FILM;
}

/** A brightness exposed again by `e`: `e` times its light, on the same film. */
export function reexposed(shown: number, e: number): number {
  return 1 - (1 - clamp(shown, 0, 1)) ** e;
}

/** How much the middle of the view counts against its edge, `x` and `y` 0 to 1 across it, `aspect` its width over its height. */
export function lookWeight(x: number, y: number, aspect: number): number {
  const [across, up] = [(x - 0.5) * aspect, y - 0.5];
  return 0.25 + Math.exp(-(across * across + up * up) / 0.125);
}

/** The furthest the eye opens up with the towns' lamps `lamps` of the way on (night.ts): all the way by day, `nightMost` at night. */
export function mostFor(lamps: number): number {
  return EYE.most + (EYE.nightMost - EYE.most) * clamp(lamps, 0, 1);
}

/** The exposure for a view whose light the eye has adapted to, `most` the furthest it may open up. */
export function exposureFor(adapted: number, most: number = EYE.most): number {
  return clamp((EYE.key / Math.max(adapted, 2 ** LOG_LOW)) ** EYE.strength, EYE.least, most);
}

/**
 * The light the eye is adapted to `dt` seconds on, from `adapted` towards
 * `measured`: in log space, sooner to a brighter view than a darker one.
 */
export function adaptedAfter(adapted: number, measured: number, dt: number): number {
  if (!(dt > 0)) return adapted;
  const [from, to] = [Math.log2(adapted), Math.log2(measured)];
  const soon = to > from ? EYE.brighterS : EYE.darkerS;
  return 2 ** (to + (from - to) * Math.exp(-dt / soon));
}

/** A light as the two bytes it is kept in: its power of two, `LOG_LOW` to `LOG_HIGH`, in sixteen bits. */
export function packedLight(light: number): [number, number] {
  const share = clamp((Math.log2(Math.max(light, 2 ** LOG_LOW)) - LOG_LOW) / (LOG_HIGH - LOG_LOW), 0, 1);
  const whole = Math.round(share * 65535);
  return [whole >> 8, whole & 255];
}

/** The light kept in two bytes. */
export function unpackedLight(high: number, low: number): number {
  return 2 ** (LOG_LOW + ((high * 256 + low) / 65535) * (LOG_HIGH - LOG_LOW));
}

/** A number as GLSL has a float. */
const float = (value: number) => value.toFixed(6);

/** The same in GLSL, for the eye's passes: lights as powers of two, and kept as two of a texel's channels. */
export const EYE_GLSL = `
const float FILM = ${float(FILM)};
const float LOG_LOW = ${float(LOG_LOW)};
const float LOG_HIGH = ${float(LOG_HIGH)};
float logLightOf(vec3 shown) {
  float luma = dot(shown, vec3(0.2126, 0.7152, 0.0722));
  return log2(max(-log(1.0 - min(luma, ${float(FILM_TOP)})) / FILM, exp2(LOG_LOW)));
}
vec2 packedLog(float power) {
  float whole = floor(clamp((power - LOG_LOW) / (LOG_HIGH - LOG_LOW), 0.0, 1.0) * 65535.0 + 0.5);
  float high = floor(whole / 256.0);
  return vec2(high, whole - high * 256.0) / 255.0;
}
float unpackedLog(vec2 kept) {
  vec2 bytes = floor(kept * 255.0 + 0.5);
  return LOG_LOW + (bytes.x * 256.0 + bytes.y) / 65535.0 * (LOG_HIGH - LOG_LOW);
}
float lookWeight(vec2 at, float aspect) {
  vec2 off = (at - 0.5) * vec2(aspect, 1.0);
  return 0.25 + exp(-dot(off, off) / 0.125);
}
float exposureFor(float adaptedLog, float most) {
  return clamp(exp2(${float(EYE.strength)} * (${float(Math.log2(EYE.key))} - adaptedLog)), ${float(EYE.least)}, most);
}
float adaptedAfter(float fromLog, float toLog, float dt) {
  float soon = toLog > fromLog ? ${float(EYE.brighterS)} : ${float(EYE.darkerS)};
  return toLog + (fromLog - toLog) * exp(-max(dt, 0.0) / soon);
}
`;
