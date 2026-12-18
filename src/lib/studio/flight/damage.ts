/**
 * What breaks the aircraft, and what becomes of it once it has.
 *
 * An airframe is built to carry so much: a load factor it may be flown to
 * (the limit load) and half as much again before it fails (the ultimate);
 * a speed past which its wings and tail begin to shake themselves apart;
 * flaps and wheels that may hang in the air only so fast; and wing tips
 * and engines that are not for touching the ground. Each frame the flight
 * is held against these (`advance`), and what gives way comes off: a wing,
 * with its engine, or the tail. The physics is told what is missing
 * (`Damage.lost`, physics.ts) and flies what is left, which is a fall.
 *
 * Too fast, it comes apart by degrees: first what hangs on hinges, the
 * ailerons, the elevators, the rudder and whatever stands out in the air,
 * one at a time with a bang and a jolt, and the aircraft flies on without
 * them, worse in the axis each one moved (`Lost.surfaces`); only a good
 * deal faster still, or held there with little left on it, do the wings
 * and the tail go.
 *
 * A piece that has come off has a motion of its own: the air slows it far
 * faster than the aircraft it left, it tumbles, and it falls. Where the
 * flight ends on the ground and not on its wheels, how hard it came down
 * decides what happens there: a slide, with a wing torn off on the way and
 * fuel alight, or, coming down hard, a fireball and the pieces thrown from
 * it. `shown` is all of it as the aircraft's renderer draws it: the pieces,
 * each where it is now, and the fires and blasts.
 *
 * The numbers are the airliner's; another aircraft has its own
 * (`Structure`), and one with nothing in it to burn neither burns nor
 * blows up: it only comes to pieces.
 *
 * Pure and deterministic: what chance there is (which wing goes, how a
 * piece tumbles) comes from a seed carried in the damage itself, so the
 * same flight breaks the same way every time.
 *
 * Places are metres in the hull's frame, forward, right and down, measured
 * on the model as cockpit.ts's are; a piece in the air is kept north, east
 * and down of the hull.
 */
import type { AircraftEffects, AircraftPiece } from "../../../layers/aircraftRenderer";
import type { LostSurface } from "../store";
import { restingBend } from "./airframe";
import { BREAKS } from "./model";
import { dynamicPressure, FLAP_LIMIT_MS, G, GEAR_LIMIT_MS, turned, VMO_MS, WEIGHT_N, WING_M2 } from "./physics";
import type { AircraftState, Lost } from "./physics";
import { apply, attitudeOf, multiply, rotation, transpose } from "./view";
import type { Mat3, Vec3 } from "./view";

/**
 * The load factors the structure bears, g: clean and with the flaps out,
 * what it may be flown to and where it fails. Past the limit its margin is
 * used up, the faster the further past (by the square of how far towards
 * the ultimate), and held at the ultimate it is gone in `OVERSTRESS_S`.
 * What is used up does not come back.
 */
export const LOAD_LIMIT = { clean: [-1, 2.5], flaps: [0, 2] } as const;
export const LOAD_ULTIMATE = { clean: [-1.5, 3.75], flaps: [-0.75, 3] } as const;
export const OVERSTRESS_S = 0.3;
/** This far past the ultimate, both wings go at once. */
const BOTH_WINGS_FROM = 1.6;

/**
 * Flutter. Well past the fastest it may be flown (25 kt, or Mach 0.89)
 * what hangs on hinges begins to shake: there, a surface comes off after
 * `FLUTTER_S`; by 60 kt past, or Mach 0.96, after two seconds, and never
 * sooner than that, however far past. Then another, and another, each over
 * `SURFACE_AGAIN_S` at the onset and quicker the faster it goes, but never
 * all at once: up to `SURFACE_AGAIN` of the build-up is left over from the
 * last, as chance draws it, and the order is chance's too. The aircraft
 * flies on without them, and the reader has time between each to get the
 * speed off: ten seconds or so at the onset, and still five far past it.
 * Slowed down again in time, the shaking dies away. It is a game's
 * forgiveness more than an airframe's: real flutter does not wait.
 */
export const FLUTTER_MS = VMO_MS + 12.9;
export const FLUTTER_MACH = 0.89;
export const FLUTTER_CERTAIN_MS = VMO_MS + 30.9;
export const FLUTTER_CERTAIN_MACH = 0.96;
export const FLUTTER_S = 5;
const FLUTTER_FASTER = 1.5;
const FLUTTER_DIES_S = 2;
const SURFACE_AGAIN = 0.25;
const SURFACE_AGAIN_S = 14;
const SURFACE_AGAIN_FASTER = 1;
/**
 * The wing's and the tail's own boxes are far stiffer than what hangs on
 * them. An airliner is shown free of flutter up to 15% past its design
 * diving speed, itself some 30 kt past the fastest it may be flown: about
 * 90 kt past that, which is where they go quickly (`BREAKUP_MS`), as they do
 * at Mach 0.98, where the shock waves on the wing shake it as hard: still
 * over `AIRFRAME_AT_ONCE_S`, a last moment to pull the power. Between
 * flutter being certain and that, they last as long as there is still
 * something on them to take the shaking: over `AIRFRAME_S` times what is
 * left of the way, quicker with the surfaces gone (`bare`, the share of the
 * ailerons, elevators and rudder that are), so a large overspeed held
 * with most of them gone takes the airframe in seconds, and slowed down
 * again, the shaking dies away.
 */
export const BREAKUP_MS = VMO_MS + 46.3;
export const BREAKUP_MACH = 0.98;
const AIRFRAME_S = 10;
const AIRFRAME_AT_ONCE_S = 2.5;
/** How often it is the tail that flutter takes, and not a wing. */
const FLUTTER_TAIL = 0.45;

/** Where a surface that can flutter off is on an aircraft: `trailing` are the parts that only held it, gone with it. */
export interface SurfacePlace {
  part: string;
  centre: Vec3;
  side: -1 | 0 | 1;
  out?: "spoilers" | "flaps";
  trailing?: readonly string[];
}

/**
 * Each surface that can flutter off (`LostSurface`): its part on the model
 * (model.ts, by the name the model's file gives it), which the renderer
 * stops drawing on the airframe; about where its middle is, which it
 * tumbles round; which side it is on (-1 left), and whether it is only in
 * the air's way when it is out: the spoilers standing up, the flaps and the
 * slats let down.
 */
