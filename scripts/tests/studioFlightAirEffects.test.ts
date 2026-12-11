import assert from "node:assert/strict";
import test from "node:test";
import {
  BEAM, DUST, effectSprites, effectsShown, EARTH, GREEN, IMPACT_S, MAX_SPRITES, MAX_SPRITES_HIGH, MIST, ownLight, RED, SPRAY, SPRITE_FLOATS, WHITE,
} from "../../src/layers/aircraftEffects.ts";
import type { AircraftEffects, AircraftImpact, AircraftLamps } from "../../src/layers/aircraftRenderer.ts";
import { NO_VAPOUR } from "../../src/lib/studio/flight/vapour.ts";
import type { Vapour } from "../../src/lib/studio/flight/vapour.ts";

const UP: [number, number, number] = [0, 0, -1];
const bare: AircraftEffects = { time: 10, fires: [], blasts: [], air: [-200, 0, 0], up: UP };
const lamps: AircraftLamps = { nav: true, strobe: false, beacon: false, landing: false, beams: 0, clock: 0.5, tips: [0, 0] };

/** The sprites of `effects`, each as its twelve numbers named. */
function spritesOf(effects: AircraftEffects) {
  const out = new Float32Array(MAX_SPRITES_HIGH * SPRITE_FLOATS);
  const count = effectSprites(effects, out);
  return Array.from({ length: count }, (_, i) => {
    const [x, y, z, radius, sx, sy, sz, heat, opacity, seed, grain, lift] = out.subarray(i * SPRITE_FLOATS, (i + 1) * SPRITE_FLOATS);
    return { x: x!, y: y!, z: z!, radius: radius!, sx: sx!, sy: sy!, sz: sz!, heat: heat!, opacity: opacity!, seed: seed!, grain: grain!, lift: lift! };
  });
}

const everything: Vapour = { veil: 1, tips: 1, flaps: 1, cone: 1, mist: 1, haze: 1, spray: 1 };
const dustAt = (born: number): AircraftImpact => ({ kind: "dust", at: [0, 0, 3], size: 10, born, heading: [1, 0, 0] });

test("an aircraft with nothing burning, lit or visible in the air has nothing to draw", () => {
  assert.equal(effectsShown(bare), false);
  assert.equal(effectsShown({ ...bare, vapour: NO_VAPOUR }), false);
  assert.deepEqual(spritesOf({ ...bare, vapour: NO_VAPOUR }), []);
  assert.equal(effectsShown({ ...bare, lamps }), true);
  assert.equal(effectsShown({ ...bare, vapour: { ...NO_VAPOUR, cone: 0.5 } }), true);
  assert.equal(effectsShown({ ...bare, columns: [{ at: [0, 0, 3], size: 3, born: 0 }] }), true);
});

test("the navigation lights are red on the left wingtip, green on the right and white on the tail, and go up with a wing that bends", () => {
  const level = spritesOf({ ...bare, lamps });
  assert.deepEqual(level.map((sprite) => [sprite.heat, Math.sign(sprite.y)]), [[RED, -1], [GREEN, 1], [WHITE, 0]]);
  const bent = spritesOf({ ...bare, lamps: { ...lamps, tips: [1.5, 0] } });
  assert.equal(bent[0]!.z, level[0]!.z - 1.5);
  assert.equal(bent[1]!.z, level[1]!.z);
});

test("the strobes flash twice in a short while of each cycle and are dark between", () => {
  const strobes = (clock: number) => spritesOf({ ...bare, lamps: { ...lamps, nav: false, strobe: true, clock } }).filter((sprite) => sprite.heat === WHITE).length;
  assert.ok(strobes(0.02) >= 1);
  assert.equal(strobes(0.9), 0);
  assert.ok(strobes(0.16) >= 1);
  assert.equal(strobes(0.6), 0);
});

test("the landing lights shine two beams into cloud and rain, and none into clear air", () => {
  const landing = { ...lamps, nav: false, landing: true };
  const clear = spritesOf({ ...bare, lamps: landing }).filter((sprite) => sprite.heat === BEAM);
  const misty = spritesOf({ ...bare, lamps: { ...landing, beams: 0.8 } }).filter((sprite) => sprite.heat === BEAM);
  assert.equal(clear.length, 0);
  assert.equal(misty.length, 8);
  assert.ok(misty.every((sprite) => sprite.x > 2.5 && sprite.sx > 10), "reaching ahead of the nose, drawn out forward");
});

