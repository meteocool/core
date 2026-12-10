/**
 * The weather a flight is in, as it goes past the eye: drizzle, rain and heavy
 * rain, snow, sleet, graupel, hail and ice crystals, each as itself, shreds of
 * cloud, and lightning bolts. (What is on the glass, ice and snow built up
 * there too, is the aircraft's renderer's: on the windows themselves.)
 *
 * Each kind has its own look. Drizzle is fine, dense and slow. Rain is
 * slanted and lengthened by how fast the aircraft goes through it, in a few
 * depths and sizes. Heavy rain adds sheets and curtains that sweep past and
 * closes the view in. Snow is flakes that tumble and sway, sleet and graupel
 * hard pellets, hail stones as large as the data says, which bounce off the
 * nose. When lightning lights the drops they are frozen where they hang: short
 * and bright, not streaks. How much of each there is, and what size the hail
 * is, is `WeatherView.falling` (lib/studio/flight/precipitation.ts).
 *
 * A bolt is drawn from its stepped leader to its return stroke and its
 * re-strikes: a white-hot core laid over everything, a blue glow added round
 * it and a violet haze round that, mostly added light with a little tint laid
 * over, which is what lets it be seen against white cloud at all. Thicker and brighter the nearer it is, the branches
 * thinning to their tips; what is inside the cloud is the haze alone, wider,
 * and the cloud and rain between the eye and it take their share. A flash
 * that a close strike leaves on the eye, a dark blotch, is drawn over the
 * whole picture.
 *
 * And behind the engines, where the air is cold enough to freeze their
 * exhaust, a condensation trail each.
 *
 * And the cloud itself, round the eye: a veil over the world, which the
 * rain and the shreds go past in front of.
 *
 * Drawn into the 3D map's picture over the world and under the aircraft
 * (aircraftLayer.ts), so from the cockpit it is seen through the windows and
 * hidden by the panel, as the weather outside is. From outside, what goes
 * past is drawn after the aircraft instead (`drawNear`), in front of it
 * where it is nearer and hidden by it where it is not, with shreds of cloud
 * streaming between the eye and the aircraft: in cloud it is flown through
 * the cloud, not in a clear bubble of its own. Like the aircraft, it is
 * not in the map's coordinates: everything is metres in the aircraft's own
 * frame (forward, right, down), taken straight to the camera.
 *
 * Nothing here remembers a particle. Each has a home in a box round the eye,
 * made up from its number, and all of them are carried through the box, and
 * round it, by how far the air has gone past (`travel`) and how far each kind
 * has fallen since the flight began; the box goes with the eye. So ten
 * thousand of them cost a few uniforms a frame, and a change of speed or of
 * view moves none of them by a jump. The only thing remembered is how far
 * each kind has fallen, a vector a kind.
 */
import { perspective } from "../lib/studio/flight/view";
import type { Vec3 } from "../lib/studio/flight/view";
import { cloudColour } from "../lib/studio/flight/glass";
import type { Fidelity } from "../lib/studio/flight/fidelity";
import { DRY, FALL_SPEED, hailFallSpeed } from "../lib/studio/flight/precipitation";
import type { Falling } from "../lib/studio/flight/precipitation";

/** What a layer of streaks is of, which is also what its fall is counted under. */
type Of = "drizzle" | "rain" | "heavy" | "snow" | "sleet" | "graupel" | "hail" | "ice";

/** One kind of thing falling past: how many, how long and thick a streak, what colour. */
interface Fall {
  of: Of;
  /** How many there are when there is as much of it as there can be. */
  count: number;
  /** The box round the eye they fill: metres forward, across and down. */
  box: Vec3;
  /** How long the eye holds a streak, seconds: its length is this times the air's speed, up to `longest` metres. */
  exposure: number;
  longest: number;
  /** Half a streak's width, metres; it is never drawn thinner than a pixel or so. */
  width: number;
  colour: Vec3;
  alpha: number;
  seed: number;
  /** How much larger and smaller than the middle size they come, 0 to 1. */
  variety: number;
  /** How far they sway from side to side, metres: flakes tumble. */
  sway: number;
  /** How much each is lit on one side like a ball, 0 to 1; streaks of water are not. */
  shade: number;
  /** Only with high fidelity, and then by how much of its extra work there is room for. */
  high?: boolean;
}

const RAIN: Fall = {
  of: "rain", count: 5200, box: [70, 44, 30], exposure: 1 / 110, longest: 2.4, width: 0.0025, colour: [0.78, 0.83, 0.9], alpha: 0.26,
  seed: 1, variety: 0.8, sway: 0, shade: 0,
};
/** Rain a good way off: fewer, wider, fainter, in a box that reaches far, so the rain has depth. */
const RAIN_FAR: Fall = { ...RAIN, count: 1800, box: [240, 160, 100], longest: 6, width: 0.005, alpha: 0.13, seed: 12 };
/** Rain in between, and large drops, for high fidelity. */
const RAIN_MID: Fall = { ...RAIN, count: 3600, box: [130, 86, 54], longest: 3.6, width: 0.0035, alpha: 0.18, seed: 17, high: true };
/** Drizzle: a mist of tiny beads, many and close, hardly drawn out at all. */
const DRIZZLE: Fall = {
  of: "drizzle", count: 9000, box: [40, 28, 20], exposure: 1 / 500, longest: 0.16, width: 0.0009, colour: [0.84, 0.88, 0.94], alpha: 0.3,
  seed: 11, variety: 0.3, sway: 0.05, shade: 0,
};
/** Heavy rain on top of the rain: big drops, close and thick. */
const HEAVY: Fall = {
  of: "heavy", count: 4200, box: [60, 40, 26], exposure: 1 / 90, longest: 3.2, width: 0.0038, colour: [0.74, 0.8, 0.88], alpha: 0.32,
  seed: 13, variety: 1, sway: 0, shade: 0,
};
const SNOW: Fall = {
  of: "snow", count: 3200, box: [44, 30, 24], exposure: 1 / 60, longest: 0.35, width: 0.015, colour: [0.97, 0.98, 1], alpha: 0.8,
  seed: 14, variety: 0.9, sway: 0.4, shade: 0.25,
};
/** Sleet: wet flakes, grey and half melted, that sway a little, and drops of rain among them (`SLEET_DROPS`). */
const SLEET: Fall = {
  of: "sleet", count: 1600, box: [44, 30, 24], exposure: 1 / 60, longest: 0.7, width: 0.0055, colour: [0.74, 0.79, 0.86], alpha: 0.42,
  seed: 15, variety: 0.7, sway: 0.18, shade: 0.35,
};
const SLEET_DROPS: Fall = { ...RAIN, of: "sleet", count: 3200, alpha: 0.3, seed: 18 };
/** Graupel: small soft white pellets, round and hard-edged, which bounce off the nose (`thrownBack`). */
const GRAUPEL: Fall = {
  of: "graupel", count: 2400, box: [44, 30, 24], exposure: 1 / 320, longest: 0.22, width: 0.0042, colour: [0.97, 0.98, 1], alpha: 0.92,
  seed: 16, variety: 0.35, sway: 0.02, shade: 1,
};
const HAIL: Fall = {
  of: "hail", count: 900, box: [50, 36, 26], exposure: 1 / 260, longest: 0.9, width: 0.008, colour: [1, 1, 1], alpha: 0.75,
  seed: 2, variety: 0.5, sway: 0, shade: 1,
};
const ICE: Fall = {
  of: "ice", count: 3000, box: [60, 40, 30], exposure: 1 / 400, longest: 0.5, width: 0.0035, colour: [0.95, 0.97, 1], alpha: 0.42,
  seed: 3, variety: 0.6, sway: 0.1, shade: 0,
};

