/**
 * A small picture for what is soft and lies many times over itself: drawn at
 * a share of the map's size and laid over it once. The shreds of cloud a
 * flight goes through are twenty layers deep and have nothing in them finer
 * than a tenth of the screen, and at the map's own size they were a fifth of
 * a phone's frame, just where the clouds are at their dearest.
 *
 * In half floats: added up in bytes from nothing, each thin layer is rounded
 * its own way in each colour, and even cloud comes out blotched.
 */
import { compile } from "./cellVolumeLayer";

const VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vAt = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(vAt * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D uPicture;
in vec2 vAt;
out vec4 colour;
void main() { colour = texture(uPicture, vAt); }`;

export interface SoftPicture {
  /**
   * Draw into the small picture from here on, empty, with the map's depths in it where `depths`; false where this
   * machine will not have one, and then nothing has changed.
   */
  begin(depths: boolean): boolean;
  /** Lay it over the map, which is what is drawn into again. Leaves no depth test and no program of the caller's. */
  end(): void;
  dispose(): void;
}

/** How large it is for a map of so many pixels. */
export const softSize = (pixels: number, share: number): number => Math.max(1, Math.ceil(pixels * share));

export function makeSoftPicture(gl: WebGL2RenderingContext, share: number): SoftPicture {
  let made: { framebuffer: WebGLFramebuffer; picture: WebGLTexture; depth: WebGLRenderbuffer; width: number; height: number } | null = null;
  let refused = !gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float");
  let tried = false;
  let program: WebGLProgram | null = null;

  function drop(): void {
    if (!made) return;
    gl.deleteFramebuffer(made.framebuffer);
    gl.deleteTexture(made.picture);
    gl.deleteRenderbuffer(made.depth);
    made = null;
  }

  function sized(width: number, height: number) {
    if (made && made.width === width && made.height === height) return made;
    drop();
    const picture = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    // The map's own kind of depth, or it is not copied.
    const depth = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    const framebuffer = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depth);
    made = { framebuffer, picture, depth, width, height };
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) refused = true;
    return made;
  }

  function giveUp(): false {
    refused = true;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    drop();
    return false;
  }

  return {
    begin(depths) {
      if (refused) return false;
      const [mapWidth, mapHeight] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
      const { framebuffer, width, height } = sized(softSize(mapWidth, share), softSize(mapHeight, share));
      if (refused) return giveUp();
      if (depths) {
        // Whatever went wrong before this is not this copy's.
        if (!tried) while (gl.getError() !== gl.NO_ERROR);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
        gl.blitFramebuffer(0, 0, mapWidth, mapHeight, 0, 0, width, height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
        // Asked once: a machine that will not copy depths between the two says so here.
        if (!tried && gl.getError() !== gl.NO_ERROR) return giveUp();
        tried = true;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return true;
    },

    end() {
      if (!made) return;
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_STENCIL_ATTACHMENT]);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      if (!program) {
        program = gl.createProgram()!;
        gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
        gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
        gl.linkProgram(program);
      }
      gl.useProgram(program);
      gl.disable(gl.DEPTH_TEST);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, made.picture);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, null);
    },

    dispose() {
      drop();
      if (program) gl.deleteProgram(program);
      program = null;
    },
  };
}
