/**
 * The weather a flight is in, as it goes past the eye: rain and hail in
 * streaks, ice crystals, shreds of cloud, a lightning bolt. (What is on the
 * glass, ice built up there too, is the aircraft's renderer's: on the
 * windows themselves.)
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
 * round it, by how far the air has gone past (`travel`); the box goes with
 * the eye, and they stay where they are in the air as it does (`carried`). So
 * ten thousand of them cost four uniforms a frame, a change of speed or of
 * view moves none of them by a jump, and an eye going round a paused flight
 * sees rain that hangs there.
 *
 * And the film of a bubble of clear air a flight has put up round its
 * aircraft (lib/studio/flight/bubble.ts), over the world and under all of
 * the above: see `FILM_FRAGMENT`.
 */
import { perspective } from "../lib/studio/flight/view";
import type { Vec3 } from "../lib/studio/flight/view";
import { cloudColour, cloudLight } from "../lib/studio/flight/glass";
import { BEAM_GLSL, CLOUD_FLASHES } from "../lib/studio/flight/aircraftLights";
import type { LampsInCloud } from "../lib/studio/flight/aircraftLights";
import { bubbleFromOutside } from "../lib/studio/flight/bubble";
import type { BubbleNow } from "../lib/studio/flight/bubble";
import { makeSoftPicture } from "./softPicture";
import { VERTICAL_SCALE } from "./terrain";

/** One kind of thing falling past: how many, how long and thick a streak, what colour. */
interface Fall {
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
}

const RAIN: Fall = { count: 5200, box: [70, 44, 30], exposure: 1 / 110, longest: 2.4, width: 0.0025, colour: [0.78, 0.83, 0.9], alpha: 0.26, seed: 1 };
const HAIL: Fall = { count: 900, box: [50, 36, 26], exposure: 1 / 260, longest: 0.9, width: 0.008, colour: [1, 1, 1], alpha: 0.75, seed: 2 };
const ICE: Fall = { count: 3000, box: [60, 40, 30], exposure: 1 / 400, longest: 0.5, width: 0.0035, colour: [0.95, 0.97, 1], alpha: 0.42, seed: 3 };

/** Shreds of cloud: this many soft patches in a box this large, each this many metres across at most. */
const WISPS = { count: 56, box: [640, 360, 240] as Vec3, size: 110 };
/** And smaller ones, seen from outside, round the way from the eye to the aircraft: close enough to go past between them. */
const SHREDS = { count: 64, box: [170, 110, 70] as Vec3, size: 17 };
/** Both are drawn at this share of the map's size, each way, and laid over it (softPicture.ts). */
const PATCHES_SHARE = 1 / 3;

/** How long a condensation trail is drawn, metres: as far back as it reads as one from beside the aircraft. */
const TRAIL_M = 620;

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
  /** How far the air has gone past the aircraft since the flight began, metres, in its frame; and which way it goes now, m/s. */
  travel: Vec3;
  air: Vec3;
  /** How much of each there is, 0 to 1. */
  rain: number;
  hail: number;
  ice: number;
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
  /** How light the sky is, 0 to 1 (lib/studio/flight/glass.ts): the cloud round the eye is a storm's grey, not white, where it is dark. All of it where not said. */
  sky?: number;
  /** Condensation trails: where each begins, in the aircraft's frame, how much of one there is, 0 to 1, and what the sun there is makes of their white. */
  trails: { from: Vec3[]; strength: number; tint: Vec3 };
  /** The aircraft's own lights in the dark (lib/studio/flight/aircraftLights.ts), lighting the cloud and the rain round it; none where not said. */
  lamps?: LampsInCloud;
  /** A bubble of clear air round the aircraft (lib/studio/flight/bubble.ts), as it is now; none where not said. */
  bubble?: BubbleNow | null;
}

/**
 * How bright the landing lights' beam is in cloud, and a flash of the
 * strobes or the beacon, as lights: a white-out ahead in thick cloud, and a
 * flash round the aircraft.
 */
const BEAM_STRENGTH = 1000;
const FLASH_STRENGTH = 75;

/** How far through cloud and through rain the eye sees, metres: what the aircraft's lights are scattered by. As pilot.ts has them. */
const CLOUD_SEEN_M = 45;
const RAIN_SEEN_M = 320;

