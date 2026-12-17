/**
 * The ground of a flight wet where it rains (settings.ts `wetGround`):
 * darker, and shining back the sun, or the moon, and the sky.
 *
 * Where it rains is the radar's: the flight's clouds' own volumes, looked
 * into over the lowest kilometres for echo that falls as rain, the same
 * volumes the aircraft is rained on from (flight/weather.ts). Drawn into a
 * map round the aircraft, as the clouds' shadows are (cloudShadow.ts): a
 * texel a few hundred metres across, every cloud into it once, made again
 * when the clouds or the aircraft have moved, and faded over to from the
 * one before. The rain at a place is looked for round it as well, and the
 * map is read smoothed between its texels, so wet ground fades out over a
 * kilometre or two at the rain's edge and the radar's grid never shows.
 *
 * The rain falling now, and nothing of the scans before: the clouds held
 * are the newest scan's, and ground still wet after a shower has passed is
 * not known of.
 *
 * Laid over the ground after its light (flight/groundLight.ts), from the
 * same depths: what the ground's picture is there is read back from a copy
 * of it, darkened, and the light it shines with added. A paved surface, the
 * grey of a road, a runway or a town in the picture, shines more than a
 * field. The lamps of the towns are mirrored in it as they are drawn
 * (flight/townLights.ts).
 */
import { cameraOf } from "../lib/drawOrder";
import { isHandheld } from "../lib/gpuBudget";
import { channels, flightLight } from "../lib/studio/flight/light";
import { compile, invert, type Mat4, type ShadowCaster } from "./cellVolumeLayer";
import { bindShadows, SHADOW_GLSL } from "./cloudShadow";

/**
 * - `spanKm`, `texels` (`handheld` on a phone): how far across the map
 *   round the aircraft is, and in how many texels each way.
 * - `movedShare`: how much of its width the aircraft flies before it is
 *   made again round it; `fadeMs`, how long one gives way to the next;
 *   `lookMs`, how often it is looked whether the clouds have changed.
 * - `lowKm`, `highKm`, `heights`: the heights over the sea rain is looked
 *   for at, between the two: the radar's lowest beams are often over a
 *   kilometre up, and rain is there before it is on the ground.
 * - `fromDbz`, `allDbz`: from what echo there is any rain on the ground,
 *   and from what all of it is wet.
 * - `roundKm`: how far round a place its rain is also looked for: the
 *   radar's voxels are a quarter of a kilometre, and their edge a step.
 */
export const WET = {
  spanKm: 300, texels: 1024, handheld: 512, movedShare: 0.08, fadeMs: 1500, lookMs: 250,
  lowKm: 0.25, highKm: 3, heights: 8, fromDbz: 14, allDbz: 28, roundKm: 0.9,
} as const;

/** The earth round its equator, km: the width of the map's Mercator square. */
const EARTH_KM = 40_030.17;
const kmOf = (mercatorY: number) => EARTH_KM / Math.cosh(Math.PI * (1 - 2 * mercatorY));

/**
 * How wet the ground is under an echo, 0 to 1: nothing under `fromDbz`,
 * the lightest rain, all of it from `allDbz`, a shower; smoothly between,
 * as the shader has it.
 */
export function wetUnder(dbz: number): number {
  const share = Math.min(Math.max((dbz - WET.fromDbz) / (WET.allDbz - WET.fromDbz), 0), 1);
  return share * share * (3 - 2 * share);
}

/**
 * Where in a cloud's cube a place on a map is: a place on the map (0 to 1
 * each way, from its corner of least x and y) times the first two and plus
 * the last two. The map is `span` Mercator units across round `centre`;
 * the cube is `model`'s unit cube in Mercator.
 */
export function cubePlace(model: Mat4, centre: readonly [number, number], span: number): [number, number, number, number] {
  const corner = [centre[0] - span / 2, centre[1] - span / 2];
  return [span / model[0], span / model[5], (corner[0] - model[12]) / model[0], (corner[1] - model[13]) / model[5]];
}

const VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vAt = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/** One cloud's rain into the map: the wettest of it and round it, kept by `MAX`. */
const MAP_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vAt;
uniform sampler3D uVolume;
uniform vec4 uPlace;       // where in the cloud's cube a place on the map is: a scale and an offset
uniform vec4 uWithin;      // the part of the cube it is drawn over, and a little round it: least x and y, most x and y
uniform vec2 uRound;       // how far round a place its rain is looked for, in the cube
uniform vec3 uHeights;     // the lowest and highest heights looked at, in the cube, and how many
uniform float uDbzFloor;
uniform float uDbzScale;
uniform float uDim;
out vec4 wet;

float rainAt(vec2 xy) {
  if (xy.x < uWithin.x || xy.y < uWithin.y || xy.x > uWithin.z || xy.y > uWithin.w) return 0.0;
  float most = 0.0;
  for (float i = 0.0; i < uHeights.z; i += 1.0) {
    vec2 raw = textureLod(uVolume, vec3(xy, mix(uHeights.x, uHeights.y, i / max(uHeights.z - 1.0, 1.0))), 0.0).rg;
    float dbz = raw.r * 255.0 / uDbzScale + uDbzFloor;
    most = max(most, smoothstep(${WET.fromDbz.toFixed(1)}, ${WET.allDbz.toFixed(1)}, dbz) * raw.g);
  }
  return most;
}

void main() {
  vec2 xy = vAt * uPlace.xy + uPlace.zw;
  // And round it, so that where its rain ends is soft, and not the radar's voxels.
  float round4 = rainAt(xy + vec2(uRound.x, 0.0)) + rainAt(xy - vec2(uRound.x, 0.0)) + rainAt(xy + vec2(0.0, uRound.y)) + rainAt(xy - vec2(0.0, uRound.y));
  wet = vec4(min(1.5 * (0.4 * rainAt(xy) + 0.15 * round4), 1.0) * uDim, 0.0, 0.0, 1.0);
}`;

/**
 * How wet a place is, 0 to 1, for a shader that draws on the ground: `at`
 * is the place in Mercator units from the point its uniforms were set for
 * (`bindWet`).
 */
export const WET_GLSL = `
uniform highp sampler2DArray uWet;
// The map shown and the one it is fading from: an offset, a scale and which layer; how much of the first is shown; which there are.
uniform vec4 uWetMaps[2];
uniform float uWetFade;
uniform vec2 uWetHad;

