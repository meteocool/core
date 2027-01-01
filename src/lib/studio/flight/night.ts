/**
 * The light of a flight once its sun is low: down through sunset and
 * twilight into the night, and the moon's after that. light.ts holds the sun
 * up at five degrees; here it goes on down.
 *
 * A trial beside that one (settings.ts `realNight`), and only with the real
 * sun (`realSun`).
 *
 * - The sun's own light goes first at the ground and last at the storms'
 *   tops: the earth's shadow rises, four kilometres with the sun two degrees
 *   under the horizon and twelve with it three and a half under. An anvil
 *   is still orange over a ground in dusk.
 * - The sky's light follows, and what is left of it is blue.
 * - Then the moon, where it is up, from where it stands and as bright as it
 *   is that night; and without one the stars, as many as the sky is dark
 *   enough for.
 *
 * The picture is exposed as an eye that has had time to get used to the
 * dark: a full moon's light is a four hundred thousandth of the sun's, and
 * is drawn as a quarter of it.
 */
import { moonAt, planetsAt, skyTurn, type MoonPlace, type PlanetPlace } from "./nightSky";
import {
  AIR, channels, each, hexOf, lightOf, LOWEST_SUN, moreAir, opened, SKY_SHARE, type FlightLight, type Rgb,
} from "./light";
import { sunward, type SunPlace } from "./sun";
import type { Vec3 } from "./view";

/** What the sky has in it besides the sun's disc, for its own pass (layers/nightPass.ts). Ways are east, north and up. */
export interface NightSky {
  /** The way to the sun, under the horizon too. */
  sun: Vec3;
  /** Twilight over where the sun went down, added to the sky: along the horizon, over that, and high up. */
  glow: { low: Rgb; middle: Rgb; high: Rgb };
  /** The pink belt opposite, over the earth's shadow: its colour, and the sine of how high it stands. */
  belt: { colour: Rgb; at: number };
  moon: { way: Vec3; place: MoonPlace; tone: Rgb } | null;
  /** From the equator of J2000 to the place's east, north and up, a column at a time. */
  turn: number[];
  planets: PlanetPlace[];
  /** The faintest star to be seen straight overhead, as a magnitude. */
  faintest: number;
  /** How bright the Milky Way's brightest part is drawn. */
  milkyWay: number;
  /** How far the lamps of the towns have come on, 0 to 1. */
  lamps: number;
}

export interface NightLight extends FlightLight {
  night: NightSky;
}

/** The earth's radius, km; and how far the air bends the light of a sun on the horizon, degrees. */
const EARTH_KM = 6371;
const BENT = 0.57;
/** Sun heights, degrees, with what something is at each; between them, between those. */
type Keys<T> = ReadonlyArray<readonly [number, T]>;

