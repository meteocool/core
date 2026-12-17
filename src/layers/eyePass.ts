/**
 * An eye that adapts, over a flight's picture (settings.ts `eyeAdapts`,
 * lib/studio/flight/exposure.ts): the whole of what is outside exposed again
 * by one factor, which follows how bright the view is and eases to it.
 *
 * Last of what the scenic pass draws (scenicPass.ts), over the ground, the
 * sky, the satellite's deck, the storms' clouds and the sun's rays: what is
 * drawn after it is not exposed again. That is the aircraft, the flight deck
 * and its instruments, which must stay readable whatever the eye outside
 * has adapted to, and the weather going past the eye (weatherPass.ts).
 *
 * In four steps, none of them read back by the CPU, which would stall the
 * frame:
 *
 * 1. The map's picture copied to where a shader may read it.
 * 2. Measured into a small picture (`CELLS`), each cell the mean of its
 *    pixels' light in log space; then into blocks of those, weighted towards
 *    the middle of the view.
 * 3. Into one texel, the light the eye is adapted to, eased from the one
 *    before by the real time between the frames: at once on the first frame,
 *    a paused one or for a reader who asks for less motion. Kept in two
 *    textures of one texel, drawn from one into the other in turn: eight bits
 *    a channel, the light's power of two spread over two of them.
 * 4. The copy drawn back over the map through the film exposed again, with
 *    a little dither first, so the stretched darks do not band.
 */
import { get } from "svelte/store";
import { BLOCK, CELLS, EYE_GLSL, exposureFor, mostFor, unpackedLight } from "../lib/studio/flight/exposure";
import { flightLight } from "../lib/studio/flight/light";
import { flightStatus } from "../lib/studio/store";
import { compile } from "./cellVolumeLayer";

const VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/** A share 0 to 1 in two eight-bit channels, and back. */
const SHARE_GLSL = `
vec2 packedShare(float share) {
  float whole = floor(clamp(share, 0.0, 1.0) * 65535.0 + 0.5);
  float high = floor(whole / 256.0);
  return vec2(high, whole - high * 256.0) / 255.0;
}
float unpackedShare(vec2 kept) {
  vec2 bytes = floor(kept * 255.0 + 0.5);
  return (bytes.x * 256.0 + bytes.y) / 65535.0;
}`;

/** How many looks each cell takes at the map's picture, each way: each a mean of four pixels. */
const TAPS = 4;

/** Each cell: the mean of the light of its looks, as a power of two. */
const CELLS_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uEyePicture;
out vec4 colour;
${EYE_GLSL}
void main() {
  vec2 cells = vec2(${CELLS.across}.0, ${CELLS.up}.0);
  vec2 cell = floor(gl_FragCoord.xy);
  float sum = 0.0;
  for (int y = 0; y < ${TAPS}; y += 1) {
    for (int x = 0; x < ${TAPS}; x += 1) {
      vec2 at = (cell + (vec2(x, y) + 0.5) / ${TAPS}.0) / cells;
      sum += logLightOf(texture(uEyePicture, at).rgb);
    }
  }
  colour = vec4(packedLog(sum / ${TAPS * TAPS}.0), 0.0, 1.0);
}`;

/** Each block of cells: their mean, weighted towards the middle of the view, and how much they weigh together, as a share of the most a block can. */
const BLOCKS_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uEyeCells;
uniform float uAspect;
out vec4 colour;
${EYE_GLSL}
${SHARE_GLSL}
void main() {
  ivec2 size = ivec2(${CELLS.across / BLOCK.across}, ${CELLS.up / BLOCK.up});
  ivec2 first = ivec2(floor(gl_FragCoord.xy)) * size;
  float sum = 0.0, weights = 0.0;
  for (int y = 0; y < size.y; y += 1) {
    for (int x = 0; x < size.x; x += 1) {
      ivec2 cell = first + ivec2(x, y);
      float weight = lookWeight((vec2(cell) + 0.5) / vec2(${CELLS.across}.0, ${CELLS.up}.0), uAspect);
      sum += weight * unpackedLog(texelFetch(uEyeCells, cell, 0).rg);
      weights += weight;
    }
  }
  colour = vec4(packedLog(sum / weights), packedShare(weights / (1.25 * float(size.x * size.y))));
}`;

