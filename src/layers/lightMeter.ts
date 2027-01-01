/**
 * The light meter of a flight's sky: how bright the clouds just drawn are,
 * and so how far the picture is opened up (lib/studio/flight/exposure.ts).
 *
 * The clouds' picture is drawn into one of a few points, and those are asked
 * for and fetched some frames later, when the graphics card has them: waited
 * for, they would hold up the frame. Metered before it is opened up, so the
 * one does not chase the other.
 */
import { adapted, openedFor, skyLevel } from "../lib/studio/flight/exposure";
import { compile } from "./cellVolumeLayer";

/** How many points, each way; how many places of the picture each asks, each way; and how often, ms. */
const POINTS = 8;
const ASKS = 4;
const EVERY_MS = 150;

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uPicture;       // the clouds', each colour times how opaque it is
uniform highp sampler2D uGround;  // the map's depths, and the depth of the open sky, 0 where nobody can say
uniform float uSkyDepth;
out vec4 metered;
void main() {
  vec3 sum = vec3(0.0);
  for (int y = 0; y < ${ASKS}; y += 1) {
    for (int x = 0; x < ${ASKS}; x += 1) {
      vec2 at = (floor(gl_FragCoord.xy) + (vec2(x, y) + 0.5) / ${ASKS}.0) / ${POINTS}.0;
      vec4 cloud = textureLod(uPicture, at, 0.0);
      float light = dot(cloud.rgb, vec3(0.2126, 0.7152, 0.0722));
      // Where the flight deck covers it, it is filled with black (cockpitMask.ts).
      if (cloud.a > 0.99 && light < 0.004) continue;
      bool open = uSkyDepth > 0.0 && textureLod(uGround, at, 0.0).r >= uSkyDepth;
      sum += vec3(light, cloud.a, open ? 1.0 - cloud.a : 0.0);
    }
  }
  metered = vec4(sum / ${ASKS * ASKS}.0, 1.0);
}`;

export interface LightMeter {
  /** How many times the light the picture is shown with now. */
  readonly opened: number;
  /** Meter a picture of the clouds, over the ground with these depths; `day`, how much of the day there is. Leaves the map's framebuffer bound. */
  meter(picture: WebGLTexture, ground: WebGLTexture | null, skyDepth: number, day: number): void;
  /** No clouds were drawn in the frame before: with nothing to open up for, back to how it is by day. */
  rest(): void;
  dispose(): void;
}

/** A meter, or null on a machine that will not have one: the picture is as it was without. `again` asks for another frame. */
export function makeLightMeter(context: WebGL2RenderingContext, again: () => void): LightMeter | null {
  const program = context.createProgram()!;
  context.attachShader(program, compile(context, context.VERTEX_SHADER, VERTEX));
  context.attachShader(program, compile(context, context.FRAGMENT_SHADER, FRAGMENT));
  context.linkProgram(program);
  const points = context.createTexture()!;
  context.activeTexture(context.TEXTURE0);
  context.bindTexture(context.TEXTURE_2D, points);
  context.texStorage2D(context.TEXTURE_2D, 1, context.RGBA8, POINTS, POINTS);
  context.bindTexture(context.TEXTURE_2D, null);
  const framebuffer = context.createFramebuffer()!;
  context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
  context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, context.TEXTURE_2D, points, 0);
  const whole = context.checkFramebufferStatus(context.FRAMEBUFFER) === context.FRAMEBUFFER_COMPLETE;
  context.bindFramebuffer(context.FRAMEBUFFER, null);
  const bytes = new Uint8Array(POINTS * POINTS * 4);
  const buffer = context.createBuffer()!;
  context.bindBuffer(context.PIXEL_PACK_BUFFER, buffer);
  context.bufferData(context.PIXEL_PACK_BUFFER, bytes.length, context.STREAM_READ);
  context.bindBuffer(context.PIXEL_PACK_BUFFER, null);
  const at = { picture: context.getUniformLocation(program, "uPicture"), ground: context.getUniformLocation(program, "uGround"), sky: context.getUniformLocation(program, "uSkyDepth") };

  let waiting: WebGLSync | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let askedAt = -Infinity;
  let level: number | null = null;
  /** Whether there has been an answer yet: the first is taken as it is. */
  let known = false;
  let day = 1;
  let opened = 1;
  let drawnAt = -Infinity;

  /** Fetch the points if they have come, and look again a little later if not: a flight that is paused draws no more frames to ask in. */
  function fetched(): void {
    timer = null;
    if (!waiting || context.isContextLost()) return;
    const state = context.clientWaitSync(waiting, 0, 0);
    if (state === context.TIMEOUT_EXPIRED) {
      timer = setTimeout(fetched, 12);
      return;
    }
    context.deleteSync(waiting);
    waiting = null;
    if (state === context.WAIT_FAILED) return;
    context.bindBuffer(context.PIXEL_PACK_BUFFER, buffer);
    context.getBufferSubData(context.PIXEL_PACK_BUFFER, 0, bytes);
    context.bindBuffer(context.PIXEL_PACK_BUFFER, null);
    level = skyLevel(bytes);
    if (!known) opened = openedFor(level, day);
    known = true;
    if (Math.abs(openedFor(level, day) - opened) > 0.004) again();
  }

  /** On towards what the sky asks for, by how long ago that was last done; returns when it is. */
  function settle(): number {
    const now = performance.now();
    const wanted = openedFor(level, day);
    if (known) opened = adapted(opened, wanted, (now - drawnAt) / 1000);
    drawnAt = now;
    if (opened !== wanted) again();
    return now;
  }

  function dispose(): void {
    if (timer !== null) clearTimeout(timer);
    if (waiting) context.deleteSync(waiting);
    waiting = null;
    context.deleteProgram(program);
    context.deleteFramebuffer(framebuffer);
    context.deleteTexture(points);
    context.deleteBuffer(buffer);
  }

  if (!whole || !context.getProgramParameter(program, context.LINK_STATUS)) {
    dispose();
    return null;
  }

  return {
    get opened() {
      return opened;
    },

    meter(picture, ground, skyDepth, dayNow) {
      day = dayNow;
      const now = settle();
      if (waiting || now - askedAt < EVERY_MS) return;
      askedAt = now;
      context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
      context.viewport(0, 0, POINTS, POINTS);
      context.disable(context.SCISSOR_TEST);
      context.disable(context.DEPTH_TEST);
      context.disable(context.CULL_FACE);
      context.disable(context.BLEND);
      context.useProgram(program);
      context.activeTexture(context.TEXTURE1);
      context.bindTexture(context.TEXTURE_2D, ground);
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D, picture);
      context.uniform1i(at.picture, 0);
      context.uniform1i(at.ground, 1);
      context.uniform1f(at.sky, ground ? skyDepth : 0);
      context.drawArrays(context.TRIANGLES, 0, 3);
      context.activeTexture(context.TEXTURE1);
      context.bindTexture(context.TEXTURE_2D, null);
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D, null);
      context.bindBuffer(context.PIXEL_PACK_BUFFER, buffer);
      context.readPixels(0, 0, POINTS, POINTS, context.RGBA, context.UNSIGNED_BYTE, 0);
      context.bindBuffer(context.PIXEL_PACK_BUFFER, null);
      waiting = context.fenceSync(context.SYNC_GPU_COMMANDS_COMPLETE, 0);
      context.flush();
      timer ??= setTimeout(fetched, 12);
      context.bindFramebuffer(context.FRAMEBUFFER, null);
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
    },

    rest() {
      level = null;
      settle();
    },

    dispose,
  };
}
