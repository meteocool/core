import assert from "node:assert/strict";
import test from "node:test";
import { shadowBounds, shadowFoot } from "../../src/layers/cloudShadow.ts";
import { apply, invert, multiply, type Mat4 } from "../../src/layers/cellVolumeLayer.ts";
import { depthUndone } from "../../src/lib/studio/flight/groundLight.ts";
import { channels, lightOf, LOWEST_SUN, PAINTED_LIGHT, PAINTED_SUN, SUN_DIRECTION, sunMoved } from "../../src/lib/studio/flight/light.ts";
import { sunReaching } from "../../src/lib/studio/flight/shade.ts";
import { sunApart, sunAt, sunward } from "../../src/lib/studio/flight/sun.ts";

const near = (value: number, wanted: number, within: number, message?: string) => (
  assert.ok(Math.abs(value - wanted) <= within, `${message ?? ""} ${value} is not ${wanted} within ${within}`)
);

test("the sun stands where the almanac has it", () => {
  const places: Array<[number, number, number, number, number]> = [
    [5.45, 43.25, Date.UTC(2026, 10, 25, 14), 16.7, 217.6],
    [5.45, 43.25, Date.UTC(2026, 10, 25, 15, 30), 4.8, 235.3],
    [11.6, 48.1, Date.UTC(2026, 11, 17, 11, 10), 18.5, 180.1],
    [11.6, 48.1, Date.UTC(2026, 5, 21, 11, 15), 65.3, 179.8],
  ];
  for (const [lon, lat, ms, elevation, azimuth] of places) {
    const sun = sunAt(lon, lat, ms);
    near(sun.elevation, elevation, 0.15);
    near(sun.azimuth, azimuth, 0.25);
  }
  // Under the horizon at night.
  assert.ok(sunAt(11.6, 48.1, Date.UTC(2026, 11, 17, 23)).elevation < -50);
});

test("the way to the sun is a unit, east, north and up", () => {
  const [east, north, up] = sunward({ elevation: 30, azimuth: 90 });
  near(east, Math.cos(Math.PI / 6), 1e-9);
  near(north, 0, 1e-9);
  near(up, 0.5, 1e-9);
  near(sunApart({ elevation: 10, azimuth: 350 }, { elevation: 10, azimuth: 10 }), 19.7, 0.1);
});

test("without the real sun everything is lit as it was painted", () => {
  assert.deepEqual(PAINTED_LIGHT.toward, SUN_DIRECTION);
  const { uniforms, sky, disc, dome, glitter, deck, craft, ground } = PAINTED_LIGHT;
  const same = (got: readonly number[], wanted: readonly number[]) => got.forEach((part, at) => near(part, wanted[at], 1e-3));
  same(uniforms.uSunGain, [1, 1, 1]);
  same(uniforms.uSunAir, [0, 0, 0]);
  same(uniforms.uSkyTone, [1, 1, 1]);
  same(uniforms.uHazeGlow, [0, 0, 0]);
  same(uniforms.uHazeShade, uniforms.uSkyHaze);
  same(disc, [1, 0.96, 0.88]);
  assert.deepEqual(dome, { elevation: PAINTED_SUN, share: 1 });
  same(glitter, [1, 0.96, 0.88]);
  near(PAINTED_LIGHT.glint, 1, 1e-9);
  // The map's own sky and what the deck goes into are the clear sky's: pale at the horizon, deeper overhead.
  const [overhead, horizon] = [channels(String(sky["sky-color"])), channels(String(sky["horizon-color"]))];
  assert.ok(horizon[0] > overhead[0] && horizon[2] > horizon[0]);
  deck.haze.forEach((part, at) => near(part, horizon[at], 1 / 255));
  same(craft.sun, [1, 1, 1]);
  same(craft.sky, [1, 1, 1]);
  same(ground.lit, [1, 1, 1]);
  assert.equal(PAINTED_LIGHT.shadows, false);
});

test("a lower sun is redder and dimmer, and the shadows bluer than the light", () => {
  const [high, low] = [lightOf({ elevation: 20, azimuth: 220 }), lightOf({ elevation: 6, azimuth: 235 })];
  const warmth = ([red, , blue]: readonly number[]) => red / blue;
  assert.ok(warmth(low.craft.sun) > warmth(high.craft.sun));
  assert.ok(warmth(high.craft.sun) > 1);
  for (const light of [high, low]) {
    assert.ok(light.ground.lit[1] <= 1 && light.ground.lit[1] > light.ground.shaded[1]);
    assert.ok(warmth(light.ground.shaded) < warmth(light.ground.lit));
  }
  assert.ok(low.ground.lit[1] < high.ground.lit[1]);
  // Never brighter than the ground's own picture, however high the sun.
  const noon = lightOf({ elevation: 65, azimuth: 180 });
  assert.ok(noon.ground.lit.every((part) => part <= 1 + 1e-9));
  assert.ok(noon.ground.shaded[1] < high.ground.shaded[1]);
});