// Smoothed as a cubic B-spline from four lookups, as the shadows are: bilinear shows its texels' corners.
float wetTexel(vec2 uv, float layer) {
  vec2 size = vec2(textureSize(uWet, 0).xy);
  vec2 at = uv * size - 0.5;
  vec2 i = floor(at), f = at - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 p0 = (i - 0.5 + w1 / g0) / size, p1 = (i + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(uWet, vec3(p0, layer), 0.0).r + g1.x * textureLod(uWet, vec3(p1.x, p0.y, layer), 0.0).r)
    + g1.y * (g0.x * textureLod(uWet, vec3(p0.x, p1.y, layer), 0.0).r + g1.x * textureLod(uWet, vec3(p1, layer), 0.0).r);
}
float wetOn(vec4 map, vec2 at) {
  vec2 uv = (at + map.xy) * map.z + 0.5;
  vec2 off = abs(uv - 0.5);
  float inside = 1.0 - smoothstep(0.4, 0.49, max(off.x, off.y));
  return inside > 0.0 ? inside * wetTexel(uv, map.w) : 0.0;
}
float wetAt(vec2 at) {
  float now = uWetHad.x > 0.5 ? wetOn(uWetMaps[0], at) : 0.0;
  if (uWetFade >= 1.0) return now;
  float was = uWetHad.y > 0.5 ? wetOn(uWetMaps[1], at) : 0.0;
  return mix(was, now, uWetFade);
}
`;

/** A map: which layer, where it lies, and what it was made from. */
interface Plate {
  layer: 0 | 1;
  centre: [number, number];
  /** How wide it is, in Mercator units. */
  span: number;
  from: string;
}

/** What is shown now, for whoever draws by it this frame; null with no wet ground. */
let shown: { context: WebGL2RenderingContext; texture: WebGLTexture; now: Plate | null; was: Plate | null; since: number } | null = null;

const fadeOf = (since: number) => Math.min(1, (performance.now() - since) / WET.fadeMs);

/** Whether there is wet ground to draw in this context; see `bindWet`. */
export const wetIn = (context: WebGL2RenderingContext): boolean => Boolean(
  shown?.context === context && flightLight.now.litGround && (shown.now || (shown.was && fadeOf(shown.since) < 1)),
);

/**
 * Give a program with `WET_GLSL` in it the maps, on a texture unit of its
 * own: the places it asks about are counted from `origin`, in Mercator
 * units. With none, it reads every place dry.
 */
export function bindWet(
  context: WebGL2RenderingContext, at: (name: string) => WebGLUniformLocation | null, unit: number, origin: readonly [number, number],
): void {
  const maps = wetIn(context) ? shown : null;
  context.activeTexture(context.TEXTURE0 + unit);
  context.bindTexture(context.TEXTURE_2D_ARRAY, maps?.texture ?? null);
  context.activeTexture(context.TEXTURE0);
  context.uniform1i(at("uWet"), unit);
  const fade = maps ? fadeOf(maps.since) : 1;
  const places = [maps?.now, maps?.was].flatMap((plate) => (plate
    ? [origin[0] - plate.centre[0], origin[1] - plate.centre[1], 1 / plate.span, plate.layer]
    : [0, 0, 1, 0]));
  context.uniform4fv(at("uWetMaps[0]"), places);
  context.uniform1f(at("uWetFade"), fade * fade * (3 - 2 * fade));
  context.uniform2f(at("uWetHad"), maps?.now ? 1 : 0, maps?.was ? 1 : 0);
}

export interface WetGround {
  /** Bring the map up to date with these clouds, round the eye of `main`; asks for frames while it fades in. Leaves the map's own framebuffer bound. */
  cast(casters: () => ShadowCaster[], main: Mat4, repaint: () => void): void;
  /** Forget the map: the ground is dry. */
  dry(): void;
  dispose(): void;
}

export function makeWetGround(context: WebGL2RenderingContext): WetGround {
  const size = isHandheld() ? WET.handheld : WET.texels;
  let program: WebGLProgram | false | null = null;
  const uniforms = new Map<string, WebGLUniformLocation | null>();
  let texture: WebGLTexture | null = null;
  let framebuffer: WebGLFramebuffer | null = null;
  let now: Plate | null = null;
  let since = -Infinity;
  let lookedAt = -Infinity;
  const numbers = new WeakMap<object, number>();
  let last = 0;
  const numberOf = (thing: object) => {
    if (!numbers.has(thing)) numbers.set(thing, last += 1);
    return numbers.get(thing)!;
  };
  const at = (name: string) => {
    if (!uniforms.has(name)) uniforms.set(name, context.getUniformLocation(program as WebGLProgram, name));
    return uniforms.get(name) ?? null;
  };

  function dry(): void {
    if (texture) context.deleteTexture(texture);
    if (framebuffer) context.deleteFramebuffer(framebuffer);
    texture = null;
    framebuffer = null;
    now = null;
    since = -Infinity;
    lookedAt = -Infinity;
    if (shown?.context === context) shown = null;
  }

  /** The shader and the maps, made the first time there is rain; false where this machine will not have them. */
  function ready(): boolean {
    if (program === false) return false;
    try {
      if (!program) {
        const made = context.createProgram()!;
        context.attachShader(made, compile(context, context.VERTEX_SHADER, VERTEX));
        context.attachShader(made, compile(context, context.FRAGMENT_SHADER, MAP_FRAGMENT));
        context.linkProgram(made);
        if (!context.getProgramParameter(made, context.LINK_STATUS)) throw new Error(context.getProgramInfoLog(made) ?? "would not link");
        program = made;
      }
    } catch (error) {
      console.warn("The wet ground would not compile", error);
      program = false;
      return false;
    }
    if (!texture) {
      texture = context.createTexture()!;
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D_ARRAY, texture);
      context.texStorage3D(context.TEXTURE_2D_ARRAY, 1, context.R8, size, size, 2);
      context.texParameteri(context.TEXTURE_2D_ARRAY, context.TEXTURE_MIN_FILTER, context.LINEAR);
      context.texParameteri(context.TEXTURE_2D_ARRAY, context.TEXTURE_MAG_FILTER, context.LINEAR);
      context.texParameteri(context.TEXTURE_2D_ARRAY, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
      context.texParameteri(context.TEXTURE_2D_ARRAY, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
      context.bindTexture(context.TEXTURE_2D_ARRAY, null);
      framebuffer = context.createFramebuffer()!;
    }
    return true;
  }

  /** One cloud's rain into the map being made. */
  function draw(caster: ShadowCaster, plate: Plate): void {
    const { header, extentM } = caster.cutaway;
    const { model, box, dim } = caster;
    const place = cubePlace(model, plate.centre, plate.span);
    const tallKm = extentM[2] / 1000;
    // A little past the part drawn: its rain is looked for round each place, and a neighbour's apron is the same rain.
    const round = [(WET.roundKm * 1000) / extentM[0], (WET.roundKm * 1000) / extentM[1]];
    const within = [
      Math.max(0, box.min[0] - round[0]), Math.max(0, box.min[1] - round[1]), Math.min(1, box.max[0] + round[0]), Math.min(1, box.max[1] + round[1]),
    ];
    const edges = [0, 1].map((axis) => {
      const ends = [(within[axis] - place[2 + axis]) / place[axis], (within[axis + 2] - place[2 + axis]) / place[axis]];
      return [Math.max(0, Math.floor(Math.min(...ends) * size) - 1), Math.min(size, Math.ceil(Math.max(...ends) * size) + 1)];
    });
    if (edges.some(([from, to]) => to <= from)) return;
    context.scissor(edges[0][0], edges[1][0], edges[0][1] - edges[0][0], edges[1][1] - edges[1][0]);
    context.bindTexture(context.TEXTURE_3D, caster.texture);
    context.uniform1i(at("uVolume"), 0);
    context.uniform4f(at("uPlace"), ...place);
    context.uniform4f(at("uWithin"), within[0], within[1], within[2], within[3]);
    context.uniform2f(at("uRound"), round[0], round[1]);
    context.uniform3f(at("uHeights"), WET.lowKm / tallKm, Math.min(WET.highKm / tallKm, 1), WET.heights);
    context.uniform1f(at("uDbzFloor"), header.dbz_floor);
    context.uniform1f(at("uDbzScale"), header.dbz_scale);
    context.uniform1f(at("uDim"), dim);
    context.drawArrays(context.TRIANGLES, 0, 3);
  }

  return {
    cast(castersOf, main, repaint) {
      const time = performance.now();
      if (time - since < WET.fadeMs) repaint();
      if (time - lookedAt < WET.lookMs) return;
      lookedAt = time;
      const back = invert(main);
      if (!back) return;
      const [eyeX, eyeY] = cameraOf(back);
      const casters = castersOf();
      const from = casters.map(({ texture: volume, box, dim }) => `${numberOf(volume)}:${box.min.join()}:${box.max.join()}:${dim}`).sort().join("|");
      const span = WET.spanKm / kmOf(eyeY);
      const moved = now ? Math.max(Math.abs(eyeX - now.centre[0]), Math.abs(eyeY - now.centre[1])) : Infinity;
      if (now?.from === from && moved < span * WET.movedShare) return;
      // No rain now, and none before: nothing to make.
      if (!casters.length && !now) return;
      if (!ready()) return;
      const plate: Plate = { layer: now?.layer === 0 ? 1 : 0, centre: [eyeX, eyeY], span, from };
      context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
      context.framebufferTextureLayer(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, texture, 0, plate.layer);
      context.viewport(0, 0, size, size);
      context.disable(context.SCISSOR_TEST);
      context.colorMask(true, true, true, true);
      context.clearColor(0, 0, 0, 0);
      context.clear(context.COLOR_BUFFER_BIT);
      context.useProgram(program as WebGLProgram);
      context.disable(context.DEPTH_TEST);
      context.disable(context.STENCIL_TEST);
      context.disable(context.CULL_FACE);
      context.depthMask(false);
      context.enable(context.SCISSOR_TEST);
      context.enable(context.BLEND);
      context.blendEquation(context.MAX);
      context.blendFunc(context.ONE, context.ONE);
      context.activeTexture(context.TEXTURE0);
      for (const caster of casters) draw(caster, plate);
      context.blendEquation(context.FUNC_ADD);
      context.bindTexture(context.TEXTURE_3D, null);
      context.disable(context.SCISSOR_TEST);
      context.framebufferTextureLayer(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, null, 0, 0);
      context.bindFramebuffer(context.FRAMEBUFFER, null);
      context.viewport(0, 0, context.drawingBufferWidth, context.drawingBufferHeight);
      const was = now;
      now = plate;
      since = time;
      shown = { context, texture: texture!, now, was, since };
      repaint();
    },

    dry,

    dispose() {
      dry();
      if (program) context.deleteProgram(program);
      program = null;
      uniforms.clear();
    },
  };
}

/** The smaller puddles' size, metres: the pattern repeats every 64 of them. */
const PUDDLE_M = 70;
/** The pattern's metres to a Mercator unit: the same everywhere, so it stays where it lies as the eye moves north. */
const PATTERN_METRES = EARTH_KM * 1000;

/*
 * The wet ground itself, over the ground's picture after its light: what
 * the picture is there, read back from a copy of it, darkened as wet earth
 * and stone are, and less of it where the surface mirrors more; and what it
 * mirrors added: the sky, by how slantwise it is looked at (Fresnel, as
 * water), and the sun's or the moon's glint, through the clouds' shadows, as
 * the share of a rough wet surface's facets that tilt to send it to the eye.
 * Puddles and films of water, patches some hundreds of metres across, mirror
 * more and are smoother; a paved surface, grey in the picture, more than a
 * field. The haze over it is left as it is.
 */
const SHEEN_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform highp sampler2D uDepth;
uniform sampler2D uPicture;
// As the ground's light has them (flight/groundLight.ts).
uniform vec2 uDepthRange;
uniform vec2 uFar;
uniform vec3 uRay;
uniform vec3 uRayRight;
uniform vec3 uRayUp;
uniform vec2 uEyeUp;
uniform vec4 uFog;
uniform vec3 uSun;         // the way to the sun, or the moon: east, north and up
uniform vec3 uGlitter;     // its colour as water throws it back, and how strongly (light.ts)
uniform float uGlint;
uniform vec3 uZenith;      // the sky overhead and at the horizon, as it is mirrored
uniform vec3 uHorizon;
uniform vec3 uEyeM;        // where the eye is in the puddles' pattern, metres east and south; and its metres to a Mercator unit
out vec4 colour;
${SHADOW_GLSL}
${WET_GLSL}

float cell(ivec2 at) {
  uvec2 q = uvec2(at & 63) * uvec2(1597334673u, 3812015801u);
  return float((q.x ^ q.y) * 1597334673u) * (1.0 / 4294967295.0);
}
float noise(vec2 at) {
  ivec2 i = ivec2(floor(at));
  vec2 f = fract(at);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(cell(i), cell(i + ivec2(1, 0)), u.x), mix(cell(i + ivec2(0, 1)), cell(i + 1), u.x), u.y);
}
float fresnel(float facing) {
  return 0.02 + 0.98 * pow(1.0 - clamp(facing, 0.0, 1.0), 5.0);
}

void main() {
  float depth = (texture(uDepth, vAt).r - uDepthRange.x) / (uDepthRange.y - uDepthRange.x);
  if (depth >= 1.0) discard;
  float away = uFar.x / (2.0 * (1.0 - depth) + uFar.y);
  vec3 from = (uRay + uRayRight * vAt.x + uRayUp * vAt.y) * away;
  float wet = wetAt(from.xy);
  if (wet < 0.003) discard;
  vec3 picture = texture(uPicture, vAt).rgb;

  // The puddles: patches of two sizes, the pattern 64 cells of the smaller, each its mean where a pixel spans more than its cells.
  vec2 metres = uEyeM.xy + from.xy * uEyeM.z;
  float footprint = max(length(dFdx(metres)), length(dFdy(metres)));
  float broad = mix(0.5, noise(metres / ${(PUDDLE_M * 4).toFixed(1)}), 1.0 - smoothstep(${(PUDDLE_M * 2).toFixed(1)}, ${(PUDDLE_M * 8).toFixed(1)}, footprint));
  float fine = mix(0.5, noise(metres / ${PUDDLE_M.toFixed(1)} + 17.0), 1.0 - smoothstep(${(PUDDLE_M / 2).toFixed(1)}, ${(PUDDLE_M * 2).toFixed(1)}, footprint));
  float puddle = smoothstep(0.45, 0.85, 0.65 * broad + 0.35 * fine);
  // Grey in the picture, and not dark: a road, a runway, a town.
  float grey = max(max(picture.r, picture.g), picture.b) - min(min(picture.r, picture.g), picture.b);
  float paved = (1.0 - smoothstep(0.04, 0.12, grey)) * smoothstep(0.12, 0.3, dot(picture, vec3(0.2126, 0.7152, 0.0722)));
  float slick = max(puddle, paved);
  float mirror = wet * mix(0.15, 0.9, slick);

  vec3 toEye = normalize(vec3(-from.x, from.y, -from.z));
  float facing = max(toEye.z, 1e-3);
  float sky = fresnel(facing) * mirror;
  float sun = sunThrough(from.xy + shadowFoot(uEyeUp.x + from.z * uEyeUp.y));
  vec3 mirrored = mix(uHorizon, uZenith, smoothstep(0.0, 1.0, sqrt(facing))) * mix(0.5, 1.0, sun);

  vec3 halfway = normalize(toEye + uSun);
  float c = max(halfway.z, 1e-3);
  float c2 = c * c;
  float rough = mix(0.09, 0.02, slick);
  float facets = exp((c2 - 1.0) / (c2 * rough)) / (3.14159 * rough * c2 * c2);
  float glint = facets * fresnel(dot(halfway, toEye)) / (4.0 * facing) * step(0.0, uSun.z) * uGlint * mirror * sun;
  glint = 2.0 * (1.0 - exp(-glint / 2.0));

  float thick = uFog.y / (uFog.y - uFog.x) * (1.0 - uFog.x / max(away, 1e-9));
  float haze = thick > uFog.z ? pow(clamp((thick - uFog.z) / (1.0 - uFog.z), 0.0, 1.0), 2.0) * uFog.w : 0.0;
  // Wet earth is darker by two fifths, wet stone by a quarter; and what is mirrored is not the surface's own.
  vec3 wetted = picture * mix(1.0, mix(0.6, 0.75, paved), wet) * (1.0 - sky) + mirrored * sky + uGlitter * glint;
  colour = vec4(mix(wetted, picture, haze), 1.0);
}`;

