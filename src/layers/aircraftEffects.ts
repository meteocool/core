/**
 * What burns and bursts on an aircraft that has come to grief: fires with
 * their smoke, and blasts with their fireballs and what they throw.
 *
 * All of it is sprites: soft discs that face the eye, each a puff of flame
 * or smoke, a glow, or a glowing fragment, with its grain made in the
 * shader (no pictures are fetched). Where each is follows from the fire or
 * the blast it is of and the time since that began, and from nothing else
 * (`effectSprites`): the same moment always draws the same, and nothing is
 * remembered between frames. A fire is a handful of flames that live half a
 * second each, over and over, and a train of smoke puffs the air carries
 * off; a blast is a flash, a ball of lobes that swells, cools from white
 * through orange to soot and drifts up, and fragments on the paths of
 * things thrown.
 *
 * The sprites are drawn after the aircraft, into the same picture with the
 * same lens, sorted from the farthest to the nearest and hidden by the
 * aircraft where it is nearer (aircraftRenderer.ts). A flame gives light
 * rather than hiding what is behind it, and smoke hides it: one blend does
 * both, each sprite saying how much of it is which.
 *
 * Beside what burns, the same sprites draw the aircraft's lights with
 * their glow (and the beams of its landing lights in cloud and rain), the
 * air made visible round it (lib/studio/flight/vapour.ts), fuel streaming
 * from a torn wing, the trails of what falls from it, what a crash throws
 * up by what it came down on, and the column of smoke over a wreck. A
 * sprite's `heat` says what it is: 0 to 2 soot, flame and white heat; below
 * zero a kind of matter (-1 mist, -2 dust, -3 water spray, -4 earth, -5
 * fuel, -6 haze); from 3 up a light (3 red, 4 green, 5 white, 6 a landing
 * beam); and a negative `grain` makes the sprite a ring, a shock wave.
 */
import { seen } from "../lib/studio/flight/vapour";
import type { AircraftEffects, AircraftImpact } from "./aircraftRenderer";

type Vec3 = [number, number, number];

/** A sprite's numbers, as the GPU is handed them: see `effectSprites`. */
export const SPRITE_FLOATS = 12;
/** No more are drawn than this, however much burns. */
export const MAX_SPRITES = 480;
/** The most that are drawn with all of high fidelity's extra work (`AircraftEffects.extra`). */
export const MAX_SPRITES_HIGH = 960;

const FLAMES = 7;
const FLAME_S = 0.55;
const SMOKE_PUFFS = 26;
const SMOKE_S = 5.5;
const LOBES = 8;
const FRAGMENTS = 12;
/** How long a blast is seen, and its fragments; seconds. */
export const BLAST_S = 8;
const FRAGMENT_S = 3.2;
/** How long a blast takes to swell: 95% of its size at three times this, seconds. */
const SWELL_S = 0.13;
/** How long its flash lasts, seconds; and how large across one has to be, metres, to light the aircraft with all of it. */
const FLASH_S = 0.3;
const GLARE_FULL_M = 15;
const GRAVITY = 9.81;
/** How long a blast's shock ring is seen, seconds. */
const RING_S = 0.7;
/** How long what a crash throws up is seen, seconds. */
export const IMPACT_S = 12;
/** What matter a sprite is of (its `heat`, below zero), and the lights (from 3 up). */
export const MIST = -1;
export const DUST = -2;
export const SPRAY = -3;
export const EARTH = -4;
export const FUEL = -5;
export const HAZE = -6;
export const RED = 3;
export const GREEN = 4;
export const WHITE = 5;
export const BEAM = 6;

const clamp = (value: number, low = 0, high = 1) => Math.min(Math.max(value, low), high);
const smooth = (t: number) => { const c = clamp(t); return c * c * (3 - 2 * c); };
/** A number from 0 to 1 that is always the same for the same `n`, and unlike its neighbours'. */
const chance = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
/** How far a cycle of `period` seconds has got at `time`, 0 to 1. */
const cycle = (time: number, period: number) => { const c = time / period; return c - Math.floor(c); };
/** A count that grows with high fidelity's extra work: `base` with none, `base + more` with all. */
const counted = (base: number, more: number, extra: number) => Math.round(base + more * extra);

/**
 * How far something light has gone after `age` seconds in air moving at
 * 1 m/s past where it began, having started still there and taken `lag`
 * seconds to be caught up: metres per m/s of the air.
 */
const carried = (age: number, lag: number) => age - lag * (1 - Math.exp(-age / lag));

/** How much of its full size a blast has swollen to, `age` seconds after it began: 0 to 1. */
export const blastSwell = (age: number) => (age <= 0 ? 0 : 1 - Math.exp(-age / SWELL_S));

/**
 * How hot a blast's ball is, `age` seconds on: 2 white, 1 orange, 0 soot.
 * White for its first third of a second, then cooling to smoke by a little
 * over two.
 */
export function blastHeat(age: number): number {
  if (age < 0.35) return 2 - 0.9 * (age / 0.35);
  return 1.1 * (1 - clamp((age - 0.35) / 1.8)) ** 1.5;
}

/**
 * How brightly the blasts light what is round them at this moment, 0 to 1:
 * each for its flash's length, a small one (a surface torn off) only
 * dimly; not at all where the effects are to be calm.
 */
export function blastGlare(effects: AircraftEffects): number {
  if (effects.calm) return 0;
  let glare = 0;
  for (const { born, size } of effects.blasts) {
    const age = effects.time - born;
    if (age >= 0 && age < FLASH_S) glare = Math.max(glare, (1 - age / FLASH_S) ** 2 * Math.min(1, size / GLARE_FULL_M));
  }
  return glare;
}

/**
 * Every sprite of `effects` at its own moment, written into `out`,
 * `SPRITE_FLOATS` each; how many, as the answer. A sprite: where its middle
 * is (three, in the effects' frame), its radius, half of how far it is
 * drawn out and which way (three: smoke in a wind is a streak), how hot
 * (0 soot, 1 orange flame, 2 white), how thick (0 to 1), a number of its
 * own for its grain, how grainy (0 a plain glow, 1 billowing), and how far
 * it is drawn towards the eye, in radii (a flame on a wing is seen on it,
 * not half sunk into it).
 */
