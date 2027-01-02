/**
 * The light a flight is flown in: where its sun stands, and what that sun
 * makes of the sky, the clouds, the water, the ground and the aircraft.
 * One state, read by everything that draws a part of it, so that none of
 * them is lit by another sun than the rest.
 *
 * Without the reader's say (settings.ts `realSun`) it is one afternoon for
 * every flight: the sun where the storm layer has it, 33 degrees up in the
 * west-south-west, and the colours each part was painted in for it. With
 * it, the sun stands where it stood over the aircraft when the radar looked
 * (sun.ts), and everything takes its colour from how high that is.
 *
 * ## The colours
 *
 * All of them from two numbers a height of the sun gives:
 *
 * - how much air its light comes through, which takes blue out of it
 *   before red: yellow at ten degrees, orange at five, and the more so the
 *   lower down it falls, so a tower's foot is redder than its top;
 * - how much light the sky itself gives, which falls off more slowly.
 *
 * Both as a share of what they are with the sun at 33 degrees, where every
 * part is exactly as it was painted; and both brightened the way an eye or
 * a camera opens up as the light goes (`EXPOSURE`), or five degrees would
 * be a quarter as bright as thirty.
 *
 * The sun is never let lower than `LOWEST_SUN` here: what comes after, dusk
 * and night, is night.ts's, for a flight that has asked for it.
 */
import type { SkySpecification } from "maplibre-gl";
import type { SkyLight } from "../../../layers/cellVolumeLayer";
import { skyAt } from "./skyDome";
import { sunApart, sunward, type SunPlace } from "./sun";
import type { NightSky } from "./night";
import type { Vec3 } from "./view";

export type Rgb = [number, number, number];

/** Where the sun stands where the reader has not asked for the real one, as the storm layer's own does: east, north and up. */
export const SUN_DIRECTION: [number, number, number] = [-0.8, -0.25, 0.55];

/** The lowest the sun is let stand, degrees. */
export const LOWEST_SUN = 5;
/** How far the sun has to have moved for the light to be made anew, degrees: every cloud's own light is worked out again for it. */
export const SUN_STEP = 0.9;

/** How much of red, green and blue a clear sky takes out of light that falls straight down through all of it, as an optical depth. */
export const AIR: Rgb = [0.1, 0.17, 0.31];
/** How high up the air is thinner by e, km. */
const AIR_KM = 8;
/** How much of a drop in light is made up for: 0 leaves it, 1 hides it. */
const EXPOSURE = 0.65;
/** The same for the ground alone, on top of that. */
const GROUND_OPENED = 0.4;
/** How much of the light on level ground is the sky's, the sun at 33 degrees. */
export const SKY_SHARE = 0.216;
/** The sky's own tint as the sun goes down, at `LOWEST_SUN`: deeper blue. */
const SKY_LOW: Rgb = [0.92, 0.98, 1.12];

export interface FlightLight extends SkyLight {
  /** The same way to the sun as the aircraft's frame is turned from: north, east and down. */
  world: Vec3;
  /** The map's own sky: overhead, the horizon, and the haze the ground goes into. */
  sky: SkySpecification;
  /** The clear sky over all of that (skyDome.ts): how high its sun stands, degrees, and how much of the sky it is, 1 by day and none once the sun has set. */
  dome: { elevation: number; share: number };
  /** The sun's disc and its glare, added to the sky. */
  disc: Rgb;
  /** The sun's colour as the water throws it back, and how strongly: a low sun is thrown back so much more that its glitter would be one white blot. */
  glitter: Rgb;
  glint: number;
  /** The satellite's deck: the haze it goes into. Its light is the storms', from `uniforms`. */
  deck: { haze: Rgb };
  /** What the sun's light on the aircraft is multiplied by, and the sky's. */
  craft: { sun: Rgb; sky: Rgb };
  /** What the ground's picture is multiplied by in the sun, and where a cloud has taken the sun away. */
  ground: { lit: Rgb; shaded: Rgb };
  /** Whether the clouds throw shadows, and whether the ground takes any of this at all: not where it shows the radar's colours. */
  shadows: boolean;
  litGround: boolean;
  /** Twilight, the moon and the stars (night.ts), for a flight that has them. */
  night?: NightSky;
}