export const SURFACES: Readonly<Record<LostSurface, SurfacePlace>> = {
  leftAileron: { part: "aileron.left", centre: [-3.8, -14.8, -0.35], side: -1 },
  rightAileron: { part: "aileron.right", centre: [-3.8, 14.8, -0.35], side: 1 },
  leftElevator: { part: "elevator.left", centre: [-18.3, -3.6, -1.3], side: -1 },
  rightElevator: { part: "elevator.right", centre: [-18.3, 3.6, -1.3], side: 1 },
  rudder: { part: "rudder", centre: [-18, 0, -5], side: 0 },
  leftSpoiler: { part: "spoiler.leftOuter", centre: [-1.9, -9.9, 0.05], side: -1, out: "spoilers" },
  rightSpoiler: { part: "spoiler.rightOuter", centre: [-1.9, 9.9, 0.05], side: 1, out: "spoilers" },
  leftFlap: { part: "flap.leftOuter", centre: [-2.1, -9.8, 0.2], side: -1, out: "flaps" },
  rightFlap: { part: "flap.rightOuter", centre: [-2.1, 9.8, 0.2], side: 1, out: "flaps" },
  leftSlat: { part: "slat.leftOuter", centre: [-0.4, -11.2, 0], side: -1, out: "flaps" },
  rightSlat: { part: "slat.rightOuter", centre: [-0.4, 11.2, 0], side: 1, out: "flaps" },
};
/** The surfaces the controls move: with these gone the airframe has nothing left to take its shaking. */
const PRIMARY: readonly LostSurface[] = ["leftAileron", "rightAileron", "leftElevator", "rightElevator", "rudder"];
/**
 * A surface leaving: a bang this large, metres across, where it was, and a
 * puff of smoke from its torn hinges that thins away over this long,
 * seconds; and it is flung off up and out, m/s, tumbling at up to this,
 * radians a second. Light and broad, the air stops it almost at once: it
 * falls at no more than this, m/s, and is let go of after this long.
 */
const SURFACE_BLAST_M = 4;
const SURFACE_SMOKE = { size: 1.4, strength: 0.7, fades: 2.5 };
const SURFACE_KICK_MS = 8;
const SURFACE_SPIN = 12;
const SURFACE_TERMINAL = 25;
const SURFACE_S = 6;
/**
 * And the jolt of it, a gust of so many degrees a second, dying away over
 * this long: towards the side it left, and, off the tail, in pitch. What is
 * left buffets: by this much for each surface gone, at the fastest it may be
 * flown, on top of the flutter's own shaking.
 */
const JOLT = { roll: 28, pitch: 9, vertical: 2.5, s: 0.3 };
const BUFFET_PER_SURFACE = 0.07;

/** The sideways load the fin bears, g, with the hull slipping through the air; and how long it bears more, seconds. */
export const FIN_LIMIT_G = 0.9;
const FIN_S = 0.4;
const CY_SLIP = 0.9;

/** The flaps and the gear jam where they are after this long, seconds, this many times faster than they may be out at. */
export const JAM_FROM = { flaps: 1.25, gear: 1.2 } as const;
const JAM_S = 3;

/**
 * Where the airframe would touch the ground first, on the right side (the
 * left is its mirror): the wing's tip and the bottom of the engine; and
 * the top of the fin, for an aircraft on its back. The engines hang lower
 * than the wheels reach only when it is banked past `POD_STRIKE`.
 */
const WING_TIP: Vec3 = [-4, 17, -0.5];
const ENGINE: Vec3 = [4.1, 6.2, 3.35];
const FIN_TOP: Vec3 = [-18.5, 0, -8];
const POD_STRIKE = 16;

/** See `PIECES`. */
export interface PiecePlace {
  centre: Vec3;
  root: Vec3;
  terminal: number;
  kick: Vec3;
}

/**
 * Each piece: about where its weight is, which it tumbles round (a wing's
 * is well inboard, where its engine and its fuel are); where it broke off
 * (model.ts draws the break there), which burns; how fast it falls once
 * the air has stopped it, m/s; and which way it is thrown as it leaves, m/s
 * in the hull's frame.
 */
const PIECES: Record<AircraftPiece, PiecePlace> = {
  leftWing: { centre: [0.3, -6.5, 0.9], root: [-0.5, -BREAKS.wingRoot, 0.9], terminal: 48, kick: [-3, -5, -4] },
  rightWing: { centre: [0.3, 6.5, 0.9], root: [-0.5, BREAKS.wingRoot, 0.9], terminal: 48, kick: [-3, 5, -4] },
  tail: { centre: [-17, 0, -1.4], root: [BREAKS.tail, 0, -0.4], terminal: 40, kick: [-5, 0, -5] },
};
const ALL: AircraftPiece[] = ["leftWing", "rightWing", "tail"];

/**
 * A wing that fails in the air folds about its root before it lets go: up,
 * or down under a load the other way. It starts from the angle the load's
 * bend held its tip at, folds `FOLD_RAD` radians further over `FOLD_S`
 * seconds, faster and faster, and leaves turning as fast as it was by then.
 * Until it lets go it goes where the hull does.
 */
const FOLD_S = 0.4;
const FOLD_RAD = 0.5;

/** How long fuel streams from a wing's stump before it takes light or is gone, seconds. */
const LEAK_S = 2.5;

/** How long a piece is followed, seconds, and how far, metres. */
const DEBRIS_S = 30;
const DEBRIS_M = 4000;
/** How high a piece's middle lies over the ground it has come to rest on, metres. */
const LYING_M = 0.6;
/** How long a blast is kept, seconds: as long as it is drawn for. */
const BLAST_S = 8;
/**
 * How large things burn, metres across: an airliner's fuel going up where
 * it hits, from the least violent of those to the most, and what is left in
 * a wreck that slid going up later; and the fires, of a hull that has blown
 * up (its middle, and aft), of a wing's stump and the wing it left, and of
 * an engine dragged along the ground.
 */
const BLAST_M = [18, 35];
const AFTER_BLAST_M = 16;
const FIRE_M = { wreck: 8, aft: 5, stump: 5, wing: 3.5, engine: 3, slid: 7 };

/**
 * How hard a flight came down, 0 to 1: its sink rate against this many
 * m/s, and what speed it had over this, against that. From `BLAST_FROM` it
 * blows up where it hits; under it, it slides.
 */
const VIOLENT_SINK_MS = 40;
const VIOLENT_SPEED_MS = [80, 400] as const;
export const BLAST_FROM = 0.35;
/** Of the speed a hull had as it blew up, its pieces keep this share for their own, and no more than this, m/s. */
const THROWN_ON = 0.12;
const THROWN_ON_MS = 15;
/** A slide this violent tears a wing off on the way; this violent, the tail too, and the fuel goes up once it has stopped. */
const SLIDE_SHEDS = 0.1;
const SLIDE_BURNS = 0.2;

