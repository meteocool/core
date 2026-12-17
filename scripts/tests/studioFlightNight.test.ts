import assert from "node:assert/strict";
import test from "node:test";
import { lightOf } from "../../src/lib/studio/flight/light.ts";
import { earthShadow, nightLightOf } from "../../src/lib/studio/flight/night.ts";
import { sunAt } from "../../src/lib/studio/flight/sun.ts";

const MUNICH = [11.6, 48.1] as const;
const at = (ms: number) => nightLightOf(sunAt(...MUNICH, ms), ...MUNICH, ms);
const brightness = ([red, green, blue]: readonly number[]) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;
/** Every ten minutes of the afternoon, dusk and night of a day. */
const evening = (year: number, month: number, day: number) => (
  Array.from({ length: 60 }, (_, step) => at(Date.UTC(year, month, day, 14, step * 10)))
);

test("with the sun up the night changes nothing but what its sky has in it", () => {
  const ms = Date.UTC(2026, 5, 21, 11);
  const { night, ...light } = at(ms);
  assert.deepEqual(light, lightOf(sunAt(...MUNICH, ms)));
  assert.ok(night.faintest < -3 && night.milkyWay === 0 && night.lamps === 0);
  assert.deepEqual(night.glow, { low: [0, 0, 0], middle: [0, 0, 0], high: [0, 0, 0] });
});

test("the earth's shadow rises past the storms as the sun goes down", () => {
  assert.ok(earthShadow(1) < 0);
  assert.ok(Math.abs(earthShadow(-2.57) - 3.9) < 0.1);
  assert.ok(Math.abs(earthShadow(-4.07) - 11.9) < 0.2);
});

test("dusk goes on from five degrees without a step, and gets darker all the way on a night with no moon", () => {
  // The new moon of 9 December 2026.
  const lights = evening(2026, 11, 9);
  const colours = [(light: typeof lights[0]) => light.uniforms.uSkyTone, (light: typeof lights[0]) => light.ground.shaded, (light: typeof lights[0]) => light.craft.sky];
  for (const colour of colours) {
    lights.slice(1).forEach((light, index) => {
      const [before, after] = [brightness(colour(lights[index])), brightness(colour(light))];
      assert.ok(after <= before + 0.04, `${before} to ${after} at step ${index}`);
      assert.ok(before - after < 0.16, `${before} to ${after} at step ${index}`);
    });
  }
  const last = lights[lights.length - 1];
  assert.ok(last.night.faintest > 6 && last.night.milkyWay > 0.1 && last.night.lamps === 1);
  assert.equal(brightness(last.craft.sun), 0);
});

test("the moon lights the night it is full, from where it stands, and puts out the faint stars", () => {
  const full = at(Date.UTC(2026, 11, 23, 23));
  const none = at(Date.UTC(2026, 11, 9, 23));
  assert.ok(full.night.moon && full.night.moon.place.lit > 0.97);
  assert.deepEqual(full.toward, full.night.moon.way);
  assert.ok(brightness(full.ground.lit) > 1.5 * brightness(none.ground.lit));
  assert.ok(full.night.faintest < none.night.faintest - 1);
  // Bluer than it is red, as an eye has it.
  assert.ok(full.uniforms.uSunGain[2] > full.uniforms.uSunGain[0]);
});

test("every colour of every hour is one", () => {
  for (const light of [...evening(2026, 11, 9), ...evening(2026, 11, 23), ...evening(2026, 5, 21)]) {
    const { ground, deck, craft, glitter, disc } = light;
    const all = [...Object.values(light.uniforms).flat(), ...ground.lit, ...ground.shaded, ...deck.tone, ...craft.sun, ...glitter, ...disc];
    assert.ok(all.every(Number.isFinite));
    assert.ok([...ground.lit, ...ground.shaded].every((part) => part >= 0 && part <= 1));
    for (const name of ["sky-color", "horizon-color", "fog-color"] as const) assert.match(String(light.sky[name]), /^#[0-9a-f]{6}$/);
  }
});
