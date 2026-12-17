/**
 * The night sky over a place at a time: where the moon stands, how much of
 * it is lit and which way its bright side faces, how much light it gives;
 * where the five planets an eye can see stand and how bright they are; and
 * the turn that takes the stars' catalogue directions (starCatalogue.ts)
 * into the sky over the place.
 *
 * The moon is Meeus's lunar theory (Astronomical Algorithms, chapter 47)
 * with every term of a thousandth of a degree or more, within about 0.01
 * degrees of where it is; the planets are JPL's approximate Keplerian
 * elements for 1800 to 2050 (Standish), within a few arc minutes (Saturn
 * the worst, 0.07 degrees in 2026). Both
 * are corrected for the time light takes and, the moon, for where on the
 * earth it is seen from (parallax, up to a degree).
 *
 * Left out, each a few thousandths of a degree: nutation, aberration, the
 * stars' proper motion. Refraction is left out as well, as in sun.ts: it
 * lifts everything by half a degree at the horizon and by a tenth at five
 * degrees up.
 */

const RADIANS = Math.PI / 180;
/** Noon, universal time, on 1 January 2000: where the formulas count days from. */
const J2000_MS = Date.UTC(2000, 0, 1, 12);
/**
 * How far terrestrial time, which the moon and planets keep, runs ahead of
 * universal time, which a clock keeps: 69 s for the 2020s, in which the
 * moon moves 0.01 degrees. It changes by about a second in five years.
 */
const TT_AHEAD_MS = 69_000;
const DAY_MS = 86_400_000;
const AU_KM = 149_597_870.7;
/** How many days light takes over one astronomical unit. */
const LIGHT_DAYS_PER_AU = 0.0057755183;
/** The earth's equatorial radius, km, and its flattening (WGS 84). */
const EARTH_KM = 6378.137;
const FLATTENING = 1 / 298.257223563;
const MOON_KM = 1737.4;
/** The moon's mean distance, km, at which its magnitude law is given. */
const MOON_MEAN_KM = 385_000.56;
/**
 * How much a clear sky dims light per air mass, magnitudes, in V: a
 * lowland's, more than the 0.172 Krisciunas and Schaefer (1991) measured
 * on Mauna Kea.
 */
const EXTINCTION = 0.2;
/** The tilt of the earth's axis to the ecliptic at J2000, degrees. */
const OBLIQUITY_J2000 = 23.4392911;

type Vec3 = [number, number, number];
/** A 3x3 matrix by rows. */
type Mat3 = [Vec3, Vec3, Vec3];

export interface MoonPlace {
  /** How high over the horizon, seen from the place, degrees; under it below 0. */
  elevation: number;
  /** Which way, degrees clockwise from north, 0 to 360. */
  azimuth: number;
  /** How much of the disc is lit, 0 (new) to 1 (full). */
  lit: number;
  /** Whether it is growing: the moon east of the sun, in the evening sky. */
  waxing: boolean;
  /**
   * Which way the middle of the lit edge faces, degrees: from the way up
   * the observer's sky (towards the zenith, along the disc), clockwise as
   * the observer sees it. 90 is a moon lit from the right, 180 one lit from
   * below; a crescent's horns point the opposite way.
   */
  brightLimb: number;
  /** The radius of the disc as seen from the place, degrees: about a quarter. */
  radius: number;
  /** How far from the place, km. */
  distance: number;
  /**
   * The moon's light on a surface facing it, through the air, as a share
   * of a full moon's straight overhead at its mean distance: 0 to 1, and 0
   * under the horizon. Level ground gets this times the sine of the
   * elevation. A full moon overhead gives about 0.25 lux.
   */
  light: number;
}

export type PlanetName = "Mercury" | "Venus" | "Mars" | "Jupiter" | "Saturn";

