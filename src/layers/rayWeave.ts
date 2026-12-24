/**
 * The flight's clouds, drawn a quarter at a time: each frame one ray of
 * every two by two points of their picture, the next frame another, and the
 * rest of the picture from the frames before, moved to where their cloud is
 * seen from now. A cloud's rays are most of what a flight's frame costs.
 *
 * What is kept is never trusted further than what is drawn now bears out:
 * each point of it is held between the least and the most of this frame's
 * rays round it. So what has come out from behind a cloud, or has changed,
 * is right within a frame at half the sharpness, and whole again in four.
 *
 * And a point drawn again is laid over what is kept of it, not put in its
 * place: a ray's steps start elsewhere each time, so the weave they leave in
 * a cloud close by is averaged away over a few rounds.
 *
 * For the scenic pass (scenicPass.ts), which draws the clouds into a
 * picture of their own either way. They say how far off they are in a second
 * picture beside it (cellVolumeLayer's `fragWay`), which is what tells how
 * far a point of them has moved.
 */
import { compile, invert, multiply, WEAVE_WAY_GLSL, type Mat4, type WovenRays } from "./cellVolumeLayer";

/** Which of each two by two points a frame draws: across and then back, so that two frames in a row share no side. */
export const TURNS = [[0, 0], [1, 1], [1, 0], [0, 1]] as const;
const EARTH_KM = 40075;
/**
 * The share of the map's size a frame's rays are drawn at, where the whole picture is at `scale`: half as many each
 * way of a picture no larger than one drawn whole, which is a quarter of its rays. Drawn larger, for a sharper
 * picture, it gave back most of what it saved: at half as large again each way, more than half the rays.
 */
