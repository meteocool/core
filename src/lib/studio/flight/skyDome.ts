/**
 * The clear sky of a flight, worked out from the air instead of painted: how
 * bright and what colour it is by how high one looks, how far from the sun,
 * how high the sun stands and how high the eye is.
 *
 * Air scatters blue most and dust and droplets scatter all colours alike,
 * mostly onwards. So the sky is pale at the horizon, where one looks through
 * most of both, and deepens all the way up to some thirty degrees, not over
 * a narrow band; it is pale and bright for tens of degrees round the sun; and
 * from high up, over most of the air, it is dark. Against photographs of
 * clear skies from cameras of known direction it is within a few per cent in
 * each colour from a degree over the horizon up.
 *
 * Worked out once for a sun and a height into a small table (`skyDome`),
 * which the sky is then looked up in, one lookup a pixel (scenicPass.ts).
 */
import type { Rgb } from "./light";

/** The table's size: columns by how far round from the sun, rows by how high one looks. */
export const DOME_COLUMNS = 32;
export const DOME_ROWS = 48;

const EARTH_KM = 6371;
/** Where the air ends for this, km. */
const TOP_KM = 80;
/** How much of red, green and blue a km of air at the sea scatters, and by how much it thins: 1/km and km. */
export const RAYLEIGH: Rgb = [0.0058, 0.01356, 0.0331];
export const RAYLEIGH_KM = 8;
/** The same for the haze, and what it swallows. */
export const HAZE = 0.022;
export const HAZE_SWALLOWS = 0.0022;
export const HAZE_KM = 1.8;
/** And the thin haze over that, all the way up: little of it, and all there is of a warm band along the horizon under the sun from an airliner. */
const THIN_HAZE = 0.0022;
const THIN_HAZE_KM = 6;
/** How much further on than back the haze throws light. */
const ONWARD = 0.76;
/**
 * What ozone takes, 1/km in the middle of its layer: what keeps the blue blue with the sun low. Of red what it takes of all
 * a screen's, from 600 nm on, where it takes most, and not of the far red at 680: by that a low sun's sky was brown to the top.
 */
const OZONE: Rgb = [0.002, 0.00188, 0.000085];
/** What the ground throws back up. */
const GROUND = 0.2;

const RAD = Math.PI / 180;
const each = (make: (channel: number) => number): Rgb => [make(0), make(1), make(2)];
/** How much haze there is at a height, against that at the sea. */
const hazeAt = (km: number) => Math.exp(-km / HAZE_KM) + (THIN_HAZE / HAZE) * Math.exp(-km / THIN_HAZE_KM);
const ozoneAt = (km: number) => Math.max(0, 1 - Math.abs(km - 25) / 15);

/** How far a way goes from a height to the top of the air, or to the ground: km, and which. `up` is the sine of how high it goes. */
function reach(km: number, up: number): { far: number; ground: boolean } {
  const r = EARTH_KM + km;
  const b = r * up;
  const down = b * b - (r * r - EARTH_KM * EARTH_KM);
  if (up < 0 && down >= 0) return { far: -b - Math.sqrt(down), ground: true };
  return { far: -b + Math.sqrt(b * b - r * r + (EARTH_KM + TOP_KM) ** 2), ground: false };
}

/** How high a place so far along a way is, km. */
const heightAlong = (km: number, up: number, far: number) => (
  Math.sqrt((EARTH_KM + km) ** 2 + far * far + 2 * far * (EARTH_KM + km) * up) - EARTH_KM
);