const STREAK_VERTEX = `#version 300 es
uniform mat4 uModelView;
uniform mat4 uProjection;
uniform vec3 uEye;
uniform vec3 uBox;
uniform vec3 uTravel;
uniform vec3 uStreak;
uniform float uWidth;
uniform float uSeed;
out float vAcross;
out float vFade;
vec3 home(float n) {
  return fract(sin(vec3(n * 12.9898 + uSeed, n * 78.233 + uSeed * 1.7, n * 37.719 + uSeed * 2.3)) * 43758.5453);
}
void main() {
  int corner = gl_VertexID % 6;
  // Two triangles of a strip along the streak: its tail and its head, one side and the other.
  float along = (corner == 1 || corner == 2 || corner == 4) ? 1.0 : 0.0;
  float across = (corner == 2 || corner == 4 || corner == 5) ? 1.0 : -1.0;
  vec3 place = fract(home(float(gl_VertexID / 6)) + uTravel / uBox) - 0.5;
  vec3 from = (uModelView * vec4(place * uBox + uEye, 1.0)).xyz;
  vec3 to = (uModelView * vec4(place * uBox + uEye + uStreak, 1.0)).xyz;
  vec3 at = mix(from, to, along);
  float far = max(-at.z, 0.0);
  // Across the streak and facing the eye; no thinner than about a pixel is at that distance.
  vec3 side = normalize(cross(to - from, at) + vec3(1e-6, 0.0, 0.0));
  at += side * across * max(uWidth, far * 0.00038);
  vec3 edge = abs(place) * 2.0;
  // Faded where it comes into the box and goes out of it, and right in front of the eye, where it would be a slab.
  vFade = (1.0 - smoothstep(0.72, 1.0, max(edge.x, max(edge.y, edge.z)))) * smoothstep(1.2, 4.5, far);
  vAcross = across;
  gl_Position = uProjection * vec4(at, 1.0);
}`;

const STREAK_FRAGMENT = `#version 300 es
precision highp float;
in float vAcross;
in float vFade;
uniform vec4 uColour;
out vec4 colour;
void main() {
  float alpha = uColour.a * vFade * (1.0 - vAcross * vAcross);
  colour = vec4(uColour.rgb * alpha, alpha);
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

/**
 * The floats of a vertex of a bolt: from (3), to (3), corner (2), how far down at each end (2), forks deep (1),
 * reveal, thickness, brightness (3), width at each end (2), how buried at each end (2).
 */
export const BOLT_FLOATS = 18;

/* A bolt is a line of points; each stretch between two is a strip, widened in
   the camera's frame so that it is as wide on the screen near as far. It is
   drawn from its stepped leader to its return stroke and its re-strikes: a
   white-hot core laid over everything, a blue glow added round it and a
   violet haze round that, mostly added light with a little tint laid over,
   which is what lets it be seen against white cloud at all. Thicker and
   brighter the nearer it is, the branches thinning to their tips; what is
   inside the cloud is the haze alone, wider, and the cloud and rain between
   the eye and it take their share. */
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
 * How much of a far bolt the air round the eye hides, 0 to 1: the cloud's
 * veil, or what is falling (rain and hail, 0 to 1 each), whichever is
 * thicker. Rain hides a bolt a few kilometres off by half; a cloud, by much
 * more.
 */
export function boltVeil(veil: number, rain: number, hail = 0): number {
  return Math.min(Math.max(veil, Math.min(0.6, (Math.max(rain, 0) + Math.max(hail, 0) * 0.8) * 0.35)), 1);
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
uniform vec3 uTint;
out vec4 colour;
void main() {
  // Nothing right at the engine, where the exhaust has not yet frozen; then white, thinning away.
  float alpha = uStrength * 0.9 * smoothstep(0.02, 0.07, vAlong) * pow(max(1.0 - vAlong, 0.0), 1.2) * (1.0 - vAcross * vAcross);
  colour = vec4(vec3(0.97, 0.98, 1.0) * uTint * alpha, alpha);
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

/*
 * The aircraft's own lights in the cloud round it: for each pixel, the light
 * the cloud along its ray scatters back to the eye from the landing lights'
 * beam and from the flashes of the beacon and the strobes, each step's light
 * dimmed by the cloud on its way to the step and on to the eye. The steps
 * are taken for each light where its ray passes nearest it, closer together
 * there (by equal turns of the angle the light sees the ray at): the fall of
 * a light with the square of its distance is then summed exactly, and what
 * is left changes slowly enough that a few steps, a little shifted from
 * pixel to pixel, show neither steps nor grain, from the seat or from
 * outside.
 */
const GLOW_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform mat4 uModelView;
// The lens: how far across and up the picture's edges are, for a metre ahead.
uniform vec2 uLens;
uniform vec3 uEye;
// How much the cloud and rain round the eye scatter, per metre.
uniform float uThick;
uniform vec3 uBeamFrom;
uniform vec3 uBeamAxis;
uniform vec3 uBeamColour;
uniform int uFlashes;
uniform vec3 uFlashAt[${CLOUD_FLASHES}];
uniform vec3 uFlashColour[${CLOUD_FLASHES}];
out vec4 colour;
${BEAM_GLSL}
// The light a light at \`at\` puts on the ray to \`reach\` metres, against its own strength: by its beam's share if \`beam\`;
// \`soft\` square metres keep it finite where the ray passes through the light.
float scattered(vec3 way, float reach, float shift, vec3 at, float soft, bool beam, int steps) {
  float nearest = dot(at - uEye, way);
  float h = sqrt(dot(uEye + way * nearest - at, uEye + way * nearest - at) + soft);
  float from = atan(-nearest / h);
  float to = atan((reach - nearest) / h);
  float sum = 0.0;
  for (int i = 0; i < steps; i += 1) {
    float t = nearest + h * tan(mix(from, to, (float(i) + shift) / float(steps)));
    vec3 d = uEye + way * t - at;
    float r = length(d);
    sum += (beam ? beamShare(dot(d, uBeamAxis) / max(r, 1e-3)) : 1.0) * exp(-uThick * (t + r));
  }
  return sum * (to - from) / (float(steps) * h);
}
void main() {
  vec3 way = normalize(transpose(mat3(uModelView)) * vec3(vAt * uLens, -1.0));
  float reach = min(5.0 / uThick, 600.0);
  float shift = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 sum = vec3(0.0);
  if (uBeamColour != vec3(0.0)) sum += uBeamColour * ${BEAM_STRENGTH.toFixed(1)} * scattered(way, reach, shift, uBeamFrom, 4.0, true, 16);
  for (int k = 0; k < ${CLOUD_FLASHES}; k += 1) {
    if (k >= uFlashes) break;
    sum += uFlashColour[k] * ${FLASH_STRENGTH.toFixed(1)} * scattered(way, reach, shift, uFlashAt[k], 1.0, false, 6);
  }
  colour = vec4(sum * uThick, 0.0);
}`;