export const wovenScale = (scale: number): number => scale / 2;
/** How much of a point drawn again is what is drawn now. */
const FRESH = "0.2";
/** How much further on a ray's steps start each round: as even a spread as there is, however many rounds are counted. */
const STAGGER = 0.618034;

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uNow;    // this frame's rays, and how far off each one's cloud is
uniform sampler2D uWay;
uniform sampler2D uWas;    // the whole picture before this one
uniform mat4 uBack;        // from this frame's clip space to the one before's
uniform vec2 uDeep;        // clip space's z by its w: an offset and a share
uniform float uWayKm;
uniform ivec2 uTurn;
uniform bool uKept;        // whether there is a picture before this one
out vec4 colour;
${WEAVE_WAY_GLSL}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  ivec2 cell = at / 2;
  bool fresh = at - cell * 2 == uTurn;
  ivec2 size = textureSize(uNow, 0);
  // The least and the most of the nine rays nearest, and how far off the nearest cloud among them is.
  vec4 least = vec4(1.0), most = vec4(0.0);
  float way = 1.0;
  for (int y = -1; y <= 1; y += 1) {
    for (int x = -1; x <= 1; x += 1) {
      ivec2 by = clamp(cell + ivec2(x, y), ivec2(0), size - 1);
      vec4 ray = texelFetch(uNow, by, 0);
      least = min(least, ray);
      most = max(most, ray);
      vec2 far = texelFetch(uWay, by, 0).ga;
      if (far.y > 0.1) way = min(way, far.x / far.y);
    }
  }
  // With nothing kept, what this frame's rays are between them.
  colour = fresh ? texelFetch(uNow, cell, 0) : texture(uNow, (0.5 * vec2(at - uTurn) + 0.5) / vec2(size));
  if (!uKept) return;
  vec2 ndc = gl_FragCoord.xy / vec2(size) - 1.0;
  float w = wayOf(way) / uWayKm;
  vec4 was = uBack * vec4(ndc * w, uDeep.x + uDeep.y * w, w);
  if (was.w <= 0.0) return;
  vec2 from = 0.5 + 0.5 * was.xy / was.w;
  if (from != clamp(from, 0.0, 1.0)) return;
  vec4 kept = clamp(texture(uWas, from), least, most);
  colour = fresh ? mix(kept, colour, ${FRESH}) : kept;
}`;

/** How far aside of the points of a picture `width` by `height` the rays of a turn are, 0 to 1 across it and up it: half a point of the whole one. */
export const asideOf = (turn: readonly [number, number], width: number, height: number): [number, number] =>
  [(turn[0] - 0.5) / (2 * width), (turn[1] - 0.5) / (2 * height)];

/** The same view, looking that far aside: what one ray of each two by two is drawn with. */
export function turned(main: Mat4, turn: readonly [number, number], width: number, height: number): Float64Array {
  const out = new Float64Array(main);
  // Clip space is two across.
  const aside = asideOf(turn, width, height).map((share) => 2 * share);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 2; r += 1) out[c * 4 + r] -= aside[r] * main[c * 4 + 3];
  }
  return out;
}

/** Clip space's z by its w, which a lens makes a straight line: an offset and a share. */
export function deepOf(main: Mat4): [number, number] {
  const w = [main[3], main[7], main[11]];
  const share = (main[2] * w[0] + main[6] * w[1] + main[10] * w[2]) / (w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
  return [main[14] - share * main[15], share];
}

/** What one of clip space's w is worth, km: how much it grows by a kilometre, straight ahead, where the map is drawn as large as half way to a pole. */
export const wayKmOf = (main: Mat4): number => (EARTH_KM * 0.65) / Math.hypot(main[3], main[7], main[11]);

export interface RayWeave {
  /** False once a machine would not have it. */
  possible(): boolean;
  /** A picture of how far off the cloud is, as a framebuffer's second; null where this machine will have none. */
  wayOnto(framebuffer: WebGLFramebuffer, width: number, height: number): WebGLTexture | null;
  /** Which of each two by two points the frame that begins next draws. */
  turn(): readonly [number, number];
  /** A frame of `width` by `height` rays, every fourth of a picture twice that: what to draw them with. */
  begin(main: Mat4, width: number, height: number): WovenRays;
  /** The whole picture, from this frame's rays and the picture before. Leaves nothing bound but the map's framebuffer. */
  end(now: WebGLTexture, way: WebGLTexture): WebGLTexture;
  /** A frame that was drawn whole: what is kept is not the one before the next. */
  forget(): void;
  dispose(): void;
}

export function makeRayWeave(context: WebGL2RenderingContext): RayWeave {
  let program: WebGLProgram | null = null;
  let at: Record<"uNow" | "uWay" | "uWas" | "uBack" | "uDeep" | "uWayKm" | "uTurn" | "uKept", WebGLUniformLocation | null>;
  let refused = false;
  /** Two whole pictures, drawn in turn, each from the other. */
  let pictures: { framebuffer: WebGLFramebuffer; picture: WebGLTexture }[] = [];
  let size = [0, 0];
  let frame = 0;
  /** What the last picture was drawn with, and this one. */
  let before: Float64Array | null = null;
  let now: { main: Float64Array; rays: WovenRays } | null = null;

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

  function drop(): void {
    for (const { framebuffer, picture } of pictures) {
      context.deleteFramebuffer(framebuffer);
      context.deleteTexture(picture);
    }
    pictures = [];
    before = null;
  }

  return {
    possible: () => !refused,

    wayOnto(framebuffer, width, height) {
      // With an opacity of its own, as the picture beside it: clouds laid under each other are weighed by what the picture has already.
      // Smoothed for the light round a storm (stormOutline.ts); everything else reads its points one by one.
      const way = texture(width, height, context.LINEAR);
      context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
      context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT1, context.TEXTURE_2D, way, 0);
      context.drawBuffers([context.COLOR_ATTACHMENT0, context.COLOR_ATTACHMENT1]);
      const whole = context.checkFramebufferStatus(context.FRAMEBUFFER) === context.FRAMEBUFFER_COMPLETE;
      if (!whole) {
        refused = true;
        context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT1, context.TEXTURE_2D, null, 0);
        context.drawBuffers([context.COLOR_ATTACHMENT0]);
        context.deleteTexture(way);
      }
      context.bindFramebuffer(context.FRAMEBUFFER, null);
      return whole ? way : null;
    },

    turn: () => TURNS[(frame + 1) % TURNS.length],

    begin(main, width, height) {
      if (size[0] !== width * 2 || size[1] !== height * 2) drop();
      size = [width * 2, height * 2];
      frame += 1;
      const turn = TURNS[frame % TURNS.length];
      const rays = {
        main: turned(main, turn, width, height), turn,
        wayKm: wayKmOf(main),
        stagger: (Math.floor(frame / TURNS.length) * STAGGER) % 1,
      };
      now = { main: new Float64Array(main), rays };
      return rays;
    },

    end(picture, way) {
      const [width, height] = size;
      if (!program) {
        program = context.createProgram()!;
        context.attachShader(program, compile(context, context.VERTEX_SHADER, VERTEX));
        context.attachShader(program, compile(context, context.FRAGMENT_SHADER, FRAGMENT));
        context.linkProgram(program);
        const of = (name: string) => context.getUniformLocation(program!, name);
        at = {
          uNow: of("uNow"), uWay: of("uWay"), uWas: of("uWas"), uBack: of("uBack"), uDeep: of("uDeep"), uWayKm: of("uWayKm"),
          uTurn: of("uTurn"), uKept: of("uKept"),
        };
      }
      while (pictures.length < 2) {
        const made = texture(width, height, context.LINEAR);
        const framebuffer = context.createFramebuffer()!;
        context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
        context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, context.TEXTURE_2D, made, 0);
        pictures.push({ framebuffer, picture: made });
      }
      const { main, rays } = now!;
      const [onto, was] = frame % 2 ? pictures : [pictures[1], pictures[0]];
      const unmain = invert(main);
      const kept = before !== null && unmain !== null;
      context.bindFramebuffer(context.FRAMEBUFFER, onto.framebuffer);
      context.viewport(0, 0, width, height);
      context.disable(context.DEPTH_TEST);
      context.disable(context.SCISSOR_TEST);
      context.disable(context.BLEND);
      context.useProgram(program);
      [picture, way, was.picture].forEach((source, unit) => {
        context.activeTexture(context.TEXTURE0 + unit);
        context.bindTexture(context.TEXTURE_2D, source);
      });
      context.uniform1i(at.uNow, 0);
      context.uniform1i(at.uWay, 1);
      context.uniform1i(at.uWas, 2);
      context.uniform1i(at.uKept, kept ? 1 : 0);
      if (kept) context.uniformMatrix4fv(at.uBack, false, new Float32Array(multiply(before!, unmain)));
      context.uniform2f(at.uDeep, ...deepOf(main));
      context.uniform1f(at.uWayKm, rays.wayKm);
      context.uniform2i(at.uTurn, ...rays.turn);
      context.drawArrays(context.TRIANGLES, 0, 3);
      for (const unit of [2, 1, 0]) {
        context.activeTexture(context.TEXTURE0 + unit);
        context.bindTexture(context.TEXTURE_2D, null);
      }
      context.enable(context.BLEND);
      context.bindFramebuffer(context.FRAMEBUFFER, null);
      before = main;
      return onto.picture;
    },

    forget() {
      before = null;
    },

    dispose() {
      drop();
      if (program) context.deleteProgram(program);
      program = null;
    },
  };
}