test("the air made visible is mist over the wings, in a ring round the rear and trailing the tips, and more of it for high fidelity", () => {
  const standard = spritesOf({ ...bare, vapour: everything, extra: 0 });
  const fine = spritesOf({ ...bare, vapour: everything, extra: 1 });
  assert.ok(standard.length > 0);
  assert.ok(fine.length > standard.length * 1.5, `${fine.length} against ${standard.length}`);
  const veil = standard.filter((sprite) => sprite.heat === MIST && sprite.z === -0.25);
  assert.ok(veil.length >= 10);
  assert.ok(veil.every((sprite) => Math.abs(sprite.y) >= 3.5 && Math.abs(sprite.y) <= 13.5 && sprite.x < 0));
  assert.ok(standard.some((sprite) => sprite.heat === MIST && sprite.x < -40), "the tips' vortices reach well behind");
  assert.ok(standard.some((sprite) => sprite.heat === SPRAY));
  assert.ok(standard.every((sprite) => sprite.opacity > 0 && sprite.opacity <= 1));
});

test("what the air makes visible is drawn only as far as there is of it", () => {
  const some = spritesOf({ ...bare, vapour: { ...NO_VAPOUR, veil: 0.5 } });
  assert.ok(some.length > 0);
  assert.ok(some.every((sprite) => sprite.heat === MIST));
  assert.deepEqual(spritesOf({ ...bare, vapour: { ...NO_VAPOUR, spray: 0.005 } }), []);
});

test("an aircraft that has come down on land throws up dust and earth, and it settles over twelve seconds", () => {
  const early = spritesOf({ ...bare, time: 10.5, impacts: [dustAt(10)] });
  assert.ok(early.filter((sprite) => sprite.heat === DUST).length >= 10);
  assert.ok(early.filter((sprite) => sprite.heat === EARTH).length >= 4);
  assert.deepEqual(spritesOf({ ...bare, time: 10 + IMPACT_S + 1, impacts: [dustAt(10)] }), []);
  assert.deepEqual(spritesOf({ ...bare, time: 9, impacts: [dustAt(10)] }), []);
});

test("one that has come down on water throws up a column of spray and droplets, not dust", () => {
  const splash: AircraftImpact = { ...dustAt(10), kind: "splash" };
  const sprites = spritesOf({ ...bare, time: 10.6, impacts: [splash] });
  assert.ok(sprites.filter((sprite) => sprite.heat === SPRAY).length >= 10);
  assert.equal(sprites.filter((sprite) => sprite.heat === DUST || sprite.heat === EARTH).length, 0);
  // Up from the water: z is down, so the column is above the point where it fell.
  assert.ok(sprites.some((sprite) => sprite.z < 3 - 2));
});

test("one that slides on its belly throws sparks along the ground, which stop when it has", () => {
  const slide: AircraftImpact = { ...dustAt(10), kind: "sparks" };
  const sparks = (time: number) => spritesOf({ ...bare, time, impacts: [slide] }).filter((sprite) => sprite.heat > 1 && sprite.grain === 0);
  assert.ok(sparks(11).length >= 10);
  assert.equal(sparks(15).length, 0);
  assert.ok(sparks(11).every((sprite) => sprite.sx < 0 && sprite.radius < 0.3), "small, and streaked back along the way it went");
  const stopped = spritesOf({ ...bare, air: [0, 0, 0], time: 11, impacts: [slide] }).filter((sprite) => sprite.heat > 1 && sprite.grain === 0);
  assert.equal(stopped.length, 0, "none from a hull that has stopped");
});

test("a slide leaves a track of dust from where it came down to where the hull is now", () => {
  const slid: AircraftImpact = { ...dustAt(10), to: [-60, 0, 3] };
  const track = spritesOf({ ...bare, air: [0, 0, 0], time: 13, impacts: [slid] }).filter((sprite) => sprite.heat === DUST && sprite.x < -10);
  assert.ok(track.length >= 8, "puffs all along the way");
  assert.ok(track.every((sprite) => sprite.x > -62 && Math.abs(sprite.y) < 4));
  const still = spritesOf({ ...bare, air: [0, 0, 0], time: 13, impacts: [dustAt(10)] }).filter((sprite) => sprite.heat === DUST && sprite.x < -20);
  assert.equal(still.length, 0, "and none where it did not go");
});

test("a splash throws a ring of spray out round where it went in, which falls back and leaves foam", () => {
  const splash: AircraftImpact = { ...dustAt(10), kind: "splash" };
  const ring = (time: number) => spritesOf({ ...bare, air: [0, 0, 0], time, impacts: [splash] }).filter((sprite) => sprite.heat === SPRAY);
  const out = (time: number) => ring(time).filter((sprite) => Math.hypot(sprite.x, sprite.y) > 6);
  assert.ok(out(11).length >= 10, "spray out round it");
  assert.ok(out(11).some((sprite) => sprite.y > 4) && out(11).some((sprite) => sprite.y < -4), "on every side");
  const lowest = (time: number) => Math.min(...ring(time).filter((sprite) => sprite.radius < 3).map((sprite) => sprite.z));
  assert.ok(lowest(10.8) < 3 - 3, "up");
  assert.ok(ring(16).length >= 8, "foam still on the water once it has fallen back");
  assert.ok(ring(16).every((sprite) => sprite.z > 3 - 3), "and lying on it");
});

