/**
 * The flight deck's cues: a bubble on each control that does something,
 * with its name and its key, joined to the control by a line. Up from
 * takeoff in place of the keys' card, so that what there is to do is said
 * where it is done; each goes once its control has been used.
 *
 * Here: which controls have one, what stands on it, which use puts it
 * away, and where each control is in the picture from the seat.
 */
import type { CockpitControl, CockpitControlName, ControlFace } from "./cockpit";
import type { FlightAction } from "./controls";
import type { ControlInput } from "./physics";
import { inAircraft } from "./view";
import type { Attitude, Vec3 } from "./view";

/**
 * What a cue says of its control: the keys that do the same, and which way
 * off the control the bubble stands, across and down the picture (a unit or
 * so each way: the deck makes pixels of it). The pedestal's controls stand
 * close together, and their bubbles fan out round them.
 */
export interface Cue {
  keys: string[];
  side: [number, number];
}

/** The controls with a cue. The rudder's trim has the pedals' keys and the master caution the warning's: one cue for each pair. */
export const CUES: Partial<Record<CockpitControlName, Cue>> = {
  sidestick: { keys: ["↑", "↓", "←", "→"], side: [0.6, -1] },
  elevatorLever: { keys: ["↑", "↓", "←", "→"], side: [0.6, -1] },
  pedals: { keys: ["A", "D"], side: [-0.9, -0.7] },
  thrust: { keys: ["W", "S"], side: [0, -1.5] },
  speedBrake: { keys: ["B"], side: [-1.5, -0.1] },
  flaps: { keys: ["U", "J"], side: [1.5, -0.1] },
  parkingBrake: { keys: ["K"], side: [0.9, 1] },
  gear: { keys: ["G"], side: [1.3, 0.5] },
  autobrake: { keys: ["X"], side: [1.4, -0.5] },
  autopilot: { keys: ["L"], side: [0.5, -1] },
  masterWarning: { keys: ["Q"], side: [-0.8, -1] },
  ahead: { keys: ["T"], side: [-1.2, 0.9] },
};

/** The controls of an aircraft that have a cue, in the order the cues are drawn. */
export function cuesOf(controls: Partial<Record<CockpitControlName, CockpitControl>>): CockpitControlName[] {
  return (Object.keys(CUES) as CockpitControlName[]).filter((name) => controls[name]);
}

/** Whose cue a control's use puts away: its own, or the one it shares. */
const SHARED: Partial<Record<CockpitControlName, CockpitControlName>> = { rudderTrim: "pedals", masterCaution: "masterWarning" };
export const cueOfControl = (name: CockpitControlName): CockpitControlName => SHARED[name] ?? name;

/** The cue of what a press does, by key, button or click. */
const OF_ACTION: Partial<Record<FlightAction, CockpitControlName>> = {
  gear: "gear", flapsIn: "flaps", flapsOut: "flaps", speedbrake: "speedBrake", autopilot: "autopilot", autobrake: "autobrake",
  parkingBrake: "parkingBrake", silence: "masterWarning", section: "ahead",
};
export const cueOfAction = (action: FlightAction): CockpitControlName | null => OF_ACTION[action] ?? null;

/** The cues of what is held: the stick, the rudder, the thrust levers. */
export function cuesOfInput(input: ControlInput): CockpitControlName[] {
  return [
    ...(input.pitch !== 0 || input.roll !== 0 ? ["sidestick", "elevatorLever"] as const : []),
    ...(input.yaw !== 0 ? ["pedals"] as const : []),
    ...(input.throttle !== 0 ? ["thrust"] as const : []),
  ];
}

/** Where a hand takes hold of a control: the middle of its (first) face, as far off it as what stands on it reaches. */
export function gripOf({ corners, height }: ControlFace): Vec3 {
  const across = corners[1].map((value, i) => value - corners[0][i]);
  const down = corners[3].map((value, i) => value - corners[0][i]);
  const normal = [
    down[1] * across[2] - down[2] * across[1], down[2] * across[0] - down[0] * across[2], down[0] * across[1] - down[1] * across[0],
  ];
  const length = Math.hypot(...normal);
  return [0, 1, 2].map((i) => (corners[0][i] + corners[1][i] + corners[2][i] + corners[3][i]) / 4 + (normal[i] / length) * height) as Vec3;
}

/** A control in the picture: across and down it, 0 to 1 each where it is in it and past them where it is not. */
export interface CuePlace {
  name: CockpitControlName;
  x: number;
  y: number;
}

/** Nearer the eye's own plane than this, metres, a point has no place in the picture: it is off to the side it is on. */
const NEAR_M = 0.05;
/** How far past the picture's edge a control behind the eye is said to be. */
const FAR_OFF = 10;

/**
 * Where the controls named are in the picture from the seat: the head
 * turned as `head` (in the aircraft's frame, as `lookedAlong` takes it),
 * through a lens of `fov` degrees. One beside or behind the eye is far off
 * the edge it is nearest to, so that whatever points at it points the way
 * the head has to turn.
 */
export function cuePlaces(
  seat: Vec3, head: Attitude, fov: number, aspect: number,
  controls: Partial<Record<CockpitControlName, CockpitControl>>, names: readonly CockpitControlName[],
): CuePlace[] {
  const half = Math.tan((fov * Math.PI) / 360);
  return names.flatMap((name) => {
    const face = controls[name]?.faces[0];
    if (!face) return [];
    const grip = gripOf(face);
    const [forward, right, down] = inAircraft(head, [grip[0] - seat[0], grip[1] - seat[1], grip[2] - seat[2]]);
    if (forward < NEAR_M) {
      const reach = Math.hypot(right, down) || 1;
      return [{ name, x: 0.5 + (FAR_OFF * right) / reach, y: 0.5 + (FAR_OFF * down) / reach }];
    }
    return [{ name, x: 0.5 + (0.5 * right) / (forward * half * aspect), y: 0.5 + (0.5 * down) / (forward * half) }];
  });
}