/** The haze at the horizon the storms' own (`PAINTED_HAZE`) was painted against. */
const PAINTED_FOG = "#cbdbea";
/** Where in the clear sky the colours of the map's own are taken from: how high, and how far round from the sun, degrees. */
const TAKEN_AT = { overhead: [35, 110], horizon: [0.8, 110], fog: [2, 140] } as const;

const unit = (way: readonly [number, number, number]): [number, number, number] => {
  const length = Math.hypot(...way);
  return [way[0] / length, way[1] / length, way[2] / length];
};
export const each = (make: (channel: number) => number): Rgb => [make(0), make(1), make(2)];
export const channels = (hex: string): Rgb => each((at) => parseInt(hex.slice(1 + at * 2, 3 + at * 2), 16) / 255);
export const hexOf = (colour: Rgb) => `#${colour.map((part) => Math.round(Math.min(Math.max(part, 0), 1) * 255).toString(16).padStart(2, "0")).join("")}`;
const between = (a: Rgb, b: Rgb, share: number): Rgb => each((at) => a[at] + (b[at] - a[at]) * share);
const brightness = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** The height of the sun everything was painted for, degrees. */
export const PAINTED_SUN = (Math.asin(unit(SUN_DIRECTION)[2]) * 180) / Math.PI;

/** How many times the air straight overhead the sun's light comes through (Kasten and Young, 1989). */
export function airMass(elevation: number): number {
  return 1 / (Math.sin((elevation * Math.PI) / 180) + 0.50572 * (elevation + 6.07995) ** -1.6364);
}

/** How much more air than at `PAINTED_SUN`: none for a higher sun, whose light is white already. */
export const moreAir = (elevation: number) => Math.max(0, airMass(elevation) - airMass(PAINTED_SUN));

/** The sky's own light against what it is at `PAINTED_SUN`. */
const skyGives = (elevation: number) => Math.min(1, ((elevation + 2) / (PAINTED_SUN + 2)) ** 0.6);

/** What is left of the sun's light where `pressure` of the air is still overhead, 1 at the sea. */
const sunLeft = (elevation: number, pressure: number): Rgb => each((at) => Math.exp(-AIR[at] * moreAir(elevation) * pressure));

/** How much the picture is brightened for the light that is left half way up a storm. */
export const opened = (elevation: number) => brightness(sunLeft(elevation, 0.6)) ** -EXPOSURE;

/** A colour the cloud shader reads before it exposes it, from the one it is to come out as. */
const unexposed = (shown: number) => -Math.log(1 - Math.min(shown, 0.98)) / 2.4;

/**
 * GLSL for all a flight's clouds, the storms and the satellite's deck alike:
 * the sun's light and the sky's against the day they were painted for, set
 * from `FlightLight.uniforms`. Lit by the one, a storm and the layer it
 * stands in are the same colour under a low sun.
 */
export const SUN_TONE_GLSL = `
/** What is left of the sun's light at sea level is exp(-uSunAir) of uSunGain, and all of it above the air. */
uniform vec3 uSunGain;
uniform vec3 uSunAir;
/** The sky's own light, against the day it was painted for. */
uniform vec3 uSkyTone;
/** How high the earth's own shadow reaches, km, and how far over and under that it goes soft: below the ground by day. */
uniform vec3 uEarthShade;
vec3 sunToneAt(float heightKm) {
  float over = smoothstep(-uEarthShade.y, uEarthShade.y, heightKm - uEarthShade.x);
  return uSunGain * over * exp(-uSunAir * exp(-heightKm / ${AIR_KM}.0));
}
`;

/** GLSL for the air between two heights, km. */
export const AIR_BETWEEN_GLSL = `
/** How much of air that is thinner by e every \`scale\` km lies between two heights, against as much of it at the sea. */
float airBetween(float low, float high, float scale) {
  float apart = high - low;
  return abs(apart) < 0.05 ? exp(-low / scale) : scale * (exp(-low / scale) - exp(-high / scale)) / apart;
}
`;