/** What the ground's light has worked out for its own pass, for the wet ground's over it. */
export interface GroundFrame {
  depth: WebGLTexture;
  depthRange: [number, number];
  far: [number, number];
  ray: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  eyeUp: [number, number];
  fog: [number, number, number, number];
  /** The eye, in Mercator units. */
  eye: [number, number];
}

export interface WetSheen {
  /** Draw it over the map's picture: units 0 to 3 are its own while it does. */
  draw(gl: WebGL2RenderingContext, frame: GroundFrame): void;
  dispose(gl: WebGL2RenderingContext): void;
}

export function makeWetSheen(): WetSheen {
  let program: WebGLProgram | false | null = null;
  const uniforms = new Map<string, WebGLUniformLocation | null>();
  /** The map's picture, copied to where a shader may read it; `false` where a machine will not copy it. */
  let picture: { framebuffer: WebGLFramebuffer; texture: WebGLTexture; width: number; height: number } | false | null = null;

  function drop(gl: WebGL2RenderingContext): void {
    if (!picture) return;
    gl.deleteFramebuffer(picture.framebuffer);
    gl.deleteTexture(picture.texture);
    picture = null;
  }

  function copied(gl: WebGL2RenderingContext): WebGLTexture | null {
    if (picture === false) return null;
    const [width, height] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    let fresh = false;
    if (!picture || picture.width !== width || picture.height !== height) {
      drop(gl);
      const texture = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
      const framebuffer = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      picture = { framebuffer, texture, width, height };
      fresh = true;
      // Whatever went wrong before this is not this copy's.
      while (gl.getError() !== gl.NO_ERROR);
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, picture.framebuffer);
    gl.disable(gl.SCISSOR_TEST);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (fresh && gl.getError() !== gl.NO_ERROR) {
      drop(gl);
      picture = false;
      return null;
    }
    return picture.texture;
  }

  function built(gl: WebGL2RenderingContext): WebGLProgram | null {
    if (program !== null) return program || null;
    try {
      const made = gl.createProgram()!;
      gl.attachShader(made, compile(gl, gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(made, compile(gl, gl.FRAGMENT_SHADER, SHEEN_FRAGMENT));
      gl.linkProgram(made);
      if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(made) ?? "would not link");
      program = made;
    } catch (error) {
      console.warn("The wet ground's sheen would not compile", error);
      program = false;
    }
    return program || null;
  }

  return {
    draw(gl, frame) {
      const using = built(gl);
      const copy = using ? copied(gl) : null;
      if (!using || !copy) return;
      const at = (name: string) => {
        if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(using, name));
        return uniforms.get(name) ?? null;
      };
      gl.useProgram(using);
      bindShadows(gl, at, 1, frame.eye);
      bindWet(gl, at, 2, frame.eye);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, copy);
      gl.uniform1i(at("uPicture"), 3);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, frame.depth);
      gl.uniform1i(at("uDepth"), 0);
      gl.uniform2f(at("uDepthRange"), ...frame.depthRange);
      gl.uniform2f(at("uFar"), ...frame.far);
      gl.uniform3f(at("uRay"), ...frame.ray);
      gl.uniform3f(at("uRayRight"), ...frame.right);
      gl.uniform3f(at("uRayUp"), ...frame.up);
      gl.uniform2f(at("uEyeUp"), ...frame.eyeUp);
      gl.uniform4f(at("uFog"), ...frame.fog);
      const { toward, glitter, glint, sky } = flightLight.now;
      const length = Math.hypot(...toward) || 1;
      gl.uniform3f(at("uSun"), toward[0] / length, toward[1] / length, toward[2] / length);
      gl.uniform3f(at("uGlitter"), ...glitter);
      gl.uniform1f(at("uGlint"), glint);
      gl.uniform3f(at("uZenith"), ...channels(String(sky["sky-color"])));
      gl.uniform3f(at("uHorizon"), ...channels(String(sky["horizon-color"])));
      const wrapped = (mercator: number) => {
        const metres = mercator * PATTERN_METRES;
        return metres - Math.floor(metres / (64 * PUDDLE_M)) * 64 * PUDDLE_M;
      };
      gl.uniform3f(at("uEyeM"), wrapped(frame.eye[0]), wrapped(frame.eye[1]), PATTERN_METRES);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.depthMask(false);
      // The picture's own opacity left as it was.
      gl.colorMask(true, true, true, false);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.colorMask(true, true, true, true);
      gl.enable(gl.BLEND);
      gl.depthMask(true);
      for (const [unit, target] of [[3, gl.TEXTURE_2D], [2, gl.TEXTURE_2D_ARRAY], [1, gl.TEXTURE_2D_ARRAY], [0, gl.TEXTURE_2D]] as const) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(target, null);
      }
    },

    dispose(gl) {
      drop(gl);
      if (program) gl.deleteProgram(program);
      program = null;
      uniforms.clear();
    },
  };
}
