/**
 * The aircraft's own lights, once it is dark: the flight deck's flood light
 * over a panel that would otherwise be black, the navigation lights (red on
 * the left wingtip, green on the right, white at the tail), the red beacon
 * that flashes about once a second, the white strobes' double flash, and
 * the landing lights: a pool of light on the ground ahead when low, and a
 * glow in the cloud or rain they shine into.
 *
 * A trial (settings.ts `aircraftLights`), with no switch of its own yet. It
 * goes by the same dark as the towns' lamps (night.ts `lamps`): nothing by
 * day, nothing without the real night, and nothing on an aircraft without
 * electric lights (the Flyer has no `lamps`).
 *
 * The numbers are worked out here; the aircraft's renderer draws the lamps
 * and the flood (layers/aircraftRenderer.ts), the weather's pass the glow in
 * cloud (layers/weatherPass.ts), and the ground's light the pool
 * (groundLight.ts). Their shaders do the beam's sums as `beamShare` and
 * `poolLight` do (`BEAM_GLSL`).
 */
import type { FlightLight, Rgb } from "./light";
import { apply, rotation, type Attitude, type Eye, type Vec3 } from "./view";

/** A light on the airframe that is seen as a point: a navigation light, the beacon, a strobe, a landing light. */
export type LampKind = "nav" | "beacon" | "strobe" | "landing";

export interface Lamp {
  kind: LampKind;
  /** Where it is, metres in the aircraft's frame: forward, right, down. */
  at: Vec3;
  colour: Rgb;
  /** The way it shines, a unit vector in that frame, and the cosine of how far off that way it is still seen; all round where not said. */
  face?: Vec3;
  spread?: number;
  /** How far round it it lights the airframe, metres. */
  reach: number;
}

/** An aircraft's lights: the lamps, and where its landing lights' beam starts and which way it goes, in its own frame. */
export interface LampSet {
  lamps: readonly Lamp[];
  landing: { from: Vec3; axis: Vec3 };
}

const RADIANS = Math.PI / 180;
/** Level, `degrees` off the nose: to the right positive. */
const level = (degrees: number): Vec3 => [Math.cos(degrees * RADIANS), Math.sin(degrees * RADIANS), 0];

const RED: Rgb = [1, 0.08, 0.04];
const GREEN: Rgb = [0.1, 1, 0.45];
const WHITE: Rgb = [1, 1, 1];
const LANDING_WHITE: Rgb = [1, 0.95, 0.86];

/** The landing lights point this far below the fuselage's line, degrees: on an approach, a few degrees under the horizon. */
const LANDING_DOWN_DEG = 8;

/**
 * The airliner's, measured on its model (public/models/a320): the
 * navigation lights and strobes at the foot of each sharklet, the tail's
 * white light and strobe on the tail cone, the beacons on the crown and
 * under the belly, the landing lights under the wings outboard of the
 * engines. A navigation light is seen from ahead round to 110 degrees on
 * its own side, the tail's light over the 140 degrees behind.
 */
export const AIRLINER_LAMPS: LampSet = {
  lamps: [
    { kind: "nav", at: [-3.75, -17.05, -0.8], colour: RED, face: level(-55), spread: Math.cos(62 * RADIANS), reach: 2 },
    { kind: "nav", at: [-3.75, 17.05, -0.8], colour: GREEN, face: level(55), spread: Math.cos(62 * RADIANS), reach: 2 },
    { kind: "nav", at: [-20.25, 0, -1.05], colour: WHITE, face: [-1, 0, 0], spread: Math.cos(75 * RADIANS), reach: 1.5 },
    { kind: "strobe", at: [-4, -17.1, -0.85], colour: WHITE, reach: 5 },
    { kind: "strobe", at: [-4, 17.1, -0.85], colour: WHITE, reach: 5 },
    { kind: "strobe", at: [-20.3, 0, -0.9], colour: WHITE, reach: 3 },
    { kind: "beacon", at: [-1.5, 0, -2.3], colour: RED, reach: 4 },
    { kind: "beacon", at: [-1, 0, 2.5], colour: RED, reach: 4 },
    { kind: "landing", at: [1.2, -7.6, 1.15], colour: LANDING_WHITE, face: [1, 0, 0], spread: Math.cos(35 * RADIANS), reach: 3 },
    { kind: "landing", at: [1.2, 7.6, 1.15], colour: LANDING_WHITE, face: [1, 0, 0], spread: Math.cos(35 * RADIANS), reach: 3 },
  ],
  landing: { from: [1.2, 0, 1.15], axis: [Math.cos(LANDING_DOWN_DEG * RADIANS), 0, Math.sin(LANDING_DOWN_DEG * RADIANS)] },
};

