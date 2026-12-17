import assert from "node:assert/strict";
import test from "node:test";
import { moonAt, moonlight, planetsAt, skyTurn, starColour } from "../../src/lib/studio/flight/nightSky.ts";
import { MILKY_WAY, milkyWayGlow, stars } from "../../src/lib/studio/flight/starCatalogue.ts";

const RADIANS = Math.PI / 180;
const AU_KM = 149_597_870.7;
const MUNICH = [11.575, 48.137] as const;
const BARCELONA = [2.173, 41.385] as const;

const near = (value: number, wanted: number, within: number, message?: string) => (
  assert.ok(Math.abs(value - wanted) <= within, `${message ?? ""} ${value} is not ${wanted} within ${within}`)
);
/** Two azimuths' difference, degrees, the short way round. */
const turned = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** A J2000 direction's elevation and azimuth through `skyTurn`. */
function seen(lon: number, lat: number, ms: number, direction: readonly number[]) {
  const m = skyTurn(lon, lat, ms);
  const [east, north, up] = [0, 1, 2].map((row) => m[row] * direction[0] + m[row + 3] * direction[1] + m[row + 6] * direction[2]);
  return { elevation: Math.asin(up) / RADIANS, azimuth: ((Math.atan2(east, north) / RADIANS) + 360) % 360 };
}

/*
 * The moon from JPL Horizons (ssd.jpl.nasa.gov/api/horizons.api, target 301,
 * an observer at sea level on the WGS 84 ellipsoid, airless apparent
 * azimuth and elevation, quantities 4, 10 and 20), queried 2026-12-17:
 * place, time (UT), azimuth, elevation, illuminated per cent, distance (AU).
 */
const MOON: Array<[readonly [number, number], number, number, number, number, number]> = [
  [MUNICH, Date.UTC(2026, 0, 3, 0), 218.232292, 65.542401, 99.59554, 0.00237683217261],
  [MUNICH, Date.UTC(2026, 0, 3, 21), 108.969486, 49.82329, 99.55385, 0.00239817507854],
  [MUNICH, Date.UTC(2026, 2, 23, 12), 104.852703, 46.830396, 24.97906, 0.00242452556168],
  [MUNICH, Date.UTC(2026, 2, 23, 18), 249.504362, 51.557477, 26.8724, 0.00242398348697],
  [MUNICH, Date.UTC(2026, 5, 10, 6), 165.325411, 48.120568, 30.92463, 0.00247329107392],
  [MUNICH, Date.UTC(2026, 5, 10, 12), 266.896823, 14.342524, 28.93008, 0.00248442066425],
  [MUNICH, Date.UTC(2026, 8, 28, 3), 240.735505, 38.82965, 97.58605, 0.00247660813516],
  [MUNICH, Date.UTC(2026, 8, 28, 21), 104.608163, 34.630815, 93.96484, 0.00246602208205],
  [BARCELONA, Date.UTC(2026, 0, 3, 0), 205.593882, 74.956756, 99.59553, 0.00237450710978],
  [BARCELONA, Date.UTC(2026, 0, 3, 3), 267.716411, 46.374192, 99.71092, 0.00238633558108],
  [BARCELONA, Date.UTC(2026, 2, 23, 15), 141.732085, 71.13999, 26.05878, 0.00241622103422],
  [BARCELONA, Date.UTC(2026, 5, 10, 9), 220.240993, 50.024628, 29.9205, 0.00246741398426],
  [BARCELONA, Date.UTC(2026, 8, 28, 6), 272.410791, 17.191636, 97.20097, 0.00248826178520],
  [BARCELONA, Date.UTC(2026, 8, 28, 18), 65.585001, -3.278108, 94.5885, 0.0024945731083],
];

