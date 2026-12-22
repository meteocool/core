/**
 * Where a flight's cockpit covers the picture, known before it is drawn.
 *
 * From the seat the flight deck hides half the view, on a phone held upright
 * more than that, and it is drawn last. So the clouds, most of what a frame
 * costs, were marched behind the panel as finely as in the windows. The deck
 * is half a million triangles, too many to draw a second time first; but it
 * stands still in front of the eye for as long as the head does. So where it
 * covered the picture is kept from a frame before (`take`, from the depths it
 * left), and the clouds' picture is filled there before they are drawn
 * (`fill`): a ray that begins behind something opaque is not marched
 * (cellVolumeLayer's "Nearest first").
 *
 * Only ever less than what the deck covers: what is kept ends a little inside
 * its edges, for the smoothing the clouds' picture is laid with, and further
 * inside with water on the glass, whose drops show what is far to their side.
 * While the head turns nothing is kept, and the clouds are drawn everywhere.
 */
import { compile } from "./cellVolumeLayer";

/** One point of what is kept to so many of the screen's, each way. */
const COARSE = 8;
/** How far inside the deck's edges it ends, in points of its own: dry, and with water on the glass. */
const INSIDE = { dry: 3, wet: 12 } as const;
/** How far a number of the eye's place may differ, metres and shares of a turn, for the deck to stand where it did: a few of the screen's points. */
const STILL = 0.003;
/** How many frames what is kept is good for: a lever or a sidestick in front of the glass has moved by then. */
const FRAMES_KEPT = 30;

const VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vAt = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(vAt * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Covered where everything for so far round is. */
const TAKE_FRAGMENT = `#version 300 es
precision highp float;
uniform highp sampler2D uDepth;
uniform int uInside;
out vec4 covered;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), last = textureSize(uDepth, 0) - 1;
  int apart = max(uInside / 4, 1);
  float far = 0.0;
  for (int y = -uInside; y <= uInside; y += apart) {
    for (int x = -uInside; x <= uInside; x += apart) {
      far = max(far, texelFetch(uDepth, clamp(at + ivec2(x, y), ivec2(0), last), 0).r);
    }
  }
  covered = vec4(far < 1.0 ? 1.0 : 0.0);
}`;

/** Opaque there, and nothing of it any way off (rayWeave.ts). */
const FILL_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uCovered;
layout(location = 0) out vec4 colour;
layout(location = 1) out vec4 way;
void main() {
  if (texture(uCovered, vAt).r < 0.999) discard;
  colour = way = vec4(0.0, 0.0, 0.0, 1.0);
}`;

/** What of the aircraft's view says where its deck stands in the picture. */
export interface DeckPose {
  modelView: ArrayLike<number>;
  fov: number;
}

/** Whether a deck seen so stands where it did, to a few of the screen's points. */
export function sameStand(a: DeckPose, b: DeckPose): boolean {
  if (Math.abs(a.fov - b.fov) > 0.05) return false;
  for (let i = 0; i < 16; i += 1) if (Math.abs(a.modelView[i] - b.modelView[i]) > STILL) return false;
  return true;
}

export interface CockpitMask {
  /** The view the next frame is drawn from; null from outside, or where the deck is not whole. */
  look(pose: DeckPose | null): void;
  /** The deck has just been drawn, its depths the only ones in the picture: keep where it is, if that is not known. */
  take(width: number, height: number, wet: boolean): void;
  /** Fill what is being drawn into where the deck will cover it; false where that is not known. */
  fill(): boolean;
  dispose(): void;
}

const copyOf = ({ modelView, fov }: DeckPose): DeckPose => ({ modelView: Float64Array.from(modelView), fov });

function make(context: WebGL2RenderingContext): CockpitMask {
  let now: DeckPose | null = null;
  let before: DeckPose | null = null;
  let kept: { pose: DeckPose; width: number; height: number; wet: boolean; frames: number } | null = null;
  let pictures: {
    depth: WebGLTexture; depthInto: WebGLFramebuffer; covered: WebGLTexture; coveredInto: WebGLFramebuffer; width: number; height: number;
  } | null = null;
  let programs: { take: WebGLProgram; fill: WebGLProgram } | null = null;
  /** Once a machine will not copy its depths: asked the first time only, since asking waits for the graphics card. */
  let refused = false;
  let tried = false;

  function link(fragment: string): WebGLProgram {
    const program = context.createProgram()!;
    context.attachShader(program, compile(context, context.VERTEX_SHADER, VERTEX));
    context.attachShader(program, compile(context, context.FRAGMENT_SHADER, fragment));
    context.linkProgram(program);
    return program;
  }

  function texture(format: number, width: number, height: number): WebGLTexture {
    const made = context.createTexture()!;
    context.bindTexture(context.TEXTURE_2D, made);
    context.texStorage2D(context.TEXTURE_2D, 1, format, width, height);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.NEAREST);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.NEAREST);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    return made;
  }

  function framed(attachment: number, onto: WebGLTexture): WebGLFramebuffer {
    const made = context.createFramebuffer()!;
    context.bindFramebuffer(context.FRAMEBUFFER, made);
    context.framebufferTexture2D(context.FRAMEBUFFER, attachment, context.TEXTURE_2D, onto, 0);
    return made;
  }

  function drop(): void {
    kept = null;
    if (!pictures) return;
    for (const each of [pictures.depth, pictures.covered]) context.deleteTexture(each);
    for (const each of [pictures.depthInto, pictures.coveredInto]) context.deleteFramebuffer(each);
    pictures = null;
  }

  return {
    look(pose) {
      before = now;
      now = pose && copyOf(pose);
      if (kept) kept.frames += 1;
    },

    take(width, height, wet) {
      if (refused || !now || !before || !sameStand(now, before)) return;
      if (kept && kept.width === width && kept.height === height && kept.wet === wet && kept.frames < FRAMES_KEPT && sameStand(kept.pose, now)) return;
      const [across, up] = [Math.max(1, Math.round(width / COARSE)), Math.max(1, Math.round(height / COARSE))];
      const onto = context.getParameter(context.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
      context.activeTexture(context.TEXTURE0);
      if (pictures && (pictures.width !== across || pictures.height !== up)) drop();
      if (!pictures) {
        const depth = texture(context.DEPTH24_STENCIL8, across, up), covered = texture(context.R8, across, up);
        pictures = {
          depth, covered, width: across, height: up,
          depthInto: framed(context.DEPTH_STENCIL_ATTACHMENT, depth), coveredInto: framed(context.COLOR_ATTACHMENT0, covered),
        };
      }
      programs ??= { take: link(TAKE_FRAGMENT), fill: link(FILL_FRAGMENT) };
      if (!tried) while (context.getError() !== context.NO_ERROR) { /* what came before is not this copy's */ }
      context.disable(context.SCISSOR_TEST);
      context.bindFramebuffer(context.READ_FRAMEBUFFER, onto);
      context.bindFramebuffer(context.DRAW_FRAMEBUFFER, pictures.depthInto);
      context.blitFramebuffer(0, 0, width, height, 0, 0, across, up, context.DEPTH_BUFFER_BIT, context.NEAREST);
      context.bindFramebuffer(context.FRAMEBUFFER, pictures.coveredInto);
      context.viewport(0, 0, across, up);
      context.disable(context.DEPTH_TEST);
      context.disable(context.BLEND);
      context.useProgram(programs.take);
      context.bindTexture(context.TEXTURE_2D, pictures.depth);
      context.uniform1i(context.getUniformLocation(programs.take, "uDepth"), 0);
      context.uniform1i(context.getUniformLocation(programs.take, "uInside"), wet ? INSIDE.wet : INSIDE.dry);
      context.drawArrays(context.TRIANGLES, 0, 3);
      context.bindTexture(context.TEXTURE_2D, null);
      context.enable(context.BLEND);
      context.enable(context.DEPTH_TEST);
      context.bindFramebuffer(context.FRAMEBUFFER, onto);
      context.viewport(0, 0, width, height);
      if (!tried) {
        tried = true;
        if (context.getError() !== context.NO_ERROR) {
          refused = true;
          drop();
          return;
        }
      }
      kept = { pose: now, width, height, wet, frames: 0 };
    },

    fill() {
      // Not kept up any more where it is older than that: the aircraft has come apart, or is gone.
      if (!kept || kept.frames > FRAMES_KEPT + 1 || !now || !pictures || !programs || !sameStand(kept.pose, now)
        || kept.width !== context.drawingBufferWidth || kept.height !== context.drawingBufferHeight) return false;
      context.disable(context.DEPTH_TEST);
      context.disable(context.BLEND);
      context.useProgram(programs.fill);
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D, pictures.covered);
      context.uniform1i(context.getUniformLocation(programs.fill, "uCovered"), 0);
      context.drawArrays(context.TRIANGLES, 0, 3);
      context.bindTexture(context.TEXTURE_2D, null);
      context.enable(context.BLEND);
      return true;
    },

    dispose() {
      drop();
      if (programs) for (const each of Object.values(programs)) context.deleteProgram(each);
      programs = null;
      masks.delete(context);
    },
  };
}

/** One for a map, which its aircraft keeps up and its clouds are drawn with. */
const masks = new WeakMap<WebGL2RenderingContext, CockpitMask>();
export function cockpitMask(context: WebGL2RenderingContext): CockpitMask {
  let mask = masks.get(context);
  if (!mask) masks.set(context, (mask = make(context)));
  return mask;
}