export function effectSprites(effects: AircraftEffects, out: Float32Array): number {
  // Nothing is made anew here: it is drawn every frame, for every aircraft that burns.
  const { time, air, up } = effects;
  const wind = Math.hypot(air[0], air[1], air[2]);
  const dx = wind > 1e-6 ? air[0] / wind : 0;
  const dy = wind > 1e-6 ? air[1] / wind : 0;
  const dz = wind > 1e-6 ? air[2] / wind : 0;
  writing = out;
  const extra = clamp(effects.extra ?? 0);
  room = Math.min(MAX_SPRITES + Math.round((MAX_SPRITES_HIGH - MAX_SPRITES) * extra), Math.floor(out.length / SPRITE_FLOATS));
  count = 0;
  lampSprites(effects);
  vapourSprites(effects, extra);

  for (let number = 0; number < effects.fires.length; number++) {
    const { at, size, strength: asked, born } = effects.fires[number];
    const age = time - born;
    const strength = clamp(asked);
    if (age < 0 || strength <= 0 || !(size > 0)) continue;
    const own = born * 13.7 + at[0] * 3.1 + at[1] * 5.3 + at[2] * 7.9 + number * 1.9;
    // A flame stands up in still air and is laid back by a wind, no further than a few of its own lengths.
    const laid = Math.min(wind * 0.12, size * 3);
    const fx = up[0] * size * 1.1 + dx * laid;
    const fy = up[1] * size * 1.1 + dy * laid;
    const fz = up[2] * size * 1.1 + dz * laid;
    const length = Math.hypot(fx, fy, fz) || 1;

    const flicker = 0.8 + 0.2 * chance(own + Math.floor(time * 14));
    put(at[0] + fx * 0.2, at[1] + fy * 0.2, at[2] + fz * 0.2, size * 1.6, 0, 0, 0, 1, 0.2 * strength * flicker, chance(own), 0, 0.6);
    for (let j = 0; j < FLAMES; j++) {
      const turn = age / FLAME_S + j / FLAMES;
      const phase = turn - Math.floor(turn);
      // Not one from before the fire began.
      if (phase * FLAME_S > age) continue;
      const seed = chance(own + j * 17.3 + Math.floor(turn) * 3.7);
      const reach = phase * (0.7 + 0.6 * seed);
      const radius = size * (0.55 - 0.3 * phase) * (0.7 + 0.3 * strength);
      put(
        at[0] + flameJitter(seed, 0, size) + fx * reach, at[1] + flameJitter(seed, 1, size) + fy * reach, at[2] + flameJitter(seed, 2, size) + fz * reach,
        radius, (fx / length) * radius * 0.6, (fy / length) * radius * 0.6, (fz / length) * radius * 0.6,
        1.45 - 0.8 * phase, 0.9 * strength * smooth(phase / 0.15) * (1 - phase) ** 0.8, seed, 1, 0.6,
      );
    }

    // Smoke rises faster off a larger fire, and spreads as it goes: thinner for it.
    const rise = 2.2 + 1.1 * Math.sqrt(size);
    const spread = 0.9 + 0.35 * size;
    for (let j = 0; j < SMOKE_PUFFS; j++) {
      const turn = age / SMOKE_S + j / SMOKE_PUFFS;
      const phase = turn - Math.floor(turn);
      const old = phase * SMOKE_S;
      if (old > age) continue;
      const seed = chance(own + 51.1 + j * 7.9 + Math.floor(turn) * 2.3);
      const along = carried(old, 0.25);
      const radius = size * 0.4 + spread * old ** 0.7;
      // Nearly all the way to the next puff, along the wind: the puffs of a fast trail run into one streak.
      const drawn = wind * (SMOKE_S / SMOKE_PUFFS) * 0.9 * (1 - Math.exp(-old / 0.25));
      put(
        at[0] + fx * 0.6 + up[0] * rise * old + air[0] * along + wander(seed, 0, size, old),
        at[1] + fy * 0.6 + up[1] * rise * old + air[1] * along + wander(seed, 1, size, old),
        at[2] + fz * 0.6 + up[2] * rise * old + air[2] * along + wander(seed, 2, size, old),
        radius, dx * drawn, dy * drawn, dz * drawn,
        Math.max(0, 0.9 - old / 0.35),
        strength * smooth(old / 0.2) * (1 - phase) ** 1.2 * Math.max((size * 0.4) / radius, 0.25) ** 0.45,
        seed, 1, 0.2,
      );
    }
  }

  for (let number = 0; number < effects.blasts.length; number++) {
    const { at, size, born } = effects.blasts[number];
    const age = time - born;
    if (age < 0 || age > BLAST_S || !(size > 0)) continue;
    const own = born * 7.3 + at[0] * 2.9 + at[1] * 4.7 + at[2] * 6.1 + number * 3.3;
    const swell = blastSwell(age);
    // Swollen to its size in under half a second; then the smoke it has become goes on spreading slowly, and thins.
    const radius = (size / 2) * swell * (1 + 0.12 * age);
    const lifted = (size * 0.3 * age) / (1 + 0.15 * age);
    const drift = carried(age, 0.6);
    const mx = at[0] + up[0] * lifted + air[0] * drift;
    const my = at[1] + up[1] * lifted + air[1] * drift;
    const mz = at[2] + up[2] * lifted + air[2] * drift;
    const heat = blastHeat(age);
    const fade = age < 3 ? 1 : 1 - (age - 3) / (BLAST_S - 3);

    if (age < FLASH_S && !effects.calm) {
      put(at[0], at[1], at[2], size * (0.9 + 3.5 * age), 0, 0, 0, 2, 0.6 * (1 - age / FLASH_S) ** 2, chance(own), 0, 1);
    }
    if (age < 0.6) put(mx, my, mz, radius * 0.9, 0, 0, 0, 2, 1 - age / 0.6, chance(own + 1), 0.3, 0.5);
    if (age < RING_S && !effects.calm) {
      // The shock wave: a thin ring that outruns the fireball and is gone in under a second.
      const front = age / RING_S;
      put(at[0], at[1], at[2], size * (0.5 + 2.6 * (1 - (1 - front) ** 3)), 0, 0, 0, 1, 0.4 * (1 - front) ** 2, chance(own + 2), -1, 0);
    }
    const lobes = counted(LOBES, 8, extra);
    for (let j = 0; j < lobes; j++) {
      const seed = chance(own + 9.1 + j * 5.7);
      const out3 = direction(seed * 71.3 + j);
      const from = radius * 0.5;
      // The ball rolls: what faces up climbs faster than what faces down, and the head of it mushrooms.
      const facing = Math.max(0, out3[0] * up[0] + out3[1] * up[1] + out3[2] * up[2]);
      const rolled = extra > 0 ? facing * size * 0.12 * (1 - Math.exp(-age * 1.2)) : 0;
      put(
        mx + out3[0] * from + up[0] * rolled, my + out3[1] * from + up[1] * rolled, mz + out3[2] * from + up[2] * rolled,
        radius * (0.62 + 0.25 * seed), 0, 0, 0,
        heat * (0.8 + 0.4 * seed), (0.75 + 0.15 * Math.min(heat, 1)) * fade ** 1.5, seed, 1, 0,
      );
    }
    if (age < FRAGMENT_S) {
      // What is thrown slows in the air as it goes, and falls.
      const flown = (1 - Math.exp(-age * 0.6)) / 0.6;
      const slowed = Math.exp(-age * 0.6);
      const fallen = 0.5 * GRAVITY * age * age;
      const windward = carried(age, 1.5);
      for (let j = 0; j < FRAGMENTS; j++) {
        const seed = chance(own + 23.9 + j * 11.3);
        const thrown = direction(seed * 43.1 + j * 1.7);
        // More up than down: what goes down is stopped by what it came from.
        const ax = thrown[0] + up[0] * 0.6;
        const ay = thrown[1] + up[1] * 0.6;
        const az = thrown[2] + up[2] * 0.6;
        const speed = ((9 + 16 * seed) * Math.sqrt(size / 6)) / (Math.hypot(ax, ay, az) || 1);
        put(
          at[0] + ax * speed * flown - up[0] * fallen + air[0] * windward,
          at[1] + ay * speed * flown - up[1] * fallen + air[1] * windward,
          at[2] + az * speed * flown - up[2] * fallen + air[2] * windward,
          size * 0.016 * (0.6 + chance(seed * 3.3)),
          // Drawn out along its path, as a spark is seen.
          (ax * speed * slowed - up[0] * GRAVITY * age) * 0.05,
          (ay * speed * slowed - up[1] * GRAVITY * age) * 0.05,
          (az * speed * slowed - up[2] * GRAVITY * age) * 0.05,
          2 - 0.4 * age, (1 - age / FRAGMENT_S) ** 0.7, seed, 0, 0.5,
        );
        // A burning piece leaves a trail of smoke along the way it came.
        const trail = counted(0, 2, extra);
        for (let k = 1; k <= trail; k++) {
          const back = Math.max(0, age - k * 0.09);
          const flownBack = (1 - Math.exp(-back * 0.6)) / 0.6;
          const fallenBack = 0.5 * GRAVITY * back * back;
          const windBack = carried(back, 1.5);
          put(
            at[0] + ax * speed * flownBack - up[0] * fallenBack + air[0] * windBack,
            at[1] + ay * speed * flownBack - up[1] * fallenBack + air[1] * windBack,
            at[2] + az * speed * flownBack - up[2] * fallenBack + air[2] * windBack,
            size * 0.02 * (1 + 0.5 * k), 0, 0, 0, 0.3, 0.35 * (1 - k / (trail + 1)) * (1 - age / FRAGMENT_S), seed + k, 0.9, 0.3,
          );
        }
      }
      // Embers: finer and many, flung wider and fading fast.
      const embers = counted(0, 24, extra);
      for (let j = 0; j < embers; j++) {
        const seed = chance(own + 61.7 + j * 3.9);
        const thrown = direction(seed * 97.1 + j * 2.3);
        const speed = (5 + 20 * seed) * Math.sqrt(size / 6);
        const flownEmber = (1 - Math.exp(-Math.min(age, 1.6 + 1.4 * seed) * 0.9)) / 0.9;
        const fallenEmber = 0.5 * GRAVITY * age * age * 0.6;
        const windEmber = carried(age, 1.5);
        put(
          at[0] + thrown[0] * speed * flownEmber - up[0] * fallenEmber + air[0] * windEmber,
          at[1] + thrown[1] * speed * flownEmber - up[1] * fallenEmber + air[1] * windEmber,
          at[2] + thrown[2] * speed * flownEmber - up[2] * fallenEmber + air[2] * windEmber,
          0.07 + 0.06 * seed, thrown[0] * 0.25, thrown[1] * 0.25, thrown[2] * 0.25,
          1.6 - 0.9 * (age / FRAGMENT_S), (1 - age / FRAGMENT_S) ** 1.3, seed, 0, 0.5,
        );
      }
    }
  }
  leakSprites(effects);
  debrisSprites(effects, extra);
  impactSprites(effects, extra);
  columnSprites(effects, extra);
  return count;
}

