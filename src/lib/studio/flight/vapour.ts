/**
 * The air made visible round the aircraft: how much of each effect there is
 * now, 0 to 1, for the effects pass to draw (layers/aircraftEffects.ts).
 * Pure: the flight's numbers in, amounts out, nothing drawn and nothing kept.
 *
 * Water condenses where the air is cooled, and the air over a wing is
 * cooled where it is made to expand. So there is a veil over the top of
 * the wing in a hard pull and in the transonic, where the suction is
 * greatest, and only where the air is humid enough to give it; a cone
 * round the rear when the aircraft is near the speed of sound; vortices
 * off the wingtips and the flap edges where the wing is working hard, at
 * low speed and with the flaps out; mist streaming off the wing in cloud;
 * and on the ground, spray off the wheels on a wet runway and the
 * shimmer behind the engines. Contrails are not here: they are the
 * weather's (`trails`).
 */

/** What the effects are held against, each frame. */
export interface AirFlow {
  /** Load factor, g; Mach number; true airspeed, m/s. */
  load: number;
  mach: number;
  speed: number;
  /** How far the flaps are out, 0 to 1. */
  flaps: number;
  /** How much of the engines' thrust is asked for, 0 to 1. */
  thrust: number;
  /** How humid the air is, 0 dry to 1 in cloud; and how hard it rains, 0 to 1. */
  humidity: number;
  rain: number;
  /** Altitude above the ground, metres; and whether the wheels are on it. */
  height: number;
  onGround: boolean;
}

/** How much of each effect there is, 0 to 1. */
export interface Vapour {
  /** A veil over the top of the wing. */
  veil: number;
  /** The vortices off the wingtips, and off the flaps' edges. */
  tips: number;
  flaps: number;
  /** The cone round the rear, near the speed of sound. */
  cone: number;
  /** Mist streaming off the wing in cloud. */
  mist: number;
  /** The engines' shimmer. */
  haze: number;
  /** Spray off the wheels. */
  spray: number;
}

/** No effect at all. */
export const NO_VAPOUR: Vapour = { veil: 0, tips: 0, flaps: 0, cone: 0, mist: 0, haze: 0, spray: 0 };

const clamp = (value: number, low = 0, high = 1) => Math.min(Math.max(value, low), high);
const smooth = (value: number) => {
  const c = clamp(value);
  return c * c * (3 - 2 * c);
};

/** The load, in g, from which the suction over a wing condenses, and the Mach number. */
const PULL_FROM_G = 1.6;
const PULL_FULL_G = 3;
const TRANSONIC_MACH = 0.78;
/** The Mach number the cone is at its most, and how wide it is. */
const CONE_MACH = 0.98;
const CONE_WIDTH = 0.07;
/** The speed, m/s, a runway is sprayed up from, and it is at its most. */
const SPRAY_FROM = 15;
const SPRAY_FULL = 60;

/** How much of each effect there is for this air and this flight. */
export function vapourOf(flow: AirFlow): Vapour {
  // Nothing condenses in dry air; a cloud is made of it already, and a clear day at low level has a little.
  const moist = clamp(0.15 + 0.85 * flow.humidity + 0.4 * flow.rain);
  const pulled = smooth((flow.load - PULL_FROM_G) / (PULL_FULL_G - PULL_FROM_G));
  const transonic = smooth((flow.mach - TRANSONIC_MACH) / 0.12);
  const aloft = flow.onGround ? 0 : 1;
  // Lift is carried by the tips as much as by the rest: the vortices are strongest slow and loaded.
  const slow = 1 - smooth((flow.speed - 80) / 90);
  const heavy = smooth((flow.load - 1.1) / 1.4);
  const veil = aloft * Math.max(pulled, transonic * 0.8) * moist;
  const cone = aloft * Math.exp(-(((flow.mach - CONE_MACH) / CONE_WIDTH) ** 2)) * clamp(0.3 + moist);
  const tips = aloft * clamp(heavy * (0.4 + 0.6 * slow)) * clamp(moist * 1.4) * smooth(flow.speed / 40);
  const flaps = aloft * smooth((flow.flaps - 0.3) / 0.7) * clamp(0.3 + moist * 0.9) * smooth(flow.speed / 40) * (0.5 + 0.5 * heavy);
  // In cloud the wing streams mist at any speed that moves air; a little in rain.
  const mist = aloft * clamp(smooth((flow.humidity - 0.3) / 0.6) + flow.rain * 0.3) * smooth(flow.speed / 70);
  const haze = clamp(flow.thrust) * (flow.onGround || flow.height < 300 ? 1 : 0.3) * (1 - smooth(flow.speed / 120));
  const spray = flow.onGround ? clamp(flow.rain * 1.6) * smooth((flow.speed - SPRAY_FROM) / (SPRAY_FULL - SPRAY_FROM)) : 0;
  return { veil, tips, flaps, cone, mist, haze, spray };
}

/** Whether any of it is to be drawn at all. */
export const seen = (vapour: Vapour): boolean =>
  vapour.veil + vapour.tips + vapour.flaps + vapour.cone + vapour.mist + vapour.haze + vapour.spray > 0.01;