export interface PlanetPlace {
  name: PlanetName;
  /** How high over the horizon, degrees; under it below 0. */
  elevation: number;
  /** Which way, degrees clockwise from north, 0 to 360. */
  azimuth: number;
  /** How bright, visual magnitude: the smaller, the brighter. */
  magnitude: number;
  /** Colour index B-V, magnitudes. */
  bv: number;
  /** Its tint, linear red, green and blue, the largest 1 (`starColour`). */
  colour: Vec3;
}

/** Julian centuries of terrestrial time since J2000, at `ms` of universal time. */
function centuries(ms: number): number {
  return (ms + TT_AHEAD_MS - J2000_MS) / DAY_MS / 36_525;
}

/** The local mean sidereal time, radians: how far the place has turned from the equinox. */
function siderealAt(lon: number, ms: number): number {
  const days = (ms - J2000_MS) / DAY_MS;
  const t = days / 36_525;
  return (280.46061837 + 360.98564736629 * days + 0.000387933 * t * t + lon) * RADIANS;
}

function times(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

function product(a: Mat3, b: Mat3): Mat3 {
  const row = (r: Vec3): Vec3 => [0, 1, 2].map((c) => r[0] * b[0][c] + r[1] * b[1][c] + r[2] * b[2][c]) as Vec3;
  return [row(a[0]), row(a[1]), row(a[2])];
}

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const scaled = (a: Vec3, by: number): Vec3 => [a[0] * by, a[1] * by, a[2] * by];

/**
 * The precession from the equator and equinox of J2000 to those of the
 * date (Lieske 1977): 1.4 degrees a century, so a third of a degree by 2026.
 */
function precession(t: number): Mat3 {
  const arc = RADIANS / 3600;
  const zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t ** 3) * arc;
  const z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t ** 3) * arc;
  const theta = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t ** 3) * arc;
  const [cz, sz, cZ, sZ, ct, st] = [Math.cos(zeta), Math.sin(zeta), Math.cos(z), Math.sin(z), Math.cos(theta), Math.sin(theta)];
  return [
    [cz * ct * cZ - sz * sZ, -sz * ct * cZ - cz * sZ, -st * cZ],
    [cz * ct * sZ + sz * cZ, -sz * ct * sZ + cz * cZ, -st * sZ],
    [cz * st, -sz * st, ct],
  ];
}

/** The turn from the equator of the date to the place's east, north and up, the place `sidereal` radians round. */
function localFrame(lat: number, sidereal: number): Mat3 {
  const [cp, sp, ct, st] = [Math.cos(lat * RADIANS), Math.sin(lat * RADIANS), Math.cos(sidereal), Math.sin(sidereal)];
  return [
    [-st, ct, 0],
    [-sp * ct, -sp * st, cp],
    [cp * ct, cp * st, sp],
  ];
}

/** Where the place is, km from the earth's centre, along the equator of the date: on the ellipsoid, at sea level. */
function placeKm(lat: number, sidereal: number): Vec3 {
  const phi = lat * RADIANS;
  const flat = (1 - FLATTENING) ** 2;
  const c = 1 / Math.sqrt(Math.cos(phi) ** 2 + flat * Math.sin(phi) ** 2);
  return [EARTH_KM * c * Math.cos(phi) * Math.cos(sidereal), EARTH_KM * c * Math.cos(phi) * Math.sin(sidereal), EARTH_KM * c * flat * Math.sin(phi)];
}

/** Elevation and azimuth, degrees, of a way given east, north and up. */
function placeOf([east, north, up]: Vec3): { elevation: number; azimuth: number } {
  return {
    elevation: Math.asin(up / Math.hypot(east, north, up)) / RADIANS,
    azimuth: ((Math.atan2(east, north) / RADIANS) + 360) % 360,
  };
}

/**
 * The 3x3 turn, by columns as `uniformMatrix3fv` takes it untransposed,
 * that takes a unit direction on the equator and equinox of J2000 (the
 * star catalogue's) to the place's east, north and up at `ms`: precession
 * to the date, then the earth's turn and the place's latitude.
 */
