/**
 * A living airframe: how the aircraft's structure moves under what it
 * meets, for the renderer to bend the model by (layers/aircraftRenderer.ts).
 * Pure: the state and what is asked of it in, the flex out, nothing drawn.
 *
 * A wing is a spring with a mass at its tip. Load bends it up (more of the
 * lift is carried by the tip the more of it there is), and a gust or a
 * sudden pull sets it ringing at a little over a cycle a second, dying
 * away over a few cycles, as a real one's first bending mode does; one
 * that rolls the aircraft throws one tip against the other. The pilot's own
 * roll hardly moves them: the wing the ailerons lift gives a few
 * centimetres as it begins, and is still again at once. A turn in clear
 * air is flown on steady wings, and what shakes them is the weather. The
 * engines hang from it on a softer spring of their own and nod after it;
 * the tailplane and the fin work in rough air and in the buffet of what is
 * left of a damaged aircraft. As the margin to flutter is used up a faster
 * flapping, with a twist in it, grows on the tips; past the wing's margin
 * it stays bent (a permanent set), and the skin shows wrinkles in a hard
 * pull before that.
 *
 * For a reader who has asked for less motion, `still`: the load's bend
 * stays, which is a pose, and nothing rings, flaps or flutters.
 */

/** What the airframe is held against, each step. */
export interface AirframeLoad {
  /** Load factor, g: 1 in steady flight, 0 on a wing floating, negative below. */
  load: number;
  /** The air's rise, m/s (up positive), and the roll a gust asks of the aircraft, degrees a second. */
  vertical: number;
  roll: number;
  /** The roll rate the aircraft's own controls have reached, degrees a second, right wing down positive. */
  rolling: number;
  /** How far the nose is slipped off the flight path, degrees, and how fast the aircraft goes, m/s. */
  slip: number;
  speed: number;
  /** How much of each margin is used up, 0 to 1 (damage.ts): the wings' under load, the next surface's in flutter. */
  stress: number;
  flutter: number;
  /** How hard what is left of a damaged aircraft buffets, 0 to 1. */
  buffet: number;
  /** Whether it stands on its wheels: the wing is not carrying it, and rests. */
  onGround: boolean;
  /** Without the ringing, the buffet and the flutter. */
  still?: boolean;
}

/** One mode of vibration: where it is, how fast it moves. */
interface Mode {
  x: number;
  v: number;
}

/** The airframe's own state: what carries over from one step to the next. */
export interface Airframe {
  /** Seconds it has been stepped: what the flutter and the buffet are phased by. */
  time: number;
  /** The wings' bend, both together and one against the other as the gusts throw them: metres at the tip, up positive. */
  bend: Mode;
  asym: Mode;
  /** And one against the other as the aircraft's own roll leans on them. */
  lean: Mode;
  /** The engines' nod, radians, nose up positive; the tailplane's flap, metres at its tip; the fin's sway, metres at its top. */
  nod: Mode;
  tail: Mode;
  fin: Mode;
  /** What the wings stay bent by after an overstress, metres at the tip; it never goes. */
  set: number;
  /** The roll rate it was last stepped at, degrees a second: what the next step's is quicker or slower than. */
  rolling: number;
}

/** How the airframe is, drawn: all in the aircraft's frame (x forward, y right, z down), metres unless said. */
export interface Flex {
  /** How far each wingtip is up of where the model has it. */
  left: number;
  right: number;
  /** How far the wing's trailing edge is turned down at the tip over the leading, radians: nose-down twist is negative. */
  twist: number;
  /** How far the tips are swept aft by bending: the wing is not longer than it was, so what it bends up it draws in. */
  lead: number;
  /** The engines' nod, radians; the tailplane's tips, metres up; the fin's top, metres to the right. */
  nod: number;
  tail: number;
  fin: number;
  /** How much the skin wrinkles at the wing roots, 0 to 1. */
  wrinkle: number;
}