/** What is left of the sun's light at a height with the sun that high there, looked up rather than gone through each time. */
const SUN_HEIGHTS = 24;
const SUN_UPS = 48;
let sunTable: Float32Array | null = null;
function makeSunTable(): Float32Array {
  const table = new Float32Array(SUN_HEIGHTS * SUN_UPS * 3);
  for (let h = 0; h < SUN_HEIGHTS; h += 1) {
    const km = TOP_KM * (h / (SUN_HEIGHTS - 1)) ** 2;
    for (let u = 0; u < SUN_UPS; u += 1) {
      const up = sunUpOf(u / (SUN_UPS - 1));
      const { far, ground } = reach(km, up);
      const depth: Rgb = [0, 0, 0];
      if (!ground) {
        const steps = 32;
        for (let k = 0; k < steps; k += 1) {
          const from = far * (k / steps) ** 2, to = far * ((k + 1) / steps) ** 2;
          const there = Math.max(heightAlong(km, up, (from + to) / 2), 0);
          const air = Math.exp(-there / RAYLEIGH_KM), haze = hazeAt(there), ozone = ozoneAt(there);
          for (let c = 0; c < 3; c += 1) depth[c] += (to - from) * (RAYLEIGH[c] * air + (HAZE + HAZE_SWALLOWS) * haze + OZONE[c] * ozone);
        }
      }
      for (let c = 0; c < 3; c += 1) table[(h * SUN_UPS + u) * 3 + c] = ground ? 0 : Math.exp(-depth[c]);
    }
  }
  return table;
}
/** The sun's heights in the table: closest together at the horizon. */
const sunUpOf = (at: number) => { const x = at * 1.25 - 0.25; return x * Math.abs(x); };
const sunAtOf = (up: number) => (Math.sign(up) * Math.sqrt(Math.abs(up)) + 0.25) / 1.25;
function sunAtHeight(km: number, up: number, into: Rgb): void {
  sunTable ??= makeSunTable();
  const x = Math.min(Math.max(sunAtOf(up), 0), 1) * (SUN_UPS - 1);
  const y = Math.sqrt(Math.min(Math.max(km / TOP_KM, 0), 1)) * (SUN_HEIGHTS - 1);
  const x0 = Math.min(Math.floor(x), SUN_UPS - 2), y0 = Math.min(Math.floor(y), SUN_HEIGHTS - 2);
  const fx = x - x0, fy = y - y0, at = (y0 * SUN_UPS + x0) * 3, below = at + SUN_UPS * 3;
  for (let c = 0; c < 3; c += 1) {
    into[c] = (1 - fy) * ((1 - fx) * sunTable[at + c] + fx * sunTable[at + 3 + c])
      + fy * ((1 - fx) * sunTable[below + c] + fx * sunTable[below + 3 + c]);
  }
}

/**
 * The light that has been scattered more than once, a height at a time: the
 * same from everywhere, as good as (after Hillaire, 2020). What a place has
 * from all round of light scattered once, and that again and again.
 */
const MANY_HEIGHTS = 12;
function manyTimes(sunUp: number): Float32Array {
  const table = new Float32Array(MANY_HEIGHTS * 3);
  const sun: Rgb = [0, 0, 0];
  for (let h = 0; h < MANY_HEIGHTS; h += 1) {
    const km = Math.max(TOP_KM * (h / (MANY_HEIGHTS - 1)) ** 2, 0.01);
    const once: Rgb = [0, 0, 0], again: Rgb = [0, 0, 0];
    const ways = 10;
    for (let w = 0; w < ways; w += 1) {
      const up = -1 + (2 * (w + 0.5)) / ways;
      const { far, ground } = reach(km, up);
      const clear: Rgb = [1, 1, 1];
      const steps = 14;
      for (let k = 0; k < steps; k += 1) {
        const from = far * (k / steps) ** 2, to = far * ((k + 1) / steps) ** 2;
        const there = Math.max(heightAlong(km, up, (from + to) / 2), 0);
        const air = Math.exp(-there / RAYLEIGH_KM), haze = hazeAt(there), ozone = ozoneAt(there);
        sunAtHeight(there, sunUp, sun);
        for (let c = 0; c < 3; c += 1) {
          const throws = RAYLEIGH[c] * air + HAZE * haze;
          const takes = throws + HAZE_SWALLOWS * haze + OZONE[c] * ozone;
          const left = Math.exp(-takes * (to - from));
          const share = (clear[c] * (1 - left)) / Math.max(takes, 1e-9);
          once[c] += (share * throws * sun[c]) / (4 * Math.PI) / ways;
          again[c] += (share * throws) / ways;
          clear[c] *= left;
        }
      }
      if (ground) {
        sunAtHeight(0, sunUp, sun);
        for (let c = 0; c < 3; c += 1) once[c] += (clear[c] * GROUND * Math.max(sunUp, 0) * sun[c]) / Math.PI / ways;
      }
    }
    for (let c = 0; c < 3; c += 1) table[h * 3 + c] = once[c] / (1 - Math.min(again[c], 0.95));
  }
  return table;
}