/** The light the eye is adapted to (red and green), eased from the one before towards the view's (blue and alpha). */
const ADAPT_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uEyeBlocks;
uniform sampler2D uEyeBefore;
uniform float uDt;
uniform bool uAtOnce;
out vec4 colour;
${EYE_GLSL}
${SHARE_GLSL}
void main() {
  float sum = 0.0, weights = 0.0;
  for (int y = 0; y < ${BLOCK.up}; y += 1) {
    for (int x = 0; x < ${BLOCK.across}; x += 1) {
      vec4 block = texelFetch(uEyeBlocks, ivec2(x, y), 0);
      float weight = unpackedShare(block.ba);
      sum += weight * unpackedLog(block.rg);
      weights += weight;
    }
  }
  float measured = sum / max(weights, 1e-6);
  float before = unpackedLog(texelFetch(uEyeBefore, ivec2(0), 0).rg);
  float after = adaptedAfter(before, measured, uDt);
  // At least one of the steps it is kept in, or a frame's small step is rounded away and it stops short.
  float least = (LOG_HIGH - LOG_LOW) / 65535.0;
  if (abs(measured - before) > least && abs(after - before) < least) after = before + sign(measured - before) * least;
  colour = vec4(packedLog(uAtOnce ? measured : after), packedLog(measured));
}`;

/**
 * The picture exposed again. Dithered by half a step of its eight bits
 * before, which is where between two steps it may have been: stretched, the
 * steps are spread, not widened. At e = 1 that rounds back to what it was.
 */
const EXPOSE_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uEyePicture;
uniform sampler2D uEyeAdapted;
uniform float uMost;
out vec4 colour;
${EYE_GLSL}
float spread(vec2 at) {
  return fract(52.9829189 * fract(dot(at, vec2(0.06711056, 0.00583715))));
}
void main() {
  vec3 shown = texelFetch(uEyePicture, ivec2(gl_FragCoord.xy), 0).rgb;
  float e = exposureFor(unpackedLog(texelFetch(uEyeAdapted, ivec2(0), 0).rg), uMost);
  vec3 between = clamp(shown + (spread(gl_FragCoord.xy) - 0.5) / 255.0, 0.0, 1.0);
  colour = vec4(1.0 - pow(1.0 - between, vec3(e)), 1.0);
}`;

/** What the eye measured and is adapted to, read back for a test where it asks; never in a flight's own frames. */
export interface EyeReading {
  measured: number;
  adapted: number;
  e: number;
}

export interface EyePass {
  /** Expose the map's framebuffer, `mapWidth` by `mapHeight`, again for what the eye sees in it. */
  draw(mapWidth: number, mapHeight: number): void;
  /** Start afresh: the next frame taken at once, as a first one is. */
  forget(): void;
  dispose(): void;
}

interface Target {
  framebuffer: WebGLFramebuffer;
  texture: WebGLTexture;
}