test("out of a low sun the haze is grey, and as bright as it is in it", () => {
  const { uSkyHaze, uHazeShade } = lightOf({ elevation: LOWEST_SUN, azimuth: 220 }).uniforms;
  const bright = ([red, green, blue]: readonly number[]) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  near(Math.max(...uHazeShade) - Math.min(...uHazeShade), 0, 1e-9);
  near(bright(uHazeShade), bright(uSkyHaze), 1e-9);
  assert.ok(uSkyHaze[2] - uSkyHaze[0] < 0.05, "and not blue");
});

test("the sun is held up where it has set, and what it does down there makes no new light", () => {
  const [set, held] = [lightOf({ elevation: -20, azimuth: 280 }), lightOf({ elevation: LOWEST_SUN, azimuth: 280 })];
  assert.deepEqual(set, held);
  assert.equal(sunMoved({ elevation: -20, azimuth: 280 }, { elevation: -30, azimuth: 280 }), false);
  assert.equal(sunMoved({ elevation: 20, azimuth: 200 }, { elevation: 20, azimuth: 200.5 }), false);
  assert.equal(sunMoved({ elevation: 20, azimuth: 200 }, { elevation: 20, azimuth: 202 }), true);
  near(PAINTED_SUN, 33.27, 0.01);
});

test("a shadow falls away from the sun, as far as the sun is low", () => {
  const tower = 12_000;
  for (const [elevation, km] of [[33, 18.5], [20, 33], [10, 68], [5, 137]]) {
    const [east, south] = shadowFoot(sunward({ elevation, azimuth: 225 }), 0.5);
    // The map draws it half as high again as it is.
    const [x, y] = [east, south].map((part) => part * tower * 1.5 * 40_030);
    near(Math.hypot(x, y), km, 0.5);
    // The sun in the south-west: the shadow to the north-east, which in Mercator is up.
    assert.ok(x > 0 && y < 0);
  }
});

test("a cloud's shadow is looked for from its lowest cloud to its top, and nowhere for one under the base", () => {
  const box = { min: [0.4, 0.4, 0] as [number, number, number], max: [0.6, 0.6, 0.8] as [number, number, number] };
  // The sun due west: the shadow reaches east, and neither north nor south.
  const bounds = shadowBounds(box, [-0.1, 1e-9, 0.1], 0.1)!;
  near(bounds.min[0], 0.5, 1e-6);
  near(bounds.max[0], 1.4, 1e-6);
  near(bounds.min[1], 0.4, 1e-6);
  near(bounds.max[1], 0.6, 1e-6);
  assert.equal(shadowBounds(box, [-0.1, 0.1, 0.1], 0.8), null);
});

test("a place on the ground is found again from its depth", () => {
  // A camera over the Alps looking down at a slant, in Mercator units.
  const eye = [0.532, 0.349, 0.00031];
  const tilt = (70 * Math.PI) / 180;
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  // Looking north (Mercator's y falls that way) and down.
  const view: Mat4 = [1, 0, 0, 0, 0, -cos, sin, 0, 0, sin, cos, 0, 0, 0, 0, 1];
  const moved: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -eye[0], -eye[1], -eye[2], 1];
  const [closest, farthest] = [1e-7, 0.05];
  const project: Mat4 = [
    1.2, 0, 0, 0, 0, 1.9, 0, 0,
    0, 0, (farthest + closest) / (closest - farthest), -1, 0, 0, (2 * farthest * closest) / (closest - farthest), 0,
  ];
  const main = multiply(project, multiply(view, moved));
  const undone = depthUndone(main)!;
  assert.ok(invert(main));
  for (const offset of [[0.0002, -0.001, -0.0003], [-0.0011, -0.004, -0.00029], [0, -0.0004, -0.0002]]) {
    const [x, y, z, w] = apply(main, eye[0] + offset[0], eye[1] + offset[1], eye[2] + offset[2]);
    assert.ok(w > 0);
    const depth = (z / w) * 0.5 + 0.5;
    const away = undone.far[0] / (2 * (1 - depth) + undone.far[1]);
    const ray = undone.rayAt(x / w, y / w);
    ray.forEach((part, at) => near(part * away, offset[at], 1e-6, `axis ${at}`));
  }
});

test("the aircraft is in the shade of what stands between it and the sun, and of nothing else", () => {
  const toward = sunward({ elevation: 20, azimuth: 270 });
  // A tower from 10 to 20 km west, up to 11 km.
  const tower = (altitude: number) => (east: number, _north: number, up: number) => (
    east < -10_000 && east > -20_000 && altitude + up < 11_000 ? 50 : null
  );
  assert.equal(sunReaching(() => null, toward, 5000, 1500), 1);
  assert.ok(sunReaching(tower(5000), toward, 5000, 1500) < 0.02);
  // Over the top of it, in the sun.
  assert.equal(sunReaching(tower(10_800), toward, 10_800, 1500), 1);
  // The sun on the other side.
  assert.equal(sunReaching(tower(5000), sunward({ elevation: 20, azimuth: 90 }), 5000, 1500), 1);
  // Only rain, under the base, which the sun shines through.
  assert.equal(sunReaching((_east, _north, up) => (up < 900 ? 50 : null), toward, 500, 1500), 1);
});