test("the moon stands where JPL Horizons has it, as lit and as far", () => {
  for (const [[lon, lat], ms, azimuth, elevation, lit, au] of MOON) {
    const moon = moonAt(lon, lat, ms);
    const when = new Date(ms).toISOString();
    near(moon.elevation, elevation, 0.1, `${when} elevation`);
    near(turned(moon.azimuth, azimuth), 0, 0.1, `${when} azimuth`);
    near(moon.lit, lit / 100, 0.01, `${when} lit`);
    // Meeus's truncated series leave the distance a few tens of km out, a ten-thousandth.
    near(moon.distance, au * AU_KM, 50, `${when} km`);
    near(moon.radius, Math.asin(1737.4 / (au * AU_KM)) / RADIANS, 0.001, `${when} radius`);
  }
});

/*
 * Which way the bright limb faces, from JPL Horizons for Munich (quantities
 * 2, 7 and 27, queried 2026-12-17): the apparent right ascension and
 * declination, the local apparent sidereal time (hours), and PsAng, the
 * position angle of the sun-to-moon direction, so that the bright limb's
 * is PsAng - 180, from north through east. Turned to the observer's
 * zenith with the parallactic angle q (Meeus 14.1) and to clockwise as
 * seen: q - (PsAng - 180).
 */
const LIMB: Array<[number, number, number, number, number]> = [
  [Date.UTC(2026, 0, 3, 21), 112.56037, 25.40878, 4.6714347632, 251.251],
  [Date.UTC(2026, 2, 23, 18), 62.43625, 25.9783, 6.8542952571, 76.65],
  [Date.UTC(2026, 5, 10, 6), 9.99992, 7.09589, 0.0125163967, 247.96],
  [Date.UTC(2026, 8, 28, 3), 19.41701, 12.28776, 4.2323978433, 236.052],
];

test("the moon's bright side faces the way JPL Horizons has it", () => {
  const phi = MUNICH[1] * RADIANS;
  for (const [ms, ascension, declination, sidereal, sunAway] of LIMB) {
    const [hour, delta] = [(sidereal * 15 - ascension) * RADIANS, declination * RADIANS];
    const q = Math.atan2(Math.sin(hour), Math.tan(phi) * Math.cos(delta) - Math.sin(delta) * Math.cos(hour)) / RADIANS;
    near(turned(moonAt(...MUNICH, ms).brightLimb, q - (sunAway - 180)), 0, 0.5, new Date(ms).toISOString());
  }
});

test("a waxing crescent in the dusk is lit from the lower right, and a full moon high up is bright", () => {
  // 23 March 2026, the sun just set in the west, the moon high in the south-west.
  const crescent = moonAt(...MUNICH, Date.UTC(2026, 2, 23, 18));
  assert.equal(crescent.waxing, true);
  assert.ok(crescent.brightLimb > 90 && crescent.brightLimb < 180, `${crescent.brightLimb}`);
  // The old moon setting in the morning, the sun still under the eastern horizon: lit from above.
  const waning = moonAt(...MUNICH, Date.UTC(2026, 8, 28, 3));
  assert.equal(waning.waxing, false);
  assert.ok(waning.brightLimb > 300, `${waning.brightLimb}`);
  const full = moonAt(...MUNICH, Date.UTC(2026, 0, 3, 0));
  assert.ok(full.light > 0.7 && full.light <= 1, `${full.light}`);
  assert.ok(crescent.light < 0.15, `${crescent.light}`);
  // Under the horizon, no light; at the horizon, much less than overhead.
  assert.equal(moonlight(0, 385_000, -1), 0);
  assert.ok(moonlight(0, 385_000, 2) < 0.05);
  near(moonlight(0, 385_000.56, 90), 1, 1e-9);
  // A half moon gives a tenth of a full moon's light: 2.6 magnitudes fainter by the phase law.
  near(moonlight(90, 385_000.56, 90), 0.091, 0.002);
});

/*
 * The planets from JPL Horizons (targets 199 to 699, Munich at sea level,
 * airless apparent azimuth and elevation and the visual magnitude,
 * quantities 4 and 9), queried 2026-12-17: time (UT), then azimuth,
 * elevation and magnitude for Mercury, Venus, Mars, Jupiter and Saturn.
 */