export function skyTurn(lon: number, lat: number, ms: number): number[] {
  const m = product(localFrame(lat, siderealAt(lon, ms)), precession(centuries(ms)));
  return [m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]];
}

// ---- The moon ---------------------------------------------------------

/*
 * The periodic terms of Meeus's tables 47.A and 47.B down to 0.0008
 * degrees: multiples of the moon's elongation D, the sun's anomaly M, the
 * moon's anomaly M' and its argument of latitude F; then the sine term of
 * longitude and the cosine term of distance, in millionths of a degree and
 * metres.
 */
const LONGITUDE_TERMS = [
  0, 0, 1, 0, 6288774, -20905355, 2, 0, -1, 0, 1274027, -3699111, 2, 0, 0, 0, 658314, -2955968,
  0, 0, 2, 0, 213618, -569925, 0, 1, 0, 0, -185116, 48888, 0, 0, 0, 2, -114332, -3149,
  2, 0, -2, 0, 58793, 246158, 2, -1, -1, 0, 57066, -152138, 2, 0, 1, 0, 53322, -170733,
  2, -1, 0, 0, 45758, -204586, 0, 1, -1, 0, -40923, -129620, 1, 0, 0, 0, -34720, 108743,
  0, 1, 1, 0, -30383, 104755, 2, 0, 0, -2, 15327, 10321, 0, 0, 1, 2, -12528, 0,
  0, 0, 1, -2, 10980, 79661, 4, 0, -1, 0, 10675, -34782, 0, 0, 3, 0, 10034, -23210,
  4, 0, -2, 0, 8548, -21636, 2, 1, -1, 0, -7888, 24208, 2, 1, 0, 0, -6766, 30824,
  1, 0, -1, 0, -5163, -8379, 1, 1, 0, 0, 4987, -16675, 2, -1, 1, 0, 4036, -12831,
  2, 0, 2, 0, 3994, -10445, 4, 0, 0, 0, 3861, -11650, 2, 0, -3, 0, 3665, 14403,
  0, 1, -2, 0, -2689, -7003, 2, 0, -1, 2, -2602, 0, 2, -1, -2, 0, 2390, 10056,
  1, 0, 1, 0, -2348, 6322, 2, -2, 0, 0, 2236, -9884, 0, 1, 2, 0, -2120, 5751,
  0, 2, 0, 0, -2069, 0, 2, -2, -1, 0, 2048, -4950, 2, 0, 1, -2, -1773, 4130,
  2, 0, 0, 2, -1595, 0, 4, -1, -1, 0, 1215, -3958, 0, 0, 2, 2, -1110, 0,
  3, 0, -1, 0, -892, 3258, 2, 1, 1, 0, -810, 2616, 4, -1, -2, 0, 759, -1897,
  0, 2, -1, 0, -713, -2117, 2, 2, -1, 0, -700, 2354, 2, 1, -2, 0, 691, 0,
  2, -1, 0, -2, 596, 0, 4, 0, 1, 0, 549, -1423, 0, 0, 4, 0, 537, -1117,
  4, -1, 0, 0, 520, -1571, 1, 0, -2, 0, -487, -1739, 2, 1, 0, -2, -399, 0,
  0, 0, 2, -2, -381, -4421, 2, 0, -1, -2, 0, 8752,
];

