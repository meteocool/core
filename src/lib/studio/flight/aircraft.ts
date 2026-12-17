/**
 * The aircraft there are to fly, each as the flight needs it: the files its
 * model is in, how it flies and breaks, where its pilot and its cameras are,
 * what drives it, and what it has on board. What differs between them is
 * here and nowhere else in the flight's code; the numbers are the airliner's
 * own modules' (physics.ts, damage.ts, cockpit.ts) and the Flyer's
 * (flyer.ts).
 */
import { AIRLINER_LAMPS } from "./aircraftLights";
import type { LampSet } from "./aircraftLights";
import { AIRCRAFT_FILES } from "./assets";
import type { AircraftFiles, AircraftId } from "./assets";
import { COCKPIT_CONTROLS, EXHAUSTS, SEAT, WHEELS_BELOW_M } from "./cockpit";
import type { CockpitControl, CockpitControlName } from "./cockpit";
import { AIRLINER_STRUCTURE } from "./damage";
import type { Structure } from "./damage";
import {
  FLYER, FLYER_BELLY_M, FLYER_CONTROLS, FLYER_PROPELLERS, FLYER_SEAT, FLYER_SKIDS_M, FLYER_STRUCTURE,
} from "./flyer";
import { TURBOFAN } from "./model";
import type { FanSpeeds } from "./model";
import { AIRLINER } from "./physics";
import type { Airframe } from "./physics";
import type { Look, Vec3 } from "./view";

export interface AircraftSpec {
  id: AircraftId;
  files: AircraftFiles;
  airframe: Airframe;
  structure: Structure;
  /**
   * Whether it has a flight deck round its pilot: glass, screens, levers
   * for flaps, gear and brakes, alarms. One without is flown in the open,
   * by the stick, the rudder and the throttle alone.
   */
  deck: boolean;
  /** What drives it, for how it sounds, and how fast its fans or propellers turn. */
  engine: "jets" | "propellers";
  fans: FanSpeeds;
  /** The pilot's eye, and how far under the middle its wheels or skids reach, and its belly without them, metres. */
  seat: Vec3;
  wheelsBelowM: number;
  bellyBelowM: number;
  /** Where its exhausts leave trails in cold air; none for an engine that leaves none. */
  exhausts: Vec3[];
  /** What a hand can be put on from the seat. */
  controls: Partial<Record<CockpitControlName, CockpitControl>>;
  /**
   * Where the eye is before the reader turns it: the look from the seat, and
   * from outside; how far off it stands there, as near and far as the wheel
   * takes it; and from how far a wreck is watched, the gentlest to the most
   * violent, and how far the eye is then clear of the ground, metres.
   */
  look: {
    cockpit: Look; outside: Look; distance: number; range: readonly [number, number];
    wreck: readonly [number, number]; wreckClear: number; overGroundM: number;
  };
  /** Coming down faster than this, m/s, this near the ground, metres, it is warned of its sink rate. */
  sinkWarning: { ms: number; below: number };
  /** Time runs no faster below this height over the ground, metres. */
  warpAboveM: number;
  /** How far either side of it the ground's lie under it is measured, metres. */
  tiltSpanM: number;
  /** How fast it rolls over the ground when that shakes the seat the most, m/s. */
  rollShakeMs: number;
  /** How much of its rudder goes with the roll by itself: the Flyer's is tied to the cradle that warps its wings. */
  rudderWithRoll: number;
  /** Its lights for the night (aircraftLights.ts): none on one without electric lights. */
  lamps: LampSet | null;
}

export const AIRCRAFT_SPECS: Readonly<Record<AircraftId, AircraftSpec>> = {
  a320: {
    id: "a320", files: AIRCRAFT_FILES.a320, airframe: AIRLINER, structure: AIRLINER_STRUCTURE,
    deck: true, engine: "jets", fans: TURBOFAN,
    seat: SEAT, wheelsBelowM: WHEELS_BELOW_M, bellyBelowM: 2.3, exhausts: EXHAUSTS, controls: COCKPIT_CONTROLS,
    look: {
      // From the seat, a little below the nose: over the glareshield at the ground ahead, with the top of the panel
      // in the picture. From outside, off the tail's left and above.
      cockpit: { yaw: 0, pitch: -6 }, outside: { yaw: 24, pitch: -11 }, distance: 60, range: [28, 600],
      // Far enough off a wreck that a fireball is a thing in the picture and not the picture.
      wreck: [70, 105], wreckClear: 6, overGroundM: 4,
    },
    sinkWarning: { ms: 9, below: 762 }, warpAboveM: 300, tiltSpanM: 15, rollShakeMs: 70, rudderWithRoll: 0, lamps: AIRLINER_LAMPS,
  },
  flyer: {
    id: "flyer", files: AIRCRAFT_FILES.flyer, airframe: FLYER, structure: FLYER_STRUCTURE,
    deck: false, engine: "propellers", fans: FLYER_PROPELLERS,
    seat: FLYER_SEAT, wheelsBelowM: FLYER_SKIDS_M, bellyBelowM: FLYER_BELLY_M, exhausts: [], controls: FLYER_CONTROLS,
    look: {
      // Ahead between the two surfaces of the elevator.
      cockpit: { yaw: 0, pitch: -4 }, outside: { yaw: 28, pitch: -12 }, distance: 18, range: [7, 300],
      wreck: [20, 28], wreckClear: 3, overGroundM: 2,
    },
    sinkWarning: { ms: 2.5, below: 60 }, warpAboveM: 60, tiltSpanM: 8, rollShakeMs: 12, rudderWithRoll: 0.6, lamps: null,
  },
};
