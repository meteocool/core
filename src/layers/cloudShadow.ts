/**
 * The shadows a flight's clouds throw on what is under them.
 *
 * The clouds seen from the sun, as a map: for each place at the level of the
 * sea round the aircraft, how much of the sun's light comes through all the
 * cloud on the way to it. What is higher than the sea (a mountain, a lake in
 * one) reads it where the way from it to the sun would have met the sea;
 * see `SHADOW_GLSL`. One map does for all of that, since what it shades is
 * under the clouds: it does not say where on the way the cloud is, and so
 * does nothing for what flies among them, whose shade is worked out apart
 * (lib/studio/flight/shade.ts).
 *
 * A low sun throws the shadow of a tower twelve kilometres high for more
 * than a hundred kilometres, so nothing is looked for along a ray from the
 * ground: each cloud is drawn into the map once, wherever its shadow falls,
 * its light multiplied with what is there. The map is made again when the
 * clouds, the sun or the aircraft have moved, a few clouds a frame into a
 * copy of it that is not shown yet, and then faded over to: no frame pays
 * for all of it, and no shadow jumps.
 *
 * Heights are true here, as they are to the clouds' own light, and not as
 * tall as the map draws them: shadows fall where they would on the real
 * ground, as long as the sun's height says.
 */
import type { Map as GlMap } from "maplibre-gl";
import { cameraOf } from "../lib/drawOrder";
import { isHandheld } from "../lib/gpuBudget";
import { flightLight } from "../lib/studio/flight/light";
import { CLOUD_SHAPE_FINE } from "../lib/studio/flight/cloudShape";
import { compile, invert, type Mat4, type ShadowCaster } from "./cellVolumeLayer";
import { VERTICAL_SCALE } from "./terrain";

/**
 * - `spanKm`: how far across each of the two maps is, round the aircraft:
 *   one near and fine, one far and coarse, both `texels` (`handheld`'s on a
 *   phone) each way.
 * - `movedShare`: how much of the near one's width the aircraft flies before
 *   they are made again round it.
 * - `fadeMs`: how long one set takes to give way to the next.
 * - `lookMs`: how often it is looked whether there is anything to make again.
 * - `draws`, `handheldDraws`: how many clouds are drawn into a map a frame.
 * - `stepKm`, `steps`: how finely a cloud is gone through, and in how many steps at most.
 * - `perKm`: how opaque cloud is to the sun, as the sky's own shadows have it.
 */
const SHADOW = {
  spanKm: [110, 620], texels: 512, handheld: 384, movedShare: 0.08, fadeMs: 700, lookMs: 250,
  draws: 10, handheldDraws: 4, stepKm: 0.5, steps: 64, perKm: "1.15",
} as const;

/** The earth round its equator, km: the width of the map's Mercator square. */
const EARTH_KM = 40_030.17;
const kmOf = (mercatorY: number) => EARTH_KM / Math.cosh(Math.PI * (1 - 2 * mercatorY));

const VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vAt = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vAt;
uniform sampler3D uVolume;
uniform sampler3D uAnvilMap;
uniform vec4 uMapGrid;     // where in the anvil map a place in the cube is (cellVolumeLayer.ts ANVIL_READ)
uniform vec3 uMapHeight;
uniform vec4 uPlace;       // where in the cloud's cube a place on this map is, at sea level: a scale and an offset
uniform vec3 uWay;         // a kilometre towards the sun, in the cube
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform float uTall;       // how high the cube is, km
uniform float uBaseKm;
uniform float uDbzFloor;
uniform float uDbzScale;
uniform float uLow;
uniform float uHigh;
uniform float uDim;
uniform vec2 uTexel;       // a texel of this map, and how many rays across one are sent
uniform float uRays;
out vec4 light;

