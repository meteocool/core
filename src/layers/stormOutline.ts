/**
 * The light round a storm a flight sees through: its core is laid over
 * whatever cloud is in front of it (scenicPass.ts), and this says that it is
 * shown there and does not stand there. A thin bright line along the core's
 * outline with a glow outside it, and a pulse that runs round it.
 *
 * Drawn from the picture the core is in, over the map, in three steps:
 *
 * 1. The core's shape, a point where it is and none where it is not, in a
 *    picture of its own at half the page's pixels.
 * 2. That blurred, across and then up. What is left of the shape's edge is a
 *    slope as wide as the blur: grain and single points are gone from it, two
 *    parts nearly touching are one, and it changes from frame to frame no
 *    faster than the storm does. An outline drawn from the core itself would
 *    jump about with each of its points.
 * 3. The line where that slope passes `LINE_AT`, a little outside the core, as
 *    wide everywhere: how far off it a point is comes from how steep the
 *    slope is there. The glow is the slope itself.
 *
 * The pulse goes by the direction from the storm's middle, which has no
 * beginning and no end round a closed shape, so there is no seam in it; and
 * by that of the storm drawn out as wide as it is tall, or it would rush past
 * the far ends of one that is long and low.
 */
import type { OutlineMoment, Surround } from "../lib/studio/flight/outline";
import { compile } from "./cellVolumeLayer";

const VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vAt = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/** The page's pixels to one of the shape's picture, and how far the shape is blurred, in that picture's: twelve of the page's in all. */
const PAGE_PX = 2;
const BLUR = 3;
/** Where on the slope the line runs: half of it is the core's own edge, less is outside it. */
const LINE_AT = "0.32";

const SHAPE_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uPicture;
out vec4 colour;
void main() {
  // The core's own edge is thin and soft: all of it that is seen at all is in.
  colour = vec4(smoothstep(0.03, 0.15, texture(uPicture, vAt).a), 0.0, 0.0, 1.0);
}`;

const BLUR_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uPicture;
uniform vec2 uStep;
out vec4 colour;
void main() {
  float sum = 0.0, all = 0.0;
  for (int i = -${BLUR * 3}; i <= ${BLUR * 3}; i += 1) {
    float weight = exp(-0.5 * float(i * i) / ${BLUR * BLUR}.0);
    sum += weight * texture(uPicture, vAt + float(i) * uStep).r;
    all += weight;
  }
  colour = vec4(sum / all, 0.0, 0.0, 1.0);
}`;