/** The same for latitude: D, M, M', F and the sine term, millionths of a degree. */
const LATITUDE_TERMS = [
  0, 0, 0, 1, 5128122, 0, 0, 1, 1, 280602, 0, 0, 1, -1, 277693, 2, 0, 0, -1, 173237,
  2, 0, -1, 1, 55413, 2, 0, -1, -1, 46271, 2, 0, 0, 1, 32573, 0, 0, 2, 1, 17198,
  2, 0, 1, -1, 9266, 0, 0, 2, -1, 8822, 2, -1, 0, -1, 8216, 2, 0, -2, -1, 4324,
  2, 0, 1, 1, 4200, 2, 1, 0, -1, -3359, 2, -1, -1, 1, 2463, 2, -1, 0, 1, 2211,
  2, -1, -1, -1, 2065, 0, 1, -1, -1, -1870, 4, 0, -1, -1, 1828, 0, 1, 0, 1, -1794,
  0, 0, 0, 3, -1749, 0, 1, -1, 1, -1565, 1, 0, 0, 1, -1491, 0, 1, 1, 1, -1475,
  0, 1, 1, -1, -1410, 0, 1, 0, -1, -1344, 1, 0, 0, -1, -1335, 0, 0, 3, 1, 1107,
  4, 0, 0, -1, 1021, 4, 0, -1, 1, 833,
];

/** Where the moon is, km from the earth's centre, along the equator and equinox of the date. */
function moonKm(t: number): Vec3 {
  const angle = (degrees: number) => (degrees % 360) * RADIANS;
  const mean = angle(218.3164477 + 481267.88123421 * t - 0.0015786 * t * t + t ** 3 / 538841 - t ** 4 / 65194000);
  const elongation = angle(297.8501921 + 445267.1114034 * t - 0.0018819 * t * t + t ** 3 / 545868 - t ** 4 / 113065000);
  const sun = angle(357.5291092 + 35999.0502909 * t - 0.0001536 * t * t + t ** 3 / 24490000);
  const anomaly = angle(134.9633964 + 477198.8675055 * t + 0.0087414 * t * t + t ** 3 / 69699 - t ** 4 / 14712000);
  const node = angle(93.272095 + 483202.0175233 * t - 0.0036539 * t * t - t ** 3 / 3526000 + t ** 4 / 863310000);
  // The earth's orbit growing rounder: terms with the sun's anomaly shrink with it.
  const e = 1 - 0.002516 * t - 0.0000074 * t * t;
  const fade = [1, e, e * e];
  const a1 = angle(119.75 + 131.849 * t);
  const a2 = angle(53.09 + 479264.29 * t);
  const a3 = angle(313.45 + 481266.484 * t);

  let [longitude, distance] = [3958 * Math.sin(a1) + 1962 * Math.sin(mean - node) + 318 * Math.sin(a2), 0];
  for (let at = 0; at < LONGITUDE_TERMS.length; at += 6) {
    const [d, m, mp, f, l, r] = LONGITUDE_TERMS.slice(at, at + 6);
    const argument = d * elongation + m * sun + mp * anomaly + f * node;
    longitude += l * fade[Math.abs(m)] * Math.sin(argument);
    distance += r * fade[Math.abs(m)] * Math.cos(argument);
  }
  let latitude = -2235 * Math.sin(mean) + 382 * Math.sin(a3) + 175 * Math.sin(a1 - node) + 175 * Math.sin(a1 + node)
    + 127 * Math.sin(mean - anomaly) - 115 * Math.sin(mean + anomaly);
  for (let at = 0; at < LATITUDE_TERMS.length; at += 5) {
    const [d, m, mp, f, b] = LATITUDE_TERMS.slice(at, at + 5);
    latitude += b * fade[Math.abs(m)] * Math.sin(d * elongation + m * sun + mp * anomaly + f * node);
  }
  const lambda = mean + (longitude / 1e6) * RADIANS;
  const beta = (latitude / 1e6) * RADIANS;
  const km = 385000.56 + distance / 1000;
  const tilt = (OBLIQUITY_J2000 - 0.0130042 * t) * RADIANS;
  const [x, y, z] = [km * Math.cos(beta) * Math.cos(lambda), km * Math.cos(beta) * Math.sin(lambda), km * Math.sin(beta)];
  return [x, y * Math.cos(tilt) - z * Math.sin(tilt), y * Math.sin(tilt) + z * Math.cos(tilt)];
}