/** The light from a way in the clear sky, the sun's own light over the air being 1: before any eye or camera. */
function lightFrom(eyeKm: number, up: number, along: number, sunUp: number, many: Float32Array): Rgb {
  const { far } = reach(eyeKm, up);
  const cos = up * sunUp + Math.sqrt(1 - up * up) * Math.sqrt(1 - sunUp * sunUp) * along;
  const byAir = (3 / (16 * Math.PI)) * (1 + cos * cos);
  const g = ONWARD;
  const byHaze = ((3 / (8 * Math.PI)) * (1 - g * g) * (1 + cos * cos)) / ((2 + g * g) * (1 + g * g - 2 * g * cos) ** 1.5);
  const light: Rgb = [0, 0, 0], clear: Rgb = [1, 1, 1], sun: Rgb = [0, 0, 0];
  const steps = 26;
  for (let k = 0; k < steps; k += 1) {
    const from = far * (k / steps) ** 2, to = far * ((k + 1) / steps) ** 2, at = (from + to) / 2;
    const there = Math.max(heightAlong(eyeKm, up, at), 0);
    // The sun is as much higher or lower there as the earth has turned away.
    const sunThere = ((EARTH_KM + eyeKm) * sunUp + at * cos) / (EARTH_KM + there);
    const air = Math.exp(-there / RAYLEIGH_KM), haze = hazeAt(there), ozone = ozoneAt(there);
    sunAtHeight(there, sunThere, sun);
    const y = Math.sqrt(Math.min(there / TOP_KM, 1)) * (MANY_HEIGHTS - 1), y0 = Math.min(Math.floor(y), MANY_HEIGHTS - 2), fy = y - y0;
    for (let c = 0; c < 3; c += 1) {
      const throws = RAYLEIGH[c] * air + HAZE * haze;
      const takes = throws + HAZE_SWALLOWS * haze + OZONE[c] * ozone;
      const left = Math.exp(-takes * (to - from));
      const source = sun[c] * (RAYLEIGH[c] * air * byAir + HAZE * haze * byHaze)
        + throws * (many[y0 * 3 + c] * (1 - fy) + many[y0 * 3 + 3 + c] * fy);
      light[c] += (clear[c] * source * (1 - left)) / Math.max(takes, 1e-9);
      clear[c] *= left;
    }
  }
  return light;
}

/**
 * What a camera makes of each colour, against green, by how high the sun stands: set to daylight with a high one, and the
 * lower the sun is, the more of its red it takes for white. That is how photographs of a setting sun have a blue sky from
 * some ten degrees up, over a band of yellow and orange; by the light alone all of it is tan. From seven cameras that
 * looked into the sun as it went down, each fitted by itself, and alike within a tenth. Looking away from it they have
 * less of that (`LOW_LIGHT`), and a warm horizon.
 */
const WHITES: ReadonlyArray<readonly [number, Rgb]> = [
  [1, [0.46, 1, 2.05]], [3, [0.53, 1, 1.85]], [7, [0.68, 1, 1.52]], [14, [0.84, 1, 1.32]], [20, [0.9, 1, 1.24]],
];
const LOW_LIGHT: Rgb = [0.8, 1.0, 1.3];
/** And from high up, where the sun's own light has lost none of its blue and wants none given back: a haze lit by it is cream, not lavender. */
const HIGH_LIGHT: Rgb = [0.97, 1, 1.1];
const LIVELIER = 1.3;
const ORANGE = 0.13;
/** How low the sun is for that, 0 at 14 degrees and 1 at 6. */
const lowness = (sunElevation: number) => Math.min(Math.max((14 - sunElevation) / 8, 0), 1);
/** What is white looking at a sun that high, and looking away from it. */
function whiteAt(sunElevation: number): { sunward: Rgb; away: Rgb } {
  const next = WHITES.findIndex(([at]) => at >= sunElevation);
  const [above, below] = next < 0 ? [WHITES[WHITES.length - 1], WHITES[WHITES.length - 1]] : [WHITES[next], WHITES[Math.max(next - 1, 0)]];
  const share = above[0] > below[0] ? (sunElevation - below[0]) / (above[0] - below[0]) : 0;
  const sunward = each((at) => below[1][at] + (above[1][at] - below[1][at]) * share);
  const day = WHITES[WHITES.length - 1][1], low = lowness(sunElevation);
  return { sunward, away: each((at) => day[at] + (LOW_LIGHT[at] - day[at]) * low) };
}
/** How far a camera or an eye opens up, with the sun at 33 degrees, and the more so the lower it is: from what the photographs were taken at. */
const OPEN = 13;
const OPENS = 0.9;
/** How much less it opens for what is bright: the sky round a low sun keeps its colour, as it does to an eye, and is not one white. */
const CLOSES = 0.45;
/** How much harder a picture of a low sun is, as a power, and how much further open for it: bright round the sun, and deep over it. */
const HARDER = { by: 0.35, open: 0.45 } as const;
/** And how much less from high up, where the clouds under it are brighter than any ground, km: the least, and by how far up it is most of the way there. */
const HIGH = { least: 0.55, km: 5 } as const;
/**
 * And how much less towards the sun, in stops, and by how far round from it
 * that is mostly over, degrees. Cameras with the sun in their picture were
 * three to four stops further closed than those looking away from it, the
 * lower the sun the more: that is what makes their sky deep over a low sun,
 * and keeps its yellow and orange to where they are. An eye gets used to
 * each part of the sky by itself; so does this, and by less. Less again where
 * cloud is before the sun (`seen`, 0 to 1): there is less to close for.
 */