/** Shreds of cloud: this many soft patches in a box this large, each this many metres across at most. */
const WISPS = { count: 56, box: [640, 360, 240] as Vec3, size: 110 };
/** And smaller ones, seen from outside, round the way from the eye to the aircraft: close enough to go past between them. */
const SHREDS = { count: 64, box: [170, 110, 70] as Vec3, size: 17 };
/** Curtains of heavy rain: sheets this large (metres across and down) in a box this large, so many at most. */
const CURTAINS = { count: 6, high: 10, box: [150, 90, 60] as Vec3, size: [26, 48] as const };
/** Stones, pellets and spray thrown back off the nose: how many at most, with high fidelity how many more. */
const BOUNCES = { hail: [70, 190], spray: [90, 160], graupel: [60, 140] } as const;

/** How long a condensation trail is drawn, metres: as far back as it reads as one from beside the aircraft. */
const TRAIL_M = 620;

/** How fast a kind falls, m/s: of the data's own hail size for hail. */
function fallSpeedOf(of: Of, falling: Falling): number {
  return of === "hail" ? hailFallSpeed(falling.hailMm || 10) : FALL_SPEED[of];
}

/** A layer that is drawn this frame: what it is, how much of it there is, and so how many of it are drawn. */
export interface Drawn {
  layer: Fall;
  amount: number;
  count: number;
}

/**
 * Which layers of streaks are drawn for what is falling, and how many of
 * each. The cheap layers always; the dear ones (a layer between rain near and
 * far, and more of everything) only with high fidelity, by how much of it
 * there is room for (`Fidelity.extra`).
 */
export function streakLayers(falling: Falling, fidelity: Fidelity): Drawn[] {
  const wanted: Array<[Fall, number]> = [
    [DRIZZLE, falling.drizzle],
    [RAIN, falling.rain],
    [RAIN_FAR, falling.rain],
    [RAIN_MID, falling.rain],
    [HEAVY, falling.rain * falling.heavy],
    [SNOW, falling.snow],
    [SLEET, falling.sleet],
    [SLEET_DROPS, falling.sleet],
    [GRAUPEL, falling.graupel],
    [HAIL, falling.hail],
    [ICE, falling.ice],
  ];
  const out: Drawn[] = [];
  for (const [layer, amount] of wanted) {
    if (amount <= 0.01 || (layer.high && !fidelity.high)) continue;
    const scale = layer.high ? fidelity.extra : 1 + 0.5 * fidelity.extra;
    const count = Math.round(layer.count * scale * Math.min(amount, 1));
    if (count > 0) out.push({ layer, amount, count });
  }
  return out;
}

/** One line of a lightning bolt: where it runs, in the aircraft's frame, and how bright it is this frame, 0 to 1. */
export interface Bolt {
  points: Vec3[];
  brightness: number;
  /** How far down the whole bolt each point is, 0 to 1 (lightning.ts `BoltPath.along`); evenly along the line where not said. */
  along?: number[];
  /** How many forks deep this line is: 0 the channel, then thinner. */
  generation?: number;
  /** How much of the bolt the leader has reached, 0 to 1: all of it where not said. */
  reveal?: number;
  /** How thick it is drawn against the middle, from how near it is: 1 where not said. */
  thickness?: number;
  /** How wide it is at each point against the channel, 0 to 1 (lightning.ts `BoltPath.taper`): 1 where not said. */
  taper?: number[];
  /** How far inside the cloud each point is, 0 to 1 (lightning.ts `buriedOf`): a glow there, not a line. None where not said. */
  buried?: number[];
}

/** The weather to draw this frame. */
export interface WeatherView {
  /** The aircraft's frame to the camera's (see `Eye.modelView`), the lens, and where the eye is in that frame. */
  modelView: ArrayLike<number>;
  fov: number;
  eye: Vec3;
  /**
   * How far the air has gone past the aircraft since the flight began, metres, in its frame; and which way it goes now, m/s.
   * With `falling` this is the aircraft's own motion alone; what falls is added here, kind by kind.
   */
  travel: Vec3;
  air: Vec3;
  /** How much of each there is, 0 to 1. With `falling` these three are not read. */
  rain: number;
  hail: number;
  ice: number;
  /** What is falling, of which kind and how hard (lib/studio/flight/precipitation.ts). Where not given, `rain`, `hail` and `ice` are all there is. */
  falling?: Falling;
  /** The flight's clock, seconds: what the fall, the tumble of flakes and what bounces off the nose are counted from. */
  time?: number;
  /** Which way is down, a unit vector in the aircraft's frame. Straight down it where not said. */
  down?: Vec3;
  /** Where the nose is, in the aircraft's frame: where hail bounces and heavy rain sprays. None where not said. */
  nose?: Vec3;
  wisps: number;
  bolts: Bolt[];
  /** Seen from outside: what goes past nearer than the aircraft is drawn over it, by `drawNear`. */
  outside: boolean;
  /** Shreds of cloud going past between the eye and the aircraft, from outside, 0 to 1. */
  shreds: number;
  /** How far cloud round the eye hides the world, 0 to 1; and lightning on the glass, 0 to 1. */
  veil: number;
  flash: number;
  /** What a close strike leaves on the eye, 0 to 1: a dark blotch, fading. None where not said. */
  afterimage?: number;
  /** How green-black the light is under a hail core, 0 to 1. None where not said. */
  hailTint?: number;
  /** How light the sky is, 0 to 1 (lib/studio/flight/glass.ts): the cloud round the eye is a storm's grey, not white, where it is dark. All of it where not said. */
  sky?: number;
  /** Condensation trails: where each begins, in the aircraft's frame, and how much of one there is, 0 to 1. */
  trails: { from: Vec3[]; strength: number };
  /** What this frame's drawing may spend (lib/studio/flight/fidelity.ts): `STANDARD` where no flight is behind it. */
  fidelity: Fidelity;
}