/** Whether there is anything at all for `effectSprites` to make: a drawn aircraft with none of it spends nothing on it. */
export function effectsShown(effects: AircraftEffects): boolean {
  return effects.fires.length > 0 || effects.blasts.length > 0 || effects.lamps !== undefined
    || (effects.vapour !== undefined && seen(effects.vapour)) || (effects.leaks?.length ?? 0) > 0 || (effects.debris?.length ?? 0) > 0
    || (effects.impacts?.length ?? 0) > 0 || (effects.columns?.length ?? 0) > 0;
}

/**
 * The strongest light the aircraft makes of its own at this moment: where, in
 * the effects' frame, and how bright, 0 to 1 (the skin facing it is lit by it);
 * nothing where nothing burns.
 */
export function ownLight(effects: AircraftEffects): { at: Vec3; strength: number } | null {
  let best: { at: Vec3; strength: number } | null = null;
  const offer = (at: Vec3, strength: number) => {
    if (strength > (best?.strength ?? 0.02)) best = { at, strength };
  };
  for (const { at, size, strength, born } of effects.fires) {
    if (effects.time >= born) offer(at, clamp(strength * 0.35 + size * 0.05) * 0.8);
  }
  for (const { at, size, born } of effects.blasts) {
    const age = effects.time - born;
    if (age >= 0 && age < 3) offer(at, Math.min(1, size / GLARE_FULL_M) * (1 - age / 3) ** 1.5 * 0.9);
  }
  return best;
}

/** Where `effectSprites` writes its sprites, how many fit, and how many it has written: kept here, so that `put` is made once. */
let writing: Float32Array = new Float32Array(0);
let room = 0;
let count = 0;

function put(
  x: number, y: number, z: number, radius: number, sx: number, sy: number, sz: number,
  heat: number, opacity: number, seed: number, grain: number, lift: number,
): void {
  if (count >= room || !(opacity > 0.004) || !(radius > 0)) return;
  const out = writing;
  const at = count * SPRITE_FLOATS;
  out[at] = x;
  out[at + 1] = y;
  out[at + 2] = z;
  out[at + 3] = radius;
  out[at + 4] = sx;
  out[at + 5] = sy;
  out[at + 6] = sz;
  out[at + 7] = heat;
  out[at + 8] = Math.min(opacity, 1);
  out[at + 9] = seed;
  out[at + 10] = grain;
  out[at + 11] = lift;
  count++;
}

/** How far a flame is from where its fire is, one way, metres. */
const flameJitter = (seed: number, k: number, size: number) => (chance(seed * 91.7 + k * 13.1) - 0.5) * size * 0.7;
/** How far a puff of smoke has wandered off its train, one way, metres. */
const wander = (seed: number, k: number, size: number, old: number) => (chance(seed * 57.3 + k * 29.9) - 0.5) * (size * 0.3 + 0.6 * Math.sqrt(old));

/** A direction, evenly any: the same one for the same `n`. Written into the same three numbers each time. */
const directed: Vec3 = [0, 0, 0];
function direction(n: number): Readonly<Vec3> {
  const z = chance(n) * 2 - 1;
  const round = chance(n + 0.37) * Math.PI * 2;
  const flat = Math.sqrt(1 - z * z);
  directed[0] = flat * Math.cos(round);
  directed[1] = flat * Math.sin(round);
  directed[2] = z;
  return directed;
}

/** Which way is along the ground for a column to lean when there is no wind to say: across `up`. */
function aside(up: Vec3): Vec3 {
  const x = up[1];
  const y = -up[0];
  const length = Math.hypot(x, y);
  return length > 1e-4 ? [x / length, y / length, 0] : [0, 1, 0];
}