/**
 * GLSL for how much of a cloud's colour is the haze's between it and the eye,
 * 0 to 1: for the storms as they are drawn, and for the satellite's deck,
 * which takes the sun's glow out of that haze again where it hides the sun
 * (scenicPass.ts).
 */
export const HAZE_SHARE_GLSL = `
/** A cloud so far off goes the colour of the horizon behind it. */
float hazedShare(float farKm) { return 0.82 * (1.0 - exp(-farKm / 150.0)); }
${AIR_BETWEEN_GLSL}/** The same by the air the ray comes through: the haze lies in the lowest kilometres, so a far storm's foot is lost in it and its top is clear. */
float airedShare(float farKm, float fromKm, float heightKm) {
  float depth = farKm * (0.0085 * airBetween(fromKm, heightKm, 8.0) + 0.024 * airBetween(fromKm, heightKm, 1.8));
  return 0.9 * (1.0 - exp(-depth));
}
`;

/**
 * How much of the sun's light a deep shaft of rain sends back: a third of
 * what a cloud does, as drops pass most of it on. With none, a shower with
 * the sun full on it was as dark as one in the shade.
 */
const RAIN_SHINES = "0.3";

/** GLSL for a flight's skies: what they are lit by, set from `FlightLight.uniforms`. */
export const SKY_LIGHT_GLSL = `${SUN_TONE_GLSL}${HAZE_SHARE_GLSL}
/** The haze far clouds go into, and how much warmer that is under the sun. */
uniform vec3 uSkyHaze;
uniform vec3 uHazeGlow;
/** How much of the rainbow and the glory a sun makes: none for the painted one, which stands where no sun is, nor for the moon. */
uniform vec3 uSunBows;
vec3 sunlightAt(float heightKm) { return SUNLIGHT * sunToneAt(heightKm); }
/** What rain sends back of the sun that reaches it (direct, 0 to 1), from the side of it that is lit: all of that is seen with the sun behind the eye, and none looking into it. */
vec3 rainShine(vec3 sunshine, float direct, float towardSun) { return sunshine * (${RAIN_SHINES} * direct * (0.5 - 0.5 * towardSun)); }
vec3 hazeTowards(float towardSun) { return uSkyHaze + uHazeGlow * pow(max(towardSun, 0.0), 4.0); }
vec3 hazedSky(vec3 colour, float towardSun) {
  return mix(colour, hazeTowards(towardSun), hazedShare(rayKm));
}
#ifdef SKY_FINE
vec3 airedSky(vec3 colour, float towardSun, float heightKm) {
  return mix(colour, hazeTowards(towardSun), airedShare(rayKm, eyeKm, heightKm));
}
#endif
`;

const PAINTED_HAZE: Rgb = [0.66, 0.8, 1.05];