/** What is falling this frame, from the view: its own where it has one, else what `rain`, `hail` and `ice` make of it. */
export function fallingIn(view: Pick<WeatherView, "falling" | "rain" | "hail" | "ice">): Falling {
  if (view.falling) return view.falling;
  return { ...DRY, rain: view.rain, hail: view.hail, ice: view.ice, hailMm: view.hail > 0 ? 10 : 0 };
}

/**
 * A streak's capsule, drawn along where it goes: round at both ends, brighter
 * at its head than its tail, and a ball (lit on one side) for a pellet.
 */
const STREAK_VERTEX = `#version 300 es
uniform mat4 uModelView;
uniform mat4 uProjection;
uniform vec3 uEye;
uniform vec3 uBox;
uniform vec3 uTravel;
uniform vec3 uStreak;
uniform float uWidth;
uniform float uSeed;
uniform float uTime;
uniform float uSway;
uniform float uVariety;
out vec2 vLocal;
out float vLen;
out float vFade;
out float vSpin;
vec3 home(float n) {
  return fract(sin(vec3(n * 12.9898 + uSeed, n * 78.233 + uSeed * 1.7, n * 37.719 + uSeed * 2.3)) * 43758.5453);
}
void main() {
  int corner = gl_VertexID % 6;
  // Two triangles of a strip along the streak: its tail and its head, one side and the other.
  float along = (corner == 1 || corner == 2 || corner == 4) ? 1.0 : 0.0;
  float across = (corner == 2 || corner == 4 || corner == 5) ? 1.0 : -1.0;
  vec3 h = home(float(gl_VertexID / 6));
  vec3 place = fract(h + uTravel / uBox) - 0.5;
  // Sizes come in a spread, most of them small and a few large.
  float r = fract(h.x * 91.7 + h.y * 13.3);
  float size = mix(1.0, 0.5 + 1.2 * r * r, uVariety);
  // Flakes sway and glint as they turn.
  vec3 sway = uSway * vec3(sin(uTime * 1.7 + h.x * 40.0), sin(uTime * 2.3 + h.y * 40.0) * 0.6, cos(uTime * 1.3 + h.z * 40.0));
  vec3 world = place * uBox + uEye + sway;
  vec3 from = (uModelView * vec4(world, 1.0)).xyz;
  vec3 to = (uModelView * vec4(world + uStreak * (0.7 + 0.3 * size), 1.0)).xyz;
  vec3 middle = (from + to) * 0.5;
  float far = max(-middle.z, 0.0);
  // Half a streak's width: no thinner than about a pixel is at that distance.
  float radius = max(uWidth * size, far * 0.00038);
  vec3 line = to - from;
  float span = length(line);
  vec3 dir = span > 1e-5 ? line / span : vec3(0.0, -1.0, 0.0);
  // Across the streak and facing the eye.
  vec3 side = normalize(cross(dir, middle) + vec3(1e-6, 0.0, 0.0));
  vec3 at = from + dir * (along * (span + radius) - (1.0 - along) * radius) + side * across * radius;
  vec3 edge = abs(place) * 2.0;
  // Faded where it comes into the box and goes out of it, and right in front of the eye, where it would be a slab.
  vFade = (1.0 - smoothstep(0.72, 1.0, max(edge.x, max(edge.y, edge.z)))) * smoothstep(1.2, 4.5, far);
  vLocal = vec2(along * (span / radius + 1.0) - (1.0 - along), across);
  vLen = span / radius;
  vSpin = uSway > 0.0 ? 0.65 + 0.35 * sin(uTime * 4.0 + h.z * 60.0) : 1.0;
  gl_Position = uProjection * vec4(at, 1.0);
}`;

/**
 * What bounces off the nose, as short streaks: stones and spray thrown out
 * and swept back by the air, over and over, each from its own start. The same
 * fragment as a streak's.
 */
const BOUNCE_VERTEX = `#version 300 es
uniform mat4 uModelView;
uniform mat4 uProjection;
uniform vec3 uNose;
uniform vec3 uAir;
uniform float uTime;
uniform float uRate;
uniform float uLife;
uniform float uWidth;
uniform float uSeed;
out vec2 vLocal;
out float vLen;
out float vFade;
out float vSpin;
vec3 home(float n) {
  return fract(sin(vec3(n * 12.9898 + uSeed, n * 78.233 + uSeed * 1.7, n * 37.719 + uSeed * 2.3)) * 43758.5453);
}
// Where a thing thrown from the nose is after so long: it starts at its own speed and is carried back by the air.
vec3 flown(vec3 thrown, float since) {
  float hold = 0.3;
  float k = hold * (1.0 - exp(-since / hold));
  return uNose + uAir * (since - k) + thrown * k;
}
void main() {
  int corner = gl_VertexID % 6;
  float along = (corner == 1 || corner == 2 || corner == 4) ? 1.0 : 0.0;
  float across = (corner == 2 || corner == 4 || corner == 5) ? 1.0 : -1.0;
  float id = float(gl_VertexID / 6);
  vec3 h = home(id);
  float t = uTime * uRate + h.x;
  float again = fract(t);
  vec3 r = home(id + floor(t) * 31.0 + 7.0);
  float since = again * uLife;
  // Out and up and to the sides of the nose, as off a curved surface.
  vec3 thrown = normalize(vec3(0.4 + r.x, (r.y - 0.5) * 2.4, -0.2 - r.z * 1.4)) * (3.0 + 8.0 * r.z);
  vec3 head = (uModelView * vec4(flown(thrown, since), 1.0)).xyz;
  vec3 tail = (uModelView * vec4(flown(thrown, max(since - 0.03, 0.0)), 1.0)).xyz;
  vec3 middle = (head + tail) * 0.5;
  float far = max(-middle.z, 0.0);
  float radius = max(uWidth * (0.6 + 0.8 * r.y), far * 0.00038);
  vec3 line = head - tail;
  float span = length(line);
  vec3 dir = span > 1e-5 ? line / span : vec3(0.0, -1.0, 0.0);
  vec3 side = normalize(cross(dir, middle) + vec3(1e-6, 0.0, 0.0));
  vec3 at = tail + dir * (along * (span + radius) - (1.0 - along) * radius) + side * across * radius;
  vFade = smoothstep(0.0, 0.06, again) * (1.0 - again) * smoothstep(1.0, 3.0, far);
  vLocal = vec2(along * (span / radius + 1.0) - (1.0 - along), across);
  vLen = span / radius;
  vSpin = 1.0;
  gl_Position = uProjection * vec4(at, 1.0);
}`;