/** The aircraft's lights and the glow round them. */
function lampSprites(effects: AircraftEffects): void {
  const lamps = effects.lamps;
  if (!lamps) return;
  const { clock, tips } = lamps;
  if (lamps.nav) {
    put(-3.9, -16.7, -0.5 - tips[0], 0.32, 0, 0, 0, RED, 1, 0.1, 0, 2);
    put(-3.9, 16.7, -0.5 - tips[1], 0.32, 0, 0, 0, GREEN, 1, 0.2, 0, 2);
    put(-20.3, 0, -1.6, 0.28, 0, 0, 0, WHITE, 0.85, 0.3, 0, 2);
  }
  if (lamps.strobe) {
    // Two quick flashes a second, the two sides a little apart.
    for (const [side, offset] of [[-1, 0], [1, 0.07]] as const) {
      const t = cycle(clock + offset, 1.1);
      if (t < 0.05 || (t > 0.14 && t < 0.19)) put(-4.1, side * 16.7, -0.55 - tips[side < 0 ? 0 : 1], 1.1, 0, 0, 0, WHITE, 1, 0.4, 0, 3);
    }
    if (cycle(clock + 0.3, 1.1) < 0.05) put(-20.4, 0, -1.7, 1, 0, 0, 0, WHITE, 1, 0.5, 0, 3);
  }
  if (lamps.beacon) {
    // Red, turning: seen as a flash from the fin and from the belly.
    const t = cycle(clock, 1.2);
    const turned = t < 0.3 ? Math.sin((t / 0.3) * Math.PI) : 0;
    if (turned > 0.02) {
      put(-4, 0, -2.3, 0.8, 0, 0, 0, RED, turned, 0.6, 0, 3);
      put(-4, 0, 2.3, 0.8, 0, 0, 0, RED, turned * 0.8, 0.7, 0, 3);
    }
  }
  if (lamps.landing) {
    const beams = clamp(lamps.beams);
    for (const side of [-1, 1]) {
      put(2.5, side * 4, 0.8, 0.5, 0, 0, 0, WHITE, 1, 0.8, 0, 2);
      // The cone of light, seen in the cloud and the rain it shines into: a warm streak reaching forward.
      if (beams > 0.02) {
        for (let k = 0; k < 4; k++) {
          put(2.5 + 14 + k * 26, side * (4 + k * 1.2), 0.8 + k * 1.5, 3.2 + k * 2.2, 13 + k * 8, 0, 0, BEAM, 0.16 * beams, 0.9 + k, 0, 0);
        }
      }
    }
  }
}

/** The air made visible, on the model's wings and behind it: see lib/studio/flight/vapour.ts for how much of each there is. */
function vapourSprites(effects: AircraftEffects, extra: number): void {
  const air = effects.vapour;
  if (!air) return;
  const { time } = effects;
  const flicker = (i: number) => 0.8 + 0.2 * chance(Math.floor(time * 9) + i * 3.1);
  const sides = [-1, 1];
  if (air.veil > 0.01) {
    const n = counted(5, 7, extra);
    for (const side of sides) {
      for (let i = 0; i < n; i++) {
        const y = 3.5 + (9.5 * (i + chance(i * 1.3 + side))) / n;
        put(-1.3 - 0.28 * (y - 3), side * y, -0.25, 1.5, 1.8, 0, 0, MIST, 0.32 * air.veil * flicker(i + side), chance(i + 7 * side), 1, 0.6);
      }
    }
  }
  if (air.tips > 0.01) {
    const n = counted(10, 14, extra);
    for (const side of sides) {
      for (let i = 0; i < n; i++) {
        // A helix that unwinds behind the tip as it goes, thickening and fading.
        const u = i / n;
        const turn = u * 16 + time * 9 * side;
        const radius = 0.15 + 0.7 * u;
        put(
          -5 - 46 * u, side * (16.3 - 1.4 * u) + Math.cos(turn) * radius, -0.4 + Math.sin(turn) * radius,
          0.3 + 0.7 * u, 2.2, 0, 0, MIST, 0.55 * air.tips * (1 - u) ** 0.9, chance(i + side), 0.7, 0.4,
        );
      }
    }
  }
  if (air.flaps > 0.01) {
    const n = counted(4, 6, extra);
    for (const side of sides) {
      for (const edge of [4.6, 9.4]) {
        for (let i = 0; i < n; i++) {
          const u = i / n;
          const turn = u * 11 + time * 7 * side + edge;
          put(
            -6.4 - 0.28 * (edge - 3) - 24 * u, side * edge + Math.cos(turn) * 0.3 * u, 0.2 + Math.sin(turn) * 0.3 * u,
            0.25 + 0.5 * u, 2, 0, 0, MIST, 0.4 * air.flaps * (1 - u), chance(i + edge), 0.7, 0.4,
          );
        }
      }
    }
  }
  if (air.cone > 0.01) {
    // A ring of cloud round the rear fuselage, ragged and shifting: the air gone past the speed of sound there.
    const n = counted(9, 9, extra);
    for (let i = 0; i < n; i++) {
      const round = (i / n) * Math.PI * 2 + time * 0.8;
      const along = -9.5 - 2.5 * chance(i * 1.9) + Math.sin(time * 5 + i) * 0.25;
      put(along, Math.cos(round) * 2.5, Math.sin(round) * 2.5, 0.9, 2.6, 0, 0, MIST, 0.4 * air.cone, chance(i), 1, 0.5);
    }
  }
  if (air.mist > 0.01) {
    const n = counted(5, 8, extra);
    for (const side of sides) {
      for (let i = 0; i < n; i++) {
        const u = cycle(time * 0.9 + i / n, 1);
        const y = 4 + 10 * chance(i * 2.7 + side);
        put(
          -5.2 - 0.28 * (y - 3) - 22 * u, side * y, -0.1 - 0.4 * u, 0.7 + 2.2 * u, 3, 0, 0,
          MIST, 0.24 * air.mist * (1 - u) * smooth(u / 0.1), chance(i + 5 * side), 1, 0.5,
        );
      }
    }
  }
  if (air.haze > 0.01) {
    const n = counted(4, 4, extra);
    for (const side of sides) {
      for (let i = 0; i < n; i++) {
        const u = cycle(time * 1.4 + i / n, 1);
        put(-1.2 - 18 * u, side * 5.6, 2.1 - 0.4 * u, 0.7 + 1.6 * u, 2.5, 0, 0, HAZE, 0.16 * air.haze * (1 - u), chance(i + side * 3), 1, 0.2);
      }
    }
  }
  if (air.spray > 0.01) {
    const n = counted(6, 10, extra);
    for (const side of sides) {
      for (let i = 0; i < n; i++) {
        const u = cycle(time * 1.6 + i / n, 1);
        put(
          -3 - 14 * u, side * 3.6 + side * 1.6 * u, 4.1 - 3.2 * Math.sin(u * Math.PI) * (0.6 + 0.4 * chance(i)),
          0.5 + 1.8 * u, 3, 0, 0, SPRAY, 0.5 * air.spray * (1 - u) ** 1.2, chance(i + side), 1, 0.4,
        );
      }
    }
  }
}

/** Fuel streaming off a torn wing, in a mist that the air takes away. */
function leakSprites(effects: AircraftEffects): void {
  if (!effects.leaks) return;
  const { time, air, up } = effects;
  for (const { at, size, born } of effects.leaks) {
    const age = time - born;
    if (age < 0 || !(size > 0)) continue;
    const n = 9;
    for (let j = 0; j < n; j++) {
      const turn = age * 1.4 + j / n;
      const u = turn - Math.floor(turn);
      if (u / 1.4 > age) continue;
      const seed = chance(born * 3.1 + j * 7.3 + Math.floor(turn));
      put(
        at[0] + air[0] * u * 0.5 - up[0] * u * u * 3 + (seed - 0.5) * size * 0.4,
        at[1] + air[1] * u * 0.5 - up[1] * u * u * 3 + (chance(seed * 9) - 0.5) * size * 0.4,
        at[2] + air[2] * u * 0.5 - up[2] * u * u * 3,
        size * (0.2 + 0.9 * u), air[0] * 0.04, air[1] * 0.04, air[2] * 0.04, FUEL, 0.5 * (1 - u), seed, 1, 0.3,
      );
    }
  }
}