/*
 * The film of a bubble of clear air round the aircraft
 * (lib/studio/flight/bubble.ts): a sphere of a soap bubble's glass, seen
 * from inside it, or, by an eye outside a small one, from there: its far
 * side behind the aircraft and its near side over it, each drawn in its
 * turn (uFront). Clear air has nothing to show where it ends, so the film
 * does:
 *
 * - a ring at every thousand feet of height (uRung), the aircraft's own
 *   level a brighter one with a tick at every thirty degrees round it and
 *   a longer one at north: how large the bubble is, and which way is up
 *   and which is north, with no horizon to be seen;
 * - a soap film's colours, faint, drained to the bottom as a film is,
 *   stronger the more cloud presses on it, and where it is seen at a slant:
 *   the outline of one seen from outside;
 * - rings where the rain it keeps off lands on it, and larger, whiter ones
 *   for hail, the more on the side the air comes from;
 * - and a strike it took, spreading over it from where it landed in
 *   branches that crawl, as over a plasma globe.
 *
 * Worked out in the level frame, north, east and down, as it is drawn: the
 * bubble is round there, as the cloud it clears is cut (the clouds' own
 * shaders), and the world is drawn taller than it is (uTall), so its
 * heights are as much less than they look. Where it would be under the
 * ground, there is none.
 */
const FILM_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform mat4 uModelView;
uniform vec2 uLens;
uniform vec3 uEye;
// North, east and down in the aircraft's frame.
uniform vec3 uNorth;
uniform vec3 uEast;
uniform vec3 uDown;
uniform float uTall;
uniform float uRadius;
// 1 for the side of it nearer an eye outside it, 0 for the wall an eye inside it sees and the far side of one seen from outside.
uniform float uFront;
// The aircraft's height over the sea and over the ground, metres, and how far apart the heights marked are.
uniform float uAltitude;
uniform float uOverGround;
uniform float uRung;
// The cloud, the rain and the hail pressing on it, 0 to 1 each.
uniform vec3 uPress;
// Which way the air goes past, a unit in the level frame.
uniform vec3 uAir;
// How fast it changes size, and how much of it there is yet, 0 to 1 each.
uniform float uMoving;
uniform float uShown;
// Where a strike landed, a unit in the level frame, and how long ago, seconds: under 0 for none. And which.
uniform vec4 uStruck;
uniform float uSeed;
uniform float uTime;
// 1 where nothing is to move.
uniform float uStill;
// How light the sky is, 0 to 1: its lines are not as bright against a dark one.
uniform float uSky;
out vec4 colour;