const STREAK_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vLocal;
in float vLen;
in float vFade;
in float vSpin;
uniform vec4 uColour;
uniform float uShade;
out vec4 colour;
void main() {
  // The nearest point of the streak's line, and how far from it this one is, in widths.
  float on = clamp(vLocal.x, 0.0, vLen);
  vec2 q = vec2(vLocal.x - on, vLocal.y);
  float d = length(q);
  if (d >= 1.0) discard;
  float body = 1.0 - smoothstep(0.35, 1.0, d);
  // A head brighter than its tail.
  float head = mix(0.3, 1.0, vLen > 1e-3 ? on / vLen : 1.0);
  float alpha = uColour.a * vFade * vSpin * body * head;
  // A pellet is a ball, lit from above.
  float lit = mix(1.0, 0.62 + 0.5 * (0.5 - 0.5 * q.y) * (1.0 - d * d) + 0.2 * (1.0 - d), uShade);
  colour = vec4(uColour.rgb * lit * alpha, alpha);
}`;

const WISP_VERTEX = `#version 300 es
uniform mat4 uModelView;
uniform mat4 uProjection;
// Where the box of them stands: round the eye, or between it and the aircraft.
uniform vec3 uCentre;
uniform vec3 uBox;
uniform vec3 uTravel;
uniform float uSize;
out vec2 vAt;
out float vFade;
vec3 home(float n) {
  return fract(sin(vec3(n * 91.17 + 4.1, n * 27.93 + 8.3, n * 53.71 + 1.9)) * 43758.5453);
}
void main() {
  int corner = gl_VertexID % 6;
  vec2 at = vec2((corner == 1 || corner == 2 || corner == 4) ? 1.0 : -1.0, (corner == 2 || corner == 4 || corner == 5) ? 1.0 : -1.0);
  float id = float(gl_VertexID / 6);
  vec3 seed = home(id);
  vec3 place = fract(seed + uTravel / uBox) - 0.5;
  vec3 centre = (uModelView * vec4(place * uBox + uCentre, 1.0)).xyz;
  float size = uSize * (0.45 + 0.55 * fract(seed.x * 7.3 + seed.y * 3.1));
  vec3 edge = abs(place) * 2.0;
  vFade = (1.0 - smoothstep(0.6, 1.0, max(edge.x, max(edge.y, edge.z)))) * smoothstep(size * 0.3, size * 1.2, -centre.z);
  vAt = at;
  gl_Position = uProjection * vec4(centre + vec3(at * size, 0.0), 1.0);
}`;

const WISP_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
in float vFade;
uniform vec4 uColour;
out vec4 colour;
void main() {
  // A patch soft all the way to its edge, a little ragged.
  float r = dot(vAt, vAt);
  float ragged = 0.85 + 0.15 * sin(vAt.x * 9.0 + vAt.y * 7.0) * sin(vAt.y * 11.0 - vAt.x * 5.0);
  float alpha = uColour.a * vFade * exp(-r * 3.2) * ragged;
  colour = vec4(uColour.rgb * alpha, alpha);
}`;

/* A curtain of heavy rain: a tall sheet that stands up along the way down and
   turns to face the eye, drawn as streaks that run down it. */
const CURTAIN_VERTEX = `#version 300 es
uniform mat4 uModelView;
uniform mat4 uProjection;
uniform vec3 uCentre;
uniform vec3 uBox;
uniform vec3 uTravel;
uniform vec3 uDown;
uniform vec2 uSize;
out vec2 vAt;
out float vFade;
out float vId;
vec3 home(float n) {
  return fract(sin(vec3(n * 61.17 + 2.1, n * 17.93 + 6.3, n * 43.71 + 3.9)) * 43758.5453);
}
void main() {
  int corner = gl_VertexID % 6;
  vec2 at = vec2((corner == 1 || corner == 2 || corner == 4) ? 1.0 : -1.0, (corner == 2 || corner == 4 || corner == 5) ? 1.0 : -1.0);
  float id = float(gl_VertexID / 6);
  vec3 seed = home(id);
  vec3 place = fract(seed + uTravel / uBox) - 0.5;
  vec3 centre = (uModelView * vec4(place * uBox + uCentre, 1.0)).xyz;
  vec3 up = normalize((uModelView * vec4(-uDown, 0.0)).xyz);
  vec3 side = normalize(cross(up, centre) + vec3(1e-6, 0.0, 0.0));
  float wide = uSize.x * (0.6 + 0.8 * seed.x);
  float tall = uSize.y * (0.7 + 0.5 * seed.y);
  vec3 edge = abs(place) * 2.0;
  vFade = (1.0 - smoothstep(0.6, 1.0, max(edge.x, max(edge.y, edge.z)))) * smoothstep(wide * 0.4, wide * 1.6, -centre.z);
  vAt = at;
  vId = id + seed.z * 10.0;
  gl_Position = uProjection * vec4(centre + side * at.x * wide + up * at.y * tall, 1.0);
}`;