/** What falls from the aircraft, burning or smoking: a head and the trail it leaves down the air. */
function debrisSprites(effects: AircraftEffects, extra: number): void {
  if (!effects.debris) return;
  const { time, air, up } = effects;
  for (const { at, size, born, burning } of effects.debris) {
    const age = time - born;
    if (age < 0 || !(size > 0)) continue;
    const n = counted(6, 6, extra);
    for (let k = 0; k < n; k++) {
      const lag = Math.min(k * 0.11, age);
      put(
        at[0] + air[0] * lag * 0.9 + up[0] * lag * 0.6, at[1] + air[1] * lag * 0.9 + up[1] * lag * 0.6, at[2] + air[2] * lag * 0.9 + up[2] * lag * 0.6,
        size * (0.25 + 0.14 * k), air[0] * 0.03, air[1] * 0.03, air[2] * 0.03,
        burning && k < 2 ? 1.4 - 0.4 * k : 0.2, 0.7 * (1 - k / (n + 1)) * (burning ? 1 : 0.6), chance(born + k * 5.1), 1, 0.3,
      );
    }
  }
}

/** What the aircraft threw up where it met the ground: by kind, for as long as it takes to settle. */
function impactSprites(effects: AircraftEffects, extra: number): void {
  if (!effects.impacts) return;
  for (const impact of effects.impacts) {
    const age = effects.time - impact.born;
    if (age < 0 || age > IMPACT_S || !(impact.size > 0)) continue;
    if (impact.kind === "dust") dust(effects, impact, age, extra);
    else if (impact.kind === "splash") splash(effects, impact, age, extra);
    else sparks(effects, impact, age, extra);
  }
}

/** Height above the ground, metres, of something thrown at `speed` along a direction that is `rise` up, `t` seconds on. */
const ballistic = (speed: number, rise: number, t: number) => Math.max(0, speed * rise * t - 0.5 * GRAVITY * t * t);

/** When something thrown up at `speed` along a slope of `rise` comes back down, seconds. */
const landed = (speed: number, rise: number) => (2 * speed * rise) / GRAVITY;

/** How far out from the hull's middle the engines hang, metres: where they drag on the ground. */
const ENGINE_OUT_M = 6.2;

/** Along the ground and across the way the thing went: `heading`, and `up` crossed with it. */
function acrossOf(up: Vec3, heading: Vec3): Vec3 {
  const x = up[1] * heading[2] - up[2] * heading[1];
  const y = up[2] * heading[0] - up[0] * heading[2];
  const z = up[0] * heading[1] - up[1] * heading[0];
  const length = Math.hypot(x, y, z);
  return length > 1e-4 ? [x / length, y / length, z / length] : aside(up);
}

/** How fast what came down still slides, 0 (stopped) to 1, from the air going past it. */
const slidingOf = (effects: AircraftEffects) => smooth(Math.hypot(effects.air[0], effects.air[1], effects.air[2]) / 12);

/**
 * What a slide leaves behind it from where it came down to where it is now:
 * `heat` (dust, or foam on water) hanging over the track, older and thinner
 * the further back, rising by `rise` metres a second; and, in high
 * fidelity, a dark scar dug along the ground.
 */
function track(effects: AircraftEffects, impact: AircraftImpact, age: number, extra: number, heat: number, rise: number): void {
  const { at, heading, born } = impact;
  const to = impact.to ?? at;
  const way: Vec3 = [to[0] - at[0], to[1] - at[1], to[2] - at[2]];
  const length = Math.hypot(way[0], way[1], way[2]);
  if (length < 2) return;
  const { up } = effects;
  const across = acrossOf(up, heading);
  const flat = heat === SPRAY;
  const n = Math.min(counted(flat ? 16 : 10, flat ? 24 : 16, extra), Math.ceil(length / (flat ? 1.5 : 2.5)));
  for (let j = 0; j < n; j++) {
    const f = (j + 0.5) / n;
    const seed = chance(born * 4.1 + j * 7.3);
    // Raised as the hull went by: the nearer the start, the longer ago.
    const since = age * (1 - f);
    const wide = (seed - 0.5) * 5;
    const high = 0.5 + since * rise;
    if (flat) {
      // On water a wake of foam: streaks lying along the way it went, spreading as they age.
      const long = 1.5 + since * 0.3;
      put(
        at[0] + way[0] * f + across[0] * wide * (1 + since * 0.2) + up[0] * 0.15,
        at[1] + way[1] * f + across[1] * wide * (1 + since * 0.2) + up[1] * 0.15,
        at[2] + way[2] * f + across[2] * wide * (1 + since * 0.2) + up[2] * 0.15,
        0.5 + 0.3 * seed, heading[0] * long, heading[1] * long, heading[2] * long, heat, 0.65 * smooth(since / 0.3) * Math.exp(-since / 10), seed, 0.3, 0,
      );
      continue;
    }
    put(
      at[0] + way[0] * f + across[0] * wide + up[0] * high,
      at[1] + way[1] * f + across[1] * wide + up[1] * high,
      at[2] + way[2] * f + across[2] * wide + up[2] * high,
      2 + 1.4 * seed + since * 1.1, 0, 0, 0, heat, 0.55 * smooth(since / 0.4) * Math.exp(-since / 7), seed, 1, 0.3,
    );
  }
  if (extra <= 0 || flat) return;
  const scars = Math.min(counted(0, 12, extra), Math.ceil(length / 5));
  for (let k = 0; k < scars; k++) {
    const f = (k + 0.5) / scars;
    const half = length / scars / 2;
    put(
      at[0] + way[0] * f, at[1] + way[1] * f, at[2] + way[2] * f,
      1.1, heading[0] * half, heading[1] * half, heading[2] * half, EARTH, 0.7 * smooth(age * f / 0.3), chance(born + k * 3.3), 0.4, 0.6,
    );
  }
}

/** What a hull still sliding throws up round itself: `heat` behind it and to both sides, as much as it is still moving. */
function kicked(effects: AircraftEffects, impact: AircraftImpact, age: number, extra: number, heat: number, size: number): void {
  const sliding = slidingOf(effects);
  if (sliding < 0.02) return;
  const { heading, born } = impact;
  const to = impact.to ?? impact.at;
  const { up } = effects;
  const across = acrossOf(up, heading);
  const n = counted(6, 8, extra);
  for (let j = 0; j < n; j++) {
    const seed = chance(born * 6.7 + j * 2.3);
    const life = cycle(age * 1.4 + seed, 1);
    const side = (j % 2 ? 1 : -1) * (2 + 6 * chance(seed * 13));
    const back = 3 + life * 14;
    const high = 0.6 + life * size * 0.5;
    put(
      to[0] - heading[0] * back + across[0] * side + up[0] * high,
      to[1] - heading[1] * back + across[1] * side + up[1] * high,
      to[2] - heading[2] * back + across[2] * side + up[2] * high,
      size * (0.5 + life), 0, 0, 0, heat, 0.55 * sliding * smooth(life / 0.15) * (1 - life), seed, 1, 0.3,
    );
  }
}