/** How dark it is for the lights, 0 to 1: as far as the towns' lamps have come on (night.ts), none without the real night. */
export const darkness = (light: Pick<FlightLight, "night">): number => light.night?.lamps ?? 0;

/** How long the beacon takes to come round, and the strobes to flash again, seconds. */
export const BEACON_S = 1;
export const STROBE_S = 1.2;
/** How long one flash of each lasts, seconds; and how long after the strobes' first their second comes. */
const BEACON_FLASH_S = 0.14;
const STROBE_FLASH_S = 0.045;
const STROBE_AGAIN_S = 0.12;

const smooth = (value: number) => {
  const t = Math.min(Math.max(value, 0), 1);
  return t * t * (3 - 2 * t);
};

/** A flash `length` long from `at` on a clock that comes round every `period`, rising and falling over a fifth of it each way. */
function flash(seconds: number, period: number, length: number, at = 0): number {
  const t = (((seconds - at) % period) + period) % period;
  const edge = length * 0.2;
  return Math.min(smooth(t / edge), smooth((length - t) / edge));
}

/** The beacon's red, 0 to 1, `seconds` into a flight: once a second, a seventh of a second long. */
export const beaconAt = (seconds: number): number => flash(seconds, BEACON_S, BEACON_FLASH_S);

/**
 * The strobes' white, 0 to 1: two quick flashes an eighth of a second
 * apart, every 1.2 seconds, half a second after the beacon. Each is long
 * enough to be seen in some frame at thirty a second.
 */
export const strobeAt = (seconds: number): number => Math.max(
  flash(seconds, STROBE_S, STROBE_FLASH_S, 0.5), flash(seconds, STROBE_S, STROBE_FLASH_S, 0.5 + STROBE_AGAIN_S),
);

/** How far the landing lights are on, 0 to 1: with the gear down, or low, below about 600 metres over the ground; gently either way. */
export function landingOn(gear: number, overGroundM: number | null): number {
  const low = overGroundM === null ? 0 : smooth((650 - overGroundM) / 100);
  return Math.max(Math.min(Math.max(gear, 0), 1), low);
}

const BEAM_CORE = Math.cos(6 * RADIANS);
const BEAM_EDGE = Math.cos(15 * RADIANS);

/** The landing lights' beam: how much of it goes along a way at `cosine` from its axis, all of it within 6 degrees and none past 15. */
export function beamShare(cosine: number): number {
  return smooth((cosine - BEAM_EDGE) / (BEAM_CORE - BEAM_EDGE));
}

/**
 * So that from 60 metres up (90 as the map draws heights) the ground 700
 * metres ahead, the nearest a pilot sees over the nose, has two thirds of
 * the day's light; and from 600 metres up none of it more than a thirtieth.
 */
const POOL_STRENGTH = 1e6;

/**
 * The light the landing lights put on flat ground, against the light a
 * picture of the ground is drawn in by day, from a point `distance` off and
 * `below` under them (metres as the map draws them), at `cosine` off the
 * beam's axis: by the square of the distance, and by how steeply it falls
 * on the ground; less by that than the light would be, or a pool seen over
 * the nose from low down would hardly be lit at all.
 */
export function poolLight(distance: number, below: number, cosine: number): number {
  if (!(below > 0)) return 0;
  return (POOL_STRENGTH * beamShare(cosine) * Math.sqrt(below / Math.max(distance, 1))) / (distance * distance + 1);
}