/** Where the moon stands, seen from a place on the ground, at `ms` since the epoch. */
export function moonAt(lon: number, lat: number, ms: number): MoonPlace {
  const t = centuries(ms);
  const sidereal = siderealAt(lon, ms);
  const frame = localFrame(lat, sidereal);
  // Where the moon was when the light now arriving left it: 1.3 s earlier.
  const geocentric = moonKm(t - 1.3 / 86_400 / 36_525);
  const seen = minus(geocentric, placeKm(lat, sidereal));
  const sunKm = scaled(times(precession(t), sunJ2000(t)), AU_KM);
  const toSun = minus(sunKm, geocentric);

  const way = times(frame, seen);
  const distance = length(way);
  const ahead: Vec3 = scaled(way, 1 / distance);
  const { elevation, azimuth } = placeOf(way);

  // The angle at the moon between the sun and the observer.
  const phase = Math.acos(Math.max(-1, Math.min(1, -dot(toSun, seen) / (length(toSun) * distance))));
  const lit = (1 + Math.cos(phase)) / 2;

  // The sun's way projected onto the sky at the moon, against the way up there.
  const sunward = times(frame, toSun);
  const across = minus(sunward, scaled(ahead, dot(sunward, ahead)));
  const up = minus([0, 0, 1], scaled(ahead, ahead[2]));
  const right: Vec3 = [ahead[1] * up[2] - ahead[2] * up[1], ahead[2] * up[0] - ahead[0] * up[2], ahead[0] * up[1] - ahead[1] * up[0]];
  const brightLimb = ((Math.atan2(dot(across, right), dot(across, up)) / RADIANS) + 360) % 360;

  const sunAscension = Math.atan2(sunKm[1], sunKm[0]);
  const moonAscension = Math.atan2(geocentric[1], geocentric[0]);
  const waxing = ((moonAscension - sunAscension) / RADIANS + 720) % 360 < 180;

  const radius = Math.asin(MOON_KM / distance) / RADIANS;
  return { elevation, azimuth, lit, waxing, brightLimb, radius, distance, light: moonlight(phase / RADIANS, distance, elevation) };
}

/**
 * The moon's light, from its phase angle in degrees (0 full, 180 new), its
 * distance in km and its elevation: the magnitude law of Allen and of
 * Krisciunas and Schaefer, -12.73 + 0.026|a| + 4e-9 a^4, the inverse
 * square of the distance, and what the air takes along the way.
 */
export function moonlight(phase: number, distance: number, elevation: number): number {
  if (elevation <= 0) return 0;
  const a = Math.abs(phase);
  const dimmer = 0.026 * a + 4e-9 * a ** 4;
  // Air mass after Kasten and Young (1989): 1 overhead, 5.6 at ten degrees, 38 level.
  const air = 1 / (Math.sin(elevation * RADIANS) + 0.50572 * (elevation + 6.07995) ** -1.6364);
  const light = 10 ** (-0.4 * (dimmer + EXTINCTION * (air - 1))) * (MOON_MEAN_KM / distance) ** 2;
  return Math.min(1, light);
}

// ---- The sun and planets ----------------------------------------------

/*
 * JPL's approximate Keplerian elements, 1800 to 2050 (E. M. Standish,
 * "Keplerian Elements for Approximate Positions of the Major Planets",
 * table 1), on the ecliptic and equinox of J2000: semi-major axis (AU),
 * eccentricity, inclination, mean longitude, longitude of perihelion and
 * of the ascending node (degrees), each followed by its rate a century.
 */