/** Where it met the ground and did not burn at once: a cloud of dust where it hit, clods thrown, and the track it slid. */
function dust(effects: AircraftEffects, impact: AircraftImpact, age: number, extra: number): void {
  const { at, size, heading, born } = impact;
  const { up } = effects;
  const own = born * 5.9 + at[0] * 1.3 + at[1] * 2.1;
  const left = 1 - age / IMPACT_S;
  const puffs = counted(10, 14, extra);
  for (let j = 0; j < puffs; j++) {
    const seed = chance(own + j * 9.7);
    const spread = direction(seed * 31 + j);
    const reach = (3 + 9 * seed) * Math.sqrt(size / 8) * ((1 - Math.exp(-age * 0.5)) / 0.5) * 0.5;
    // A cloud over the ground, thrown on a little the way the thing came and to each side, rising and thinning.
    const along = size * 0.4 * (1 - Math.exp(-age)) * seed;
    const high = (0.6 + 0.12 * size * seed) * Math.min(age * 2, 1) * (1 + age * 0.4);
    put(
      at[0] + heading[0] * along + spread[0] * reach + up[0] * high,
      at[1] + heading[1] * along + spread[1] * reach + up[1] * high,
      at[2] + heading[2] * along + spread[2] * reach + up[2] * high,
      size * (0.15 + 0.18 * seed) + age * 0.7, 0, 0, 0, DUST, 0.5 * smooth(age / 0.12) * left ** 1.4, seed, 1, 0.3,
    );
  }
  const clods = counted(4, 10, extra);
  for (let j = 0; j < clods; j++) {
    const seed = chance(own + 41.3 + j * 6.1);
    const thrown = direction(seed * 83 + j);
    const speed = (5 + 11 * seed) * Math.sqrt(size / 8);
    const rise = Math.abs(thrown[0] * up[0] + thrown[1] * up[1] + thrown[2] * up[2]) + 0.5;
    // In flight until it comes down, and where it came down after.
    const t = Math.min(age, landed(speed, rise));
    const lift = ballistic(speed, rise, t);
    put(
      at[0] + thrown[0] * speed * t * 0.7 + up[0] * lift, at[1] + thrown[1] * speed * t * 0.7 + up[1] * lift, at[2] + thrown[2] * speed * t * 0.7 + up[2] * lift,
      0.12 + 0.2 * seed, 0, 0, 0, EARTH, age < 2.5 ? 1 : left, seed, 0, 0.3,
    );
  }
  track(effects, impact, age, extra, DUST, 0.5);
  kicked(effects, impact, age, extra, DUST, 3.2);
}

/**
 * Where it met the water: a column that goes up and falls in on itself, a
 * ring of spray thrown out round it that rises and falls back, foam left on
 * the surface, and spray and a foam wake from a hull that skids on.
 */
function splash(effects: AircraftEffects, impact: AircraftImpact, age: number, extra: number): void {
  const { at, size, born, heading } = impact;
  const { up } = effects;
  const own = born * 3.7 + at[0] * 1.7 + at[1] * 2.9;
  const left = 1 - age / IMPACT_S;
  // The column that goes up and falls in on itself.
  const rise = size * 1.3 * (1 - Math.exp(-age * 2.4)) * Math.exp(-age * 0.45);
  const n = counted(6, 8, extra);
  for (let j = 0; j < n; j++) {
    const along = (j + 0.5) / n;
    const seed = chance(own + j * 4.3);
    put(
      at[0] + up[0] * rise * along + (seed - 0.5) * size * 0.2, at[1] + up[1] * rise * along + (chance(seed * 7) - 0.5) * size * 0.2, at[2] + up[2] * rise * along,
      size * (0.22 + 0.2 * along) * (1 + age * 0.15), 0, 0, 0, SPRAY, 0.8 * smooth(age / 0.1) * left ** 1.3 * (1 - 0.4 * along), seed, 1, 0.2,
    );
  }
  // The ring: a crown of spray thrown out and up, falling back as it spreads.
  const across = acrossOf(up, heading);
  const crown = counted(12, 12, extra);
  const thrownUp = 5 + 0.6 * size;
  const height = ballistic(thrownUp, 1, age);
  const out = size * (0.35 + 0.8 * (1 - Math.exp(-age * 1.2)));
  for (let j = 0; j < crown; j++) {
    const seed = chance(own + 17.9 + j * 5.1);
    const round = ((j + seed * 0.6) / crown) * Math.PI * 2;
    const c = Math.cos(round) * out;
    const s = Math.sin(round) * out;
    const high = height * (0.7 + 0.6 * seed);
    put(
      at[0] + heading[0] * c + across[0] * s + up[0] * high,
      at[1] + heading[1] * c + across[1] * s + up[1] * high,
      at[2] + heading[2] * c + across[2] * s + up[2] * high,
      size * 0.11 * (1 + age * 0.5), 0, 0, 0, SPRAY, 0.75 * smooth(age / 0.1) * (high > 0.3 ? 1 : 0.4) * left, seed, 1, 0.3,
    );
  }
  const drops = counted(8, 16, extra);
  for (let j = 0; j < drops; j++) {
    const seed = chance(own + 29.1 + j * 2.9);
    const thrown = direction(seed * 53 + j);
    const speed = (4 + 12 * seed) * Math.sqrt(size / 8);
    const rise = Math.abs(thrown[0] * up[0] + thrown[1] * up[1] + thrown[2] * up[2]) + 0.6;
    const t = Math.min(age, landed(speed, rise));
    const lift = ballistic(speed, rise, t);
    put(
      at[0] + thrown[0] * speed * t * 0.6 + up[0] * lift, at[1] + thrown[1] * speed * t * 0.6 + up[1] * lift, at[2] + thrown[2] * speed * t * 0.6 + up[2] * lift,
      0.1 + 0.12 * seed, 0, 0, 0, SPRAY, age < landed(speed, rise) ? 0.9 : 0, seed, 0, 0.3,
    );
  }
  // The foam it leaves: streaks lying flat on the surface round where it went in, there once the water has fallen back, and slow to go.
  const foam = counted(16, 16, extra);
  for (let j = 0; j < foam; j++) {
    const seed = chance(own + 53.3 + j * 3.7);
    const round = ((j + seed) / foam) * Math.PI * 2;
    const c = Math.cos(round);
    const s = Math.sin(round);
    const reach = size * (0.3 + 0.7 * chance(seed * 29)) * (0.6 + 0.4 * (1 - Math.exp(-age * 0.5)));
    // Drawn out round the ring, not standing up off it.
    const long = size * 0.14 + age * 0.2;
    put(
      at[0] + (heading[0] * c + across[0] * s) * reach + up[0] * 0.15,
      at[1] + (heading[1] * c + across[1] * s) * reach + up[1] * 0.15,
      at[2] + (heading[2] * c + across[2] * s) * reach + up[2] * 0.15,
      0.5 + 0.4 * seed, (across[0] * c - heading[0] * s) * long, (across[1] * c - heading[1] * s) * long, (across[2] * c - heading[2] * s) * long,
      SPRAY, 0.7 * smooth((age - 0.8) / 1.2) * left ** 0.6, seed, 0.3, 0,
    );
  }
  track(effects, impact, age, extra, SPRAY, 0);
  kicked(effects, impact, age, extra, SPRAY, 2.6);
}

/** How long a belly slides, throwing sparks, seconds, at most. */
const SLIDE_S = 4;