/** The wing's first bending mode: a little over a cycle a second, lightly damped. */
const WING_HZ = 1.3;
const WING_DAMPING = 0.055;
/** One tip against the other: a little faster, and barely damped, so a gust's knock is still in it eight seconds on. */
const ASYM_HZ = 1.4;
const ASYM_DAMPING = 0.04;
/** The same under the pilot's own roll, which the flight controls feed in and out so as not to shake the wing: over once, and no ringing for the next roll to add to. */
const LEAN_DAMPING = 0.5;
/** The engine on its pylon: softer, and a little slower. */
const NOD_HZ = 2.6;
const NOD_DAMPING = 0.08;
/** The tailplane, stiff and short, and the fin, taller and softer. */
const TAIL_HZ = 4.2;
const TAIL_DAMPING = 0.1;
const FIN_HZ = 3.1;
const FIN_DAMPING = 0.09;
/** A flutter's own rate, hertz: well above the wing's own, and slow enough for the eye to follow at sixty frames a second. */
const FLUTTER_HZ = 5;

/** Wing tip rise per g carried, and the most it is let rise, metres. */
const TIP_PER_G = 0.6;
const TIP_MOST = 2.6;
/** The load a wing on the ground rests as: it hangs on its own weight a little, drooping. */
const DROOP = -0.15;
/** Tip rise per m/s of the air's rise a gust throws it by, and per degree a second of roll it asks of one against the other. */
const TIP_PER_GUST = 0.055;
const ASYM_PER_ROLL = 0.035;
/**
 * Tip rise, one against the other, per degree a second squared the
 * aircraft's own roll quickens by: the ailerons lift one wing's tip and
 * push the other's down before the aircraft has begun to turn about its
 * length, and let go as it comes up to its rate. Less than a tenth of a
 * metre with the stick hard over: seen if looked for. And the most
 * quickening that is believed, which a wreck stopped dead is beyond.
 */
const LEAN_PER_ROLL_GAIN = 0.0012;
const ROLL_GAIN_MOST = 120;
/**
 * The most a flutter swings a tip, metres, and the twist it comes with,
 * radians: a tremor on the tips that says the wing is about to go, not a
 * flapping that hides the wing.
 */
export const FLUTTER_TIP = 0.3;
const FLUTTER_TWIST = 0.025;
/**
 * How hard the buffet of a damaged aircraft knocks the wing's tip, the
 * tailplane's and the fin's, m/s² for all of it: a shiver through what is
 * left, small beside the wing's own bend.
 */
const BUFFET_WING = 1.6;
const BUFFET_TAIL = 7;
const BUFFET_FIN = 4.5;
/** The stress past which the wing stays bent, and the most it stays bent by, metres. */
const SET_FROM = 0.8;
const SET_MOST = 0.9;
/** The longest step that is integrated whole: more is taken in several. */
const MAX_STEP = 1 / 60;
/** The most time one step may cover: a tab that has been asleep does not ring the aircraft for the minutes it missed. */
const MOST_TIME = 0.25;

/** An airframe at rest. */
export function airframe(): Airframe {
  const rest = (): Mode => ({ x: 0, v: 0 });
  return { time: 0, bend: rest(), asym: rest(), lean: rest(), nod: rest(), tail: rest(), fin: rest(), set: 0, rolling: 0 };
}

/** A smooth wobble, -1 to 1, of a few incommensurate sines: no two seeds alike, none of it repeating soon. */
export function wobble(t: number, seed: number): number {
  return (Math.sin(t * 1.0 + seed * 7.3) * 0.5 + Math.sin(t * 2.37 + seed * 3.1) * 0.3 + Math.sin(t * 5.11 + seed * 1.7) * 0.2);
}

/** One mode, a mass on a spring that is pulled to `target` and driven by `drive`, over `dt`: semi-implicit Euler, which does not gain energy. */
function spring(mode: Mode, target: number, drive: number, hertz: number, damping: number, dt: number): void {
  const omega = 2 * Math.PI * hertz;
  const acceleration = omega * omega * (target - mode.x) - 2 * damping * omega * mode.v + drive;
  mode.v += acceleration * dt;
  mode.x += mode.v * dt;
}

/** The bend a load holds a wingtip at, metres up. */
export function restingBend(load: number, onGround: boolean): number {
  if (onGround) return DROOP;
  return Math.min(TIP_MOST, Math.max(-TIP_MOST * 0.5, TIP_PER_G * load));
}

/** How far a wing stays bent at a stress: none until `SET_FROM` of the margin, then more the further past it. */
export function permanentSet(stress: number): number {
  return stress <= SET_FROM ? 0 : Math.min(1, (stress - SET_FROM) / (1 - SET_FROM)) * SET_MOST;
}