test("a column of smoke stands over a wreck as long as it burns, and rises", () => {
  const column = { at: [0, 0, 3] as [number, number, number], size: 3, born: 10 };
  const at = (time: number) => spritesOf({ ...bare, air: [0, 0, 0], time, columns: [column] });
  const young = at(12);
  const old = at(130);
  assert.ok(young.length > 0);
  assert.ok(old.length >= 10, "a minute and more on it is still there, in full");
  assert.ok(old.every((sprite) => sprite.heat === 0 && sprite.grain === 1));
  assert.ok(Math.min(...old.map((sprite) => sprite.z)) < 3 - 20, "a long column of it, up");
  assert.ok(Math.min(...young.map((sprite) => sprite.z)) > Math.min(...old.map((sprite) => sprite.z)));
  assert.deepEqual(at(9), []);
});

test("fuel streams from a wing's stump and a falling piece trails smoke, only for as long as each is there", () => {
  const leak = spritesOf({ ...bare, leaks: [{ at: [-1, 2.15, 0.4], size: 1.4, born: 9.5 }] });
  assert.ok(leak.length > 0 && leak.every((sprite) => sprite.heat < -4));
  const trail = spritesOf({ ...bare, debris: [{ at: [-30, 12, 4], size: 1, born: 9, burning: true }] });
  assert.ok(trail.length >= 6);
  assert.ok(trail.some((sprite) => sprite.heat > 1), "flames at its head");
  assert.deepEqual(spritesOf({ ...bare, debris: [{ at: [-30, 12, 4], size: 1, born: 11, burning: true }] }), []);
});

test("a blast has a shock ring that a reader who asked for less motion does not get, and more lobes and embers for high fidelity", () => {
  const blast = { at: [0, 0, 0] as [number, number, number], size: 16, born: 10 };
  const rings = (effects: AircraftEffects) => spritesOf(effects).filter((sprite) => sprite.grain < 0).length;
  const plain: AircraftEffects = { ...bare, time: 10.3, blasts: [blast] };
  assert.equal(rings(plain), 1);
  assert.equal(rings({ ...plain, calm: true }), 0);
  const lobes = (extra: number) => spritesOf({ ...plain, extra }).filter((sprite) => sprite.grain === 1).length;
  assert.ok(lobes(1) > lobes(0));
  const embers = (extra: number) => spritesOf({ ...plain, extra }).filter((sprite) => sprite.grain === 0 && sprite.radius < 0.14).length;
  assert.equal(embers(0), 0);
  assert.ok(embers(1) >= 20);
});

test("the sprites a burning aircraft may make grow with high fidelity's extra work, up to the room for them", () => {
  const fires = Array.from({ length: 30 }, (_, i) => ({ at: [i, 0, 0] as [number, number, number], size: 3, strength: 1, born: 0 }));
  const crowded: AircraftEffects = { ...bare, time: 20, fires, vapour: everything };
  assert.equal(spritesOf({ ...crowded, extra: 0 }).length, MAX_SPRITES);
  const most = spritesOf({ ...crowded, extra: 1 }).length;
  assert.ok(most > MAX_SPRITES && most <= MAX_SPRITES_HIGH, `${most}`);
  const half = spritesOf({ ...crowded, extra: 0.5 }).length;
  assert.ok(half > MAX_SPRITES && half < most, `${half}`);
});

test("the aircraft's own light is the strongest fire or blast, where it is, and none where nothing burns", () => {
  assert.equal(ownLight(bare), null);
  const small = { at: [1, 2, 3] as [number, number, number], size: 1, strength: 0.3, born: 0 };
  const large = { at: [-9, 0, 0.4] as [number, number, number], size: 6, strength: 1, born: 0 };
  assert.deepEqual(ownLight({ ...bare, fires: [small] })?.at, small.at);
  const strongest = ownLight({ ...bare, fires: [small, large] });
  assert.deepEqual(strongest?.at, large.at);
  assert.ok(strongest!.strength > 0 && strongest!.strength <= 1);
  const blown = ownLight({ ...bare, time: 10.1, fires: [large], blasts: [{ at: [4, 0, 0], size: 20, born: 10 }] });
  assert.deepEqual(blown?.at, [4, 0, 0]);
  assert.equal(ownLight({ ...bare, time: 20, blasts: [{ at: [4, 0, 0], size: 20, born: 10 }] }), null);
});