const ELEMENTS: Record<PlanetName | "Earth", readonly number[]> = {
  Mercury: [0.38709927, 0.00000037, 0.20563593, 0.00001906, 7.00497902, -0.00594749, 252.2503235, 149472.67411175, 77.45779628, 0.16047689, 48.33076593, -0.12534081],
  Venus: [0.72333566, 0.0000039, 0.00677672, -0.00004107, 3.39467605, -0.0007889, 181.9790995, 58517.81538729, 131.60246718, 0.00268329, 76.67984255, -0.27769418],
  // The earth and moon's centre of mass, which is never 5000 km from the earth's.
  Earth: [1.00000261, 0.00000562, 0.01671123, -0.00004392, -0.00001531, -0.01294668, 100.46457166, 35999.37244981, 102.93768193, 0.32327364, 0, 0],
  Mars: [1.52371034, 0.00001847, 0.0933941, 0.00007882, 1.84969142, -0.00813131, -4.55343205, 19140.30268499, -23.94362959, 0.44441088, 49.55953891, -0.29257343],
  Jupiter: [5.202887, -0.00011607, 0.04838624, -0.00013253, 1.30439695, -0.00183714, 34.39644051, 3034.74612775, 14.72847983, 0.21252668, 100.47390909, 0.20469106],
  Saturn: [9.53667594, -0.0012506, 0.05386179, -0.00050991, 2.48599187, 0.00193609, 49.95424423, 1222.49362201, 92.59887831, -0.41897216, 113.66242448, -0.28867794],
};

/** Colour index B-V of each planet's light (Mallama and Hilton 2018). */
const PLANET_BV: Record<PlanetName, number> = { Mercury: 0.93, Venus: 0.82, Mars: 1.36, Jupiter: 0.83, Saturn: 1.04 };

/** Saturn's pole, which its rings lie square to: right ascension 40.589 and declination 83.537 degrees, J2000. */
const SATURN_POLE: Vec3 = [
  Math.cos(83.537 * RADIANS) * Math.cos(40.589 * RADIANS),
  Math.cos(83.537 * RADIANS) * Math.sin(40.589 * RADIANS),
  Math.sin(83.537 * RADIANS),
];

/** Where a planet is from the sun, AU, on the equator and equinox of J2000, `t` centuries from J2000. */
function heliocentric(name: PlanetName | "Earth", t: number): Vec3 {
  const el = ELEMENTS[name];
  const [a, e, tilt, mean, perihelion, node] = [0, 2, 4, 6, 8, 10].map((at) => el[at] + el[at + 1] * t);
  const anomaly = ((((mean - perihelion) % 360) + 540) % 360 - 180) * RADIANS;
  let eccentric = anomaly + e * Math.sin(anomaly);
  for (let step = 0; step < 6; step += 1) eccentric -= (eccentric - e * Math.sin(eccentric) - anomaly) / (1 - e * Math.cos(eccentric));
  const [x, y] = [a * (Math.cos(eccentric) - e), a * Math.sqrt(1 - e * e) * Math.sin(eccentric)];
  const [w, o, i] = [(perihelion - node) * RADIANS, node * RADIANS, tilt * RADIANS];
  const [cw, sw, co, so, ci, si] = [Math.cos(w), Math.sin(w), Math.cos(o), Math.sin(o), Math.cos(i), Math.sin(i)];
  const ecliptic: Vec3 = [
    (cw * co - sw * so * ci) * x + (-sw * co - cw * so * ci) * y,
    (cw * so + sw * co * ci) * x + (-sw * so + cw * co * ci) * y,
    sw * si * x + cw * si * y,
  ];
  return equatorial(ecliptic);
}

/** From the ecliptic of J2000 to the equator of J2000. */
function equatorial([x, y, z]: Vec3): Vec3 {
  const [c, s] = [Math.cos(OBLIQUITY_J2000 * RADIANS), Math.sin(OBLIQUITY_J2000 * RADIANS)];
  return [x, c * y - s * z, s * y + c * z];
}

/** Where the sun is from the earth, AU, on the equator of J2000. */
function sunJ2000(t: number): Vec3 {
  return scaled(heliocentric("Earth", t), -1);
}