/** The airframe `dt` seconds on, under `load`. Changes and returns `of`. */
export function step(of: Airframe, load: AirframeLoad, dt: number): Airframe {
  const span = Math.min(Math.max(dt, 0), MOST_TIME);
  const wanted = restingBend(load.load, load.onGround);
  of.set = Math.max(of.set, permanentSet(load.stress));
  // How fast the aircraft's own roll quickens, over this step: nothing on the ground, where the wheels hold it.
  const gain = span > 0 && !load.onGround
    ? Math.min(ROLL_GAIN_MOST, Math.max(-ROLL_GAIN_MOST, (load.rolling - of.rolling) / span)) : 0;
  of.rolling = load.rolling;
  if (load.still) {
    // A pose and no motion: the bend follows the load, and nothing swings.
    of.time += span;
    of.bend.x = wanted;
    of.asym.x = 0;
    of.lean.x = 0;
    of.nod.x = 0;
    of.tail.x = 0;
    of.fin.x = 0;
    of.bend.v = of.asym.v = of.lean.v = of.nod.v = of.tail.v = of.fin.v = 0;
    return of;
  }
  const steps = Math.max(1, Math.ceil(span / MAX_STEP));
  const h = span / steps;
  // What knocks the wing, as an acceleration on its tip: the gust's rise, and the buffet of what is left of the aircraft.
  const dynamic = Math.min(1, load.speed / 120);
  for (let i = 0; i < steps; i++) {
    of.time += h;
    const t = of.time;
    const gust = load.vertical * TIP_PER_GUST * dynamic;
    const knock = load.buffet * BUFFET_WING * wobble(t * 9, 1);
    spring(of.bend, wanted + gust, knock, WING_HZ, WING_DAMPING, h);
    spring(of.asym, load.roll * ASYM_PER_ROLL * dynamic, knock * 0.4 * wobble(t * 7, 2), ASYM_HZ, ASYM_DAMPING, h);
    spring(of.lean, gain * LEAN_PER_ROLL_GAIN * dynamic, 0, ASYM_HZ, LEAN_DAMPING, h);
    // The engine is shaken by the wing's own motion, and nods against it.
    spring(of.nod, -0.004 * (load.load - 1), -of.bend.v * 0.05 + knock * 0.02, NOD_HZ, NOD_DAMPING, h);
    spring(of.tail, 0, (load.vertical * 0.5 + load.buffet * BUFFET_TAIL * wobble(t * 11, 3)) * dynamic, TAIL_HZ, TAIL_DAMPING, h);
    spring(of.fin, 0, (load.slip * 0.06 + load.roll * 0.02 + load.buffet * BUFFET_FIN * wobble(t * 8, 4)) * dynamic, FIN_HZ, FIN_DAMPING, h);
  }
  return of;
}

/** How the airframe is, as the renderer bends the model by it. Under flutter the tips swing fast over the rest. */
export function flexOf(of: Airframe, load: Pick<AirframeLoad, "load" | "stress" | "flutter" | "still">): Flex {
  const flutter = load.still ? 0 : Math.min(Math.max(load.flutter, 0), 1) ** 2;
  const swing = Math.sin(2 * Math.PI * FLUTTER_HZ * of.time);
  // One tip against the other, for a gust, for the aircraft's own roll and in a flutter: one up while the other is down.
  const tip = of.asym.x + of.lean.x + FLUTTER_TIP * flutter * swing;
  const set = of.set;
  const hard = Math.min(1, Math.max(0, (load.load - 2) / 1.2));
  return {
    left: of.bend.x + tip + set,
    right: of.bend.x - tip + set,
    twist: -FLUTTER_TWIST * flutter * swing - 0.012 * of.bend.x,
    lead: 0.012 * (of.bend.x * of.bend.x),
    nod: of.nod.x,
    tail: of.tail.x,
    fin: of.fin.x,
    wrinkle: Math.min(1, hard * 0.55 + Math.max(0, load.stress - 0.5) * 0.9),
  };
}

/** Whether the flex is large enough to be worth bending the model for. */
export function flexing(flex: Flex): boolean {
  return Math.abs(flex.left) + Math.abs(flex.right) + Math.abs(flex.tail) + Math.abs(flex.fin) + Math.abs(flex.nod) + flex.wrinkle > 1e-3;
}