/** The glow is a deep blue and the line nearly white: the clouds behind are white by day and black by night, and it has to show on both. */
const LIGHT_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uPicture;
uniform vec4 uRound;    // the storm's middle, and how wide and tall it is, 0 to 1 across the picture
uniform float uShown;
uniform float uLap;
uniform float uPulse;
out vec4 colour;
const vec3 GLOW = vec3(0.16, 0.62, 1.0);
const vec3 LINE = vec3(0.89, 0.98, 1.0);
void main() {
  vec2 texel = 1.0 / vec2(textureSize(uPicture, 0));
  float at = texture(uPicture, vAt).r;
  if (at < 0.012) discard;
  vec2 slope = 0.5 * vec2(
    texture(uPicture, vAt + vec2(texel.x, 0.0)).r - texture(uPicture, vAt - vec2(texel.x, 0.0)).r,
    texture(uPicture, vAt + vec2(0.0, texel.y)).r - texture(uPicture, vAt - vec2(0.0, texel.y)).r);
  float steep = length(slope) / ${PAGE_PX}.0;
  // The page's pixels out from the line; negative within it.
  float away = (${LINE_AT} - at) / max(steep, 0.01);

  // How far behind the pulse's head, as a share of the way round: a short rise to it and a long tail.
  vec2 from = (vAt - uRound.xy) / uRound.zw;
  float behind = fract(uLap - atan(from.x, from.y) / 6.2831853);
  float pulse = uPulse * max(exp(-7.0 * behind), smoothstep(0.93, 1.0, behind));

  float wide = 1.0 + 1.3 * pulse;
  // Where the slope is next to flat there is no edge to draw: a core too small for the blur fades out, it does not fill.
  float line = exp(-away * away / (wide * wide)) * smoothstep(0.008, 0.024, steep) * mix(0.55, 1.0, pulse);
  float glow = away > 0.0 ? pow(at / ${LINE_AT}, mix(1.5, 0.7, pulse)) : exp(away / mix(4.0, 9.0, pulse));
  glow *= mix(0.3, 0.95, pulse);
  float alpha = line + glow * (1.0 - line);
  colour = vec4(LINE * line + GLOW * glow * (1.0 - line), alpha) * uShown;
}`;

export interface StormOutline {
  /**
   * Over the map, which is `width` by `height`: round what is in `picture`,
   * as large as the map whatever its own size, where the storm is `round`.
   * Leaves the map's framebuffer bound, and blending on as the clouds are laid.
   */
  draw(picture: WebGLTexture, round: Surround, width: number, height: number, moment: OutlineMoment): void;
  dispose(): void;
}

/** Null where this machine will not have it: the core is there without. */
export function makeStormOutline(context: WebGL2RenderingContext): StormOutline | null {
  const programs: WebGLProgram[] = [];
  const link = (fragment: string): WebGLProgram => {
    const program = context.createProgram()!;
    programs.push(program);
    context.attachShader(program, compile(context, context.VERTEX_SHADER, VERTEX));
    context.attachShader(program, compile(context, context.FRAGMENT_SHADER, fragment));
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error(context.getProgramInfoLog(program) ?? "the outline would not link");
    return program;
  };
  let shape: WebGLProgram, blur: WebGLProgram, light: WebGLProgram;
  try {
    [shape, blur, light] = [SHAPE_FRAGMENT, BLUR_FRAGMENT, LIGHT_FRAGMENT].map(link);
  } catch (error) {
    console.warn("The light round a storm would not compile", error);
    for (const program of programs) context.deleteProgram(program);
    return null;
  }
  const at = new Map<string, WebGLUniformLocation | null>();
  const uniform = (program: WebGLProgram, name: string) => {
    const key = `${programs.indexOf(program)} ${name}`;
    if (!at.has(key)) at.set(key, context.getUniformLocation(program, name));
    return at.get(key) ?? null;
  };

  /** The shape, and the shape blurred across: in the first again once it is blurred both ways. */
  let pictures: { textures: [WebGLTexture, WebGLTexture]; into: [WebGLFramebuffer, WebGLFramebuffer]; width: number; height: number } | null = null;
  const drop = () => {
    pictures?.textures.forEach((texture) => context.deleteTexture(texture));
    pictures?.into.forEach((framebuffer) => context.deleteFramebuffer(framebuffer));
    pictures = null;
  };
  const picturesFor = (width: number, height: number) => {
    if (pictures?.width === width && pictures.height === height) return pictures;
    drop();
    const made = [0, 1].map(() => {
      const texture = context.createTexture()!;
      context.bindTexture(context.TEXTURE_2D, texture);
      context.texStorage2D(context.TEXTURE_2D, 1, context.R8, width, height);
      for (const filter of [context.TEXTURE_MIN_FILTER, context.TEXTURE_MAG_FILTER]) context.texParameteri(context.TEXTURE_2D, filter, context.LINEAR);
      for (const axis of [context.TEXTURE_WRAP_S, context.TEXTURE_WRAP_T]) context.texParameteri(context.TEXTURE_2D, axis, context.CLAMP_TO_EDGE);
      const framebuffer = context.createFramebuffer()!;
      context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
      context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, context.TEXTURE_2D, texture, 0);
      return { texture, framebuffer };
    });
    pictures = {
      textures: [made[0].texture, made[1].texture], into: [made[0].framebuffer, made[1].framebuffer], width, height,
    };
    return pictures;
  };

  return {
    draw(picture, round, width, height, moment) {
      if (moment.shown <= 0) return;
      const { clientWidth, clientHeight } = context.canvas as HTMLCanvasElement;
      const [across, up] = [clientWidth || width, clientHeight || height];
      context.activeTexture(context.TEXTURE0);
      const { textures, into, width: wide, height: tall } = picturesFor(Math.max(1, Math.ceil(across / PAGE_PX)), Math.max(1, Math.ceil(up / PAGE_PX)));
      context.disable(context.BLEND);
      context.disable(context.DEPTH_TEST);
      context.disable(context.SCISSOR_TEST);
      context.viewport(0, 0, wide, tall);
      const pass = (program: WebGLProgram, from: WebGLTexture, onto: WebGLFramebuffer | null) => {
        context.useProgram(program);
        context.bindFramebuffer(context.FRAMEBUFFER, onto);
        context.bindTexture(context.TEXTURE_2D, from);
        context.uniform1i(uniform(program, "uPicture"), 0);
      };
      pass(shape, picture, into[0]);
      context.drawArrays(context.TRIANGLES, 0, 3);
      for (const [from, onto, step] of [[0, 1, [1 / wide, 0]], [1, 0, [0, 1 / tall]]] as const) {
        pass(blur, textures[from], into[onto]);
        context.uniform2f(uniform(blur, "uStep"), step[0], step[1]);
        context.drawArrays(context.TRIANGLES, 0, 3);
      }
      context.viewport(0, 0, width, height);
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      pass(light, textures[0], null);
      context.uniform4f(uniform(light, "uRound"), ...round);
      context.uniform1f(uniform(light, "uShown"), moment.shown);
      context.uniform1f(uniform(light, "uLap"), moment.lap);
      context.uniform1f(uniform(light, "uPulse"), moment.pulse);
      context.drawArrays(context.TRIANGLES, 0, 3);
      context.bindTexture(context.TEXTURE_2D, null);
    },

    dispose() {
      drop();
      for (const program of programs) context.deleteProgram(program);
    },
  };
}
