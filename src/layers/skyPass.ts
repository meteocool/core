/**
 * The clear sky of a flight, over the map's own: looked up in a small table
 * of what the air there looks like (lib/studio/flight/skyDome.ts), one lookup
 * a pixel. Drawn as the sun is (scenicPass.ts): at the far end of the depth
 * range, before the clouds, so the ground and the clouds hide it.
 */
import { DOME_COLUMNS, DOME_ROWS, skyDome } from "../lib/studio/flight/skyDome";

const VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vAt = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 1.0, 1.0);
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
out vec4 colour;
${DOME_GLSL}
void main() {
  vec3 ray = normalize(mix(mix(uRay[0], uRay[1], vAt.x), mix(uRay[2], uRay[3], vAt.x), vAt.y));
  vec3 sky = domeSky(ray, uSun);
  // Half a step of a screen's shades either way: without it a sky this even shows them as bands.
  sky += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  colour = vec4(sky * uShare, uShare);
}`;

/** How far the sun has to have moved, degrees, and the eye have climbed, for the table to be worked out again: too little to see. */
const SUN_MOVED = 0.2;
const climbed = (from: number, to: number) => Math.abs(to - from) > 0.04 + 0.03 * from;

export interface SkyPass {
  /** The table, as it was last drawn with. */
  readonly dome: WebGLTexture;
  /** Draws the sky into the open ends of the picture: the sun's way as the map has it, east, south and up. */
  draw(rays: Float32Array, sun: readonly [number, number, number], elevation: number, eyeKm: number, share: number): void;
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
  const at = Object.fromEntries(["uRay", "uSun", "uShare", "uDome"].map((name) => [name, context.getUniformLocation(program, name)]));
  const dome = context.createTexture()!;
  let made: { elevation: number; eyeKm: number } | null = null;

  return {
    dome,
    draw(rays, sun, elevation, eyeKm, share) {
      const active = context.getParameter(context.ACTIVE_TEXTURE) as number;
      context.activeTexture(context.TEXTURE0);
      const bound = context.getParameter(context.TEXTURE_BINDING_2D) as WebGLTexture | null;
      context.bindTexture(context.TEXTURE_2D, dome);
      if (!made || Math.abs(made.elevation - elevation) > SUN_MOVED || climbed(made.eyeKm, eyeKm)) {
        context.pixelStorei(context.UNPACK_ALIGNMENT, 4);
        context.pixelStorei(context.UNPACK_FLIP_Y_WEBGL, false);
        context.pixelStorei(context.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        context.texImage2D(context.TEXTURE_2D, 0, context.RGBA16F, DOME_COLUMNS, DOME_ROWS, 0, context.RGBA, context.FLOAT, skyDome(elevation, eyeKm));
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
        made = { elevation, eyeKm };
      }
      context.useProgram(program);
      context.uniform1i(at.uDome, 0);
      context.uniform3fv(at.uRay, rays);
      context.uniform3f(at.uSun, ...sun);
      context.uniform1f(at.uShare, share);
      context.enable(context.DEPTH_TEST);
      context.depthFunc(context.LEQUAL);
      context.depthMask(false);
      context.disable(context.CULL_FACE);
      context.disable(context.SCISSOR_TEST);
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.drawArrays(context.TRIANGLES, 0, 3);
      context.bindTexture(context.TEXTURE_2D, bound);
      context.activeTexture(active);
    },
    dispose() {
      context.deleteTexture(dome);
      context.deleteProgram(program);
    },
  };
}