const CURTAIN_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
in float vFade;
in float vId;
uniform vec4 uColour;
uniform float uTime;
out vec4 colour;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  // Columns of streaks, each running down at its own pace in bands.
  float column = floor(vAt.x * 22.0 + vId * 3.0);
  float pace = 1.5 + 2.5 * hash(vec2(column, 1.0));
  float band = hash(vec2(column, floor(vAt.y * 4.0 + uTime * pace + vId)));
  float streak = smoothstep(0.35, 0.9, band);
  float edge = (1.0 - smoothstep(0.55, 1.0, abs(vAt.x))) * (1.0 - smoothstep(0.5, 1.0, abs(vAt.y)));
  float alpha = uColour.a * vFade * edge * (0.25 + 0.75 * streak);
  colour = vec4(uColour.rgb * alpha, alpha);
}`;

/**
 * The floats of a vertex of a bolt: from (3), to (3), corner (2), how far down at each end (2), forks deep (1),
 * reveal, thickness, brightness (3), width at each end (2), how buried at each end (2).
 */
export const BOLT_FLOATS = 18;

/* A bolt is a line of points; each stretch between two is a strip, widened in
   the camera's frame so that it is as wide on the screen near as far. */
const BOLT_VERTEX = `#version 300 es
layout(location = 0) in vec3 aFrom;
layout(location = 1) in vec3 aTo;
layout(location = 2) in vec2 aCorner;
layout(location = 3) in vec2 aSpan;
layout(location = 4) in float aGeneration;
layout(location = 5) in vec3 aLook;
layout(location = 6) in vec2 aTaper;
layout(location = 7) in vec2 aBuried;
uniform mat4 uModelView;
uniform mat4 uProjection;
uniform float uWidth;
// How much wider this layer is where the bolt is buried in cloud: 0 for the core.
uniform float uSpread;
// How thick the cloud and rain are round the eye, 0 to 1: they hide what is far.
uniform float uVeil;
out float vAcross;
out float vDown;
out float vReveal;
out float vBright;
out float vBuried;
out float vClear;
void main() {
  vec3 from = (uModelView * vec4(aFrom, 1.0)).xyz;
  vec3 to = (uModelView * vec4(aTo, 1.0)).xyz;
  vec3 at = mix(from, to, aCorner.x);
  vec3 side = normalize(cross(to - from, at) + vec3(1e-6, 0.0, 0.0));
  float buried = mix(aBuried.x, aBuried.y, aCorner.x);
  float taper = max(mix(aTaper.x, aTaper.y, aCorner.x), 0.05);
  at += side * aCorner.y * uWidth * aLook.y * taper * (1.0 + uSpread * buried) * max(-at.z, 1.0);
  vAcross = aCorner.y;
  vDown = mix(aSpan.x, aSpan.y, aCorner.x);
  vReveal = aLook.x;
  // A thin branch is fainter as well as thinner.
  vBright = aLook.z * mix(0.45, 1.0, taper);
  vBuried = buried;
  // The veil hides a bolt over about 1.5 km at its thickest.
  vClear = exp(-uVeil * length(at) / 1500.0);
  gl_Position = uProjection * vec4(at, 1.0);
}`;

const BOLT_FRAGMENT = `#version 300 es
precision highp float;
in float vAcross;
in float vDown;
in float vReveal;
in float vBright;
in float vBuried;
in float vClear;
uniform vec4 uColour;
// 0 for a sharp channel, 1 for a glow that fades out like a haze.
uniform float uSoft;
// 1 for the core, which is not seen at all where the cloud hides it; 0 for the glow round it, which is dimmed there only.
uniform float uCore;
// How much of what is behind it this layer covers: 0 adds its light, 1 lays it over.
uniform float uCover;
out vec4 colour;
void main() {
  // The leader has reached only so far down; beyond it there is nothing yet.
  float reached = 1.0 - smoothstep(vReveal, vReveal + 0.04, vDown);
  float across = abs(vAcross);
  // A flat white-hot middle with a quick edge, or a haze that fades out.
  float sharp = smoothstep(1.0, 0.35, across);
  float haze = exp(-across * across * 4.0) * (1.0 - across);
  float hidden = mix(0.35 * vBuried, vBuried, uCore);
  float k = min(mix(sharp, haze, uSoft) * uColour.a * vBright * reached * (1.0 - hidden) * vClear, 1.0);
  colour = vec4(uColour.rgb * k, k * uCover);
}`;

/**
 * How much of a far bolt the air round the eye hides, 0 to 1: the cloud's veil, or what is falling, whichever is
 * thicker. Rain hides a bolt a few kilometres off by half; a cloud, by much more.
 */
export function boltVeil(veil: number, falling: Falling): number {
  const falls = falling.rain + falling.drizzle * 0.6 + falling.snow * 1.5 + falling.sleet + falling.graupel + falling.hail * 0.8;
  return Math.min(Math.max(veil, Math.min(0.6, falls * 0.35)), 1);
}

/**
 * The layers a bolt is drawn in, outermost first: how wide against the distance (radians either side), how much of what is
 * there it covers (0 adds light to it, 1 lays the colour over it), how soft, whether it is the core, how much wider where
 * buried, the colour and strength. A haze that covered more would darken a bright sky round the bolt.
 */
const BOLT_LAYERS: ReadonlyArray<{
  width: number; cover: number; soft: number; core: number; spread: number; colour: Vec3; strength: number;
}> = [
  { width: 0.05, cover: 0.25, soft: 1, core: 0, spread: 2.5, colour: [0.5, 0.4, 1], strength: 0.4 },
  { width: 0.012, cover: 0, soft: 1, core: 0, spread: 3, colour: [0.55, 0.62, 1], strength: 0.6 },
  { width: 0.0028, cover: 1, soft: 0, core: 1, spread: 0, colour: [1, 0.99, 1], strength: 1 },
];

/** The vertices of every stretch of the bolts, six to a stretch, `BOLT_FLOATS` each. */
export function boltStrips(bolts: readonly Bolt[]): Float32Array {
  const corners = [[0, -1], [1, -1], [1, 1], [0, -1], [1, 1], [0, 1]];
  const stretches = bolts.reduce((sum, bolt) => sum + Math.max(bolt.points.length - 1, 0), 0);
  const out = new Float32Array(stretches * 6 * BOLT_FLOATS);
  let at = 0;
  for (const { points, along, generation = 0, reveal = 1, thickness = 1, brightness, taper, buried } of bolts) {
    for (let i = 0; i + 1 < points.length; i += 1) {
      const span = [along?.[i] ?? i / (points.length - 1), along?.[i + 1] ?? (i + 1) / (points.length - 1)];
      const widths = [taper?.[i] ?? 1, taper?.[i + 1] ?? 1];
      const hidden = [buried?.[i] ?? 0, buried?.[i + 1] ?? 0];
      for (const [toward, across] of corners) {
        out.set([...points[i], ...points[i + 1], toward, across, ...span, generation, reveal, thickness, brightness, ...widths, ...hidden], at);
        at += BOLT_FLOATS;
      }
    }
  }
  return out;
}

/* A condensation trail: a ribbon back from an engine, a strip to each of its
   stretches, widening and thinning as the exhaust spreads into the air. */
const TRAIL_STRETCHES = 28;
const TRAIL_VERTEX = `#version 300 es
uniform mat4 uModelView;
uniform mat4 uProjection;
uniform vec3 uFrom;
uniform float uLength;
uniform float uTime;
out float vAcross;
out float vAlong;
vec3 along(float s) {
  // Straight back, and a little unsteady the further it has drifted.
  float wander = s * s * 6.0;
  return uFrom + vec3(-uLength * s, sin(s * 9.0 + uTime * 0.7) * wander * 0.35, cos(s * 7.0 + uTime * 0.5) * wander * 0.25);
}
void main() {
  int corner = gl_VertexID % 6;
  float end = (corner == 1 || corner == 2 || corner == 4) ? 1.0 : 0.0;
  float across = (corner == 2 || corner == 4 || corner == 5) ? 1.0 : -1.0;
  float s = (float(gl_VertexID / 6) + end) / float(${TRAIL_STRETCHES});
  vec3 here = (uModelView * vec4(along(s), 1.0)).xyz;
  vec3 next = (uModelView * vec4(along(s + 0.01), 1.0)).xyz;
  vec3 side = normalize(cross(next - here, here) + vec3(1e-6, 0.0, 0.0));
  vAcross = across;
  vAlong = s;
  gl_Position = uProjection * vec4(here + side * across * (0.6 + 5.0 * sqrt(s)), 1.0);
}`;

const TRAIL_FRAGMENT = `#version 300 es
precision highp float;
in float vAcross;
in float vAlong;
uniform float uStrength;
out vec4 colour;
void main() {
  // Nothing right at the engine, where the exhaust has not yet frozen; then white, thinning away.
  float alpha = uStrength * 0.9 * smoothstep(0.02, 0.07, vAlong) * pow(max(1.0 - vAlong, 0.0), 1.2) * (1.0 - vAcross * vAcross);
  colour = vec4(vec3(0.97, 0.98, 1.0) * alpha, alpha);
}`;

/** One triangle over the whole picture. */
const FULL_VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vAt = corner * 2.0 - 1.0;
  gl_Position = vec4(vAt, 0.0, 1.0);
}`;