/** Visual magnitude from distances to the sun and the earth (AU), the phase angle (degrees) and, Saturn, its rings' tilt to the eye (Mallama and Hilton 2018). */
function planetMagnitude(name: PlanetName, sun: number, earth: number, i: number, ringTilt: number): number {
  const base = 5 * Math.log10(sun * earth);
  switch (name) {
    case "Mercury":
      return base - 0.613 + i * (6.328e-2 + i * (-1.6336e-3 + i * (3.3644e-5 + i * (-3.4265e-7 + i * (1.6893e-9 - 3.0334e-12 * i)))));
    case "Venus":
      return base + (i <= 163.7
        ? -4.384 + i * (-1.044e-3 + i * (3.687e-4 + i * (-2.814e-6 + 8.938e-9 * i)))
        : 236.05828 + i * (-2.81914 + 8.39034e-3 * i));
    case "Mars":
      return base - 1.601 + i * (2.267e-2 - 1.302e-4 * i);
    case "Jupiter":
      return base - 9.395 + i * (-3.7e-4 + 6.16e-4 * i);
    case "Saturn": {
      const tilt = Math.sin(ringTilt);
      return base - 8.914 - 1.825 * tilt + 0.026 * i - 0.378 * tilt * Math.exp(-2.25 * i);
    }
  }
}

const PLANETS: readonly PlanetName[] = ["Mercury", "Venus", "Mars", "Jupiter", "Saturn"];

/** Where the five planets an eye can see stand, seen from a place, at `ms` since the epoch, and how bright each is. */
export function planetsAt(lon: number, lat: number, ms: number): PlanetPlace[] {
  const t = centuries(ms);
  const earth = heliocentric("Earth", t);
  const turn = product(localFrame(lat, siderealAt(lon, ms)), precession(t));
  return PLANETS.map((name) => {
    let away = minus(heliocentric(name, t), earth);
    // Where it was when the light now arriving left it.
    const late = (length(away) * LIGHT_DAYS_PER_AU) / 36_525;
    const sunward = heliocentric(name, t - late);
    away = minus(sunward, earth);
    const [r, delta, big] = [length(sunward), length(away), length(earth)];
    const phase = Math.acos(Math.max(-1, Math.min(1, (r * r + delta * delta - big * big) / (2 * r * delta)))) / RADIANS;
    const ringTilt = Math.asin(Math.abs(dot(SATURN_POLE, away)) / delta);
    return {
      name,
      ...placeOf(times(turn, away)),
      magnitude: planetMagnitude(name, r, delta, phase, ringTilt),
      bv: PLANET_BV[name],
      colour: starColour(PLANET_BV[name]),
    };
  });
}

/**
 * The tint of a star of colour index `bv`: its temperature from B-V
 * (Ballesteros 2012), then a black body's colour at it (Helland's fit to
 * the CIE colour-matching of black bodies), as linear red, green and blue
 * with the largest 1.
 */
export function starColour(bv: number): Vec3 {
  const index = Math.max(-0.4, Math.min(2, bv));
  const kelvin = 4600 * (1 / (0.92 * index + 1.7) + 1 / (0.92 * index + 0.62));
  const k = kelvin / 100;
  const red = k <= 66 ? 255 : 329.698727446 * (k - 60) ** -0.1332047592;
  const green = k <= 66 ? 99.4708025861 * Math.log(k) - 161.1195681661 : 288.1221695283 * (k - 60) ** -0.0755148492;
  const blue = k >= 66 ? 255 : k <= 19 ? 0 : 138.5177312231 * Math.log(k - 10) - 305.0447927307;
  // From the fit's sRGB, gamma-encoded, to linear light.
  const rgb = [red, green, blue].map((part) => (Math.max(0, Math.min(255, part)) / 255) ** 2.2);
  const most = Math.max(...rgb);
  return [rgb[0] / most, rgb[1] / most, rgb[2] / most];
}
