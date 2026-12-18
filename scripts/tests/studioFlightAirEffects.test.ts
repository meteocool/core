import assert from "node:assert/strict";
import test from "node:test";
import { effectSprites, effectsShown, FUEL, MAX_SPRITES, MIST, ownLight, SPRAY, SPRITE_FLOATS } from "../../src/layers/aircraftEffects.ts";
import type { AircraftEffects } from "../../src/layers/aircraftRenderer.ts";
import { NO_VAPOUR } from "../../src/lib/studio/flight/vapour.ts";
import type { Vapour } from "../../src/lib/studio/flight/vapour.ts";

const UP: [number, number, number] = [0, 0, -1];
const bare: AircraftEffects = { time: 10, fires: [], blasts: [], air: [-200, 0, 0], up: UP };

/** The sprites of `effects`, each as its twelve numbers named. */
function spritesOf(effects: AircraftEffects) {
  const out = new Float32Array(MAX_SPRITES * SPRITE_FLOATS);
  const count = effectSprites(effects, out);
  return Array.from({ length: count }, (_, i) => {
    const [x, y, z, radius, , , , heat, opacity] = out.subarray(i * SPRITE_FLOATS, (i + 1) * SPRITE_FLOATS);
    return { x: x!, y: y!, z: z!, radius: radius!, heat: heat!, opacity: opacity! };
  });
}

const everything: Vapour = { veil: 1, tips: 1, flaps: 1, cone: 1, mist: 1, haze: 1, spray: 1 };

test("an aircraft with nothing burning, leaking or visible in the air has nothing to draw", () => {
  assert.equal(effectsShown(bare), false);
  assert.equal(effectsShown({ ...bare, vapour: NO_VAPOUR }), false);
  assert.deepEqual(spritesOf({ ...bare, vapour: NO_VAPOUR }), []);
  assert.equal(effectsShown({ ...bare, vapour: { ...NO_VAPOUR, cone: 0.5 } }), true);
  assert.equal(effectsShown({ ...bare, leaks: [{ at: [0, 3, 0], size: 1.4, born: 9 }] }), true);
});

test("the air made visible is mist over the wings, in a ring round the rear and trailing the tips, and spray off the wheels", () => {
  const sprites = spritesOf({ ...bare, vapour: everything });
  const veil = sprites.filter((sprite) => sprite.heat === MIST && sprite.z === -0.25);
  assert.equal(veil.length, 10);
  assert.ok(veil.every((sprite) => Math.abs(sprite.y) >= 3.5 && Math.abs(sprite.y) <= 13.5 && sprite.x < 0));
  assert.ok(sprites.some((sprite) => sprite.heat === MIST && sprite.x < -40), "the tips' vortices reach well behind");
  assert.ok(sprites.some((sprite) => sprite.heat === SPRAY));
  // Less of it is fainter, not fewer.
  const faint = spritesOf({ ...bare, vapour: { ...NO_VAPOUR, veil: 0.3 } });
  assert.equal(faint.length, 10);
  assert.ok(faint.every((sprite, i) => sprite.opacity < veil[i]!.opacity));
});

test("fuel streams from a torn wing down the air, from when it began, and is no light of its own", () => {
  const leaking: AircraftEffects = { ...bare, leaks: [{ at: [0, 3, 0], size: 1.4, born: 9 }] };
  const fuel = spritesOf(leaking);
  assert.ok(fuel.length > 0 && fuel.every((sprite) => sprite.heat === FUEL));
  assert.ok(fuel.some((sprite) => sprite.x < -20), "carried off behind");
  assert.deepEqual(spritesOf({ ...bare, leaks: [{ at: [0, 3, 0], size: 1.4, born: 11 }] }), [], "not before it has torn");
  assert.equal(ownLight(leaking), null);
});

test("what burns lights the hull from where it is: the strongest fire, or a blast while it is young", () => {
  assert.equal(ownLight(bare), null);
  const fire = ownLight({ ...bare, fires: [{ at: [1, 5, 0], size: 4, strength: 1, born: 2 }, { at: [0, -5, 0], size: 1, strength: 0.2, born: 2 }] })!;
  assert.deepEqual(fire.at, [1, 5, 0]);
  assert.ok(fire.strength > 0.3 && fire.strength <= 0.8);
  const blast = ownLight({ ...bare, blasts: [{ at: [0, 0, 0], size: 40, born: 9.5 }] })!;
  assert.ok(blast.strength > fire.strength);
  assert.equal(ownLight({ ...bare, blasts: [{ at: [0, 0, 0], size: 40, born: 2 }] }), null, "long gone");
});