/** One colour over the whole picture: cloud round the eye, a flash. */
const WASH_FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 uColour;
out vec4 colour;
void main() { colour = uColour; }`;

/** What a bright flash leaves on the eye: a dark blotch with a faint violet rim, where it was looked at. */
const AFTERIMAGE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform float uAmount;
uniform float uAspect;
out vec4 colour;
void main() {
  vec2 p = (vAt - vec2(0.12, 0.06)) * vec2(uAspect, 1.0);
  float r = length(p);
  float blot = uAmount * (1.0 - smoothstep(0.1, 0.75, r));
  vec3 rim = mix(vec3(0.0, 0.02, 0.03), vec3(0.2, 0.06, 0.26), smoothstep(0.12, 0.5, r));
  colour = vec4(rim * blot, blot * 0.92);
}`;

function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      gl.deleteProgram(program);
      throw new Error(log ?? "weather shader");
    }
    gl.attachShader(program, shader);
    // Flagged for deletion, it lives on for as long as the program it is attached to does.
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(log ?? "weather program");
  }
  return program;
}

/** A length in a box, wrapped into it: `travel` grows for as long as a flight lasts, and a float does not. */
const wrapped = (travel: Vec3, box: Vec3): Vec3 => [0, 1, 2].map((axis) => ((travel[axis] % box[axis]) + box[axis]) % box[axis]) as Vec3;

export interface WeatherPass {
  /** What is beyond the aircraft: drawn before it. And from the cockpit, everything. */
  draw(view: WeatherView): void;
  /**
   * From outside, what goes past round the eye: drawn after the aircraft,
   * through its `range` (the near and far its lens draws it with), and
   * behind it where `depth` says its depth is there to be tested against.
   * From the cockpit, only what the eye itself sees: the blotch a flash leaves.
   */
  drawNear(view: WeatherView, range: [number, number], depth: boolean): void;
  dispose(): void;
}

/** The most a frame's step may be when counting how far things have fallen, seconds: a stalled tab does not drop everything at once. */
const LONGEST_STEP_S = 0.25;