function keyed(keys: Keys<Rgb>, elevation: number): Rgb {
  const after = keys.findIndex(([at]) => at <= elevation);
  if (after === 0) return keys[0][1];
  if (after < 0) return keys[keys.length - 1][1];
  const [[above, a], [below, b]] = [keys[after - 1], keys[after]];
  const share = (above - elevation) / (above - below);
  return each((at) => a[at] + (b[at] - a[at]) * share);
}
const keyedNumber = (keys: Keys<number>, elevation: number): number => (
  keyed(keys.map(([at, value]) => [at, [value, value, value]] as const), elevation)[0]
);
const ramp = (value: number, from: number, to: number) => {
  const share = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

const hues = (keys: Keys<string>): Keys<Rgb> => keys.map(([at, hex]) => [at, channels(hex)] as const);
/** The map's own sky with the sun down there, away from where the sun went: overhead, the horizon and the haze. Down to these from the day's (light.ts). */
const OVERHEAD = hues([[0, "#22407a"], [-4, "#182d5c"], [-8, "#101f46"], [-12, "#0b1530"], [-18, "#080f22"]]);
const HORIZON = hues([[0, "#928d9c"], [-4, "#454f70"], [-8, "#2b3b64"], [-12, "#1a2643"], [-18, "#141d33"]]);
const FOG = hues([[0, "#74737f"], [-4, "#39425b"], [-8, "#212e4d"], [-12, "#141d35"], [-18, "#0f1628"]]);
/** What a full moon overhead adds to those. */
const MOONLIT: Rgb = [0.035, 0.07, 0.14];

const GLOW_LOW: Keys<Rgb> = [
  [5, [0, 0, 0]], [0, [0.46, 0.25, 0.03]], [-3, [0.62, 0.3, 0.03]], [-6, [0.5, 0.2, 0.02]], [-9, [0.24, 0.085, 0.012]],
  [-12, [0.07, 0.02, 0.006]], [-15, [0.015, 0.005, 0.002]], [-18, [0, 0, 0]],
];
const GLOW_MIDDLE: Keys<Rgb> = [
  [5, [0, 0, 0]], [0, [0.17, 0.11, 0.04]], [-3, [0.26, 0.17, 0.08]], [-6, [0.16, 0.12, 0.08]], [-9, [0.065, 0.058, 0.05]],
  [-12, [0.018, 0.02, 0.025]], [-16, [0, 0, 0]],
];
const GLOW_HIGH: Keys<Rgb> = [
  [5, [0, 0, 0]], [0, [0.02, 0.05, 0.08]], [-3, [0.03, 0.07, 0.12]], [-6, [0.02, 0.05, 0.1]], [-9, [0.005, 0.02, 0.05]],
  [-12, [0, 0.006, 0.018]], [-16, [0, 0, 0]],
];
const BELT: Keys<Rgb> = [[5, [0, 0, 0]], [1, [0.13, 0.05, 0.06]], [-2, [0.15, 0.055, 0.075]], [-5, [0.05, 0.02, 0.035]], [-7, [0, 0, 0]]];
const BELT_AT: Keys<number> = [[2, 0.05], [0, 0.1], [-3, 0.2], [-6, 0.34]];
/** The sky's light on things, against what it is with the sun at `LOWEST_SUN`. */
const SKY_LEFT: Keys<number> = [[5, 1], [0, 0.62], [-3, 0.36], [-6, 0.17], [-9, 0.1], [-12, 0.07], [-18, 0.055]];
const FAINTEST: Keys<number> = [[0, -3.5], [-3, -1], [-6, 1.5], [-9, 3.3], [-12, 4.8], [-15, 5.8], [-18, 6.3]];
/** A full moon's light as the clouds show it, and what it adds to the sky's: bluer than the sun's, as an eye has it in the dark. */
const MOONSHINE: Rgb = [0.25, 0.295, 0.36];
const MOON_SKY: Rgb = [0.06, 0.08, 0.115];
/** How much more air the sun's light comes through for each degree it is under one. */
const UNDER = 0.17;
/** The ground's picture is shown on a screen's scale and a cloud's is not: the same dusk is that much darker for it, as a power. */
const GROUND_DARKER = 1.35;

/** How high the earth's shadow reaches with the sun down there, km: where it is over the horizon, under the ground. */
export function earthShadow(elevation: number): number {
  const under = -(elevation + BENT);
  return under <= 0 ? 4 * under : EARTH_KM * (1 / Math.cos((under * Math.PI) / 180) - 1);
}

/**
 * How far under the horizon the sun is when nothing is left of the day's own
 * sky (skyDome.ts), degrees, which goes from a degree over it: its sunset is
 * worked out from the air, twilight's is painted.
 */
const DOME_GONE = -2.5;
const domeShare = (elevation: number) => ramp(elevation, DOME_GONE, 1);

/** The light over a place at a time, its sun standing there. */
export function nightLightOf(sun: SunPlace, lon: number, lat: number, ms: number): NightLight {
  const day = lightOf(sun);
  const { elevation } = sun;
  const place = moonAt(lon, lat, ms);
  const up = place.elevation > -0.8;
  const way = sunward(place);
  // The moon's light shows once the sun's has gone from the highest cloud.
  // An eye makes up for half of how much weaker a low moon's is, or a half one's.
  const moon = Math.sqrt(place.light) * ramp(elevation, -4.5, -9);
  const faintest = keyedNumber(FAINTEST, elevation) - 1.5 * moon;
  const painted = 1 - domeShare(elevation);
  const glowing = (keys: Keys<Rgb>) => each((at) => keyed(keys, elevation)[at] * painted);
  const night: NightSky = {
    sun: sunward(sun),
    glow: { low: glowing(GLOW_LOW), middle: glowing(GLOW_MIDDLE), high: glowing(GLOW_HIGH) },
    belt: { colour: glowing(BELT), at: keyedNumber(BELT_AT, elevation) },
    moon: up ? { way, place, tone: moonTone(place.elevation, elevation) } : null,
    turn: skyTurn(lon, lat, ms),
    planets: planetsAt(lon, lat, ms),
    faintest,
    milkyWay: 0.11 * ramp(faintest, 4.6, 6.2),
    lamps: ramp(elevation, 0.5, -7),
  };
  if (elevation >= LOWEST_SUN) return { ...day, night };

  const gone = 1 - keyedNumber(SKY_LEFT, elevation);
  const skyLeft = keyedNumber(SKY_LEFT, elevation);
  const skyTone = each((at) => day.uniforms.uSkyTone[at] * skyLeft * (1 + gone * [-0.2, -0.04, 0.22][at]) + MOON_SKY[at] * moon);
  // The sun's, through as much air as it can come through and still be seen; the picture opened up for it no further than at five degrees.
  const gain = opened(LOWEST_SUN);
  // From under the horizon it comes up through the thick of the air before it is at a cloud: red by the last
  // of it, where by a low sun's air alone high cloud stayed one pale tan.
  const air = each((at) => AIR[at] * moreAir(Math.max(elevation, 1)) * (1 + UNDER * Math.max(1 - elevation, 0)));
  const shadeKm = earthShadow(elevation);
  const sunTone = (pressure: number, km: number): Rgb => {
    const there = ramp(km, shadeKm - 1.5, shadeKm + 1.5);
    return each((at) => gain * Math.exp(-air[at] * pressure) * there);
  };
  const moonlit = moon > 0;
  const moonOn = each((at) => MOONSHINE[at] * moon);

  const lit = (keys: Keys<Rgb>, share: number) => each((at) => keyed(keys, elevation)[at] + MOONLIT[at] * moon * share);
  const from = (name: "sky-color" | "horizon-color" | "fog-color", keys: Keys<Rgb>): Keys<Rgb> => [[LOWEST_SUN, channels(day.sky[name] as string)], ...keys];
  const [overhead, horizon, fog] = [
    lit(from("sky-color", OVERHEAD), 0.75), lit(from("horizon-color", HORIZON), 1), lit(from("fog-color", FOG), 0.8),
  ];
  const before = channels(day.sky["fog-color"] as string);
  const hazeLeft = (haze: readonly [number, number, number]) => each((at) => (
    (haze[at] * Math.log(1 - Math.min(fog[at], 0.98))) / Math.log(1 - Math.min(before[at], 0.98))
  ));

  // The ground: what light.ts does for a sun at five degrees, going on down from there.
  const steepOf = (degrees: number) => Math.max(0, Math.sin((degrees * Math.PI) / 180)) / Math.sin((33.27 * Math.PI) / 180);
  const atSea = sunTone(1, 1.5);
  const darker = 1 + (GROUND_DARKER - 1) * Math.min(1, gone / 0.8);
  const fromSky = each((at) => SKY_SHARE * skyTone[at] ** darker);
  const inSun = each((at) => (1 - SKY_SHARE) * (
    steepOf(elevation) * atSea[at] + Math.min(1.3, steepOf(place.elevation)) * moonOn[at] ** 2
  ) + fromSky[at]);
  const lifted = groundLift(day);
  const shown = (light: number) => Math.min(1, (light * lifted) ** (1 / 2.2));

  const high = sunTone(0.35, 8);
  const direct = each((at) => high[at] + moonOn[at]);
  const disc = each((at) => Math.exp(-air[at] * 0.5));
  const toward = moonlit ? sunward({ elevation: Math.max(place.elevation, LOWEST_SUN), azimuth: place.azimuth }) : day.toward;
  return {
    ...day,
    night,
    toward,
    world: [toward[1], toward[0], -toward[2]],
    uniforms: {
      uSunGain: moonlit ? moonOn : [gain, gain, gain],
      uSunAir: moonlit ? [0, 0, 0] : air,
      uEarthShade: moonlit ? [-10, 1, 0] : [shadeKm, 1.5, 0],
      uSunBows: moonlit ? [0, 0, 0] : day.uniforms.uSunBows,
      uSkyTone: skyTone,
      uSkyHaze: hazeLeft(day.uniforms.uSkyHaze),
      uHazeShade: hazeLeft(day.uniforms.uHazeShade),
      uHazeGlow: moonlit ? [0, 0, 0] : each((at) => day.uniforms.uHazeGlow[at] * Math.max(0, 1 - gone * 1.1)),
    },
    sky: { ...day.sky, "sky-color": hexOf(overhead), "horizon-color": hexOf(horizon), "fog-color": hexOf(fog) },
    disc: each((at) => disc[at] / disc[0]),
    dome: { elevation: Math.max(elevation, DOME_GONE), share: domeShare(elevation) },
    glitter: moonlit ? each((at) => 2.2 * moonOn[at]) : each((at) => [1, 0.96, 0.88][at] * atSea[at]),
    glint: moonlit ? 0.5 : day.glint * Math.max(0, elevation / LOWEST_SUN),
    deck: { haze: horizon },
    craft: { sun: direct, sky: skyTone },
    ground: { lit: each((at) => shown(inSun[at])), shaded: each((at) => shown(fromSky[at] * [0.92, 1, 1.16][at])) },
  };
}

/** How much light.ts opened the ground's picture up for the sun of this light, from what it made of it. */
function groundLift(day: FlightLight): number {
  const { shaded } = day.ground;
  return shaded[1] ** 2.2 / (SKY_SHARE * day.uniforms.uSkyTone[1]);
}

/** The moon's own colour in the sky: redder the lower, and pale by day. */
function moonTone(elevation: number, sun: number): Rgb {
  const through = Math.min(moreAir(Math.max(elevation, 0.5)), 20) * 0.5;
  const strength = 0.4 + 0.6 * ramp(sun, 2, -8);
  return each((at) => [1, 0.97, 0.9][at] * Math.exp(-AIR[at] * through) * strength);
}