/** A belly on the ground: sparks thrown back off it and the engines while it slides, streaking and dying; and the dust it raises. */
function sparks(effects: AircraftEffects, impact: AircraftImpact, age: number, extra: number): void {
  const { heading, born } = impact;
  const to = impact.to ?? impact.at;
  const { up, air } = effects;
  const speed = Math.hypot(air[0], air[1], air[2]);
  const sliding = slidingOf(effects) * (1 - smooth((age - SLIDE_S + 1) / 1));
  if (sliding > 0.01) {
    const across = acrossOf(up, heading);
    const own = born * 2.9;
    const n = counted(18, 26, extra);
    for (let j = 0; j < n; j++) {
      const seed = chance(own + j * 3.1);
      // Each spark lives a third of a second, and another takes its place.
      const life = cycle(age * 3 + seed, 1);
      // From under the belly, or from under an engine.
      const from = j % 3;
      const out = from === 0 ? 0 : (from === 1 ? -1 : 1) * ENGINE_OUT_M;
      const forward = from === 0 ? 4 - 12 * chance(seed * 7) : 4;
      const back = life * (5 + 0.4 * speed);
      const wide = out + (chance(seed * 17) - 0.5) * (0.8 + life * 6);
      const lift = Math.sin(life * Math.PI) * (0.3 + 1.4 * seed);
      const streak = 0.5 + 0.05 * speed;
      put(
        to[0] + heading[0] * (forward - back) + across[0] * wide + up[0] * lift,
        to[1] + heading[1] * (forward - back) + across[1] * wide + up[1] * lift,
        to[2] + heading[2] * (forward - back) + across[2] * wide + up[2] * lift,
        0.16 + 0.1 * seed, -heading[0] * streak, -heading[1] * streak, -heading[2] * streak,
        2.2 - 1.2 * life, (1 - life) ** 0.7 * sliding, seed, 0, 0.3,
      );
    }
  }
  // And the dust the belly raises, where it came down and along the way.
  dust(effects, { ...impact, size: impact.size * 0.5 }, age, extra);
}

/** A column of smoke over a wreck that stands for as long as it burns: puffs that rise, widen and lean off. */
function columnSprites(effects: AircraftEffects, extra: number): void {
  if (!effects.columns) return;
  const { time, air, up } = effects;
  const wind = Math.hypot(air[0], air[1], air[2]);
  const lean: Vec3 = wind > 1 ? [air[0] / wind, air[1] / wind, air[2] / wind] : aside(up);
  const bend = Math.min(wind, 6) * 0.3 + 1;
  const period = 16;
  for (const { at, size, born } of effects.columns) {
    const age = time - born;
    if (age < 0 || !(size > 0)) continue;
    const n = counted(14, 14, extra);
    for (let j = 0; j < n; j++) {
      const turn = age / period + j / n;
      const phase = turn - Math.floor(turn);
      if (phase * period > age) continue;
      const seed = chance(born * 1.7 + j * 5.3 + Math.floor(turn) * 2.9);
      const height = phase * size * 10;
      const leaned = phase * phase * size * 3 * bend;
      put(
        at[0] + up[0] * height + lean[0] * leaned + (seed - 0.5) * size * 0.4,
        at[1] + up[1] * height + lean[1] * leaned + (chance(seed * 13) - 0.5) * size * 0.4,
        at[2] + up[2] * height + lean[2] * leaned,
        size * (0.45 + 1.6 * phase), 0, 0, 0, 0, 0.7 * smooth(phase / 0.08) * (1 - phase) ** 1.2 * smooth(age / 2), seed, 1, 0.2,
      );
    }
  }
}

const VERTEX = `#version 300 es
layout(location = 0) in vec4 aPlace;
layout(location = 1) in vec4 aStretch;
layout(location = 2) in vec4 aLook;
uniform mat4 uModelView;
uniform mat4 uProjection;
// Nearer the eye than the first, a sprite is not drawn; from the second on, in full. Both further off for a larger one.
uniform vec2 uNear;
out vec2 vAt;
out vec2 vAcross;
out float vLong;
out float vHeat;
out float vOpacity;
out float vSeed;
out float vGrain;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec4 centre = uModelView * vec4(aPlace.xyz, 1.0);
  float radius = aPlace.w;
  // Drawn out along its stretch as the eye sees that; round, seen end on.
  vec2 along = (uModelView * vec4(aStretch.xyz, 0.0)).xy;
  float reach = length(along);
  vec2 axis = reach > 1e-4 ? along / reach : vec2(1.0, 0.0);
  vec2 offset = axis * corner.x * (radius + reach) + vec2(-axis.y, axis.x) * corner.y * radius;
  float away = length(centre.xyz);
  vec3 at = centre.xyz + vec3(offset, 0.0) - (centre.xyz / max(away, 1e-4)) * min(aLook.w * radius, away * 0.5);
  gl_Position = uProjection * vec4(at, 1.0);
  vAt = corner;
  vAcross = axis * corner.x + vec2(-axis.y, axis.x) * corner.y;
  vLong = (radius + reach) / radius;
  vHeat = aStretch.w;
  // Thinner the further the eye is inside it: smoke one stands in is a haze, not a wall.
  vOpacity = aLook.x * smoothstep(uNear.x + 0.4 * radius, uNear.y + 1.2 * radius, away);
  vSeed = aLook.y;
  vGrain = aLook.z;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
in vec2 vAcross;
in float vLong;
in float vHeat;
in float vOpacity;
in float vSeed;
in float vGrain;
// Towards the sun, as the eye sees it: smoke is lit on that side.
uniform vec2 uSun;
out vec4 colour;
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float body = 1.0 - length(vAt);
  if (body <= 0.0 || vOpacity <= 0.0) discard;
  if (vHeat >= 2.5) {
    // A light: a bright core and a glow, added to what is behind it. 3 red, 4 green, 5 white, 6 a beam of landing light.
    if (vHeat > 5.5) {
      float beam = smoothstep(0.0, 0.8, body) * (1.0 - abs(vAt.x) * 0.6);
      float a = beam * vOpacity;
      colour = vec4(vec3(1.0, 0.9, 0.7) * a, a * 0.12);
      return;
    }
    vec3 tint = vHeat < 3.5 ? vec3(1.0, 0.08, 0.04) : (vHeat < 4.5 ? vec3(0.1, 1.0, 0.25) : vec3(0.95, 0.97, 1.0));
    float core = smoothstep(0.55, 1.0, body);
    float a = (pow(body, 2.4) * 0.7 + core) * vOpacity;
    colour = vec4(mix(tint, vec3(1.0), core * 0.6) * a, a * 0.1);
    return;
  }
  if (vGrain < -0.5) {
    // A shock wave: a thin bright ring that is thinner as it thins.
    float r = length(vAt);
    float ring = smoothstep(0.62, 0.9, r) * (1.0 - smoothstep(0.9, 1.0, r));
    float a = ring * vOpacity;
    colour = vec4(vec3(1.0, 0.85, 0.6) * a, a * 0.3);
    return;
  }
  // Fading billows are eaten into more: the same lobe thins to tatters rather than to a plain smaller disc.
  float eaten = vGrain * (1.0 + (1.0 - vOpacity) * 1.2);
  // The grain as round on a sprite drawn out as on a round one.
  vec2 q = vec2(vAt.x * vLong, vAt.y);
  float grain = noise(q * 2.3 + vSeed * 37.0) * 0.65 + noise(q * 5.1 - vSeed * 11.0) * 0.35;
#ifdef HIGH
  grain = grain * 0.8 + noise(q * 11.0 + vSeed * 5.0) * 0.2;
#endif
  if (vHeat <= -0.5) {
    // Matter that is not smoke or fire: mist, dust, spray, earth, fuel, warm air. Tinted, lit from the sun side, and lighter for it.
    float code = -vHeat;
    float thick = smoothstep(0.0, 0.6, body + eaten * (grain - 0.55) * 0.9) * smoothstep(0.0, 0.12, body);
    vec3 tint = code < 1.5 ? vec3(0.93, 0.95, 0.98)
      : (code < 2.5 ? vec3(0.62, 0.55, 0.45)
      : (code < 3.5 ? vec3(0.86, 0.9, 0.94)
      : (code < 4.5 ? vec3(0.22, 0.17, 0.12)
      : (code < 5.5 ? vec3(0.9, 0.88, 0.8) : vec3(1.0, 0.9, 0.8)))));
    float lit = 0.75 + 0.3 * dot(vAcross, uSun);
#ifdef HIGH
    lit += 0.15 * dot(vAcross, uSun) * grain;
#endif
    float a = thick * vOpacity;
    colour = vec4(tint * lit * a, a * (code > 5.5 ? 0.3 : 1.0));
    return;
  }
  // Billows eat into the edge; a plain glow just falls away.
  float density = smoothstep(0.0, 0.6, body + eaten * (grain - 0.62) * 0.9) * smoothstep(0.0, 0.12, body);
  float alpha = density * vOpacity;
  // Hotter in the thick of it, and patchy: the cooler patches are the first to turn to soot.
  float heat = vHeat * mix(1.0, 0.45 + 0.75 * grain + 0.35 * body, vGrain);
  vec3 fire = mix(vec3(0.9, 0.22, 0.03), vec3(1.0, 0.62, 0.14), smoothstep(0.5, 1.2, heat));
  fire = mix(fire, vec3(1.0, 0.95, 0.8), smoothstep(1.2, 2.0, heat));
  float glow = smoothstep(0.3, 0.9, heat);
  vec3 smoke = mix(vec3(0.03, 0.027, 0.025), vec3(0.17, 0.16, 0.155), grain * body) * (0.8 + 0.45 * dot(vAcross, uSun));
  // Flame is light added to what is behind it; smoke covers it.
  colour = vec4(mix(smoke, fire * (0.7 + 0.6 * body), glow) * alpha, alpha * (1.0 - 0.75 * glow));
}`;