export function makeWeatherPass(gl: WebGL2RenderingContext): WeatherPass {
  const streak = compile(gl, STREAK_VERTEX, STREAK_FRAGMENT);
  const bounce = compile(gl, BOUNCE_VERTEX, STREAK_FRAGMENT);
  const wisp = compile(gl, WISP_VERTEX, WISP_FRAGMENT);
  const curtain = compile(gl, CURTAIN_VERTEX, CURTAIN_FRAGMENT);
  const bolt = compile(gl, BOLT_VERTEX, BOLT_FRAGMENT);
  const wash = compile(gl, FULL_VERTEX, WASH_FRAGMENT);
  const blotch = compile(gl, FULL_VERTEX, AFTERIMAGE_FRAGMENT);
  const trail = compile(gl, TRAIL_VERTEX, TRAIL_FRAGMENT);
  // Nothing in it: the streaks and the wisps are made from their numbers alone.
  const empty = gl.createVertexArray()!;
  const boltArray = gl.createVertexArray()!;
  const boltBuffer = gl.createBuffer()!;
  gl.bindVertexArray(boltArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, boltBuffer);
  const stride = BOLT_FLOATS * 4;
  for (const [location, size, offset] of [[0, 3, 0], [1, 3, 3], [2, 2, 6], [3, 2, 8], [4, 1, 10], [5, 3, 11], [6, 2, 14], [7, 2, 16]] as const) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset * 4);
  }
  gl.bindVertexArray(null);
  const locations = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  const uniform = (of: WebGLProgram, name: string) => {
    const known = locations.get(of) ?? new Map<string, WebGLUniformLocation | null>();
    locations.set(of, known);
    if (!known.has(name)) known.set(name, gl.getUniformLocation(of, name));
    return known.get(name) ?? null;
  };

  // How far each kind has fallen since the flight began, in the aircraft's frame, and the moment that was last counted to.
  const fallen = new Map<Of, Vec3>();
  let counted: number | null = null;
  /** Count the fall up to this frame's time: once a frame, however many times the pass is drawn in it. */
  const fall = (view: WeatherView, falling: Falling) => {
    if (view.time === undefined) return;
    if (counted !== null && view.time !== counted) {
      const step = Math.min(Math.max(view.time - counted, 0), LONGEST_STEP_S);
      const down = view.down ?? [0, 0, 1];
      for (const kind of ["drizzle", "rain", "heavy", "snow", "sleet", "graupel", "hail", "ice"] as const) {
        const metres = fallSpeedOf(kind, falling) * step;
        const dropped = fallen.get(kind) ?? [0, 0, 0];
        fallen.set(kind, [dropped[0] + down[0] * metres, dropped[1] + down[1] * metres, dropped[2] + down[2] * metres]);
      }
    }
    counted = view.time;
  };

  /** The state every part starts from: blended over what is there, no depth, the whole picture. */
  const begin = () => {
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    gl.viewport(0, 0, width, height);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.colorMask(true, true, true, true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return width / Math.max(height, 1);
  };

  /** How bright the cloud is, as the sky lights it. */
  const lightOf = (view: WeatherView) => 0.4 + 0.6 * Math.min(Math.max(view.sky ?? 1, 0), 1);

  /** A box of soft patches of cloud carried past by the air. */
  const patches = (view: WeatherView, modelView: Float32Array, projection: Float32Array, kind: typeof WISPS, centre: Vec3, alpha: number) => {
    gl.useProgram(wisp);
    gl.uniformMatrix4fv(uniform(wisp, "uModelView"), false, modelView);
    gl.uniformMatrix4fv(uniform(wisp, "uProjection"), false, projection);
    gl.uniform3f(uniform(wisp, "uCentre"), ...centre);
    gl.uniform3f(uniform(wisp, "uBox"), ...kind.box);
    gl.uniform3f(uniform(wisp, "uTravel"), ...wrapped(view.travel, kind.box));
    gl.uniform1f(uniform(wisp, "uSize"), kind.size);
    gl.uniform4f(uniform(wisp, "uColour"), 0.9 * lightOf(view), 0.92 * lightOf(view), 0.95 * lightOf(view), alpha);
    gl.drawArrays(gl.TRIANGLES, 0, kind.count * 6);
  };

  /** Where everything that falls has got to by now: the aircraft's own travel, and the kind's fall. */
  const placed = (view: WeatherView, kind: Of, box: Vec3): Vec3 => {
    const dropped = fallen.get(kind) ?? [0, 0, 0];
    return wrapped([view.travel[0] + dropped[0], view.travel[1] + dropped[1], view.travel[2] + dropped[2]], box);
  };

  /** How lit the drops are by a flash, 0 to 1: they are held still where they hang. */
  const frozen = (view: WeatherView) => Math.min(Math.max(view.flash, 0), 1);

  /** What goes past the eye: shreds of cloud, and everything that falls, in streaks. */
  const goingPast = (view: WeatherView, modelView: Float32Array, projection: Float32Array, falling: Falling) => {
    gl.bindVertexArray(empty);
    if (view.wisps > 0.01) patches(view, modelView, projection, WISPS, view.eye, 0.34 * view.wisps);
    // Halfway from the eye to the aircraft, which is where the frame's origin is.
    if (view.shreds > 0.01) patches(view, modelView, projection, SHREDS, view.eye.map((at) => at / 2) as Vec3, 0.5 * view.shreds);
    const down = view.down ?? [0, 0, 1];
    const flash = frozen(view);
    const time = view.time ?? 0;
    gl.useProgram(streak);
    gl.uniformMatrix4fv(uniform(streak, "uModelView"), false, modelView);
    gl.uniformMatrix4fv(uniform(streak, "uProjection"), false, projection);
    gl.uniform3f(uniform(streak, "uEye"), ...view.eye);
    gl.uniform1f(uniform(streak, "uTime"), time);
    for (const { layer, amount, count } of streakLayers(falling, view.fidelity)) {
      // What the air does past it: the aircraft's own motion, and the way this kind falls.
      const fallSpeed = view.time === undefined ? 0 : fallSpeedOf(layer.of, falling);
      const way: Vec3 = [view.air[0] + down[0] * fallSpeed, view.air[1] + down[1] * fallSpeed, view.air[2] + down[2] * fallSpeed];
      const speed = Math.hypot(...way);
      if (speed < 0.05) continue;
      // Held still by a flash: the streak shortens to the drop.
      const length = (Math.min(speed * layer.exposure, layer.longest) / speed) * (1 - 0.85 * flash);
      gl.uniform3f(uniform(streak, "uBox"), ...layer.box);
      gl.uniform3f(uniform(streak, "uTravel"), ...placed(view, layer.of, layer.box));
      // Drawn out behind it: from where it is back along the way it came.
      gl.uniform3f(uniform(streak, "uStreak"), -way[0] * length, -way[1] * length, -way[2] * length);
      gl.uniform1f(uniform(streak, "uWidth"), layer.of === "hail" ? Math.max(layer.width, falling.hailMm * 0.0007) : layer.width);
      gl.uniform1f(uniform(streak, "uSeed"), layer.seed);
      gl.uniform1f(uniform(streak, "uSway"), layer.sway);
      gl.uniform1f(uniform(streak, "uVariety"), layer.variety);
      gl.uniform1f(uniform(streak, "uShade"), layer.shade);
      const lit = 1 + 1.6 * flash;
      const brightened = layer.colour.map((c) => Math.min(1, c * (1 + 0.25 * flash))) as Vec3;
      gl.uniform4f(uniform(streak, "uColour"), ...brightened, Math.min(1, layer.alpha * lit * (0.6 + 0.4 * Math.min(amount, 1))));
      gl.drawArrays(gl.TRIANGLES, 0, count * 6);
    }
    if (falling.rain * falling.heavy > 0.3) curtains(view, modelView, projection, falling, down, time);
    if (view.nose && view.time !== undefined) thrownBack(view, modelView, projection, falling, time);
  };

  /** Sheets of heavy rain sweeping past: more of them the heavier it is. */
  const curtains = (view: WeatherView, modelView: Float32Array, projection: Float32Array, falling: Falling, down: Vec3, time: number) => {
    const heavy = falling.rain * falling.heavy;
    const most = view.fidelity.high ? CURTAINS.count + Math.round((CURTAINS.high - CURTAINS.count) * view.fidelity.extra) : CURTAINS.count;
    const count = Math.round(most * Math.min(1, (heavy - 0.3) / 0.6));
    if (count <= 0) return;
    gl.useProgram(curtain);
    gl.uniformMatrix4fv(uniform(curtain, "uModelView"), false, modelView);
    gl.uniformMatrix4fv(uniform(curtain, "uProjection"), false, projection);
    gl.uniform3f(uniform(curtain, "uCentre"), ...view.eye);
    gl.uniform3f(uniform(curtain, "uBox"), ...CURTAINS.box);
    gl.uniform3f(uniform(curtain, "uTravel"), ...placed(view, "heavy", CURTAINS.box));
    gl.uniform3f(uniform(curtain, "uDown"), ...down);
    gl.uniform2f(uniform(curtain, "uSize"), ...CURTAINS.size);
    gl.uniform1f(uniform(curtain, "uTime"), time);
    const light = lightOf(view);
    gl.uniform4f(uniform(curtain, "uColour"), 0.7 * light, 0.75 * light, 0.82 * light, 0.2 + 0.2 * Math.min(heavy, 1));
    gl.drawArrays(gl.TRIANGLES, 0, count * 6);
  };

  /** Stones and graupel that bounce off the nose, and the spray of heavy rain on it. */
  const thrownBack = (view: WeatherView, modelView: Float32Array, projection: Float32Array, falling: Falling, time: number) => {
    if (!view.nose) return;
    const extra = view.fidelity.extra;
    const kinds = [
      {
        share: falling.hail, most: BOUNCES.hail, width: Math.max(0.006, falling.hailMm * 0.0006),
        colour: [1, 1, 1], alpha: 0.9, rate: 2.2, life: 0.6, shade: 1, seed: 21,
      },
      {
        share: falling.graupel, most: BOUNCES.graupel, width: 0.004,
        colour: [0.97, 0.98, 1], alpha: 0.85, rate: 2.8, life: 0.45, shade: 1, seed: 23,
      },
      {
        share: falling.rain * falling.heavy, most: BOUNCES.spray, width: 0.003,
        colour: [0.82, 0.88, 0.96], alpha: 0.4, rate: 3.5, life: 0.35, shade: 0, seed: 22,
      },
    ];
    gl.useProgram(bounce);
    gl.uniformMatrix4fv(uniform(bounce, "uModelView"), false, modelView);
    gl.uniformMatrix4fv(uniform(bounce, "uProjection"), false, projection);
    gl.uniform3f(uniform(bounce, "uNose"), ...view.nose);
    gl.uniform3f(uniform(bounce, "uAir"), ...view.air);
    gl.uniform1f(uniform(bounce, "uTime"), time);
    for (const kind of kinds) {
      const count = Math.round((kind.most[0] + kind.most[1] * extra) * Math.min(1, kind.share));
      if (kind.share <= 0.05 || count <= 0) continue;
      gl.uniform1f(uniform(bounce, "uRate"), kind.rate);
      gl.uniform1f(uniform(bounce, "uLife"), kind.life);
      gl.uniform1f(uniform(bounce, "uWidth"), kind.width);
      gl.uniform1f(uniform(bounce, "uSeed"), kind.seed);
      gl.uniform1f(uniform(bounce, "uShade"), kind.shade);
      gl.uniform4f(uniform(bounce, "uColour"), kind.colour[0], kind.colour[1], kind.colour[2], kind.alpha);
      gl.drawArrays(gl.TRIANGLES, 0, count * 6);
    }
  };

  /** The dark blotch a close flash leaves on the eye, over the whole picture. */
  const afterimage = (view: WeatherView, aspect: number) => {
    const amount = Math.min(Math.max(view.afterimage ?? 0, 0), 1);
    if (amount <= 0.01) return;
    gl.bindVertexArray(empty);
    gl.useProgram(blotch);
    gl.uniform1f(uniform(blotch, "uAmount"), amount);
    gl.uniform1f(uniform(blotch, "uAspect"), aspect);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  /** Whether anything falls past the eye this frame. */
  const anyFalling = (falling: Falling) => Object.values({ ...falling, hailMm: 0, heavy: 0, glaze: 0 }).some((amount) => amount > 0.01);

  return {
    draw(view) {
      const falling = fallingIn(view);
      fall(view, falling);
      const { wisps, bolts } = view;
      const lit = bolts.filter((each) => each.brightness > 0.01 && each.points.length > 1);
      const trailing = view.trails.strength > 0.01 && view.trails.from.length > 0;
      const past = !view.outside && (anyFalling(falling) || wisps > 0.01);
      // Heavy rain closes the view in; hail darkens it green.
      const closing = Math.min(falling.rain * falling.heavy * 0.3, 0.3);
      const veilAmount = Math.min(view.veil + closing * (1 - view.veil), 1);
      const tint = Math.min(Math.max(view.hailTint ?? 0, 0), 1);
      if (!past && !lit.length && veilAmount <= 0.003 && view.flash <= 0.003 && tint <= 0.003 && !trailing) return;
      const aspect = begin();
      const modelView = new Float32Array(view.modelView);
      const projection = new Float32Array(perspective(view.fov, aspect, 0.3, 60_000));

      gl.bindVertexArray(empty);
      if (trailing) {
        gl.useProgram(trail);
        gl.uniformMatrix4fv(uniform(trail, "uModelView"), false, modelView);
        gl.uniformMatrix4fv(uniform(trail, "uProjection"), false, projection);
        gl.uniform1f(uniform(trail, "uLength"), TRAIL_M);
        gl.uniform1f(uniform(trail, "uTime"), (view.travel[0] / -200) % 1000);
        gl.uniform1f(uniform(trail, "uStrength"), Math.min(view.trails.strength, 1));
        for (const from of view.trails.from) {
          gl.uniform3f(uniform(trail, "uFrom"), ...from);
          gl.drawArrays(gl.TRIANGLES, 0, TRAIL_STRETCHES * 6);
        }
      }
      // Cloud round the eye, over the world; what is nearer than that goes past in front of it.
      gl.useProgram(wash);
      const veil = cloudColour(view.sky);
      for (const [colour, strength] of [
        [veil, veilAmount * 0.96], [[0.01, 0.05, 0.03], tint * 0.3], [[0.86, 0.89, 1], Math.min(view.flash, 1) * 0.72],
      ] as const) {
        if (strength <= 0.003) continue;
        gl.uniform4f(uniform(wash, "uColour"), colour[0] * strength, colour[1] * strength, colour[2] * strength, strength);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      // Lightning over the cloud round the eye, which hides it as far as it is thick, and behind the rain it lights.
      if (lit.length) {
        const strips = boltStrips(lit);
        gl.useProgram(bolt);
        gl.uniformMatrix4fv(uniform(bolt, "uModelView"), false, modelView);
        gl.uniformMatrix4fv(uniform(bolt, "uProjection"), false, projection);
        gl.uniform1f(uniform(bolt, "uVeil"), boltVeil(veilAmount, falling));
        gl.bindVertexArray(boltArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, boltBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, strips, gl.DYNAMIC_DRAW);
        // A violet haze tinting what is there, a blue glow added in it, and the white-hot channel laid over both.
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        for (const layer of BOLT_LAYERS) {
          gl.uniform1f(uniform(bolt, "uCover"), layer.cover);
          gl.uniform1f(uniform(bolt, "uWidth"), layer.width);
          gl.uniform1f(uniform(bolt, "uSoft"), layer.soft);
          gl.uniform1f(uniform(bolt, "uCore"), layer.core);
          gl.uniform1f(uniform(bolt, "uSpread"), layer.spread);
          gl.uniform4f(uniform(bolt, "uColour"), ...layer.colour, layer.strength);
          gl.drawArrays(gl.TRIANGLES, 0, strips.length / BOLT_FLOATS);
        }
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(empty);
      }
      if (past) goingPast(view, modelView, projection, falling);

      gl.bindVertexArray(null);
      gl.depthMask(true);
    },

    drawNear(view, range, depth) {
      const falling = fallingIn(view);
      const afterimaged = (view.afterimage ?? 0) > 0.01;
      const near = view.outside && (anyFalling(falling) || view.wisps > 0.01 || view.shreds > 0.01);
      if (!near && !afterimaged) return;
      const aspect = begin();
      if (near) {
        if (depth) {
          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.LEQUAL);
        }
        goingPast(view, new Float32Array(view.modelView), new Float32Array(perspective(view.fov, aspect, range[0], range[1])), falling);
        gl.disable(gl.DEPTH_TEST);
      }
      afterimage(view, aspect);
      gl.bindVertexArray(null);
      gl.depthMask(true);
    },

    dispose() {
      for (const program of [streak, bounce, wisp, curtain, bolt, wash, blotch, trail]) gl.deleteProgram(program);
      gl.deleteVertexArray(empty);
      gl.deleteVertexArray(boltArray);
      gl.deleteBuffer(boltBuffer);
    },
  };
}