/** An aircraft as what breaks it sees it: `AIRLINER_STRUCTURE` where none is said, each number written at its own constant above. */
export interface Structure {
  weightN: number;
  wingM2: number;
  cySlip: number;
  loadLimit: Readonly<Record<"clean" | "flaps", readonly [number, number]>>;
  loadUltimate: Readonly<Record<"clean" | "flaps", readonly [number, number]>>;
  /** The fastest it may fly; where flutter begins, where it is certain, and where the airframe itself goes: m/s indicated and Mach. */
  vmoMs: number;
  flutter: readonly [number, number];
  certain: readonly [number, number];
  breakup: readonly [number, number];
  finLimitG: number;
  flapLimitMs: readonly number[];
  gearLimitMs: number;
  surfaces: Readonly<Partial<Record<LostSurface, SurfacePlace>>>;
  /** Where it would touch the ground first: a wing's tip, an engine under it (none where none hangs there), the top of the fin. */
  wingTip: Vec3;
  engine: Vec3 | null;
  finTop: Vec3;
  pieces: Readonly<Record<AircraftPiece, PiecePlace>>;
  lyingM: number;
  /** Whether it carries what burns. */
  burns: boolean;
  /**
   * Whether its wings give under load and ring, as a metal airliner's do
   * (airframe.ts): drawn flexing, with the air made visible round them
   * (vapour.ts), and a wing that fails starts its fold from that bend.
   */
  gives: boolean;
  /** What makes a crash a violent one: `VIOLENT_SINK_MS`, `VIOLENT_SPEED_MS`, and the speed into a slope that is all of it. */
  violent: { sink: number; speed: readonly [number, number]; slope: number };
}

/** Into a slope this fast, m/s, is as hard as it gets. */
const SLOPE_SPEED_MS = 160;

export const AIRLINER_STRUCTURE: Structure = {
  weightN: WEIGHT_N, wingM2: WING_M2, cySlip: CY_SLIP, loadLimit: LOAD_LIMIT, loadUltimate: LOAD_ULTIMATE, vmoMs: VMO_MS,
  flutter: [FLUTTER_MS, FLUTTER_MACH], certain: [FLUTTER_CERTAIN_MS, FLUTTER_CERTAIN_MACH], breakup: [BREAKUP_MS, BREAKUP_MACH],
  finLimitG: FIN_LIMIT_G, flapLimitMs: FLAP_LIMIT_MS, gearLimitMs: GEAR_LIMIT_MS, surfaces: SURFACES,
  wingTip: WING_TIP, engine: ENGINE, finTop: FIN_TOP, pieces: PIECES, lyingM: LYING_M, burns: true, gives: true,
  violent: { sink: VIOLENT_SINK_MS, speed: VIOLENT_SPEED_MS, slope: SLOPE_SPEED_MS },
};

const RADIANS = Math.PI / 180;
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** Why the aircraft first lost a part: more load than it bears, more speed, or the ground. */
export type Cause = "load" | "flutter" | "ground";

/** A piece that has come off, on its own way down. */
export interface Debris {
  piece: AircraftPiece;
  /** Its middle from the hull's, metres north, east and down; and how fast it moves through the air, m/s. */
  at: Vec3;
  velocity: Vec3;
  /** Its own attitude (from the model's frame to the world's), and how it tumbles: radians a second, about that direction. */
  turn: Mat3;
  spin: Vec3;
  /** When it came off, on the damage's clock; and whether it has come to rest on the ground. */
  born: number;
  resting: boolean;
  /** A wing still folding about its root, before it lets go. */
  fold?: Fold;
}

/**
 * A wing folding: which side it is (-1 the left), which way (1 up), from
 * what angle, radians; and the push it leaves with, m/s in the hull's frame.
 */
export interface Fold {
  side: -1 | 1;
  way: -1 | 1;
  from: number;
  push: Vec3;
}

/** A surface that has fluttered off, on its own way: as a piece is, for the few seconds it is in sight. */
export interface Shed {
  surface: LostSurface;
  at: Vec3;
  velocity: Vec3;
  turn: Mat3;
  spin: Vec3;
  born: number;
}

/** A fire: on the hull or on a piece that has come off, at a place in the model's frame; one that thins away over `fades` seconds. */
export interface Fire {
  on: AircraftPiece | "hull";
  at: Vec3;
  size: number;
  strength: number;
  born: number;
  fades?: number;
}

/**
 * A blast, where it went off: from the hull, metres north, east and down;
 * or, `aloft`, in the hull's own frame where it went off in the air, which
 * carries it off behind (aircraftEffects.ts) as it does any smoke.
 */
export interface Blast {
  at: Vec3;
  size: number;
  born: number;
  aloft?: boolean;
}

/** Something a wreck still has coming: a piece that tears off as it slides, or fuel that goes up. */
interface Coming {
  at: number;
  piece?: AircraftPiece;
  blast?: number;
}

export interface Damage {
  /** Seconds since the aircraft was whole: it only runs forward. */
  clock: number;
  seed: number;
  /**
   * How much of each margin is used up, 0 to 1: the wings' under load, the
   * next surface's in flutter, the wings' and the tail's own boxes' far past
   * it, the fin's sideways.
   */
  stress: number;
  flutter: number;
  airframe: number;
  fin: number;
  /** The flaps and the gear, on their way to jamming, 0 to 1; and jammed. */
  flapStrain: number;
  gearStrain: number;
  flapsStuck: boolean;
  gearStuck: boolean;
  /** What has come off; and why the first of it did, where that was the end of the flight and not what followed from it. */
  lost: Lost;
  cause: Cause | null;
  debris: Debris[];
  shed: Shed[];
  fires: Fire[];
  blasts: Blast[];
  /**
   * The last surface's jolt: when, and how hard, degrees a second of roll
   * and pitch and m/s of the air's rise; and how hard what is left buffets,
   * 0 to 1.
   */
  jolt: { born: number; roll: number; pitch: number; vertical: number } | null;
  buffet: number;
  /** How hard it came down, once it has, 0 to 1; and what its wreck still has coming. */
  violence: number | null;
  coming: Coming[];
}

/** What happened in a step, for whoever makes the noise of it: how much of the aircraft went, or how large a blast, 0 to 1. */
export type DamageEvent =
  | { kind: "torn"; piece: AircraftPiece; strength: number }
  | { kind: "shed"; surface: LostSurface; strength: number }
  | { kind: "jammed"; strength: number }
  | { kind: "blast"; strength: number };

/** What the damage is held against, beside the aircraft's state. */
export interface Flight {
  /** Indicated airspeed, m/s, and Mach number. */
  ias: number;
  mach: number;
  /** How far the landing gear is down, 0 to 1. */
  gear: number;
  /** How far under the hull's middle the ground is, metres as the aircraft is drawn over it; null where it is not known. */
  over: number | null;
}