/** The same in GLSL, for the shaders: `beamShare` and `poolLight`. */
export const BEAM_GLSL = `
float beamShare(float cosine) {
  return smoothstep(${BEAM_EDGE.toFixed(6)}, ${BEAM_CORE.toFixed(6)}, cosine);
}
float poolLight(float apart, float below, float cosine) {
  if (below <= 0.0) return 0.0;
  return ${POOL_STRENGTH.toFixed(1)} * beamShare(cosine) * sqrt(below / max(apart, 1.0)) / (apart * apart + 1.0);
}
`;

/** The flood on the flight deck when it is dark, as a light: a dim, warm lamp. */
export const FLOOD: Rgb = [0.22, 0.175, 0.125];
/** How bright the screens are at night, as a crew turns them down. */
export const SCREENS_AT_NIGHT = 0.8;

/** The lights as one frame has them. */
export interface LampsNow {
  /** How dark it is, 0 to 1 (`darkness`): every light here is that much of itself. */
  dark: number;
  set: LampSet;
  /** How bright each kind is, 0 to 1: the beacon and the strobes in their flashes, the landing lights as `landingOn`. */
  beacon: number;
  strobe: number;
  landing: number;
}

/**
 * The lights now, `seconds` into the flight: none on an aircraft without
 * any, nor by day. A reader who asked for less motion has the beacon
 * steady and dim and the strobes off, instead of flashing.
 */
export function lampsNow(
  set: LampSet | null, light: Pick<FlightLight, "night">, seconds: number, gear: number, overGroundM: number | null, still = false,
): LampsNow | null {
  const dark = darkness(light);
  if (!set || dark <= 0.001) return null;
  return {
    dark, set,
    beacon: still ? 0.25 : beaconAt(seconds),
    strobe: still ? 0 : strobeAt(seconds),
    landing: landingOn(gear, overGroundM),
  };
}

/** How bright a lamp of a kind is now, 0 to 1: the navigation lights steady. */
export function lampLevel(now: LampsNow, kind: LampKind): number {
  return now.dark * (kind === "nav" ? 1 : kind === "beacon" ? now.beacon : kind === "strobe" ? now.strobe : now.landing);
}

/**
 * The landing lights' beam as the ground's light takes it: where it starts
 * from the eye and which way it goes, metres east, north and up as the map
 * draws them, and how bright it is.
 */
export interface GroundBeam {
  from: Vec3;
  axis: Vec3;
  strength: number;
}

/** What the ground's light reads each frame (groundLight.ts); the pilot sets it as it places the eye. None while the beam is off. */
export const groundBeam: { now: GroundBeam | null } = { now: null };

/** The beam over the ground for an aircraft standing so, seen from `eye` (`Eye`'s place from the aircraft); none with the landing lights off. */
export function beamOverGround(now: LampsNow | null, attitude: Attitude, eye: Pick<Eye, "north" | "east" | "up">): GroundBeam | null {
  const strength = now ? now.dark * now.landing : 0;
  if (!now || strength <= 0.001) return null;
  const turn = rotation(attitude);
  const [north, east, down] = apply(turn, now.set.landing.from);
  const [axisNorth, axisEast, axisDown] = apply(turn, now.set.landing.axis);
  return { from: [east - eye.east, north - eye.north, -down - eye.up], axis: [axisEast, axisNorth, -axisDown], strength };
}

/** How far round each kind of lamp its glare reaches when it is at its brightest, pixels of a picture 720 high. */
const GLARE_PX: Record<LampKind, number> = { nav: 13, beacon: 26, strobe: 46, landing: 40 };

/**
 * A lamp as the aircraft's renderer draws it: where, its colour at its
 * brightness now, which way it shines and how wide (a spread under -1 for
 * all round), how far it lights the airframe, and its glare.
 */
export interface LampShown {
  at: Vec3;
  colour: Rgb;
  face: Vec3;
  spread: number;
  reach: number;
  glare: number;
}

/** The lights as the aircraft's renderer draws them: the flood on the flight deck, how bright the screens are, and the lamps that are on. */
export interface LampsShown {
  flood: Rgb;
  screens: number;
  lamps: LampShown[];
}

