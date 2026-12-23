/**
 * The 1903 Wright Flyer in numbers: how it flies, what breaks it, and where
 * things are on its model (public/models/flyer), in its own frame: metres
 * forward of its middle, right of its centreline, and down.
 *
 * A biplane of spruce and muslin with the elevator ahead of the wings, two
 * propellers behind them on chains from one engine, skids for wheels, and
 * its pilot lying on the lower wing. The pilot's hips slide a cradle, which
 * twists the wings for the roll and turns the rudder with them; the left
 * hand has the elevator's lever. Nothing on it helps the pilot: no computer,
 * no flaps, no brakes, no instruments to speak of.
 *
 * The forces are physics.ts's, on the Flyer's own weights and areas. In two
 * things it is kinder than the original, which was unstable in pitch and
 * hardly had the power to stay up: it holds its attitude as the airliner
 * does, and its engine pulls about half as hard again, so that it climbs.
 */
import type { PiecePlace, Structure } from "./damage";
import type { CockpitControl } from "./cockpit";
import type { FanSpeeds } from "./model";
import type { Airframe } from "./physics";
import type { Vec3 } from "./view";

/** The same wing wherever the flap lever is: it has no flaps. */
const always = (value: number) => [value, value, value, value, value];

const WING_M2 = 47.4;
/** With its pilot, kilograms. */
const MASS_KG = 338;
/** The fastest it may fly, m/s indicated: about 45 knots, half again its best speed of the day. */
const VMO_MS = 23;
const CY_SLIP = 0.3;

export const FLYER: Airframe = {
  massKg: MASS_KG, wingM2: WING_M2, spanM: 12.3, wingOverGroundM: 1.5,
  // A thin, cambered wing: lift from the start, and a stall that comes early.
  clZero: 0.35, clPerDeg: 0.065, clNegativeMost: 0.5,
  flaps: { lift: always(0), stallAlpha: always(13), drag: always(0), limitMs: always(Infinity) },
  // Struts and wires: as much drag as a much larger aircraft's.
  cdZero: 0.042, cdInduced: 0.087, cdGear: 0, cdSide: 0.3, cySlip: CY_SLIP,
  // Propellers pull best standing still, and less the faster they go through the air.
  thrustN: 960, thrustLapse: 0, thrustMach: [5.8, 0],
  mmo: 1, vmoMs: VMO_MS, gearLimitMs: Infinity, leastMs: 4, heaveS: 0.25,
  qReferencePa: 110, qRotationPa: 45, qBlowdownPa: 400,
  rollRate: 15, pitchRate: 12, rudderSlip: 15, slipRoll: 0.2,
  stickG: [0.7, 0.6], cStarMs: 10, flyByWire: false, byHandG: [-0.5, 2.2],
  spoilers: false, reversers: false, braking: 0.1, autobrakeMs2: 0, rolling: 0.1,
  flareM: 3, flarePitchRate: 6, tailStrike: 12, autopilotClimbMs: 0.8,
  landing: { sink: 2.5, firm: 1.2, roll: 9, pitch: [-4, 14], speed: 22, slope: 0.15 },
};

/** Where it comes apart, as its model's file has it (`ModelBreaks`). */
const WING_ROOT = 2.2;
const TAIL = -1.62;

const PIECES: Structure["pieces"] = {
  leftWing: { centre: [0, -4.2, -0.3], root: [0, -WING_ROOT, -0.3], terminal: 9, kick: [-1.5, -2.5, -2] },
  rightWing: { centre: [0, 4.2, -0.3], root: [0, WING_ROOT, -0.3], terminal: 9, kick: [-1.5, 2.5, -2] },
  tail: { centre: [-2.5, 0, 0], root: [TAIL, 0, 0], terminal: 7, kick: [-2.5, 0, -1.5] },
} satisfies Record<string, PiecePlace>;

/** What breaks it: spruce, wire and cloth, braced to some five times its weight; its can of petrol is too small for a blaze. */
export const FLYER_STRUCTURE: Structure = {
  weightN: MASS_KG * 9.81, wingM2: WING_M2, cySlip: CY_SLIP,
  loadLimit: { clean: [-2, 3.5], flaps: [-2, 3.5] }, loadUltimate: { clean: [-3, 6], flaps: [-3, 6] },
  vmoMs: VMO_MS, flutter: [VMO_MS + 5, 1], certain: [VMO_MS + 11, 1.1], breakup: [VMO_MS + 17, 1.2],
  finLimitG: 0.9, flapLimitMs: always(Infinity), gearLimitMs: Infinity,
  // The rudder goes with the wires that worked it. The elevator is its nose, and the wings are its ailerons: those stay.
  surfaces: {
    rudder: {
      part: "rudder", centre: [-2.63, 0, -0.1], side: 0,
      trailing: ["rudder.cableRight.a", "rudder.cableRight.b", "rudder.cableLeft.a", "rudder.cableLeft.b"],
    },
  },
  wingTip: [0, 6.1, 0.4], engine: null, finTop: [-2.6, 0, -0.95],
  pieces: PIECES, lyingM: 0.4, burns: false, gives: false, violent: { sink: 12, speed: [18, 40], slope: 35 },
};

/** The pilot's eye: lying on the lower wing left of the engine, the head up, the elevator ahead. */
export const FLYER_SEAT: Vec3 = [0.98, -0.5, 0.17];
/** How far under the middle the skids reach, and the lower wing with the skids broken off, metres. */
export const FLYER_SKIDS_M = 1.11;
export const FLYER_BELLY_M = 0.75;

/** The propellers: about 350 turns a minute at full power, a third of that with the engine idling. */
export const FLYER_PROPELLERS: FanSpeeds = { idle: 700, full: 2100, blades: 2 };

/** A flat face as seen from the pilot's place: from `left` to `right` across, `top` to `bottom` down, standing at `forward`. */
const facing = (forward: number, left: number, right: number, top: number, bottom: number): [Vec3, Vec3, Vec3, Vec3] => (
  [[forward, left, top], [forward, right, top], [forward, right, bottom], [forward, left, bottom]]
);

/** What a hand is put on: the elevator's lever, which takes the cradle's roll with it. */
export const FLYER_CONTROLS = {
  elevatorLever: { faces: [{ corners: facing(1.18, -0.77, -0.67, 0.26, 0.56), height: 0.1 }], hold: "stick" },
} satisfies Record<string, CockpitControl>;