/** The light with the sun at a place in the sky; `way` for where that has been written down otherwise. */
function lightFrom(sun: SunPlace, way: readonly [number, number, number] = sunward(sun)): FlightLight {
  const { elevation } = sun;
  // 0 at the sun it was painted for and higher, 1 at the lowest there is.
  const low = Math.min(1, moreAir(elevation) / moreAir(LOWEST_SUN));
  const gain = opened(elevation);
  const tint = between([1, 1, 1], SKY_LOW, low);
  const skyTone = each((at) => skyGives(elevation) * gain * tint[at]);
  const sunTone = (pressure: number): Rgb => {
    const left = sunLeft(elevation, pressure);
    return each((at) => left[at] * gain);
  };
  const taken = ([high, round]: readonly [number, number]) => skyAt(elevation, 0.3, high, round);
  const [overhead, horizon, fog] = [taken(TAKEN_AT.overhead), taken(TAKEN_AT.horizon), taken(TAKEN_AT.fog)];
  const painted = channels(PAINTED_FOG);

  // The ground: the sun by how steeply it falls, and the sky; then as it is shown, on a screen's scale and not the light's.
  const steep = Math.sin((elevation * Math.PI) / 180) / Math.sin((PAINTED_SUN * Math.PI) / 180);
  const atSea = sunTone(1);
  const fromSky = each((at) => SKY_SHARE * skyTone[at]);
  const inSun = each((at) => (1 - SKY_SHARE) * steep * atSea[at] + fromSky[at]);
  // A high sun is more light than the ground was painted in, which its picture has no room for: the shadow is that much deeper instead.
  const most = Math.max(1, ...inSun);
  // And opened up once more for a low one: the picture is dark to begin with, and has no light of its own that the clouds' exposure would leave room for.
  const lifted = Math.min(1, brightness(inSun)) ** -GROUND_OPENED;
  const shown = (light: number) => Math.min(1, ((light / most) * lifted) ** (1 / 2.2));

  const haze = each((at) => (PAINTED_HAZE[at] * unexposed(fog[at])) / unexposed(painted[at]));
  // Under an overcast: as bright, and grey, with none of a low sun's red in it.
  const hazeInShade = each(() => brightness(haze));
  const discTone = sunTone(0.5);
  const brightest = Math.max(...discTone);
  const [east, north, up] = unit(way);
  return {
    toward: way,
    world: [north, east, -up],
    uniforms: {
      uSunGain: [gain, gain, gain],
      uSunAir: each((at) => AIR[at] * moreAir(elevation)),
      uSkyTone: skyTone,
      uSkyHaze: haze,
      uHazeGlow: [0.34 * low, 0.13 * low, 0],
      uHazeShade: between(haze, hazeInShade, low),
      uEarthShade: [-10, 1, 0],
      uSunBows: [1, 0, 0],
    },
    sky: {
      "sky-color": hexOf(overhead),
      "horizon-color": hexOf(horizon),
      "fog-color": hexOf(fog),
      "sky-horizon-blend": 0.55,
      "horizon-fog-blend": 0.75,
      "fog-ground-blend": 0.35,
      "atmosphere-blend": 0,
    },
    disc: each((at) => [1, 0.96, 0.88][at] * (discTone[at] / brightest)),
    dome: { elevation, share: 1 },
    glitter: each((at) => [1, 0.96, 0.88][at] * sunTone(0.9)[at]),
    glint: Math.min(1, steep) ** 1.5,
    deck: { haze: horizon },
    craft: { sun: sunTone(0.4), sky: skyTone },
    ground: { lit: each((at) => shown(inSun[at])), shaded: each((at) => shown(fromSky[at] * [0.92, 1, 1.16][at])) },
    shadows: false,
    litGround: true,
  };
}

const painted = lightFrom(
  { elevation: PAINTED_SUN, azimuth: ((Math.atan2(SUN_DIRECTION[0], SUN_DIRECTION[1]) * 180) / Math.PI + 360) % 360 },
  SUN_DIRECTION,
);
/** The one afternoon every flight was flown in: the sun the clouds were painted for. It makes no rainbow, standing where no sun does. */
export const PAINTED_LIGHT: FlightLight = { ...painted, uniforms: { ...painted.uniforms, uSunBows: [0, 0, 0] } };

/** The sun as the flight has it: never under `LOWEST_SUN`, where it would have set. */
export const heldUp = ({ elevation, azimuth }: SunPlace): SunPlace => ({ elevation: Math.max(elevation, LOWEST_SUN), azimuth });

/** The light of a sun standing there, held up if it is too low. */
export const lightOf = (sun: SunPlace): FlightLight => lightFrom(heldUp(sun));

/** Whether the sun has moved enough from where a light was made for it to make another. */
export const sunMoved = (from: SunPlace, to: SunPlace): boolean => sunApart(heldUp(from), heldUp(to)) >= SUN_STEP;

/**
 * The light now. The flight sets it (pilot.ts), and what is drawn for the
 * flight alone reads it here each frame; the storm layer, which is the
 * map's, is handed it (`CloudsLayer.setLight`).
 */
export const flightLight: { now: FlightLight } = { now: PAINTED_LIGHT };

/**
 * What a contrail's white is multiplied by under the sun there is: ice in
 * plain sunlight, so a low sun turns it as gold as the clouds, and dusk takes
 * its light away. From the light on an aircraft (`craft`); none of it
 * changed under the sun everything was painted for.
 */
export function trailTint(sun: readonly [number, number, number], sky: readonly [number, number, number]): Rgb {
  const lit = (at: number) => Math.min(1, 0.6 * sun[at] + 0.4 * sky[at]);
  return [lit(0), lit(1), lit(2)];
}