// How much cloud a place is: the sky's own body of it (cloudscape.ts skyBody), and the thinner anvil where the sky has worked out where those lie.
float cover(vec3 p) {
  vec2 raw = textureLod(uVolume, p, 0.0).rg;
  float body = smoothstep(uLow - 6.0, uHigh - 3.0, raw.r * 255.0 / uDbzScale + uDbzFloor) * raw.g;
  float up = p.z * uTall;
  if (uMapHeight.z > 0.5 && up > ${CLOUD_SHAPE_FINE.anvilKm.toFixed(1)}) {
    float lies = textureLod(uAnvilMap, vec3(p.xy * uMapGrid.xy + uMapGrid.zw, (up - uMapHeight.x) / uMapHeight.y), 0.0).r;
    float blown = smoothstep(0.1, 0.6, lies);
    float under = ${CLOUD_SHAPE_FINE.anvilKm.toFixed(1)} + 1.6 * (1.0 - blown);
    body = max(body, 0.45 * blown * smoothstep(under, under + 1.5, up) * (1.0 - smoothstep(${(CLOUD_SHAPE_FINE.lidKm - 0.9).toFixed(1)}, ${CLOUD_SHAPE_FINE.lidKm.toFixed(1)}, up)));
  }
  return body * smoothstep(uBaseKm - 0.2, uBaseKm + 0.5, up);
}

// How much of the sun comes through this cloud to a place on the map.
float through(vec2 at) {
  vec3 from = vec3(at * uPlace.xy + uPlace.zw, 0.0);
  vec3 a = (uBoxMin - from) / uWay;
  vec3 b = (uBoxMax - from) / uWay;
  vec3 low = min(a, b), high = max(a, b);
  float near = max(max(max(low.x, low.y), low.z), 0.0);
  float far = min(min(high.x, high.y), high.z);
  if (far <= near) return 1.0;
  float count = clamp(ceil((far - near) / ${SHADOW.stepKm}), 2.0, ${SHADOW.steps}.0);
  float stride = (far - near) / count;
  float cloud = 0.0;
  for (float i = 0.0; i < count; i += 1.0) {
    cloud += cover(from + uWay * (near + stride * (i + 0.5))) * stride;
    // Nothing a byte can tell from darker still.
    if (cloud * ${SHADOW.perKm} > 5.6) break;
  }
  return exp(-${SHADOW.perKm} * cloud);
}

void main() {
  float sum = 0.0;
  for (float y = 0.0; y < uRays; y += 1.0) {
    for (float x = 0.0; x < uRays; x += 1.0) sum += through(vAt + ((vec2(x, y) + 0.5) / uRays - 0.5) * uTexel);
  }
  light = vec4(vec3(mix(1.0, sum / (uRays * uRays), uDim)), 1.0);
}`;

/**
 * How much of the sun reaches a place, 0 to 1, for a shader that shades by
 * the maps: `at` is the place in Mercator units from the point its uniforms
 * were set for (`bindShadows`), moved by `shadowFoot` to where it reads them.
 */
export const SHADOW_GLSL = `
uniform highp sampler2DArray uShadows;
// The set shown and the one it is fading from, each near and far: an offset, a scale, and which layer.
uniform vec4 uShadowMaps[4];
uniform float uShadowFade;   // how much of the first is shown: 0 to 1
uniform vec2 uShadowHad;     // and which of the two sets there are

