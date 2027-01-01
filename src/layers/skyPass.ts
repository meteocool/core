/**
 * The clear sky of a flight, over the map's own: looked up in a small table
 * of what the air there looks like (lib/studio/flight/skyDome.ts), one lookup
 * a pixel. Drawn as the sun is (scenicPass.ts): at the far end of the depth
 * range, before the clouds, so the ground and the clouds hide it.
 *
 * And with it the haze over the ground: the same air, between the eye and
 * what of the ground each pixel shows, by the depths the ground's light was
 * laid by (flight/groundLight.ts). The map's own haze begins fifty times as
 * far off as the eye is high, and from an airliner a town a hundred
 * kilometres off was as crisp as one underneath.
 */
import type { GroundDepths } from "../lib/studio/flight/groundDepths";
import { OPENED_GLSL } from "../lib/studio/flight/exposure";
import { AIR_BETWEEN_GLSL } from "../lib/studio/flight/light";
import { DOME_COLUMNS, DOME_ROWS, HAZE, HAZE_KM, HAZE_SWALLOWS, RAYLEIGH, RAYLEIGH_KM, groundShades, skyDome } from "../lib/studio/flight/skyDome";
import { VERTICAL_SCALE } from "./terrain";

/** How much of the air's haze is laid over the ground: all of it, on a clear day, leaves little of a town fifty kilometres off, and one flies to see it. */
const HAZE_SEEN = "0.45";
/** What is left of the light in the haze under an overcast. */
export const SHADED_HAZE = "0.74";

const VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vAt = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 1.0, 1.0);
}`;

/** GLSL for the sun's disc and the glare tight round it, laid on the sky: so much of it, 1 where the picture is full, where it is white whatever the sun's colour. */
export const SUN_LAID_GLSL = `
vec4 sunLaid(vec3 tint, float much) {
  float whole = max(tint.r, max(tint.g, tint.b));
  float hides = min(much * whole, 1.0);
  return vec4(mix(tint / max(whole, 1e-4), vec3(1.0), 0.5 + 0.4 * hides) * hides, hides);
}`;

/** GLSL for the clear sky a way, east, south and up as the sun's: the table looked up as domeColumn and domeRow have it. */
export const DOME_GLSL = `
uniform sampler2D uDome;
vec3 domeSky(vec3 ray, vec3 sun) {
  float along = dot(normalize(ray.xy + 1e-6), normalize(sun.xy + 1e-6));
  vec2 at = sqrt(vec2(acos(clamp(along, -1.0, 1.0)), 2.0 * asin(clamp(ray.z, 0.0, 1.0))) / 3.14159265);
  const vec2 size = vec2(${DOME_COLUMNS}.0, ${DOME_ROWS}.0);
  return textureLod(uDome, (at * (size - 1.0) + 0.5) / size, 0.0).rgb;
}
`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform vec3 uRay[4];   // the picture's corners: bottom left, bottom right, top left, top right; east, south and up
uniform vec3 uSun;
uniform float uShare;   // how much of the sky it is, over the map's
// The ground's depths (groundLight.ts), how they are undone, and the eye's height; and how much of the haze is out of the sun, 0 to 1.
uniform bool uGround;
uniform highp sampler2D uDepth;
uniform vec2 uDepthRange;
uniform vec2 uFar;
uniform vec3 uFrom;
uniform vec3 uFromRight;
uniform vec3 uFromUp;
uniform vec2 uEyeUp;
uniform float uRoofed;
uniform float uDims;    // how much less of the ground is shown towards the sun, stops: skyDome.ts groundShades
uniform float uOpened;  // how many times its light all of it is shown with: lib/studio/flight/exposure.ts
out vec4 colour;
${OPENED_GLSL}
${DOME_GLSL}
${AIR_BETWEEN_GLSL}
void main() {
  vec3 ray = normalize(mix(mix(uRay[0], uRay[1], vAt.x), mix(uRay[2], uRay[3], vAt.x), vAt.y));
  if (uGround) {
    float depth = (texture(uDepth, vAt).r - uDepthRange.x) / (uDepthRange.y - uDepthRange.x);
    if (depth < 1.0) {
      vec3 way = (uFrom + uFromRight * vAt.x + uFromUp * vAt.y) * uFar.x / (2.0 * (1.0 - depth) + uFar.y);
      vec2 up = max(vec2(uEyeUp.x, uEyeUp.x + way.z * uEyeUp.y) / ${(VERTICAL_SCALE * 1000).toFixed(1)}, 0.0);
      float km = length(vec3(way.xy, way.z / ${VERTICAL_SCALE.toFixed(1)})) * uEyeUp.y / 1000.0;
      // As much air as there is between the two heights, which is thinner the higher up, and the haze in it the sooner.
      vec3 left = exp(-km * ${HAZE_SEEN} * (vec3(${RAYLEIGH.join(", ")}) * airBetween(up.x, up.y, ${RAYLEIGH_KM.toFixed(1)}) + ${HAZE + HAZE_SWALLOWS} * airBetween(up.x, up.y, ${HAZE_KM.toFixed(1)})));
      // Blue is lost and thrown in the soonest; all of that, and ground a camera has as grey-blue was plain blue.
      left = mix(vec3(left.g), left, 0.35);
      vec3 haze = domeSky(vec3(ray.xy, max(ray.z, 0.02)), uSun);
      haze = mix(haze, vec3(dot(haze, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.97, 1.0, 1.05) * ${SHADED_HAZE}, uRoofed);
      if (uOpened > 1.0) haze = openedUp(haze, uOpened);
      float shown = exp2(-uDims * smoothstep(0.35, 1.0, dot(ray, uSun)));
      colour = vec4(haze * (1.0 - left), 1.0 - left.g * shown) * uShare;
      return;
    }
  }
  vec3 sky = domeSky(ray, uSun);
  if (uOpened > 1.0) sky = openedUp(sky, uOpened);
  // Half a step of a screen's shades either way: without it a sky this even shows them as bands.
  sky += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  colour = vec4(sky * uShare, uShare);
}`;