export function makeEyePass(context: WebGL2RenderingContext, repaint: () => void = () => {}): EyePass {
  let programs: { cells: WebGLProgram; blocks: WebGLProgram; adapt: WebGLProgram; expose: WebGLProgram } | false | null = null;
  const uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  const at = (program: WebGLProgram, name: string) => {
    let known = uniforms.get(program);
    if (!known) uniforms.set(program, (known = new Map()));
    if (!known.has(name)) known.set(name, context.getUniformLocation(program, name));
    return known.get(name) ?? null;
  };
  /** The copy of the map's picture; the cells, the blocks, the two adapted lights; `false` once a machine has refused them. */
  let picture: (Target & { width: number; height: number }) | null = null;
  let small: { cells: Target; blocks: Target; adapted: [Target, Target] } | false | null = null;
  /** Which of the two adapted lights is this frame's, when the last frame was, ms. */
  let turn = 0;
  let last: number | null = null;
  let copyRefused = false;
  const still = typeof matchMedia === "undefined" ? null : matchMedia("(prefers-reduced-motion: reduce)");
  /** Tests waiting for a reading (`flightEye`), in a development build only. */
  const readers: Array<(reading: EyeReading) => void> = [];
  if (import.meta.env?.DEV) {
    (window as unknown as { flightEye?: { read(): Promise<EyeReading> } }).flightEye = {
      read: () => new Promise((done) => {
        readers.push(done);
        repaint();
      }),
    };
  }

  function texture(width: number, height: number, filter: number): WebGLTexture {
    const made = context.createTexture()!;
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_2D, made);
    context.texStorage2D(context.TEXTURE_2D, 1, context.RGBA8, width, height);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, filter);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, filter);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    context.bindTexture(context.TEXTURE_2D, null);
    return made;
  }

  function target(width: number, height: number, filter: number = context.NEAREST): Target | null {
    const made = texture(width, height, filter);
    const framebuffer = context.createFramebuffer()!;
    context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
    context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, context.TEXTURE_2D, made, 0);
    const whole = context.checkFramebufferStatus(context.FRAMEBUFFER) === context.FRAMEBUFFER_COMPLETE;
    context.bindFramebuffer(context.FRAMEBUFFER, null);
    if (whole) return { framebuffer, texture: made };
    context.deleteFramebuffer(framebuffer);
    context.deleteTexture(made);
    return null;
  }

  const dropTarget = (made: Target | null | undefined) => {
    if (!made) return;
    context.deleteFramebuffer(made.framebuffer);
    context.deleteTexture(made.texture);
  };

  /** The small pictures, made the first time; null where this machine will not have them. */
  function smallOnes() {
    if (small !== null) return small || null;
    const made = [target(CELLS.across, CELLS.up), target(BLOCK.across, BLOCK.up), target(1, 1), target(1, 1)];
    if (made.every(Boolean)) {
      const [cells, blocks, one, other] = made as Target[];
      small = { cells, blocks, adapted: [one, other] };
    } else {
      made.forEach(dropTarget);
      small = false;
    }
    return small || null;
  }

  /** The map's picture, copied; null where this machine will not copy it. */
  function copied(width: number, height: number): WebGLTexture | null {
    if (copyRefused) return null;
    let fresh = false;
    if (!picture || picture.width !== width || picture.height !== height) {
      dropTarget(picture);
      const made = target(width, height, context.LINEAR);
      picture = made && { ...made, width, height };
      fresh = true;
      // Whatever went wrong before this is not this copy's.
      while (context.getError() !== context.NO_ERROR);
    }
    if (!picture) {
      copyRefused = true;
      return null;
    }
    context.bindFramebuffer(context.READ_FRAMEBUFFER, null);
    context.bindFramebuffer(context.DRAW_FRAMEBUFFER, picture.framebuffer);
    context.blitFramebuffer(0, 0, width, height, 0, 0, width, height, context.COLOR_BUFFER_BIT, context.NEAREST);
    if (fresh && context.getError() !== context.NO_ERROR) {
      dropTarget(picture);
      picture = null;
      copyRefused = true;
      return null;
    }
    return picture.texture;
  }

  function link(fragment: string): WebGLProgram {
    const program = context.createProgram()!;
    context.attachShader(program, compile(context, context.VERTEX_SHADER, VERTEX));
    context.attachShader(program, compile(context, context.FRAGMENT_SHADER, fragment));
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) {
      throw new Error(context.getProgramInfoLog(program) ?? "the eye's pass would not link");
    }
    return program;
  }

  /** Ready to draw into a framebuffer, `null` the map's, from a texture on unit 0 and another on unit 1. */
  function into(
    framebuffer: WebGLFramebuffer | null, width: number, height: number, program: WebGLProgram,
    first: [string, WebGLTexture], second?: [string, WebGLTexture],
  ): void {
    context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
    context.viewport(0, 0, width, height);
    context.useProgram(program);
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_2D, first[1]);
    context.uniform1i(at(program, first[0]), 0);
    if (second) {
      context.activeTexture(context.TEXTURE1);
      context.bindTexture(context.TEXTURE_2D, second[1]);
      context.uniform1i(at(program, second[0]), 1);
    }
  }

  /** The reading of the adapted light just drawn, for the tests waiting; its framebuffer bound. */
  function read(most: number): void {
    const bytes = new Uint8Array(4);
    context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, bytes);
    const adapted = unpackedLight(bytes[0], bytes[1]);
    const reading = { measured: unpackedLight(bytes[2], bytes[3]), adapted, e: exposureFor(adapted, most) };
    for (const done of readers.splice(0)) done(reading);
  }

  return {
    draw(mapWidth, mapHeight) {
      if (programs === null) {
        try {
          programs = { cells: link(CELLS_FRAGMENT), blocks: link(BLOCKS_FRAGMENT), adapt: link(ADAPT_FRAGMENT), expose: link(EXPOSE_FRAGMENT) };
        } catch (error) {
          console.warn("The eye's pass would not compile", error);
          programs = false;
        }
      }
      const pictures = programs ? smallOnes() : null;
      if (!programs || !pictures) return;
      context.disable(context.SCISSOR_TEST);
      context.disable(context.STENCIL_TEST);
      const copy = copied(mapWidth, mapHeight);
      if (!copy) return;
      const now = performance.now();
      const dt = last === null ? 0 : (now - last) / 1000;
      const atOnce = last === null || get(flightStatus).paused || Boolean(still?.matches);
      last = now;
      const most = mostFor(flightLight.now.night?.lamps ?? 0);
      const [before, after] = [pictures.adapted[turn], pictures.adapted[1 - turn]];
      turn = 1 - turn;

      context.disable(context.DEPTH_TEST);
      context.disable(context.CULL_FACE);
      context.disable(context.BLEND);
      context.depthMask(false);
      context.colorMask(true, true, true, true);

      into(pictures.cells.framebuffer, CELLS.across, CELLS.up, programs.cells, ["uEyePicture", copy]);
      context.drawArrays(context.TRIANGLES, 0, 3);
      into(pictures.blocks.framebuffer, BLOCK.across, BLOCK.up, programs.blocks, ["uEyeCells", pictures.cells.texture]);
      context.uniform1f(at(programs.blocks, "uAspect"), mapWidth / Math.max(mapHeight, 1));
      context.drawArrays(context.TRIANGLES, 0, 3);
      into(after.framebuffer, 1, 1, programs.adapt, ["uEyeBlocks", pictures.blocks.texture], ["uEyeBefore", before.texture]);
      context.uniform1f(at(programs.adapt, "uDt"), dt);
      context.uniform1i(at(programs.adapt, "uAtOnce"), atOnce ? 1 : 0);
      context.drawArrays(context.TRIANGLES, 0, 3);
      if (readers.length) read(most);

      // Back over the map, its own opacity left as it was.
      context.colorMask(true, true, true, false);
      into(null, mapWidth, mapHeight, programs.expose, ["uEyePicture", copy], ["uEyeAdapted", after.texture]);
      context.uniform1f(at(programs.expose, "uMost"), most);
      context.drawArrays(context.TRIANGLES, 0, 3);

      context.colorMask(true, true, true, true);
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.activeTexture(context.TEXTURE1);
      context.bindTexture(context.TEXTURE_2D, null);
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D, null);
    },

    forget() {
      last = null;
    },

    dispose() {
      dropTarget(picture);
      picture = null;
      if (small) {
        dropTarget(small.cells);
        dropTarget(small.blocks);
        small.adapted.forEach(dropTarget);
      }
      small = null;
      if (programs) for (const program of Object.values(programs)) context.deleteProgram(program);
      programs = null;
      uniforms.clear();
      readers.splice(0);
    },
  };
}
