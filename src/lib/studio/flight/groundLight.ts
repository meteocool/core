/**
 * The ground of a flight in its light: darker where a cloud stands between
 * it and the sun, and under a low sun dimmer and warmer all over.
 *
 * The ground is the map's own picture, drawn by the map, so it is not lit
 * as it is drawn but after: one pass over the whole screen, which reads back
 * from the depth buffer where on the ground each pixel is, looks up how much
 * of the sun gets there (layers/cloudShadow.ts), and multiplies what is
 * there by it. Laid over the ground and everything draped on it, before the
 * water, which is lit as it is drawn (water.ts), and the storms.
 *
 * Not where it shows the radar's colours (`FlightLight.litGround`): those
 * are read off a legend, and a shade on them is another value.
 *
 * Where it rains, the wet ground over it after (layers/wetGround.ts).
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as GlMap } from "maplibre-gl";
import { apply, compile, depthRangeSet, invert, type Mat4 } from "../../../layers/cellVolumeLayer";
import { bindShadows, SHADOW_GLSL, shadowsIn } from "../../../layers/cloudShadow";
import { fogNear } from "../../../layers/flightGround";
import { makeWetSheen, wetIn } from "../../../layers/wetGround";
import { cameraOf } from "../../drawOrder";
import { drapeAnchor } from "../../gpuBudget";
import { BEAM_GLSL, groundBeam } from "./aircraftLights";
import { groundDepths } from "./groundDepths";
import { flightLight } from "./light";
import type { Vec3 } from "./view";
import { townLights } from "./townLights";
import { FLIGHT_WATER } from "./water";

export const FLIGHT_GROUND_LIGHT = "flight-ground-light";

/** The landing lights' colour on the ground: a little warm. */
const POOL_COLOUR = [1, 0.94, 0.84] as const;

const VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vAt = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform highp sampler2D uDepth;
uniform vec2 uDepthRange;
// What a depth is as a distance along the view, in the map's units: uFar.x / (how far short of the far end it is + uFar.y).
uniform vec2 uFar;
// And where that is from the eye, for a distance of one: at the left bottom corner, and more to the right and up. Mercator units, east, south and up.
uniform vec3 uRay;
uniform vec3 uRayRight;
uniform vec3 uRayUp;
// How high the eye is, metres as drawn, and how many of those a Mercator unit upwards is.
uniform vec2 uEyeUp;
uniform vec3 uLit;
uniform vec3 uShaded;
// The haze over the ground: from how near and to how far, where it begins on the ground, and how much of it.
uniform vec4 uFog;
// The aircraft's landing lights (aircraftLights.ts): where their beam starts from the eye and which way it goes, metres east, north
// and up as drawn, and its colour at its brightness now; black while it is off.
uniform vec3 uBeamFrom;
uniform vec3 uBeamAxis;
uniform vec3 uBeamColour;
out vec4 colour;
${SHADOW_GLSL}
${BEAM_GLSL}
void main() {
  float depth = (texture(uDepth, vAt).r - uDepthRange.x) / (uDepthRange.y - uDepthRange.x);
  // The open sky.
  if (depth >= 1.0) discard;
  float away = uFar.x / (2.0 * (1.0 - depth) + uFar.y);
  vec3 from = (uRay + uRayRight * vAt.x + uRayUp * vAt.y) * away;
  float upM = uEyeUp.x + from.z * uEyeUp.y;
  vec3 light = mix(uShaded, uLit, sunThrough(from.xy + shadowFoot(upM)));
  if (uBeamColour != vec3(0.0)) {
    vec3 lamped = vec3(from.x, -from.y, from.z) * uEyeUp.y - uBeamFrom;
    float apart = length(lamped);
    // Up to the day's light and never past it, softly: near under the lights the ground is as bright as by day, and no brighter.
    vec3 pool = uBeamColour * poolLight(apart, -lamped.z, dot(lamped, uBeamAxis) / max(apart, 1e-3));
    light += (1.0 - light) * (1.0 - exp(-pool));
  }
  // Haze is lit all the way to the eye, not only where it ends: what of the pixel is haze is left as it is.
  float thick = uFog.y / (uFog.y - uFog.x) * (1.0 - uFog.x / max(away, 1e-9));
  float haze = thick > uFog.z ? pow(clamp((thick - uFog.z) / (1.0 - uFog.z), 0.0, 1.0), 2.0) * uFog.w : 0.0;
  colour = vec4(mix(light, vec3(1.0), haze), 1.0);
}`;

/**
 * How a depth in the depth buffer is undone: what a ray through a place on
 * the screen goes per unit of distance along the view (`rayAt`, from clip
 * space's -1 to 1 each way), and the two numbers of the shader's `uFar`.
 * Null for a matrix with no eye in it.
 *
 * Not the matrix's inverse itself: a Mercator unit is the whole earth, and
 * in a shader's floats a pixel through it lands kilometres off. Counted
 * from the eye, the numbers are as small as the distances are.
 */
export function depthUndone(main: Mat4): { rayAt: (x: number, y: number) => [number, number, number]; far: [number, number] } | null {
  const back = invert(main);
  if (!back) return null;
  // In a perspective, depth before its division is a straight line of the distance: `slope` times it and `start`.
  const along = main[3] ** 2 + main[7] ** 2 + main[11] ** 2;
  if (!along) return null;
  const slope = (main[2] * main[3] + main[6] * main[7] + main[10] * main[11]) / along;
  const start = main[14] - slope * main[15];
  return {
    rayAt: (x, y) => {
      const [east, south, up] = apply(back, x, y, slope);
      return [east, south, up];
    },
    far: [-start, slope - 1],
  };
}

function makeGroundLight(): CustomLayerInterface {
  let map: GlMap | null = null;
  let program: WebGLProgram | false | null = null;
  const uniforms = new Map<string, WebGLUniformLocation | null>();
  /** The map's depths, copied to where a shader may read them: the map's own buffer it may not. `false` where a machine will not copy them. */
  let depths: { framebuffer: WebGLFramebuffer; texture: WebGLTexture; width: number; height: number } | false | null = null;
  /** The wet ground, made the first time it rains. */
  let sheen: ReturnType<typeof makeWetSheen> | null = null;

  function drop(gl: WebGL2RenderingContext): void {
    if (!depths) return;
    gl.deleteFramebuffer(depths.framebuffer);
    gl.deleteTexture(depths.texture);
    depths = null;
  }

  function copied(gl: WebGL2RenderingContext): WebGLTexture | null {
    if (depths === false) return null;
    const [width, height] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    let fresh = false;
    if (!depths || depths.width !== width || depths.height !== height) {
      drop(gl);
      const texture = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH24_STENCIL8, width, height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
      const framebuffer = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
      depths = { framebuffer, texture, width, height };
      fresh = true;
      // Whatever went wrong before this is not this copy's.
      while (gl.getError() !== gl.NO_ERROR);
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, depths.framebuffer);
    gl.disable(gl.SCISSOR_TEST);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (fresh && gl.getError() !== gl.NO_ERROR) {
      drop(gl);
      depths = false;
      return null;
    }
    return depths.texture;
  }

  function built(gl: WebGL2RenderingContext): WebGLProgram | null {
    if (program !== null) return program || null;
    try {
      const made = gl.createProgram()!;
      gl.attachShader(made, compile(gl, gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(made, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(made);
      if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(made) ?? "would not link");
      program = made;
    } catch (error) {
      console.warn("The ground's light would not compile", error);
      program = false;
    }
    return program || null;
  }

  return {
    id: FLIGHT_GROUND_LIGHT,
    type: "custom",
    renderingMode: "3d",

    onAdd(added: GlMap) {
      map = added;
    },

    onRemove(_removed: GlMap, gl: WebGL2RenderingContext) {
      drop(gl);
      sheen?.dispose(gl);
      sheen = null;
      if (program) gl.deleteProgram(program);
      program = null;
      uniforms.clear();
      map = null;
    },

    render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
      const { ground: { lit, shaded }, litGround, dome } = flightLight.now;
      groundDepths.now = null;
      const dimmed = lit.some((part) => part < 0.999);
      const wet = wetIn(gl);
      if (!map || !litGround || !(dimmed || shadowsIn(gl) || wet || dome.share > 0)) {
        drop(gl);
        return;
      }
      const main = options.defaultProjectionData.mainMatrix;
      const back = invert(main);
      const undone = depthUndone(main);
      const using = back && undone && built(gl);
      const depth = using ? copied(gl) : null;
      if (!back || !undone || !using || !depth) return;
      const [eyeX, eyeY, eyeZ] = cameraOf(back);
      const at = (name: string) => {
        if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(using, name));
        return uniforms.get(name) ?? null;
      };
      const [corner, right, top] = [undone.rayAt(-1, -1), undone.rayAt(1, -1), undone.rayAt(-1, 1)];
      const across: Vec3 = [right[0] - corner[0], right[1] - corner[1], right[2] - corner[2]];
      const upwards: Vec3 = [top[0] - corner[0], top[1] - corner[1], top[2] - corner[2]];
      // Metres to a Mercator unit, at the eye's latitude.
      const metres = (2 * Math.PI * 6371008.8) / Math.cosh(Math.PI * (1 - 2 * eyeY));
      groundDepths.now = {
        texture: depth, range: depthRangeSet(map, gl), far: undone.far, ray: corner, right: across, up: upwards, eyeUp: [eyeZ * metres, metres],
      };
      gl.useProgram(using);
      const casting = bindShadows(gl, at, 1, [eyeX, eyeY]);
      if (casting || dimmed) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, depth);
        gl.uniform1i(at("uDepth"), 0);
        gl.uniform2f(at("uDepthRange"), ...depthRangeSet(map, gl));
        gl.uniform2f(at("uFar"), ...undone.far);
        gl.uniform3f(at("uRay"), ...corner);
        gl.uniform3f(at("uRayRight"), ...across);
        gl.uniform3f(at("uRayUp"), ...upwards);
        gl.uniform2f(at("uEyeUp"), eyeZ * metres, metres);
        gl.uniform3f(at("uLit"), ...lit);
        gl.uniform3f(at("uShaded"), ...shaded);
        const beam = groundBeam.now;
        gl.uniform3f(at("uBeamFrom"), ...beam?.from ?? [0, 0, 0]);
        gl.uniform3f(at("uBeamAxis"), ...beam?.axis ?? [1, 0, 0]);
        const strength = beam?.strength ?? 0;
        gl.uniform3f(at("uBeamColour"), POOL_COLOUR[0] * strength, POOL_COLOUR[1] * strength, POOL_COLOUR[2] * strength);
        const { transform } = map._camera;
        const near = fogNear(transform.getCameraAltitude() * transform.pixelsPerMeter, transform.pitch, transform.nearZ, options.farZ);
        const share = transform.pitch < 60 ? 0 : transform.pitch < 70 ? (transform.pitch - 60) / 10 : 1;
        const blend = flightLight.now.sky["fog-ground-blend"];
        gl.uniform4f(at("uFog"), near, options.farZ, typeof blend === "number" ? blend : 0.35, share);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.STENCIL_TEST);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        // What is there times this; how opaque the picture is, left.
        gl.blendFuncSeparate(gl.ZERO, gl.SRC_COLOR, gl.ZERO, gl.ONE);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.depthMask(true);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      if (wet) {
        sheen ??= makeWetSheen();
        const { transform } = map._camera;
        const near = fogNear(transform.getCameraAltitude() * transform.pixelsPerMeter, transform.pitch, transform.nearZ, options.farZ);
        const share = transform.pitch < 60 ? 0 : transform.pitch < 70 ? (transform.pitch - 60) / 10 : 1;
        const blend = flightLight.now.sky["fog-ground-blend"];
        sheen.draw(gl, {
          depth, depthRange: depthRangeSet(map, gl), far: undone.far, ray: corner, right: across, up: upwards,
          eyeUp: [eyeZ * metres, metres], fog: [near, options.farZ, typeof blend === "number" ? blend : 0.35, share], eye: [eyeX, eyeY],
        });
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      gl.activeTexture(gl.TEXTURE0);
    },
  };
}

function remove(gl: GlMap): void {
  townLights.remove(gl);
  if (gl.getLayer(FLIGHT_GROUND_LIGHT)) gl.removeLayer(FLIGHT_GROUND_LIGHT);
}

/** Lay it on the ground, under the flight's water where that is on already: again after every new style, as the water is. */
function add(gl: GlMap): void {
  remove(gl);
  gl.addLayer(makeGroundLight(), gl.getLayer(FLIGHT_WATER) ? FLIGHT_WATER : drapeAnchor(gl.getStyle().layers));
  relight(gl);
}

/** The towns' lights over it, as the flight's light now has them (townLights.ts). */
function relight(gl: GlMap): void {
  if (!gl.getLayer(FLIGHT_GROUND_LIGHT)) return;
  // Not `getStyle`, which leaves out the layers the map did not draw itself.
  const order = gl.getLayersOrder();
  const over = order[order.indexOf(FLIGHT_GROUND_LIGHT) + 1];
  const { night, litGround } = flightLight.now;
  townLights.shine(gl, litGround ? night?.lamps ?? 0 : 0, over);
}

export const groundLight = { add, remove, relight };