/**
 * How far the sun has to have moved, degrees, and the eye have climbed, and how much more or less of the sun be
 * seen, for the table to be worked out again: too little to see.
 */
const SUN_MOVED = 0.2;
const SEEN_MORE = 0.04;
const climbed = (from: number, to: number) => Math.abs(to - from) > 0.04 + 0.03 * from;

export interface SkyPass {
  /** The table, as it was last drawn with. */
  readonly dome: WebGLTexture;
  /**
   * Draws the sky into the open ends of the picture: the sun's way as the map has it, east, south and up;
   * how much the deck closes the sky, how much of the sun is seen past it, and how many times its light it is shown with.
   */
  draw(
    rays: Float32Array, sun: readonly [number, number, number], elevation: number, eyeKm: number, share: number,
    ground: GroundDepths | null, roofed: number, seen: number, opened: number,
  ): void;
  dispose(): void;
}

export function makeSkyPass(context: WebGL2RenderingContext): SkyPass {
  const program = context.createProgram()!;
  for (const [type, source] of [[context.VERTEX_SHADER, VERTEX], [context.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = context.createShader(type)!;
    context.shaderSource(shader, source);
    context.compileShader(shader);
    context.attachShader(program, shader);
    context.deleteShader(shader);
  }
  context.linkProgram(program);
  if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error(`sky: ${context.getProgramInfoLog(program)}`);
  const at = Object.fromEntries([
    "uRay", "uSun", "uShare", "uDome", "uGround", "uDepth", "uDepthRange", "uFar", "uFrom", "uFromRight", "uFromUp", "uEyeUp", "uRoofed", "uDims", "uOpened",
  ].map((name) => [name, context.getUniformLocation(program, name)]));
  const dome = context.createTexture()!;
  let made: { elevation: number; eyeKm: number; seen: number } | null = null;

  return {
    dome,
    draw(rays, sun, elevation, eyeKm, share, ground, roofed, seen, opened) {
      const active = context.getParameter(context.ACTIVE_TEXTURE) as number;
      context.activeTexture(context.TEXTURE0);
      const bound = context.getParameter(context.TEXTURE_BINDING_2D) as WebGLTexture | null;
      context.bindTexture(context.TEXTURE_2D, dome);
      if (!made || Math.abs(made.elevation - elevation) > SUN_MOVED || climbed(made.eyeKm, eyeKm) || Math.abs(made.seen - seen) > SEEN_MORE) {
        context.pixelStorei(context.UNPACK_ALIGNMENT, 4);
        context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, false);
        context.pixelStorei(context.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        context.texImage2D(context.TEXTURE_2D, 0, context.RGBA16F, DOME_COLUMNS, DOME_ROWS, 0, context.RGBA, context.FLOAT, skyDome(elevation, eyeKm, seen));
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
        made = { elevation, eyeKm, seen };
      }
      context.useProgram(program);
      context.uniform1i(at.uDome, 0);
      context.uniform3fv(at.uRay, rays);
      context.uniform3f(at.uSun, ...sun);
      context.uniform1f(at.uShare, share);
      context.uniform1f(at.uOpened, opened);
      context.uniform1i(at.uGround, ground ? 1 : 0);
      context.uniform1i(at.uDepth, 1);
      context.activeTexture(context.TEXTURE1);
      const behind = context.getParameter(context.TEXTURE_BINDING_2D) as WebGLTexture | null;
      context.bindTexture(context.TEXTURE_2D, ground?.texture ?? null);
      if (ground) {
        context.uniform2f(at.uDepthRange, ...ground.range);
        context.uniform2f(at.uFar, ...ground.far);
        context.uniform3f(at.uFrom, ...ground.ray);
        context.uniform3f(at.uFromRight, ...ground.right);
        context.uniform3f(at.uFromUp, ...ground.up);
        context.uniform2f(at.uEyeUp, ...ground.eyeUp);
        context.uniform1f(at.uRoofed, roofed);
        context.uniform1f(at.uDims, groundShades(elevation, eyeKm, seen));
        // Over all of the picture then: what is ground is told by those depths.
        context.disable(context.DEPTH_TEST);
      } else {
        context.enable(context.DEPTH_TEST);
        context.depthFunc(context.LEQUAL);
      }
      context.depthMask(false);
      context.disable(context.CULL_FACE);
      context.disable(context.SCISSOR_TEST);
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.drawArrays(context.TRIANGLES, 0, 3);
      context.bindTexture(context.TEXTURE_2D, behind);
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D, bound);
      context.activeTexture(active);
    },
    dispose() {
      context.deleteTexture(dome);
      context.deleteProgram(program);
    },
  };
}