export const SHADES = { low: 3, high: 0, km: 6 } as const;
/**
 * How far round from the sun that is mostly over, degrees, and how it falls off, as a power: wide round a low sun, or the
 * sky between its glow and the bright sky away from it was a dark band. For the clouds too (scenicPass.ts).
 */
export const shadeRound = (sunElevation: number): readonly [number, number] => {
  const low = lowness(sunElevation);
  return [50 + 25 * low, 2 - 0.3 * low];
};
const roundSun = (sunElevation: number, fromSun: number) => {
  const [round, falls] = shadeRound(sunElevation);
  return Math.exp(-((fromSun / round) ** falls));
};
const shades = (sunElevation: number, eyeKm: number, seen: number) => {
  const high = Math.min(Math.max((sunElevation - 8) / 25, 0), 1);
  return seen * (SHADES.low + (SHADES.high - SHADES.low) * high) * Math.exp(-Math.max(eyeKm, 0) / SHADES.km);
};
const shadedAt = (sunElevation: number, eyeKm: number, fromSun: number, seen: number) => (
  2 ** -(shades(sunElevation, eyeKm, 0.6 + 0.4 * Math.sqrt(seen)) * roundSun(sunElevation, fromSun))
);
/** The same for the clouds, straight at the sun: by less, since they are lit for a picture and not for a camera (light.ts). */
export const cloudShades = (sunElevation: number, eyeKm: number, seen: number) => 0.5 * shades(sunElevation, eyeKm, Math.sqrt(seen));
/**
 * And what is white for the clouds, straight at the sun, against what is by day: the sky's, or a veil stood tan before
 * a blue sky. None of it from high up, as there (`HIGH`).
 */
export const cloudWhite = (sunElevation: number, eyeKm: number): Rgb => {
  const { sunward } = whiteAt(sunElevation), day = WHITES[WHITES.length - 1][1], here = Math.exp(-Math.max(eyeKm, 0) / HIGH.km);
  return each((at) => 1 + (sunward[at] / day[at] - 1) * here);
};
/** How many stops less of the ground is shown straight towards the sun: some, since one looks where one flies; in the photographs it is all but black. */
export const groundShades = (sunElevation: number, eyeKm: number, seen: number) => 0.3 * shades(sunElevation, eyeKm, Math.sqrt(seen));
const openAt = (sunElevation: number, eyeKm: number) => (
  OPEN * (HIGH.least + (1 - HIGH.least) * Math.exp(-Math.max(eyeKm, 0) / HIGH.km)) * (Math.sin(33.27 * RAD) / Math.sin(Math.max(sunElevation, 5) * RAD)) ** OPENS
);