/** An aircraft with nothing wrong with it. */
export function intact(seed = 1): Damage {
  return {
    clock: 0, seed, stress: 0, flutter: 0, airframe: 0, fin: 0, flapStrain: 0, gearStrain: 0, flapsStuck: false, gearStuck: false,
    lost: {}, cause: null, debris: [], shed: [], fires: [], blasts: [], jolt: null, buffet: 0, violence: null, coming: [],
  };
}

/** Whether a wing or the tail has come off: the end of the flight. */
export const broken = (damage: Damage): boolean => Boolean(damage.lost.leftWing || damage.lost.rightWing || damage.lost.tail);

/** Whether anything has come off, a surface or more. */
export const harmed = (damage: Damage): boolean => broken(damage) || Boolean(damage.lost.surfaces?.length);

/** The surfaces that have come off, in the order they went. */
export const surfacesLost = (damage: Damage): readonly LostSurface[] => damage.lost.surfaces ?? [];

/**
 * What the damage does to the air the aircraft meets, as a gust to add to
 * the weather's (physics.ts): the last surface's jolt, and the buffeting of
 * what is left; and how hard that shakes a seat, 0 to 1.
 */
export function shudder(damage: Damage): { roll: number; pitch: number; vertical: number; shake: number } {
  const { clock, jolt, buffet } = damage;
  // A buffet is a rattle, not a swing: two quick shakes that never fall into step.
  const rattle = (a: number, b: number) => 0.6 * Math.sin(clock * a) + 0.4 * Math.sin(clock * b + 1.3);
  let roll = buffet * 4 * rattle(31, 47);
  let pitch = buffet * 2.5 * rattle(23, 41);
  let vertical = buffet * 1.2 * rattle(17, 29);
  let shake = buffet;
  if (jolt) {
    const age = clock - jolt.born;
    // A kick that dies away, ringing as it does.
    const left = Math.exp(-age / JOLT.s) * (0.6 + 0.4 * Math.cos(age * 25));
    roll += jolt.roll * left;
    pitch += jolt.pitch * left;
    vertical += jolt.vertical * left;
    shake = Math.max(shake, Math.exp(-age / (2 * JOLT.s)));
  }
  return { roll, pitch, vertical, shake: Math.min(1, shake) };
}