vec3 hash3(vec3 p) {
  return fract(sin(vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)))) * 43758.5453);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(hash3(i).x, hash3(i + vec3(1.0, 0.0, 0.0)).x, f.x), mix(hash3(i + vec3(0.0, 1.0, 0.0)).x, hash3(i + vec3(1.0, 1.0, 0.0)).x, f.x), f.y);
  float b = mix(mix(hash3(i + vec3(0.0, 0.0, 1.0)).x, hash3(i + vec3(1.0, 0.0, 1.0)).x, f.x), mix(hash3(i + vec3(0.0, 1.0, 1.0)).x, hash3(i + vec3(1.0, 1.0, 1.0)).x, f.x), f.y);
  return mix(a, b, f.z);
}

// Rings where what falls lands on it: the sphere in cells, so many across it, one landing at a time in most of them.
float landings(vec3 n, float cells, float rate, float seed) {
  vec3 at = n * cells;
  vec3 cell = floor(at);
  vec3 chance = hash3(cell + seed);
  float phase = fract(uTime * rate * (0.6 + 0.8 * chance.z) + chance.x * 7.0);
  float away = length(at - cell - 0.5 - (chance - 0.5) * 0.3);
  float ring = 1.0 - smoothstep(0.0, 0.05, abs(away - 0.42 * phase));
  return (1.0 - phase) * (1.0 - phase) * ring * step(chance.y, 0.7);
}