const PLANETS: Array<[number, number[][]]> = [
  [Date.UTC(2026, 2, 1, 18), [
    [269.999049, -0.268531, 2.344], [264.62226, 0.032526, -3.9], [275.759615, -22.278878, 1.097],
    [132.268084, 57.674674, -2.434], [260.655293, 6.639439, 0.99],
  ]],
  [Date.UTC(2026, 8, 15, 3), [
    [53.876469, -31.05599, -0.497], [37.635406, -54.465277, -4.763], [93.749138, 34.000334, 1.202],
    [79.933638, 13.089438, -1.829], [227.733532, 34.030119, 0.415],
  ]],
];

test("the planets stand where JPL Horizons has them, as bright", () => {
  for (const [ms, wanted] of PLANETS) {
    planetsAt(...MUNICH, ms).forEach((planet, at) => {
      const [azimuth, elevation, magnitude] = wanted[at];
      const what = `${planet.name} ${new Date(ms).toISOString()}`;
      near(planet.elevation, elevation, 0.2, `${what} elevation`);
      near(turned(planet.azimuth, azimuth) * Math.cos(elevation * RADIANS), 0, 0.2, `${what} azimuth`);
      near(planet.magnitude, magnitude, 0.15, `${what} magnitude`);
      assert.ok(Math.max(...planet.colour) === 1);
    });
  }
  // Mars is the reddest.
  const [, , mars] = planetsAt(...MUNICH, Date.UTC(2026, 2, 1, 18));
  assert.ok(mars.colour[2] < 0.5);
});

/*
 * A star's elevation and azimuth worked out the other way, after Meeus,
 * Astronomical Algorithms: precession of right ascension and declination
 * (21.2 to 21.4), mean sidereal time (12.4) and the horizontal
 * coordinates from the hour angle (13.5, 13.6).
 */
function meeus(ascension: number, declination: number, lon: number, lat: number, ms: number) {
  const days = (ms - Date.UTC(2000, 0, 1, 12)) / 86_400_000;
  const t = days / 36_525;
  const arc = RADIANS / 3600;
  const zeta = 2306.2181 * t * arc;
  const z = (2306.2181 * t + 1.09468 * t * t) * arc;
  const theta = (2004.3109 * t - 0.42665 * t * t) * arc;
  const [a0, d0] = [ascension * RADIANS, declination * RADIANS];
  const A = Math.cos(d0) * Math.sin(a0 + zeta);
  const B = Math.cos(theta) * Math.cos(d0) * Math.cos(a0 + zeta) - Math.sin(theta) * Math.sin(d0);
  const C = Math.sin(theta) * Math.cos(d0) * Math.cos(a0 + zeta) + Math.cos(theta) * Math.sin(d0);
  const [alpha, delta] = [Math.atan2(A, B) + z, Math.asin(C)];
  const hour = (280.46061837 + 360.98564736629 * days + lon) * RADIANS - alpha;
  const phi = lat * RADIANS;
  const fromSouth = Math.atan2(Math.sin(hour), Math.cos(hour) * Math.sin(phi) - Math.tan(delta) * Math.cos(phi));
  return {
    elevation: Math.asin(Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(hour)) / RADIANS,
    azimuth: ((fromSouth / RADIANS) + 180 + 360) % 360,
  };
}

/** The catalogue's star nearest a J2000 right ascension and declination, degrees. */
function nearest(ascension: number, declination: number) {
  const { count, positions, magnitudes } = stars();
  const [a, d] = [ascension * RADIANS, declination * RADIANS];
  const way = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  let [best, closest] = [-1, -2];
  for (let star = 0; star < count; star += 1) {
    const along = positions[star * 3] * way[0] + positions[star * 3 + 1] * way[1] + positions[star * 3 + 2] * way[2];
    if (along > closest) [best, closest] = [star, along];
  }
  return { star: best, apart: Math.acos(Math.min(1, closest)) / RADIANS, magnitude: magnitudes[best], direction: [...positions.slice(best * 3, best * 3 + 3)] };
}