/** What draws the effects into one WebGL picture. */
export interface EffectsPass {
  /**
   * Draw `effects` as `modelView` and `projection` see them (4x4s, columns
   * first), over what is in the picture and behind whatever is nearer in
   * its depth. `light` is towards the sun, in the effects' frame; `near`
   * the distances from the eye, metres, between which a small sprite
   * fades in.
   * Leaves the blend on, the depth read and not written.
   */
  draw(effects: AircraftEffects, modelView: ArrayLike<number>, projection: ArrayLike<number>, light: Vec3, near: [number, number], high?: boolean): void;
  /**
   * Draw `count` sprites made already (`effectSprites`'s, `SPRITE_FLOATS`
   * each, in `sprites`), as `draw` does; tested against the depth there, or
   * over everything where `depth` is false.
   */
  drawSprites(
    sprites: Float32Array, count: number, modelView: ArrayLike<number>, projection: ArrayLike<number>, light: Vec3, near: [number, number],
    depth?: boolean, high?: boolean,
  ): void;
  dispose(): void;
}

/** The fragment shader with the finer grain and the stronger lighting of high fidelity. */
const FRAGMENT_HIGH = FRAGMENT.replace("#version 300 es", "#version 300 es\n#define HIGH");

export function makeEffectsPass(
  gl: WebGL2RenderingContext, compile: (vertex: string, fragment: string) => WebGLProgram, capacity = MAX_SPRITES,
): EffectsPass {
  const names = ["uModelView", "uProjection", "uNear", "uSun"];
  const locate = (program: WebGLProgram) => Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)]));
  const standard = compile(VERTEX, FRAGMENT);
  const standardUniforms = locate(standard);
  // Only a reader who asked for high fidelity pays for its variant.
  let fine: WebGLProgram | null = null;
  let fineUniforms = standardUniforms;
  const vao = gl.createVertexArray()!;
  const buffer = gl.createBuffer()!;
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, capacity * SPRITE_FLOATS * 4, gl.DYNAMIC_DRAW);
  for (let i = 0; i < 3; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, SPRITE_FLOATS * 4, i * 16);
    gl.vertexAttribDivisor(i, 1);
  }
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  const sprites = new Float32Array(capacity * SPRITE_FLOATS);
  const sorted = new Float32Array(capacity * SPRITE_FLOATS);
  const depth = new Float32Array(capacity);
  const order = new Uint16Array(capacity);
  /** The first so many of `order`, each made once; and the farther of two first. */
  const firsts: Uint16Array[] = [];
  const farther = (a: number, b: number) => depth[a] - depth[b];
  const modelViewIn = new Float32Array(16);
  const projectionIn = new Float32Array(16);

  function drawSprites(
    sprites: Float32Array, made: number, modelView: ArrayLike<number>, projection: ArrayLike<number>, light: Vec3, near: [number, number], tested = true, high = false,
  ): void {
    const count = Math.min(made, capacity);
    if (!count) return;
    // The farthest first: smoke covers what is behind it, and has to be laid over it. Nothing made anew: drawn every frame.
    for (let i = 0; i < count; i++) {
      const at = i * SPRITE_FLOATS;
      depth[i] = modelView[2] * sprites[at] + modelView[6] * sprites[at + 1] + modelView[10] * sprites[at + 2] + modelView[14];
      order[i] = i;
    }
    (firsts[count] ??= order.subarray(0, count)).sort(farther);
    for (let i = 0; i < count; i++) {
      const from = order[i] * SPRITE_FLOATS;
      const to = i * SPRITE_FLOATS;
      for (let k = 0; k < SPRITE_FLOATS; k++) sorted[to + k] = sprites[from + k];
    }
    const sunX = modelView[0] * light[0] + modelView[4] * light[1] + modelView[8] * light[2];
    const sunY = modelView[1] * light[0] + modelView[5] * light[1] + modelView[9] * light[2];

    if (high && !fine) {
      fine = compile(VERTEX, FRAGMENT_HIGH);
      fineUniforms = locate(fine);
    }
    const program = high && fine ? fine : standard;
    const uniforms = high && fine ? fineUniforms : standardUniforms;
    gl.useProgram(program);
    modelViewIn.set(modelView);
    projectionIn.set(projection);
    gl.uniformMatrix4fv(uniforms.uModelView, false, modelViewIn);
    gl.uniformMatrix4fv(uniforms.uProjection, false, projectionIn);
    gl.uniform2f(uniforms.uNear, near[0], near[1]);
    gl.uniform2f(uniforms.uSun, sunX, sunY);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, sorted, 0, count * SPRITE_FLOATS);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (tested) gl.enable(gl.DEPTH_TEST);
    else gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  return {
    draw(effects, modelView, projection, light, near, high = false) {
      drawSprites(sprites, effectSprites(effects, sprites), modelView, projection, light, near, true, high);
    },

    drawSprites,

    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(standard);
      if (fine) gl.deleteProgram(fine);
    },
  };
}