// Smoothed as a cubic B-spline from four lookups: a texel is hundreds of metres across, and bilinear shows its corners.
float shadowTexel(vec2 uv, float layer) {
  vec2 size = vec2(textureSize(uShadows, 0).xy);
  vec2 at = uv * size - 0.5;
  vec2 i = floor(at), f = at - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 p0 = (i - 0.5 + w1 / g0) / size, p1 = (i + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(uShadows, vec3(p0, layer), 0.0).r + g1.x * textureLod(uShadows, vec3(p1.x, p0.y, layer), 0.0).r)
    + g1.y * (g0.x * textureLod(uShadows, vec3(p0.x, p1.y, layer), 0.0).r + g1.x * textureLod(uShadows, vec3(p1, layer), 0.0).r);
}
float shadowSet(vec4 near, vec4 far, vec2 at) {
  vec2 close = (at + near.xy) * near.z + 0.5;
  vec2 wide = (at + far.xy) * far.z + 0.5;
  vec2 out0 = abs(close - 0.5), out1 = abs(wide - 0.5);
  float inNear = 1.0 - smoothstep(0.42, 0.49, max(out0.x, out0.y));
  float inFar = 1.0 - smoothstep(0.4, 0.49, max(out1.x, out1.y));
  float sun = 1.0;
  if (inNear < 1.0 && inFar > 0.0) sun = mix(1.0, shadowTexel(wide, far.w), inFar);
  if (inNear > 0.0) sun = mix(sun, shadowTexel(close, near.w), inNear);
  return sun;
}
float sunThrough(vec2 at) {
  float now = uShadowHad.x > 0.5 ? shadowSet(uShadowMaps[0], uShadowMaps[1], at) : 1.0;
  if (uShadowFade >= 1.0) return now;
  float was = uShadowHad.y > 0.5 ? shadowSet(uShadowMaps[2], uShadowMaps[3], at) : 1.0;
  return mix(was, now, uShadowFade);
}
// What a place so many metres up (as the map draws heights) is moved by, to where the way from it to the sun met the sea.
uniform vec2 uShadowFoot;
vec2 shadowFoot(float drawnM) { return uShadowFoot * drawnM; }
`;

/** A set of the two maps: which pair of layers, where they lie, and what they were made from. */
interface Plate {
  pair: 0 | 1;
  centre: [number, number];
  /** How wide each is, in Mercator units. */
  span: [number, number];
  from: string;
}

/** What is shown now, for whoever shades by it this frame; null with no shadows. */
let shown: { context: WebGL2RenderingContext; texture: WebGLTexture; now: Plate | null; was: Plate | null; since: number } | null = null;

/** Whether there are shadows to shade by in this context; see `bindShadows`. */
export const shadowsIn = (context: WebGL2RenderingContext): boolean => shown?.context === context && flightLight.now.shadows;

/**
 * Give a program with `SHADOW_GLSL` in it the maps, on a texture unit of its
 * own: the places it asks about are counted from `origin`, in Mercator
 * units. Whether there is anything in them; with nothing, it has full sun.
 */
export function bindShadows(
  context: WebGL2RenderingContext, at: (name: string) => WebGLUniformLocation | null, unit: number, origin: readonly [number, number],
): boolean {
  const maps = shadowsIn(context) ? shown : null;
  context.activeTexture(context.TEXTURE0 + unit);
  context.bindTexture(context.TEXTURE_2D_ARRAY, maps?.texture ?? null);
  context.activeTexture(context.TEXTURE0);
  context.uniform1i(at("uShadows"), unit);
  const fade = maps ? Math.min(1, (performance.now() - maps.since) / SHADOW.fadeMs) : 1;
  const places = [maps?.now, maps?.was].flatMap((plate) => [0, 1].flatMap((level) => (plate
    ? [origin[0] - plate.centre[0], origin[1] - plate.centre[1], 1 / plate.span[level], plate.pair * 2 + level]
    : [0, 0, 1, 0])));
  context.uniform4fv(at("uShadowMaps[0]"), places);
  context.uniform1f(at("uShadowFade"), fade * fade * (3 - 2 * fade));
  context.uniform2f(at("uShadowHad"), maps?.now ? 1 : 0, maps?.was ? 1 : 0);
  context.uniform2f(at("uShadowFoot"), ...shadowFoot(flightLight.now.toward, origin[1]));
  return Boolean(maps && (maps.now || (maps.was && fade < 1)));
}

/**
 * How far off a place one metre up (as the map draws heights, `VERTICAL_SCALE`
 * tall) its shadow is at sea level, in Mercator units east and south: away
 * from the sun, the further the lower it stands.
 */
export function shadowFoot(toward: readonly [number, number, number], mercatorY: number): [number, number] {
  const perMetre = 1 / (kmOf(mercatorY) * 1000 * VERTICAL_SCALE * toward[2]);
  return [-toward[0] * perMetre, toward[1] * perMetre];
}

/**
 * Where a cloud's shadow falls at sea level, in its own cube's units east
 * and north: round the feet of its box's corners, from where its cloud
 * begins up. Out of `wayKm`, a kilometre towards the sun in the cube.
 */
export function shadowBounds(
  box: { min: readonly [number, number, number]; max: readonly [number, number, number] }, way: readonly [number, number, number], from: number,
): { min: [number, number]; max: [number, number] } | null {
  const [low, high] = [Math.max(box.min[2], from), box.max[2]];
  if (high <= low) return null;
  const reach = [0, 1].map((axis) => {
    const slope = way[axis] / way[2];
    const feet = [low, high].flatMap((z) => [box.min[axis] - z * slope, box.max[axis] - z * slope]);
    return [Math.min(...feet), Math.max(...feet)];
  });
  return { min: [reach[0][0], reach[1][0]], max: [reach[0][1], reach[1][1]] };
}

export interface CloudShadows {
  /**
   * Bring the maps up to date with these clouds, a little of it this frame:
   * their floor and full band of echo, and where cloud begins, km. Asks for
   * another frame while there is more to come. Leaves the map's own
   * framebuffer bound.
   */
  cast(casters: () => ShadowCaster[], low: number, high: number, baseKm: number, main: Mat4): void;
  dispose(): void;
}

export function makeCloudShadows(context: WebGL2RenderingContext, map: GlMap | null): CloudShadows {
  const handheld = isHandheld();
  const size = handheld ? SHADOW.handheld : SHADOW.texels;
  let program: WebGLProgram | false | null = null;
  const uniforms = new Map<string, WebGLUniformLocation | null>();
  let texture: WebGLTexture | null = null;
  let framebuffer: WebGLFramebuffer | null = null;
  let now: Plate | null = null;
  let was: Plate | null = null;
  let since = -Infinity;
  let lookedAt = -Infinity;
  /** The set being made, and what of it is still to draw: each cloud, into each map. */
  let making: {
    plate: Plate; left: Array<{ caster: ShadowCaster; level: 0 | 1 }>; sun: readonly [number, number, number]; low: number; high: number; baseKm: number;
  } | null = null;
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

  function drop(): void {
    if (texture) context.deleteTexture(texture);
    if (framebuffer) context.deleteFramebuffer(framebuffer);
    texture = null;
    framebuffer = null;
    now = null;
    was = null;
    making = null;
    since = -Infinity;
    lookedAt = -Infinity;
    if (shown?.context === context) shown = null;
  }

  /** The shader and the maps, made the first time there are shadows; false where this machine will not have them. */
  function ready(): boolean {
    if (program === false) return false;
    try {
      if (!program) {
        const made = context.createProgram()!;
        context.attachShader(made, compile(context, context.VERTEX_SHADER, VERTEX));
        context.attachShader(made, compile(context, context.FRAGMENT_SHADER, FRAGMENT));
        context.linkProgram(made);
        if (!context.getProgramParameter(made, context.LINK_STATUS)) throw new Error(context.getProgramInfoLog(made) ?? "would not link");
        program = made;
      }
    } catch (error) {
      // The flight goes on without them.
      console.warn("The clouds' shadows would not compile", error);
      program = false;
      return false;
    }
    if (!texture) {
      texture = context.createTexture()!;
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D_ARRAY, texture);
      context.texStorage3D(context.TEXTURE_2D_ARRAY, 1, context.R8, size, size, 4);
      context.texParameteri(context.TEXTURE_2D_ARRAY, context.TEXTURE_MIN_FILTER, context.LINEAR);
      context.texParameteri(context.TEXTURE_2D_ARRAY, context.TEXTURE_MAG_FILTER, context.LINEAR);
      context.texParameteri(context.TEXTURE_2D_ARRAY, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
      context.texParameteri(context.TEXTURE_2D_ARRAY, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
      context.bindTexture(context.TEXTURE_2D_ARRAY, null);
      framebuffer = context.createFramebuffer()!;
    }
    shown = { context, texture, now, was, since };
    return true;
  }

  /** Draw one cloud into one of the maps being made. */
  function draw({ caster, level }: { caster: ShadowCaster; level: 0 | 1 }): void {
    const { plate, sun, low, high, baseKm } = making!;
    const { header, extentM } = caster.cutaway;
    const { model, box } = caster;
    const extentKm = extentM.map((metres) => metres / 1000);
    const tall = extentKm[2];
    const length = Math.hypot(...sun);
    // Never quite along a side of the cube: a ray has to cross it somewhere.
    const way = sun.map((part, axis) => (Math.abs(part) < 1e-5 ? 1e-5 : part) / length / extentKm[axis]) as [number, number, number];
    const span = plate.span[level];
    const corner = [plate.centre[0] - span / 2, plate.centre[1] - span / 2];
    const place = [span / model[0], span / model[5], (corner[0] - model[12]) / model[0], (corner[1] - model[13]) / model[5]];
    const bounds = shadowBounds(box, way, Math.max(baseKm - 0.2, 0) / tall);
    if (!bounds) return;
    const edges = [0, 1].map((axis) => {
      const ends = [(bounds.min[axis] - place[2 + axis]) / place[axis], (bounds.max[axis] - place[2 + axis]) / place[axis]];
      return [Math.max(0, Math.floor(Math.min(...ends) * size) - 1), Math.min(size, Math.ceil(Math.max(...ends) * size) + 1)];
    });
    if (edges.some(([from, to]) => to <= from)) return;
    context.framebufferTextureLayer(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, texture, 0, plate.pair * 2 + level);
    context.scissor(edges[0][0], edges[1][0], edges[0][1] - edges[0][0], edges[1][1] - edges[1][0]);
    context.activeTexture(context.TEXTURE1);
    context.bindTexture(context.TEXTURE_3D, caster.anvils?.texture ?? null);
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_3D, caster.texture);
    context.uniform1i(at("uVolume"), 0);
    context.uniform1i(at("uAnvilMap"), 1);
    context.uniform4f(at("uMapGrid"), ...(caster.anvils?.grid ?? [0, 0, 0, 0]));
    context.uniform3f(at("uMapHeight"), ...(caster.anvils?.height ?? [0, 1, 0]));
    context.uniform4f(at("uPlace"), place[0], place[1], place[2], place[3]);
    context.uniform3f(at("uWay"), ...way);
    context.uniform3f(at("uBoxMin"), ...box.min);
    context.uniform3f(at("uBoxMax"), ...box.max);
    context.uniform1f(at("uTall"), tall);
    context.uniform1f(at("uBaseKm"), baseKm);
    context.uniform1f(at("uDbzFloor"), header.dbz_floor);
    context.uniform1f(at("uDbzScale"), header.dbz_scale);
    context.uniform1f(at("uLow"), low);
    context.uniform1f(at("uHigh"), high);
    context.uniform1f(at("uDim"), caster.dim);
    context.uniform2f(at("uTexel"), 1 / size, 1 / size);
    // A texel of the far map is several of a cloud's voxels across: four rays to one, or a tower falls between two.
    context.uniform1f(at("uRays"), level === 1 ? 2 : 1);
    context.drawArrays(context.TRIANGLES, 0, 3);
  }

  return {
    cast(castersOf, low, high, baseKm, main) {
      const { shadows, toward } = flightLight.now;
      if (!shadows) {
        if (texture) drop();
        return;
      }
      const time = performance.now();
      const fading = time - since < SHADOW.fadeMs;
      const again = () => {
        if (map?.getContainer().isConnected) map.triggerRepaint();
      };
      if (!making && (fading || time - lookedAt < SHADOW.lookMs)) {
        if (fading) again();
        return;
      }
      const back = invert(main);
      if (!back || !ready()) return;
      const casters = castersOf();
      if (making) {
        // A cloud let go of since has no texture to draw any more: begun again without it.
        // Of one still there, the map of its anvils may have been made anew and the old one deleted; its box stays, as a cloud can be in several pieces.
        const held = new Map(casters.map((caster) => [caster.texture, caster.anvils]));
        if (making.left.some(({ caster }) => !held.has(caster.texture))) making = null;
        else for (const job of making.left) job.caster = { ...job.caster, anvils: held.get(job.caster.texture)! };
      }
      if (!making) {
        lookedAt = time;
        const [eyeX, eyeY] = cameraOf(back);
        const from = [toward.join(), low, high, baseKm, ...casters.map(({ texture: volume, box, dim, anvils }) => (
          `${numberOf(volume)}:${box.min.join()}:${box.max.join()}:${dim}:${anvils?.stamp ?? 0}`
        )).sort()].join("|");
        const span = SHADOW.spanKm.map((km) => km / kmOf(eyeY)) as [number, number];
        const moved = now ? Math.max(Math.abs(eyeX - now.centre[0]), Math.abs(eyeY - now.centre[1])) : Infinity;
        if (now?.from === from && moved < span[0] * SHADOW.movedShare) return;
        const pair = now?.pair === 0 ? 1 : 0;
        making = {
          plate: { pair, centre: [eyeX, eyeY], span, from },
          left: casters.flatMap((caster) => ([0, 1] as const).map((level) => ({ caster, level }))),
          sun: toward, low, high, baseKm,
        };
        // Its layers are drawn into from here on: nothing is faded from them any more.
        was = null;
        context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
        context.disable(context.SCISSOR_TEST);
        context.colorMask(true, true, true, true);
        context.clearColor(1, 1, 1, 1);
        for (const level of [0, 1]) {
          context.framebufferTextureLayer(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, texture, 0, pair * 2 + level);
          context.clear(context.COLOR_BUFFER_BIT);
        }
        context.clearColor(0, 0, 0, 0);
      }
      context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
      context.viewport(0, 0, size, size);
      context.useProgram(program as WebGLProgram);
      context.disable(context.DEPTH_TEST);
      context.disable(context.STENCIL_TEST);
      context.disable(context.CULL_FACE);
      context.depthMask(false);
      context.colorMask(true, true, true, true);
      context.enable(context.SCISSOR_TEST);
      context.enable(context.BLEND);
      context.blendEquation(context.FUNC_ADD);
      context.blendFunc(context.ZERO, context.SRC_COLOR);
      for (const job of making.left.splice(0, handheld ? SHADOW.handheldDraws : SHADOW.draws)) draw(job);
      context.framebufferTextureLayer(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, null, 0, 0);
      context.activeTexture(context.TEXTURE1);
      context.bindTexture(context.TEXTURE_3D, null);
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_3D, null);
      context.disable(context.SCISSOR_TEST);
      context.bindFramebuffer(context.FRAMEBUFFER, null);
      context.viewport(0, 0, context.drawingBufferWidth, context.drawingBufferHeight);
      if (!making.left.length) {
        was = now;
        now = making.plate;
        since = time;
        making = null;
      }
      shown = { context, texture: texture!, now, was, since };
      again();
    },

    dispose() {
      drop();
      if (program) context.deleteProgram(program);
      program = null;
      uniforms.clear();
    },
  };
}