test("the stars are the bright star catalogue's, Sirius the brightest", () => {
  const { count, positions, magnitudes, colours } = stars();
  assert.ok(count > 4900 && count < 5200, `${count}`);
  assert.equal(stars(), stars());
  assert.equal(positions.length, count * 3);
  assert.equal(colours.length, count * 3);
  let brightest = 0;
  for (let star = 0; star < count; star += 1) {
    if (magnitudes[star] < magnitudes[brightest]) brightest = star;
    assert.ok(magnitudes[star] <= 6.02);
    near(Math.hypot(positions[star * 3], positions[star * 3 + 1], positions[star * 3 + 2]), 1, 1e-6);
  }
  // Sirius from SIMBAD, J2000: 06h45m08.917s, -16 42' 58.02".
  const sirius = nearest(101.28715533, -16.71611586);
  assert.equal(sirius.star, brightest);
  assert.ok(sirius.apart < 0.01);
  near(sirius.magnitude, -1.46, 0.03);
  // Betelgeuse is red, Rigel blue-white.
  const [betelgeuse, rigel] = [nearest(88.79293899, 7.407064), nearest(78.63446707, -8.20163837)];
  assert.ok(colours[betelgeuse.star * 3 + 2] < 0.5 && colours[rigel.star * 3 + 2] > 0.9);
  // The sun's colour (B-V 0.65) is a warm white.
  const [red, green, blue] = starColour(0.65);
  assert.ok(red === 1 && green > 0.75 && blue > 0.5 && blue < green);
});

test("the sky turns the stars to where they stand over a place", () => {
  const ms = Date.UTC(2026, 0, 15, 22);
  // Sirius and Vega (SIMBAD J2000), seen from Munich, against Meeus's way.
  for (const [ascension, declination] of [[101.28715533, -16.71611586], [279.23473479, 38.78368896]]) {
    const star = nearest(ascension, declination);
    const got = seen(...MUNICH, ms, star.direction);
    const wanted = meeus(ascension, declination, ...MUNICH, ms);
    near(got.elevation, wanted.elevation, 0.1, "elevation");
    near(turned(got.azimuth, wanted.azimuth), 0, 0.1, "azimuth");
  }
  // Polaris stands as high as the place is far north, at any hour.
  const polaris = nearest(37.95456067, 89.26410897);
  for (const [lon, lat] of [MUNICH, BARCELONA]) {
    for (let hour = 0; hour < 24; hour += 6) {
      near(seen(lon, lat, Date.UTC(2026, 6, 1, hour), polaris.direction).elevation, lat, 1);
    }
  }
  // The turn is a rotation.
  const m = skyTurn(...MUNICH, ms);
  for (const [a, b] of [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]]) {
    near(m[a * 3] * m[b * 3] + m[a * 3 + 1] * m[b * 3 + 1] + m[a * 3 + 2] * m[b * 3 + 2], a === b ? 1 : 0, 1e-9);
  }
});

test("the Milky Way is a band about the galaxy's plane, brightest towards its centre", () => {
  const { north, centre } = MILKY_WAY;
  near(north[0] * centre[0] + north[1] * centre[1] + north[2] * centre[2], 0, 1e-4);
  near(milkyWayGlow(centre), 1, 1e-9);
  assert.ok(milkyWayGlow(north) < 1e-6);
  const anticentre: [number, number, number] = [-centre[0], -centre[1], -centre[2]];
  near(milkyWayGlow(anticentre), 1 / 3, 1e-9);
  // Deneb, in the band in Cygnus.
  assert.ok(milkyWayGlow(nearest(310.35797975, 45.28033881).direction as [number, number, number]) > 0.4);
});