/** What the aircraft's renderer is handed of the lights now. */
export function lampsShown(now: LampsNow): LampsShown {
  const lamps: LampShown[] = [];
  for (const lamp of now.set.lamps) {
    const level = lampLevel(now, lamp.kind);
    if (level < 0.003) continue;
    lamps.push({
      at: lamp.at, colour: [lamp.colour[0] * level, lamp.colour[1] * level, lamp.colour[2] * level],
      face: lamp.face ?? [1, 0, 0], spread: lamp.face ? lamp.spread ?? 0 : -2, reach: lamp.reach, glare: GLARE_PX[lamp.kind] * Math.sqrt(level),
    });
  }
  return {
    flood: [FLOOD[0] * now.dark, FLOOD[1] * now.dark, FLOOD[2] * now.dark],
    screens: 1 - (1 - SCREENS_AT_NIGHT) * now.dark,
    lamps,
  };
}

/**
 * The lights as the cloud round the aircraft takes them (layers/weatherPass.ts):
 * the landing lights' beam, and the flashes of the beacon and the strobes,
 * each where it is in the aircraft's frame with its colour now. The steady
 * navigation lights are too faint to light cloud that can be seen.
 */
export interface LampsInCloud {
  beam: { from: Vec3; axis: Vec3; colour: Rgb };
  flashes: Array<{ at: Vec3; colour: Rgb }>;
}

/** The most flashes the cloud is lit by at once. */
export const CLOUD_FLASHES = 6;

/** What the weather's pass is handed of the lights now. */
export function lampsInCloud(now: LampsNow): LampsInCloud {
  const landing = now.dark * now.landing;
  const flashes: LampsInCloud["flashes"] = [];
  for (const lamp of now.set.lamps) {
    if (lamp.kind !== "beacon" && lamp.kind !== "strobe") continue;
    const level = lampLevel(now, lamp.kind);
    if (level < 0.003 || flashes.length >= CLOUD_FLASHES) continue;
    flashes.push({ at: lamp.at, colour: [lamp.colour[0] * level, lamp.colour[1] * level, lamp.colour[2] * level] });
  }
  const { from, axis } = now.set.landing;
  return { beam: { from, axis, colour: [LANDING_WHITE[0] * landing, LANDING_WHITE[1] * landing, LANDING_WHITE[2] * landing] }, flashes };
}

/**
 * How much of a lamp that shines `face`'s way, seen while it shines that far
 * off it (`spread`, a cosine), is seen from `toEye` (a unit vector from the
 * lamp): all of it inside, none a little outside, and all of a lamp that
 * shines all round (a spread under -1). The aircraft's lamp shader does the
 * same sum.
 */
export function lampSeen(face: Readonly<Vec3>, spread: number, toEye: Readonly<Vec3>): number {
  if (spread < -1) return 1;
  return smooth((face[0] * toEye[0] + face[1] * toEye[1] + face[2] * toEye[2] - (spread - 0.12)) / 0.16);
}

/**
 * Another aircraft's lights, as points, by night (layers/trafficPass.ts):
 * where each is as a share of the half-length, half-span and half-height of
 * the airliner's light model (the same airliner, `a320-light.bin`'s
 * extent), which way it shines, and what it is to the traffic's light
 * shader: 0 is the strobe every aircraft far off is drawn as, by day too.
 */
export const TRAFFIC_LAMP = { red: 1, green: 2, white: 3, beacon: 4, strobe: 5 } as const;
const LIGHT_MODEL_EXTENT: Vec3 = [21.099, 17.9319, 8.4886];
export const TRAFFIC_LAMPS: ReadonlyArray<{ at: Vec3; kind: number; face: Vec3; spread: number }> = AIRLINER_LAMPS.lamps
  .filter(({ kind }) => kind !== "landing")
  .map(({ kind, at, colour, face, spread }) => ({
    at: [at[0] / LIGHT_MODEL_EXTENT[0], at[1] / LIGHT_MODEL_EXTENT[1], at[2] / LIGHT_MODEL_EXTENT[2]] as Vec3,
    kind: kind === "strobe" ? TRAFFIC_LAMP.strobe : kind === "beacon" ? TRAFFIC_LAMP.beacon
      : colour === RED ? TRAFFIC_LAMP.red : colour === GREEN ? TRAFFIC_LAMP.green : TRAFFIC_LAMP.white,
    face: face ?? [1, 0, 0],
    spread: face ? spread ?? 0 : -2,
  }));