/** A light as it is shown: 0 to 1, on a screen's scale. */
function shownAt(light: Rgb, open: number, sunElevation: number, fromSun: number, eyeKm: number): Rgb {
  const low = lowness(sunElevation), towards = roundSun(sunElevation, fromSun);
  const { sunward, away } = whiteAt(sunElevation);
  const high = 1 - Math.exp(-Math.max(eyeKm, 0) / HIGH.km);
  const white = each((at) => {
    const near = away[at] + (sunward[at] - away[at]) * towards;
    return light[at] * (near + (HIGH_LIGHT[at] - near) * high);
  });
  // Three colours are worked out where light has hundreds, and a red and a blue that lie together, as over a low sun
  // and from high up, make a violet of it no photograph has: a camera's green sees some of both.
  const both = Math.max(low, 0.6 * high);
  white[1] = (white[1] + both * (0.25 * white[0] + 0.2 * white[2])) / (1 + 0.45 * both);
  // And what is warm under a low sun is orange in a photograph, and by three colours alone a green yellow.
  white[1] -= ORANGE * low * towards * Math.max(white[0] - white[2], 0);
  const grey = 0.2126 * white[0] + 0.7152 * white[1] + 0.0722 * white[2];
  // And no livelier where it is not blue: the yellow round a low sun is as it is.
  const livelier = 1 + (LIVELIER - 1) * (1 - low) * Math.min(Math.max((white[2] - white[0]) / Math.max(grey, 1e-9) / 0.4, 0), 1);
  const hard = low * towards;
  const wide = open * (1 + HARDER.open * hard);
  const held = wide / (1 + CLOSES * wide * grey);
  return each((at) => (1 - Math.exp(-held * Math.max(grey + (white[at] - grey) * livelier, 0))) ** ((1 + HARDER.by * hard) / 2.2));
}

/** How far under level the horizon is from a height, degrees. */
export const dipOf = (eyeKm: number) => Math.acos(EARTH_KM / (EARTH_KM + Math.max(eyeKm, 0))) / RAD;

/**
 * The clear sky one way, as it is shown, 0 to 1. The map is flat, with its
 * horizon level from any height; the sky low down is that much lower for it,
 * so that what meets the map's horizon is what meets the earth's. `seen` is
 * how much of the sun is not behind cloud, 0 to 1.
 */
export function skyAt(sunElevation: number, eyeKm: number, elevation: number, round: number, seen = 1, many?: Float32Array): Rgb {
  const sunUp = Math.sin(sunElevation * RAD);
  const dip = dipOf(eyeKm);
  const looked = elevation - dip * Math.exp(-elevation / Math.max(4 * dip, 1e-3)) + 0.05;
  const up = Math.sin(looked * RAD), along = Math.cos(round * RAD);
  const light = lightFrom(Math.max(eyeKm, 0.01), up, along, sunUp, many ?? manyTimes(sunUp));
  const fromSun = Math.acos(Math.min(Math.max(up * sunUp + Math.sqrt(1 - up * up) * Math.cos(sunElevation * RAD) * along, -1), 1)) / RAD;
  return shownAt(light, openAt(sunElevation, eyeKm) * shadedAt(sunElevation, eyeKm, fromSun, seen), sunElevation, fromSun, eyeKm);
}

/** How high one looks in a row of the table and how far round from the sun in a column, 0 to 1 of either: closest together at the horizon, and at the sun. */
export const domeRow = (elevation: number) => Math.sqrt(Math.min(Math.max(elevation, 0), 90) / 90);
export const domeColumn = (round: number) => Math.sqrt(Math.min(Math.max(round, 0), 180) / 180);

/** The whole sky for a sun and a height of the eye, as `DOME_ROWS` rows from the horizon up of `DOME_COLUMNS` red, green, blue and 1. */
export function skyDome(sunElevation: number, eyeKm: number, seen = 1): Float32Array {
  const table = new Float32Array(DOME_COLUMNS * DOME_ROWS * 4);
  const many = manyTimes(Math.sin(sunElevation * RAD));
  for (let row = 0; row < DOME_ROWS; row += 1) {
    const elevation = 90 * (row / (DOME_ROWS - 1)) ** 2;
    for (let column = 0; column < DOME_COLUMNS; column += 1) {
      table.set([...skyAt(sunElevation, eyeKm, elevation, 180 * (column / (DOME_COLUMNS - 1)) ** 2, seen, many), 1], (row * DOME_COLUMNS + column) * 4);
    }
  }
  return table;
}