// A strike on it: branches from where it landed, more of them the further out, each wandering, and a glare where it did.
float strike(vec3 n) {
  float age = uStruck.w;
  vec3 s = uStruck.xyz;
  float out_ = acos(clamp(dot(n, s), -1.0, 1.0));
  vec3 u = normalize(cross(s, abs(s.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
  float turn = atan(dot(n, cross(s, u)), dot(n, u));
  float across = max(sin(out_), 0.04);
  float lit = 0.0;
  // Which of its flickers this is: the branches jump to somewhere else a dozen times a second.
  float flick = floor(age * 14.0);
  for (int k = 0; k < 3; k += 1) {
    // An odd number of arms, so they meet where the turn round it does; the later ones begin further out, as branches do.
    float arms = 5.0 + 6.0 * float(k);
    vec3 along = vec3(out_ * 9.0, 7.3 * float(k) + uSeed, flick);
    // Each wanders as lightning does: in long bends, and in kinks on those.
    float wander = (noise3(along) - 0.5) * 1.5 + (noise3(along * vec3(3.1, 1.0, 1.0) + 17.0) - 0.5) * 0.7
      + (noise3(along * vec3(9.7, 1.0, 1.0) + 41.0) - 0.5) * 0.3;
    float off = abs(sin(0.5 * arms * turn + wander * (1.0 + 0.5 * float(k)) + uSeed * float(k + 1)));
    float wide = 0.5 * arms * (0.0022 - 0.0005 * float(k)) / across;
    float from = 0.45 * float(k);
    lit += (1.0 - 0.25 * float(k)) * smoothstep(from, from + 0.15, out_) * ((1.0 - smoothstep(0.0, wide, off)) + 0.2 * exp(-off / (6.0 * wide)));
  }
  // All over it in a tenth of a second, and gone in a second, flickering.
  float reached = 1.0 - smoothstep(-0.4, 0.0, out_ - 34.0 * age);
  float left = exp(-age / 0.4) * (0.6 + 0.4 * step(0.45, fract(age * 23.0 + uSeed)));
  // Fainter the further round it they have crawled.
  return (lit * reached * (0.2 + 0.8 * exp(-out_ * 0.9)) + 2.5 * exp(-out_ * out_ / 0.01)) * left;
}

void main() {
  vec3 way = normalize(transpose(mat3(uModelView)) * vec3(vAt * uLens, -1.0));
  vec3 from = vec3(dot(uEye, uNorth), dot(uEye, uEast), dot(uEye, uDown));
  vec3 along = vec3(dot(way, uNorth), dot(way, uEast), dot(way, uDown));
  float a = dot(along, along), b = dot(from, along), c = dot(from, from) - uRadius * uRadius;
  float inside = b * b - a * c;
  if (inside <= 0.0) discard;
  // Where the ray leaves it; or, for the near side of one seen from outside, where it enters.
  float reach = ((uFront > 0.5 ? -1.0 : 1.0) * sqrt(inside) - b) / a;
  if (reach <= 0.0 || (uFront > 0.5 && c < 0.0)) discard;
  vec3 n = (from + along * reach) / uRadius;
  // How much at a slant it is seen there, 0 to 1: not at all from its middle, and all the way at its outline.
  float slant = 1.0 - abs(dot(n, along)) / sqrt(a);
  float rim = slant * slant * slant;

  // The heights: a ring at each, and the aircraft's own.
  float below = n.z * uRadius / uTall;
  float rungs = (uAltitude - below) / uRung;
  float pixel = max(fwidth(rungs), 1e-5);
  float rung = (1.0 - smoothstep(0.7 * pixel, 1.7 * pixel, abs(fract(rungs + 0.5) - 0.5))) * (1.0 - smoothstep(0.12, 0.35, pixel));
  float level = abs(below) / uRung;
  float own = 1.0 - smoothstep(1.1 * pixel, 2.4 * pixel, level);
  // Round it, a tick every thirty degrees, the four quarters' longer and north's the longest.
  float bearing = atan(n.y, n.x);
  float third = abs(fract(bearing / 0.5235988 + 0.5) - 0.5) * 0.5235988;
  float quarter = abs(fract(bearing / 1.5707963 + 0.5) - 0.5) * 1.5707963;
  float north = abs(bearing);
  float tick = (1.0 - smoothstep(0.002, 0.0045, third)) * (1.0 - smoothstep(0.02, 0.026, abs(n.z)));
  tick = max(tick, (1.0 - smoothstep(0.003, 0.006, quarter)) * (1.0 - smoothstep(0.045, 0.052, abs(n.z))));
  tick = max(tick, 1.4 * (1.0 - smoothstep(0.004, 0.008, north)) * (1.0 - smoothstep(0.1, 0.11, abs(n.z))));

  // A soap film: thicker at the bottom, as it drains, and never still.
  float thick = 0.55 + 0.3 * n.z + 0.24 * noise3(n * 2.5 + vec3(0.0, 0.0, uTime * 0.03 * (1.0 - uStill)));
  vec3 sheen = 0.5 + 0.5 * cos(6.2831853 * (thick * 1.7 + vec3(0.0, 0.33, 0.67)));

  // What it keeps off, landing on it: mostly where the air comes from.
  float windward = 0.3 + 0.7 * smoothstep(-0.3, 0.7, -dot(n, uAir));
  float rain = 0.0, hail = 0.0;
  if (uStill < 0.5) {
    if (uPress.y > 0.01) rain = uPress.y * windward * (landings(n, 17.0, 1.3, 1.0) + landings(n.zxy, 26.0, 1.9, 5.0));
    if (uPress.z > 0.01) hail = uPress.z * windward * (landings(n.yzx, 9.0, 2.4, 9.0) + landings(n, 13.0, 3.1, 13.0));
  }
  float struck = uStruck.w >= 0.0 && uStill < 0.5 ? strike(n) : 0.0;

  vec3 cold = vec3(0.6, 0.85, 1.0);
  float lines = (0.15 * rung + 0.34 * own + 0.42 * tick) * (0.7 + 0.6 * uMoving) * mix(0.6, 1.0, uSky);
  // Faint all over, or a small one's colours fill the picture of an eye close to its wall; strong only at its outline.
  // And once, not on both sides of one seen from outside: the aircraft is seen through its near side.
  float film = (1.0 - uFront) * (0.02 + 0.03 * uPress.x) + 0.1 * uMoving + 0.4 * rim;
  vec3 light = cold * (lines + 0.2 * rim) + sheen * film + vec3(0.75, 0.86, 1.0) * 0.42 * rain + vec3(1.0) * 0.8 * hail + vec3(0.84, 0.88, 1.0) * struck;
  float there = uShown * smoothstep(-0.03 * uRadius, 0.02 * uRadius, uOverGround - below);
  // Mostly light added to what is there, and a little of it over it: on white cloud light alone would not show.
  colour = vec4(light, min(0.45 * (lines + film) + 0.1 * rim + 0.3 * (rain + hail) + 0.5 * struck, 0.9)) * there;
}`;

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
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "weather shader");
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "weather program");
  return program;
}

/**
 * How far what is in a box has been carried through it, wrapped into the box:
 * `travel` grows for as long as a flight lasts, and a float does not. The box
 * stands round `centre`, and as that moves they go the other way through it.
 */
export const carried = (travel: Vec3, centre: Vec3, box: Vec3): Vec3 => [0, 1, 2].map((axis) => {
  const along = travel[axis] - centre[axis];
  return ((along % box[axis]) + box[axis]) % box[axis];
}) as Vec3;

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

export function makeWeatherPass(gl: WebGL2RenderingContext): WeatherPass {
  const streak = compile(gl, STREAK_VERTEX, STREAK_FRAGMENT);
  const wisp = compile(gl, WISP_VERTEX, WISP_FRAGMENT);
  const bolt = compile(gl, BOLT_VERTEX, BOLT_FRAGMENT);
  const wash = compile(gl, FULL_VERTEX, WASH_FRAGMENT);
  const blotch = compile(gl, FULL_VERTEX, AFTERIMAGE_FRAGMENT);
  const trail = compile(gl, TRAIL_VERTEX, TRAIL_FRAGMENT);
  /* Made when first needed: only a flight with its lights on, in cloud, in the dark, needs it. */
  let glow: WebGLProgram | null = null;
  /* And a bubble's film only by a flight that puts one up. */
  let film: WebGLProgram | false | null = null;
  const soft = makeSoftPicture(gl, PATCHES_SHARE);
  const flashAt = new Float32Array(CLOUD_FLASHES * 3);
  const flashColour = new Float32Array(CLOUD_FLASHES * 3);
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
  const lightOf = (view: WeatherView) => cloudLight(view.sky);

  /** A box of soft patches of cloud carried past by the air. */
  const patches = (view: WeatherView, modelView: Float32Array, projection: Float32Array, kind: typeof WISPS, centre: Vec3, alpha: number) => {
    gl.useProgram(wisp);
    gl.uniformMatrix4fv(uniform(wisp, "uModelView"), false, modelView);
    gl.uniformMatrix4fv(uniform(wisp, "uProjection"), false, projection);
    gl.uniform3f(uniform(wisp, "uCentre"), ...centre);
    gl.uniform3f(uniform(wisp, "uBox"), ...kind.box);
    gl.uniform3f(uniform(wisp, "uTravel"), ...carried(view.travel, centre, kind.box));
    gl.uniform1f(uniform(wisp, "uSize"), kind.size);
    gl.uniform4f(uniform(wisp, "uColour"), 0.9 * lightOf(view), 0.92 * lightOf(view), 0.95 * lightOf(view), alpha);
    gl.drawArrays(gl.TRIANGLES, 0, kind.count * 6);
  };

  /** The aircraft's lights in the cloud and rain round it, added to what is there. */
  const lampsGlow = (view: WeatherView, lamps: LampsInCloud, thick: number, aspect: number) => {
    glow ??= compile(gl, FULL_VERTEX, GLOW_FRAGMENT);
    gl.useProgram(glow);
    gl.uniformMatrix4fv(uniform(glow, "uModelView"), false, new Float32Array(view.modelView));
    const up = Math.tan((view.fov * Math.PI) / 360);
    gl.uniform2f(uniform(glow, "uLens"), up * aspect, up);
    gl.uniform3f(uniform(glow, "uEye"), ...view.eye);
    gl.uniform1f(uniform(glow, "uThick"), thick);
    gl.uniform3f(uniform(glow, "uBeamFrom"), ...lamps.beam.from);
    gl.uniform3f(uniform(glow, "uBeamAxis"), ...lamps.beam.axis);
    gl.uniform3f(uniform(glow, "uBeamColour"), ...lamps.beam.colour);
    const count = Math.min(lamps.flashes.length, CLOUD_FLASHES);
    lamps.flashes.slice(0, count).forEach(({ at, colour }, i) => {
      flashAt.set(at, i * 3);
      flashColour.set(colour, i * 3);
    });
    gl.uniform1i(uniform(glow, "uFlashes"), count);
    gl.uniform3fv(uniform(glow, "uFlashAt"), flashAt);
    gl.uniform3fv(uniform(glow, "uFlashColour"), flashColour);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  };

  /** The film of the bubble round the aircraft, over the world: its wall or far side, or the side nearer an eye outside it (`front`). */
  const bubbleFilm = (view: WeatherView, bubble: BubbleNow, aspect: number, front = false) => {
    if (film === null) {
      try {
        film = compile(gl, FULL_VERTEX, FILM_FRAGMENT);
      } catch (error) {
        // The bubble clears the cloud all the same, without its film.
        console.warn("The bubble's film would not compile", error);
        film = false;
      }
    }
    if (!film) return;
    gl.useProgram(film);
    gl.uniformMatrix4fv(uniform(film, "uModelView"), false, new Float32Array(view.modelView));
    const up = Math.tan((view.fov * Math.PI) / 360);
    gl.uniform2f(uniform(film, "uLens"), up * aspect, up);
    gl.uniform3f(uniform(film, "uEye"), ...view.eye);
    gl.uniform3f(uniform(film, "uNorth"), ...bubble.level[0]);
    gl.uniform3f(uniform(film, "uEast"), ...bubble.level[1]);
    gl.uniform3f(uniform(film, "uDown"), ...bubble.level[2]);
    gl.uniform1f(uniform(film, "uTall"), VERTICAL_SCALE);
    gl.uniform1f(uniform(film, "uRadius"), bubble.radius);
    gl.uniform1f(uniform(film, "uFront"), front ? 1 : 0);
    gl.uniform1f(uniform(film, "uAltitude"), bubble.altitude);
    gl.uniform1f(uniform(film, "uOverGround"), bubble.overGround);
    gl.uniform1f(uniform(film, "uRung"), bubble.rung);
    gl.uniform3f(uniform(film, "uPress"), bubble.cloud, bubble.rain, bubble.hail);
    // The air's way past, in the level frame: its own is the aircraft's.
    const air = bubble.level.map((axis) => axis[0] * view.air[0] + axis[1] * view.air[1] + axis[2] * view.air[2]);
    const speed = Math.hypot(...air) || 1;
    gl.uniform3f(uniform(film, "uAir"), air[0] / speed, air[1] / speed, air[2] / speed);
    gl.uniform1f(uniform(film, "uMoving"), Math.min(bubble.moving, 1));
    gl.uniform1f(uniform(film, "uShown"), bubble.holds);
    const struck = bubble.struck;
    gl.uniform4f(uniform(film, "uStruck"), ...(struck?.from ?? [0, 0, -1]), struck ? struck.age : -1);
    gl.uniform1f(uniform(film, "uSeed"), struck ? struck.seed % 97 : 0);
    gl.uniform1f(uniform(film, "uTime"), bubble.time % 3600);
    gl.uniform1f(uniform(film, "uStill"), bubble.still ? 1 : 0);
    gl.uniform1f(uniform(film, "uSky"), Math.min(Math.max(view.sky ?? 1, 0), 1));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  /** What goes past the eye: shreds of cloud, and rain, ice and hail in streaks; behind what stands there, where `depth`. */
  const goingPast = (view: WeatherView, modelView: Float32Array, projection: Float32Array, depth = false) => {
    gl.bindVertexArray(empty);
    const aside = (view.wisps > 0.01 || view.shreds > 0.01) && soft.begin(depth);
    if (view.wisps > 0.01) patches(view, modelView, projection, WISPS, view.eye, 0.34 * view.wisps);
    // Halfway from the eye to the aircraft, which is where the frame's origin is.
    if (view.shreds > 0.01) patches(view, modelView, projection, SHREDS, view.eye.map((at) => at / 2) as Vec3, 0.5 * view.shreds);
    if (aside) {
      soft.end();
      if (depth) gl.enable(gl.DEPTH_TEST);
    }
    const speed = Math.hypot(...view.air);
    if (speed > 1) {
      gl.useProgram(streak);
      gl.uniformMatrix4fv(uniform(streak, "uModelView"), false, modelView);
      gl.uniformMatrix4fv(uniform(streak, "uProjection"), false, projection);
      gl.uniform3f(uniform(streak, "uEye"), ...view.eye);
      for (const [fall, amount] of [[RAIN, view.rain], [ICE, view.ice], [HAIL, view.hail]] as const) {
        if (amount <= 0.01) continue;
        const length = Math.min(speed * fall.exposure, fall.longest) / speed;
        gl.uniform3f(uniform(streak, "uBox"), ...fall.box);
        gl.uniform3f(uniform(streak, "uTravel"), ...carried(view.travel, view.eye, fall.box));
        // Drawn out behind it: from where it is back along the way it came.
        gl.uniform3f(uniform(streak, "uStreak"), -view.air[0] * length, -view.air[1] * length, -view.air[2] * length);
        gl.uniform1f(uniform(streak, "uWidth"), fall.width);
        gl.uniform1f(uniform(streak, "uSeed"), fall.seed);
        gl.uniform4f(uniform(streak, "uColour"), ...fall.colour, fall.alpha);
        gl.drawArrays(gl.TRIANGLES, 0, Math.round(fall.count * Math.min(amount, 1)) * 6);
      }
    }
  };

  return {
    draw(view) {
      const { rain, hail, ice, wisps, bolts } = view;
      const lit = bolts.filter((each) => each.brightness > 0.01 && each.points.length > 1);
      const trailing = view.trails.strength > 0.01 && view.trails.from.length > 0;
      const past = !view.outside && (rain > 0.01 || hail > 0.01 || ice > 0.01 || wisps > 0.01);
      const thick = view.veil / CLOUD_SEEN_M + rain / RAIN_SEEN_M;
      // Only while a lamp is lit: the beam, or a flash.
      const shining = view.lamps && (view.lamps.flashes.length > 0 || Math.max(...view.lamps.beam.colour) > 0.001);
      const lamps = shining && thick > 1e-4 ? view.lamps! : null;
      const bubble = view.bubble && view.bubble.radius > 0 ? view.bubble : null;
      if (!past && !lit.length && view.veil <= 0.003 && view.flash <= 0.003 && !trailing && !lamps && !bubble) return;
      const aspect = begin();
      const modelView = new Float32Array(view.modelView);
      const projection = new Float32Array(perspective(view.fov, aspect, 0.3, 60_000));

      gl.bindVertexArray(empty);
      // The bubble's film first: it is further off than anything else here.
      if (bubble) bubbleFilm(view, bubble, aspect);
      if (trailing) {
        gl.useProgram(trail);
        gl.uniformMatrix4fv(uniform(trail, "uModelView"), false, modelView);
        gl.uniformMatrix4fv(uniform(trail, "uProjection"), false, projection);
        gl.uniform1f(uniform(trail, "uLength"), TRAIL_M);
        gl.uniform1f(uniform(trail, "uTime"), (view.travel[0] / -200) % 1000);
        gl.uniform1f(uniform(trail, "uStrength"), Math.min(view.trails.strength, 1));
        gl.uniform3f(uniform(trail, "uTint"), ...view.trails.tint);
        for (const from of view.trails.from) {
          gl.uniform3f(uniform(trail, "uFrom"), ...from);
          gl.drawArrays(gl.TRIANGLES, 0, TRAIL_STRETCHES * 6);
        }
      }
      // Cloud round the eye, over the world; what is nearer than that goes past in front of it.
      gl.useProgram(wash);
      const veil = cloudColour(view.sky);
      for (const [colour, strength] of [[veil, view.veil * 0.96], [[0.86, 0.89, 1], Math.min(view.flash, 1) * 0.72]] as const) {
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
        gl.uniform1f(uniform(bolt, "uVeil"), boltVeil(view.veil, rain, hail));
        gl.bindVertexArray(boltArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, boltBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, strips, gl.DYNAMIC_DRAW);
        // A violet haze tinting what is there, a blue glow added in it, and the white-hot channel laid over both.
        for (const layer of BOLT_LAYERS) {
          gl.uniform1f(uniform(bolt, "uCover"), layer.cover);
          gl.uniform1f(uniform(bolt, "uWidth"), layer.width);
          gl.uniform1f(uniform(bolt, "uSoft"), layer.soft);
          gl.uniform1f(uniform(bolt, "uCore"), layer.core);
          gl.uniform1f(uniform(bolt, "uSpread"), layer.spread);
          gl.uniform4f(uniform(bolt, "uColour"), ...layer.colour, layer.strength);
          gl.drawArrays(gl.TRIANGLES, 0, strips.length / BOLT_FLOATS);
        }
        gl.bindVertexArray(empty);
      }
      if (lamps) lampsGlow(view, lamps, thick, aspect);
      if (past) goingPast(view, modelView, projection);

      gl.bindVertexArray(null);
      gl.depthMask(true);
    },

    drawNear(view, range, depth) {
      const amount = Math.min(Math.max(view.afterimage ?? 0, 0), 1);
      const near = view.outside && (view.rain > 0.01 || view.hail > 0.01 || view.ice > 0.01 || view.wisps > 0.01 || view.shreds > 0.01);
      const bubble = view.bubble && view.bubble.radius > 0 && bubbleFromOutside(view.bubble.radius, view.bubble.eye) ? view.bubble : null;
      if (!near && amount <= 0.01 && !bubble) return;
      const aspect = begin();
      // The near side of a bubble the eye is outside of: over the aircraft, which is in it.
      if (bubble) {
        gl.bindVertexArray(empty);
        bubbleFilm(view, bubble, aspect, true);
      }
      if (near) {
        if (depth) {
          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.LEQUAL);
        }
        goingPast(view, new Float32Array(view.modelView), new Float32Array(perspective(view.fov, aspect, range[0], range[1])), depth);
        gl.disable(gl.DEPTH_TEST);
      }
      // The dark blotch a close flash leaves on the eye, over the whole picture.
      if (amount > 0.01) {
        gl.bindVertexArray(empty);
        gl.useProgram(blotch);
        gl.uniform1f(uniform(blotch, "uAmount"), amount);
        gl.uniform1f(uniform(blotch, "uAspect"), aspect);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.bindVertexArray(null);
      gl.depthMask(true);
    },

    dispose() {
      for (const program of [streak, wisp, bolt, wash, blotch, trail, glow, film]) if (program) gl.deleteProgram(program);
      glow = null;
      film = null;
      soft.dispose();
      gl.deleteVertexArray(empty);
      gl.deleteVertexArray(boltArray);
      gl.deleteBuffer(boltBuffer);
    },
  };
}