/** The next number of the damage's own run of chance, 0 to 1. */
function chance(damage: Damage): number {
  damage.seed = (damage.seed + 0x6d2b79f5) | 0;
  let t = damage.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** How fast the hull moves, m/s north, east and down. */
function velocityOf(state: AircraftState): Vec3 {
  const level = state.tas * Math.cos(state.flightPath * RADIANS);
  return [level * Math.cos(state.track * RADIANS), level * Math.sin(state.track * RADIANS), -state.verticalSpeed];
}

/**
 * How far under the hull's middle a place on it is, metres, as the
 * aircraft is pitched and rolled.
 */
function below(state: Pick<AircraftState, "pitch" | "roll">, [x, y, z]: Vec3): number {
  const [sp, cp] = [Math.sin(state.pitch * RADIANS), Math.cos(state.pitch * RADIANS)];
  const [sr, cr] = [Math.sin(state.roll * RADIANS), Math.cos(state.roll * RADIANS)];
  return -sp * x + cp * (sr * y + cr * z);
}

/**
 * What of the airframe is in the ground, with it `over` metres under the
 * hull's middle: a wing whose tip is, or whose engine is with the aircraft
 * banked so far that the wheels would not have met it first; the tail,
 * where the fin is.
 */
export function struck(state: Pick<AircraftState, "pitch" | "roll">, over: number, craft: Structure = AIRLINER_STRUCTURE): AircraftPiece[] {
  const pieces: AircraftPiece[] = [];
  for (const [piece, side] of [["leftWing", -1], ["rightWing", 1]] as const) {
    const onSide = ([x, y, z]: Vec3) => below(state, [x, y * side, z]);
    const tip = onSide(craft.wingTip);
    const engine = craft.engine ? onSide(craft.engine) : -Infinity;
    if (tip > over || (engine > over && state.roll * side > POD_STRIKE)) pieces.push(piece);
  }
  if (below(state, craft.finTop) > over) pieces.push("tail");
  return pieces;
}

/**
 * How far past its limit load the structure is, with the flaps where they
 * are: 0 at the limit, 1 at the ultimate, more beyond; nothing short of it.
 */
export function overload(loadFactor: number, flaps: number, craft: Structure = AIRLINER_STRUCTURE): number {
  const config = flaps > 0.5 ? "flaps" : "clean";
  const [low, high] = craft.loadLimit[config];
  const [least, most] = craft.loadUltimate[config];
  return Math.max(0, (loadFactor - high) / (most - high), (low - loadFactor) / (low - least));
}

/** How far a speed is from one pair of limits to the next, indicated or Mach, whichever is further; nothing short of the first. */
const beyond = (ias: number, mach: number, from: readonly [number, number], to: readonly [number, number]) => (
  Math.max(0, (ias - from[0]) / (to[0] - from[0]), (mach - from[1]) / (to[1] - from[1]))
);

/** How far into flutter a speed is: 0 where it begins, 1 where something comes off at once; nothing short of it. */
export function fluttering(ias: number, mach: number, craft: Structure = AIRLINER_STRUCTURE): number {
  return beyond(ias, mach, craft.flutter, craft.certain);
}

/** How far past flutter being certain a speed is: 0 there, 1 where the wings and the tail go at once; nothing short of it. */
export function overstrained(ias: number, mach: number, craft: Structure = AIRLINER_STRUCTURE): number {
  return beyond(ias, mach, craft.certain, craft.breakup);
}

/** The surfaces still on that the air can take, the aircraft set as it is: those that stand out only where they are out. */
function exposed(damage: Damage, state: AircraftState, craft: Structure): LostSurface[] {
  const gone = surfacesLost(damage);
  return (Object.keys(craft.surfaces) as LostSurface[]).filter((surface) => {
    const { out, side } = craft.surfaces[surface]!;
    if (gone.includes(surface)) return false;
    // What was on a wing or the tail that has come off went with it.
    if (side < 0 && damage.lost.leftWing && !surface.endsWith("Elevator")) return false;
    if (side > 0 && damage.lost.rightWing && !surface.endsWith("Elevator")) return false;
    if (damage.lost.tail && (surface === "rudder" || surface.endsWith("Elevator"))) return false;
    return out === "spoilers" ? state.spoilers > 0.1 : out === "flaps" ? state.flaps > 0.2 : true;
  });
}

/**
 * Take a surface off: it is gone from the airframe with a bang and a puff of
 * smoke where it was, flung up and out, tumbling; and the aircraft jolts.
 */
function shedSurface(damage: Damage, surface: LostSurface, state: AircraftState, craft: Structure): void {
  damage.lost = { ...damage.lost, surfaces: [...surfacesLost(damage), surface] };
  const { centre, side } = craft.surfaces[surface]!;
  const hull = rotation(state);
  const jitter = () => (chance(damage) - 0.5) * 2;
  const push = apply(hull, [jitter() * 2, (side || jitter()) * SURFACE_KICK_MS * (0.5 + chance(damage)), -SURFACE_KICK_MS * chance(damage)]);
  const going = velocityOf(state);
  damage.shed = [...damage.shed, {
    surface, at: apply(hull, centre), velocity: [going[0] + push[0], going[1] + push[1], going[2] + push[2]],
    turn: hull, spin: apply(hull, [jitter() * SURFACE_SPIN, jitter() * SURFACE_SPIN, jitter() * SURFACE_SPIN]), born: damage.clock,
  }];
  if (craft.burns) {
    damage.blasts = [...damage.blasts, { at: centre, size: SURFACE_BLAST_M * (0.8 + 0.4 * chance(damage)), born: damage.clock, aloft: true }];
    damage.fires = [...damage.fires, { on: "hull", at: centre, ...SURFACE_SMOKE, born: damage.clock }];
  }
  // Off a wing it rolls the aircraft towards the side it left; off the tail it pitches it, either way, and rolls it a little.
  const tail = surface === "rudder" || surface.endsWith("Elevator");
  const sign = side || (chance(damage) < 0.5 ? -1 : 1);
  damage.jolt = {
    born: damage.clock,
    roll: JOLT.roll * sign * (tail ? 0.3 : 1) * (0.7 + 0.6 * chance(damage)),
    pitch: JOLT.pitch * (tail ? 1 : 0.35) * jitter(),
    vertical: JOLT.vertical * jitter(),
  };
}

/**
 * How hard a flight came down, 0 to 1, from its touchdown and why it was
 * not a landing: into a slope is into a wall, and one that came down in
 * pieces did not come down gently.
 */
export function violenceOf(state: AircraftState, { violent }: Structure = AIRLINER_STRUCTURE): number {
  const came = state.touchdown;
  const speed = came?.tas ?? state.tas;
  const plain = clamp((came?.sink ?? 0) / violent.sink + Math.max(0, speed - violent.speed[0]) / violent.speed[1], 0, 1);
  if (state.crash === "terrain") return Math.max(plain, clamp(speed / violent.slope, 0.25, 1));
  if (state.crash === "breakup") return Math.max(plain, 0.4);
  return plain;
}

/**
 * Take a piece off: it leaves with the hull's speed and a push of its own,
 * tumbling, its stump alight if it held fuel. `cause` is why, for a piece
 * that went before the flight was over; a wreck's pieces have none. It is
 * pushed `thrown` times as hard as a piece that only lets go.
 */
function tear(
  damage: Damage, piece: AircraftPiece, state: AircraftState, craft: Structure, cause: Cause | null, thrown = 1, onward = 0,
): void {
  if (damage.lost[piece]) return;
  damage.lost = { ...damage.lost, [piece]: true };
  damage.cause ??= cause;
  const hull = rotation(state);
  const { centre, root, kick } = craft.pieces[piece];
  const jitter = () => (chance(damage) - 0.5) * 2;
  const shove: Vec3 = [kick[0] * thrown + jitter() * 2, kick[1] * thrown + jitter() * 2, kick[2] * thrown + jitter() * 2];
  const push = apply(hull, shove);
  // What the hull is doing now, and `onward`, m/s: what a hull the ground has just stopped was doing, which its pieces still are.
  const going = velocityOf(state);
  const speed: Vec3 = [going[0] + onward * Math.cos(state.track * RADIANS), going[1] + onward * Math.sin(state.track * RADIANS), going[2]];
  // A wing tumbles mostly about its own length, the tail about the wings' line.
  const about: Vec3 = piece === "tail" ? [jitter(), 2 + chance(damage) * 2, jitter()] : [jitter(), (2.5 + chance(damage) * 2.5) * (jitter() < 0 ? -1 : 1), jitter() * 1.5];
  const spin = apply(hull, about);
  if (piece !== "tail" && (cause === "load" || cause === "flutter")) {
    // Failed in the air: it folds about its root first, from as far as the load had bent it where it is drawn bent.
    const reach = Math.abs(craft.wingTip[1] - root[1]);
    const fold: Fold = {
      side: piece === "leftWing" ? -1 : 1,
      way: state.loadFactor < 0 ? -1 : 1,
      from: craft.gives && reach > 0 ? Math.abs(restingBend(state.loadFactor, false)) / reach : 0,
      // The fold throws it up or down already; the push only takes it back and out.
      push: [shove[0], shove[1], 0],
    };
    const { at, velocity, turn } = folded(fold, 0, piece, state, craft);
    damage.debris = [...damage.debris, { piece, at, velocity, turn, spin, born: damage.clock, resting: false, fold }];
  } else {
    damage.debris = [...damage.debris, {
      piece, at: apply(hull, centre), velocity: [speed[0] + push[0], speed[1] + push[1], speed[2] + push[2]],
      turn: hull, spin, born: damage.clock, resting: false,
    }];
  }
  if (piece !== "tail" && craft.burns) {
    damage.fires = [
      ...damage.fires,
      { on: "hull", at: root, size: FIRE_M.stump, strength: 0.85, born: damage.clock },
      { on: piece, at: root, size: FIRE_M.wing, strength: 0.6, born: damage.clock },
    ];
  }
}

/**
 * A folding wing `age` seconds after it began to go, carried by the hull:
 * where its middle is and how fast it moves (the world's frame, from the
 * hull's middle), its attitude, and how fast it turns about the hull's
 * forward axis, radians a second.
 */
function folded(
  fold: Fold, age: number, piece: AircraftPiece, state: AircraftState, craft: Structure,
): { at: Vec3; velocity: Vec3; turn: Mat3; rate: number } {
  const t = clamp(age / FOLD_S, 0, 1);
  // About the hull's forward axis, z down: a left wing folds up turning the right-handed way, a right one the other.
  const angle = -fold.side * fold.way * (fold.from + FOLD_RAD * t * t);
  const rate = (-fold.side * fold.way * 2 * FOLD_RAD * t) / FOLD_S;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const bent: Mat3 = [[1, 0, 0], [0, c, -s], [0, s, c]];
  const { centre, root } = craft.pieces[piece];
  const arm = apply(bent, [centre[0] - root[0], centre[1] - root[1], centre[2] - root[2]]);
  const hull = rotation(state);
  const going = velocityOf(state);
  // Its middle swings about the root: the turn across the arm.
  const swing = apply(hull, [0, -rate * arm[2], rate * arm[1]]);
  return {
    at: apply(hull, [root[0] + arm[0], root[1] + arm[1], root[2] + arm[2]]),
    velocity: [going[0] + swing[0], going[1] + swing[1], going[2] + swing[2]],
    turn: multiply(hull, bent),
    rate,
  };
}

/** The structure in the air, a step on: what load, speed and the ground do to it. */
function strain(damage: Damage, state: AircraftState, flight: Flight, dt: number, events: DamageEvent[], craft: Structure): void {
  const wings = ALL.filter((piece) => piece !== "tail" && !damage.lost[piece]);
  const went = (piece: AircraftPiece, cause: Cause, strength: number) => {
    tear(damage, piece, state, craft, cause);
    events.push({ kind: "torn", piece, strength });
  };

  // The wings under load: what each still carries is its own share of it, however many are left.
  const past = wings.length ? overload((state.loadFactor * 2) / wings.length, state.flaps, craft) : 0;
  if (past > 0) {
    damage.stress = Math.min(1, damage.stress + (past * past * dt) / OVERSTRESS_S);
    if (damage.stress >= 1) {
      const first = wings[chance(damage) < 0.5 ? 0 : wings.length - 1];
      const both = past > BOTH_WINGS_FROM;
      for (const piece of both ? wings : [first]) went(piece, "load", both ? 1 : 0.8);
      // What is left has been through the same.
      damage.stress = 0.5;
    }
  }

  // Flutter: it builds past its speed, and dies away again short of it. It takes the surfaces, one at a time, any of them.
  const shaking = fluttering(flight.ias, flight.mach, craft);
  const open = exposed(damage, state, craft);
  if (shaking > 0 && open.length) {
    const pace = surfacesLost(damage).length
      ? (1 + SURFACE_AGAIN_FASTER * Math.min(shaking, 1.5)) / SURFACE_AGAIN_S
      : (1 + FLUTTER_FASTER * Math.min(shaking, 1.5)) / FLUTTER_S;
    damage.flutter = Math.min(1, damage.flutter + dt * pace);
    if (damage.flutter >= 1) {
      const surface = open[Math.min(open.length - 1, Math.floor(chance(damage) * open.length))];
      shedSurface(damage, surface, state, craft);
      events.push({ kind: "shed", surface, strength: 0.2 });
      damage.flutter = SURFACE_AGAIN * chance(damage);
    }
  } else if (shaking <= 0) {
    damage.flutter = Math.max(0, damage.flutter - dt / FLUTTER_DIES_S);
  }

  // Far past it the wings and the tail themselves: at once well past, or over seconds with what damps them gone.
  const strained = overstrained(flight.ias, flight.mach, craft);
  const primary = PRIMARY.filter((surface) => surface in craft.surfaces);
  const bare = primary.filter((surface) => surfacesLost(damage).includes(surface)).length / primary.length;
  if (strained >= 1) damage.airframe += dt / AIRFRAME_AT_ONCE_S;
  else if (strained > 0) damage.airframe += (dt * strained * (strained + bare)) / AIRFRAME_S;
  else damage.airframe = Math.max(0, damage.airframe - dt / FLUTTER_DIES_S);
  if (damage.airframe >= 1) {
    const left = ALL.filter((piece) => !damage.lost[piece]);
    const wing = left.filter((piece) => piece !== "tail");
    const tail = !damage.lost.tail && (chance(damage) < FLUTTER_TAIL || !wing.length);
    const piece = tail ? "tail" : wing[chance(damage) < 0.5 ? 0 : wing.length - 1];
    if (piece) went(piece, "flutter", 0.8);
    damage.airframe = left.length > 1 ? 0.4 : 0;
  }
  // What is left buffets in the air going past it: the flutter's own shaking, and the stubs and gaps of what has gone.
  const gone = surfacesLost(damage).length;
  damage.buffet = clamp(0.6 * Math.min(1, shaking) + BUFFET_PER_SURFACE * gone * Math.min(1.3, flight.ias / craft.vmoMs), 0, 1);

  // The fin, with the hull sideways to a fast air.
  if (!damage.lost.tail) {
    const sideways = (dynamicPressure(state.altitude, state.tas) * craft.wingM2 * craft.cySlip * Math.abs(Math.sin(state.slip * RADIANS))) / craft.weightN;
    damage.fin = sideways > craft.finLimitG ? damage.fin + dt / FIN_S : 0;
    if (damage.fin >= 1) went("tail", "load", 0.7);
  }

  // The flaps and the gear, hung out in far more air than they are for.
  const mostFlaps = craft.flapLimitMs.length - 1;
  const notch = Math.min(Math.ceil(clamp(state.flaps, 0, mostFlaps) - 1e-6), mostFlaps);
  const jams = (strain: number, stuck: boolean, out: boolean, limit: number): [number, boolean] => {
    if (stuck || !out || flight.ias <= limit) return [stuck ? 1 : Math.max(0, strain - dt / JAM_S), stuck];
    const next = strain + dt / JAM_S;
    if (next >= 1) events.push({ kind: "jammed", strength: 0.3 });
    return [Math.min(1, next), next >= 1];
  };
  [damage.flapStrain, damage.flapsStuck] = jams(damage.flapStrain, damage.flapsStuck, state.flaps > 0.2, craft.flapLimitMs[notch] * JAM_FROM.flaps);
  [damage.gearStrain, damage.gearStuck] = jams(damage.gearStrain, damage.gearStuck, flight.gear > 0.05, craft.gearLimitMs * JAM_FROM.gear);

  // A wing or the fin in the ground: it stays there.
  if (flight.over !== null) {
    for (const piece of struck(state, flight.over, craft)) {
      if (damage.lost[piece]) continue;
      went(piece, "ground", 0.9);
    }
  }
}

/** The aircraft has just met the ground for good: what happens there. */
function impact(damage: Damage, state: AircraftState, flight: Flight, events: DamageEvent[], craft: Structure): void {
  const violence = violenceOf(state, craft);
  damage.violence = violence;
  const came = state.touchdown;
  // A wing that was in the ground as it came down has come off, whatever else happens.
  if (came && flight.over !== null) {
    for (const piece of struck(came, flight.over, craft)) {
      if (damage.lost[piece]) continue;
      tear(damage, piece, state, craft, "ground", 0.5);
      events.push({ kind: "torn", piece, strength: 0.9 });
    }
  }
  const under: Vec3 = [0, 0, Math.max(0, (flight.over ?? 2) - 1)];
  if (violence >= BLAST_FROM) {
    // Hard: it goes up where it hits, and what was still on it is thrown clear.
    const size = BLAST_M[0] + ((BLAST_M[1] - BLAST_M[0]) * (violence - BLAST_FROM)) / (1 - BLAST_FROM);
    if (craft.burns) damage.blasts = [...damage.blasts, { at: under, size, born: damage.clock }];
    const carried = Math.min(THROWN_ON_MS, (came?.tas ?? 0) * THROWN_ON) * (0.6 + 0.8 * chance(damage));
    for (const piece of ALL) tear(damage, piece, state, craft, null, 1.5 + 2 * violence, carried);
    if (!craft.burns) {
      // Nothing goes up: it only breaks, with a crunch for a bang.
      events.push({ kind: "torn", piece: "tail", strength: 1 });
      return;
    }
    damage.fires = [
      ...damage.fires.filter((fire) => fire.on !== "hull"),
      { on: "hull", at: [1, 0, 0.6], size: FIRE_M.wreck, strength: 1, born: damage.clock },
      { on: "hull", at: [-9, 0, 0.4], size: FIRE_M.aft, strength: 0.8, born: damage.clock },
    ];
    events.push({ kind: "blast", strength: violence });
    return;
  }
  // More gently, it slides: the engines drag along the ground and burn; hard enough, a wing tears off on the way, the
  // one it came down on first; harder still the tail goes too, and the fuel goes up once it has stopped.
  for (const side of [-1, 1]) {
    const engine = craft.engine;
    if (!engine || !craft.burns || damage.lost[side < 0 ? "leftWing" : "rightWing"]) continue;
    damage.fires = [...damage.fires, { on: "hull", at: [engine[0] - 2, engine[1] * side, engine[2] - 0.8], size: FIRE_M.engine, strength: 0.3 + violence, born: damage.clock }];
  }
  const lean = came?.roll ?? 0;
  const low: AircraftPiece = (Math.abs(lean) > 1 ? lean < 0 : chance(damage) < 0.5) ? "leftWing" : "rightWing";
  const sheds = violence > SLIDE_SHEDS || state.crash === "attitude";
  if (sheds && !damage.lost[low]) damage.coming = [...damage.coming, { at: damage.clock + 0.35 + 0.4 * chance(damage), piece: low }];
  if (violence > SLIDE_BURNS) {
    if (!damage.lost.tail) damage.coming = [...damage.coming, { at: damage.clock + 0.8 + 0.5 * chance(damage), piece: "tail" }];
    if (craft.burns) damage.coming = [...damage.coming, { at: damage.clock + 2.4 + chance(damage), blast: AFTER_BLAST_M }];
  }
}

/** What a wreck still had coming, as its time comes. */
function unfold(damage: Damage, state: AircraftState, events: DamageEvent[], craft: Structure): void {
  const due = damage.coming.filter((each) => each.at <= damage.clock);
  if (!due.length) return;
  damage.coming = damage.coming.filter((each) => each.at > damage.clock);
  for (const { piece, blast } of due) {
    if (piece && !damage.lost[piece]) {
      tear(damage, piece, state, craft, null, 0.6);
      events.push({ kind: "torn", piece, strength: 0.6 });
    }
    if (blast) {
      // Where it burns hardest: a wing's stump, if one has gone.
      const stump = damage.fires.find((fire) => fire.on === "hull" && fire.strength > 0.8)?.at ?? [0, 0, 0.6];
      damage.blasts = [...damage.blasts, { at: apply(rotation(state), stump), size: blast, born: damage.clock }];
      damage.fires = [...damage.fires, { on: "hull", at: [0, 0, 0.6], size: FIRE_M.slid, strength: 1, born: damage.clock }];
      events.push({ kind: "blast", strength: 0.45 });
    }
  }
}

/** The pieces that have come off, a step on: slowed by the air, falling, tumbling, and stopped by the ground. */
function fall(damage: Damage, state: AircraftState, flight: Flight, dt: number, craft: Structure): void {
  const hull = velocityOf(state);
  const floor = flight.over === null ? Infinity : flight.over - craft.lyingM;
  damage.debris = damage.debris.flatMap((each) => {
    if (damage.clock - each.born > DEBRIS_S || Math.hypot(...each.at) > DEBRIS_M) return [];
    let piece = each;
    if (piece.fold) {
      const { fold, ...free } = piece;
      const age = damage.clock - piece.born;
      const { at, velocity, turn, rate } = folded(fold, age, piece.piece, state, craft);
      // Still folding, it goes where the hull does; folded as far as it goes, it lets go, turning as it was and pushed clear.
      if (age < FOLD_S) return [{ ...piece, at, velocity, turn }];
      const frame = rotation(state);
      const push = apply(frame, fold.push);
      const turning = apply(frame, [rate, 0, 0]);
      piece = {
        ...free, at, turn,
        velocity: [velocity[0] + push[0], velocity[1] + push[1], velocity[2] + push[2]],
        spin: [piece.spin[0] + turning[0], piece.spin[1] + turning[1], piece.spin[2] + turning[2]],
      };
    }
    if (piece.resting) {
      // Lying where it stopped, as the hull slides on.
      return [{ ...piece, at: [piece.at[0] - hull[0] * dt, piece.at[1] - hull[1] * dt, floor] as Vec3 }];
    }
    const drag = G / craft.pieces[piece.piece].terminal ** 2;
    let { at, velocity, turn, spin } = piece;
    let resting = false;
    for (let left = dt; left > 1e-6 && !resting; left -= 0.02) {
      const h = Math.min(left, 0.02);
      const speed = Math.hypot(...velocity);
      // Never slowed by more than it has: a piece let go at an airliner's speed loses most of it in a second.
      const slowed = 1 / (1 + drag * speed * h);
      velocity = [velocity[0] * slowed, velocity[1] * slowed, velocity[2] * slowed + G * h];
      at = [at[0] + (velocity[0] - hull[0]) * h, at[1] + (velocity[1] - hull[1]) * h, at[2] + (velocity[2] - hull[2]) * h];
      turn = turned(turn, spin, h);
      if (at[2] < floor) continue;
      // The ground: it bounces once or twice, losing most of what it had, and then lies flat.
      at = [at[0], at[1], floor];
      if (velocity[2] > 4) {
        velocity = [velocity[0] * 0.55, velocity[1] * 0.55, -velocity[2] * 0.25];
        spin = [spin[0] * 0.5, spin[1] * 0.5, spin[2] * 0.5];
      } else if (Math.hypot(velocity[0], velocity[1]) > 1) {
        const grip = Math.max(0, 1 - (8 * h) / Math.hypot(velocity[0], velocity[1]));
        velocity = [velocity[0] * grip, velocity[1] * grip, 0];
        spin = [0, 0, spin[2] * 0.9];
      } else {
        resting = true;
        velocity = [0, 0, 0];
        spin = [0, 0, 0];
        turn = rotation({ heading: attitudeOf(turn).heading, pitch: 0, roll: piece.piece === "tail" ? 90 : 0 });
      }
    }
    return [{ ...piece, at, velocity, turn, spin, resting }];
  });
  // A surface is gone behind in a moment, and is let go of once it is out of sight or down.
  const drag = G / SURFACE_TERMINAL ** 2;
  damage.shed = damage.shed.flatMap((piece) => {
    if (damage.clock - piece.born > SURFACE_S || Math.hypot(...piece.at) > DEBRIS_M) return [];
    let { at, velocity, turn } = piece;
    for (let left = dt; left > 1e-6; left -= 0.02) {
      const h = Math.min(left, 0.02);
      const slowed = 1 / (1 + drag * Math.hypot(...velocity) * h);
      velocity = [velocity[0] * slowed, velocity[1] * slowed, velocity[2] * slowed + G * h];
      at = [at[0] + (velocity[0] - hull[0]) * h, at[1] + (velocity[1] - hull[1]) * h, at[2] + (velocity[2] - hull[2]) * h];
      turn = turned(turn, piece.spin, h);
    }
    return at[2] > floor ? [] : [{ ...piece, at, velocity, turn }];
  });
  // A blast stays where it went off, and so falls behind a hull that slides on; one aloft is carried off by the air itself.
  damage.blasts = damage.blasts
    .filter((blast) => damage.clock - blast.born < BLAST_S)
    .map((blast) => (blast.aloft ? blast : { ...blast, at: [blast.at[0] - hull[0] * dt, blast.at[1] - hull[1] * dt, blast.at[2] - hull[2] * dt] as Vec3 }));
  // A fire on a piece that is no longer followed is out of sight; a puff of smoke has thinned away.
  damage.fires = damage.fires.filter((fire) => (fire.on === "hull" || damage.debris.some((piece) => piece.piece === fire.on))
    && !(fire.fades !== undefined && damage.clock - fire.born >= fire.fades));
}

/**
 * The damage `dt` seconds on, for an aircraft now in `state`: what the
 * flight did to its structure, what the ground did, and where its pieces
 * have got to; and what happened on the way.
 */
export function advance(
  before: Damage, state: AircraftState, flight: Flight, dt: number, craft: Structure = AIRLINER_STRUCTURE,
): { damage: Damage; events: DamageEvent[] } {
  const damage: Damage = { ...before, clock: before.clock + Math.max(dt, 0) };
  const events: DamageEvent[] = [];
  if (dt <= 0) return { damage, events };
  if (state.crash) {
    if (damage.violence === null) impact(damage, state, flight, events, craft);
    unfold(damage, state, events, craft);
  } else if (!state.onGround) {
    strain(damage, state, flight, dt, events, craft);
  }
  // On the ground nothing buffets in the air going past.
  if (state.crash || state.onGround) damage.buffet = 0;
  fall(damage, state, flight, dt, craft);
  return { damage, events };
}

/**
 * A piece's place as the renderer wants it, the piece with its middle at
 * `centre` on the model: from where the model has it to where it is now, in
 * the hull's frame, columns first.
 */
function placed(inward: Mat3, piece: Pick<Debris, "at" | "turn">, centre: Vec3): { turn: Mat3; shift: Vec3; matrix: number[] } {
  const turn = multiply(inward, piece.turn);
  const middle = apply(piece.turn, centre);
  const shift = apply(inward, [piece.at[0] - middle[0], piece.at[1] - middle[1], piece.at[2] - middle[2]]);
  return {
    turn, shift,
    matrix: [
      turn[0][0], turn[1][0], turn[2][0], 0,
      turn[0][1], turn[1][1], turn[2][1], 0,
      turn[0][2], turn[1][2], turn[2][2], 0,
      shift[0], shift[1], shift[2], 1,
    ],
  };
}

/**
 * The damage as the aircraft's renderer draws it (`AircraftView.pieces`,
 * `lost` and `effects`), for a hull in `state`; null for an aircraft that
 * is whole and has nothing burning.
 */
export function shown(
  damage: Damage, state: AircraftState, craft: Structure = AIRLINER_STRUCTURE,
): {
  pieces: Partial<Record<AircraftPiece, number[] | null>>; lost: Record<string, number[] | null>; effects: AircraftEffects;
} | null {
  if (!harmed(damage) && !damage.fires.length && !damage.blasts.length) return null;
  const inward = transpose(rotation(state));
  const places = new Map(damage.debris.map((piece) => [piece.piece, placed(inward, piece, craft.pieces[piece.piece].centre)]));
  const pieces: Partial<Record<AircraftPiece, number[] | null>> = {};
  for (const piece of ALL) if (damage.lost[piece]) pieces[piece] = places.get(piece)?.matrix ?? null;
  // A surface that has come off: tumbling away for as long as it is in sight, and then nowhere; never on the airframe.
  const lost: Record<string, number[] | null> = {};
  for (const surface of surfacesLost(damage)) {
    const place = craft.surfaces[surface];
    for (const part of place ? [place.part, ...place.trailing ?? []] : []) lost[part] = null;
  }
  for (const piece of damage.shed) {
    const place = craft.surfaces[piece.surface];
    if (place) lost[place.part] = placed(inward, piece, place.centre).matrix;
  }
  const fires = damage.fires.map(({ on, at, size, strength, born, fades }) => {
    const place = on === "hull" ? null : places.get(on);
    const moved = place ? apply(place.turn, at).map((value, i) => value + place.shift[i]) as Vec3 : at;
    const left = fades === undefined ? 1 : Math.max(0, 1 - (damage.clock - born) / fades);
    return { at: moved, size, strength: strength * left, born };
  });
  const speed = velocityOf(state);
  const effects: AircraftEffects = {
    time: damage.clock,
    fires,
    blasts: damage.blasts.map(({ at, size, born, aloft }) => ({ at: aloft ? at : apply(inward, at), size, born })),
    air: apply(inward, [-speed[0], -speed[1], -speed[2]]),
    up: apply(inward, [0, 0, -1]),
  };
  // Fuel streams from the stump of a wing that has just gone, where there is any to stream, while the wing is still falling.
  const leaks = craft.burns
    ? damage.debris.flatMap(({ piece, born, resting }) => (
      piece === "tail" || resting || damage.clock - born >= LEAK_S ? [] : [{ at: craft.pieces[piece].root, size: 1.4, born }]
    ))
    : [];
  if (leaks.length) effects.leaks = leaks;
  return { pieces, lost, effects };
}
