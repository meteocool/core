/**
 * Crepuscular rays over a flight's picture (lib/studio/flight/sunRays.ts):
 * shafts of sunlight and of shadow fanning out through the hazy air from a
 * sun behind or at the edge of a cloud, a tower's anvil or the satellite's
 * deck, and the beams through the gaps of a deck seen from under it.
 *
 * Drawn the way such light is in a picture: from where the sun is in it.
 * Every point of the picture looks back along the line towards the sun and
 * gathers how much open sky lies along it, near the sun counting most; where
 * cloud or the ground stands in that line, the air in front of it is in
 * shadow, and where sky does, lit. Over cloud and ground that light is added
 * to what is drawn; the open sky has it already (skyDome.ts), so there it is
 * only taken away, where cloud keeps it out, and from the cloud beside it too.
 *
 * In three small pictures, each from the one before:
 *
 * 1. How open the sky is: the clouds' own picture, as the scenic pass has
 *    just drawn them (scenicPass.ts), and the map's depths under it, which
 *    tell the ground from the sky. Each point weighted by how near the sun
 *    it is, and with smaller copies of itself, so a long look is a smooth one.
 * 2. The rays, a quarter of the map's size each way: a few dozen looks from
 *    each point towards the sun, each starting a little further on than the
 *    point beside it, which the next step smooths into even light.
 * 3. Laid over the map, smoothed as it is stretched, in the sun's colour.
 *
 * And only where the sun is at or near a cloud: how much of the sky round it
 * is cloud says how strongly. A sun in clear sky throws none, whatever the
 * ground does at the horizon under it.
 */
import { EARTH_CIRCUMFERENCE_M } from "../lib/studio/flight/deckShape";
import { flightLight } from "../lib/studio/flight/light";
import { raysNow } from "../lib/studio/flight/sunRays";
import { cameraOf } from "../lib/drawOrder";
import { apply, compile, invert, type Mat4 } from "./cellVolumeLayer";
import { VERTICAL_SCALE } from "./terrain";

/**
 * How bright the rays are at their strongest, against the sun's disc, and how
 * soon they come to that (`gain`); how many looks each point takes towards
 * the sun, and how much less each counts than the one before it. How much of
 * the rays there is of in front of a cloud, which has only some of the air
 * before it; and how dark the sky is at the most in a cloud's shadow.
 */
const RAYS = { bright: "0.8", gain: "3.5", looks: 48, fading: "0.97", onCloud: "0.35", shaded: "0.3" } as const;

const VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vAt = corner;
  // At the far end of the depth range, as the sun is: where the ground is, this is not drawn.
  gl_Position = vec4(corner * 2.0 - 1.0, 1.0, 1.0);
}`;

/** A number from 0 to 1 for each pixel, even over any small patch of them (interleaved gradient noise): where its looks start, and its dither. */
const SPREAD_GLSL = `
float spread(vec2 at) {
  return fract(52.9829189 * fract(dot(at, vec2(0.06711056, 0.00583715))));
}`;

/*
 * How open the sky is at each point: how much sunlight comes through it
 * (red), out of how much would through open sky there (blue), by how near
 * the sun it is; how much of it is not cloud (green); and how much of it is open sky, at the point itself (alpha). Drawn twice: over
 * everything as ground, which lets none through and is no cloud; then where
 * the map's depths say there is sky (uSky). Green is the clouds' alone, so
 * the ground at the horizon under a sun in clear sky is not cloud next to it.
 */
const OPEN_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uClouds;
uniform vec3 uRay[4];   // bottom left, bottom right, top left, top right
uniform vec3 uSun;
uniform bool uSky;
out vec4 colour;
void main() {
  vec3 ray = normalize(mix(mix(uRay[0], uRay[1], vAt.x), mix(uRay[2], uRay[3], vAt.x), vAt.y));
  float towards = max(dot(ray, uSun), 0.0);
  // Near the sun most, a quarter of the sky round it some.
  float glow = 0.5 * pow(towards, 8.0) + 0.5 * pow(towards, 60.0);
  // As much of the sun as the picture shows through the cloud there: the thickest of it round the point, and
  // above it most. The clouds' picture is empty where the ground is, and its edge and that of these depths, which
  // are taken a little aside each frame (rayWeave.ts), differ by a point or two: along the horizon that was a row
  // of holes in an overcast, others each frame, and each threw its rays over the ground.
  float cloud = 0.0;
  if (uSky) {
    vec2 texel = vec2(dFdx(vAt.x), dFdy(vAt.y));
    for (float y = 0.0; y < 3.0; y += 1.0) for (float x = -1.0; x < 2.0; x += 1.0) cloud = max(cloud, texture(uClouds, vAt + texel * vec2(x, y)).a);
  }
  float open = uSky ? 1.0 - cloud : 0.0;
  colour = vec4(open * glow, uSky ? open : 1.0, glow, uSky ? 1.0 - texture(uClouds, vAt).a : 0.0);
}`;

const RAYS_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uOpen;
uniform vec2 uSunAt;     // the sun in the picture, 0 to 1 across it, outside it too
uniform vec2 uViewport;
uniform float uLevels;   // the smallest copy of the open sky
uniform float uRound;    // the copy whose points are a twentieth of the picture's height
out vec4 colour;
${SPREAD_GLSL}
void main() {
  vec2 at = gl_FragCoord.xy / uViewport;
  // The picture's height is one: a look is as long across as up.
  vec2 wide = vec2(uViewport.x / uViewport.y, 1.0);
  vec2 way = uSunAt - at;
  float far = length(way * wide);
  // As far as the sun, but no further than a picture's height.
  vec2 step = way * min(far, 1.0) / max(far, 1e-5) / ${RAYS.looks}.0;
  // Looked at over as many of the open sky's points as a step spans, or a long look is a row of dots.
  float level = clamp(log2(length(step * vec2(textureSize(uOpen, 0)))) - 1.5, 0.0, uLevels);
  vec2 look = at + step * spread(gl_FragCoord.xy);
  // How much of the light that would come along the look through open sky does.
  float lit = 0.0, clear = 0.0, all = 1e-4, weight = 1.0;
  for (int i = 0; i < ${RAYS.looks}; i += 1) {
    vec3 open = textureLod(uOpen, look, level).rgb;
    lit += weight * open.r;
    clear += weight * open.g * open.b;
    all += weight * open.b;
    weight *= ${RAYS.fading};
    look += step;
  }
  // As bright as the air here throws the sun's light towards the eye: most looking into it.
  float towards = textureLod(uOpen, at, 0.0).b;
  // How much of the sky round the sun is cloud: none, and there are no rays.
  // Looked at the same places from every point, round where the sun is, and over a patch each: no edge passing one flickers it.
  vec2 sun = clamp(uSunAt, 0.0, 1.0);
  float cloud = 1.0 - textureLod(uOpen, sun, uRound).g;
  for (float k = 0.0; k < 6.0; k += 1.0) {
    vec2 inner = vec2(cos(k * 1.0472), sin(k * 1.0472)) / wide;
    vec2 outer = vec2(cos(k * 1.0472 + 0.5236), sin(k * 1.0472 + 0.5236)) / wide;
    cloud += 1.0 - textureLod(uOpen, clamp(sun + 0.06 * inner, 0.0, 1.0), uRound).g;
    cloud += 1.0 - textureLod(uOpen, clamp(sun + 0.14 * outer, 0.0, 1.0), uRound).g;
  }
  float through = lit / all;
  // The sky is in the shadow of cloud only: a hill the sun is behind has none of it over it.
  colour = vec4(towards * vec2(through, max(1.0 - clear / all, 0.0)) * smoothstep(0.02, 0.25, cloud / 13.0), 0.0, 1.0);
}`;

/**
 * The rays stretched over the map: each point the mean of four round it, in
 * the sun's colour, and dithered, so faint light has no steps. Laid as light
 * with how much of what is there it is laid over: none of that where the
 * open sky is lit, for that is the sky as it is.
 */
const LAY_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uRays;
uniform sampler2D uOpen;
uniform sampler2D uClouds;
uniform vec3 uColour;
uniform float uClear;   // how much of the sky is the one worked out from the air
out vec4 colour;
${SPREAD_GLSL}
void main() {
  vec2 texel = 0.75 / vec2(textureSize(uRays, 0));
  vec2 rays = 0.25 * (texture(uRays, vAt + texel * vec2(-1.0, -1.0)).rg + texture(uRays, vAt + texel * vec2(1.0, -1.0)).rg
    + texture(uRays, vAt + texel * vec2(-1.0, 1.0)).rg + texture(uRays, vAt + texel * vec2(1.0, 1.0)).rg);
  vec2 much = 1.0 - exp(-${RAYS.gain} * rays);
  vec4 open = texture(uOpen, vAt);
  float sky = uClear * open.a;
  // Cloud is as dark in the shadow as the sky beside it: far off it is all but the colour of that. In front of the
  // ground too, or from inside a cloud there was a line across it where the horizon is behind it.
  float up = uClear * clamp(open.a + texture(uClouds, vAt).a, 0.0, 1.0);
  vec3 light = uColour * much.r * mix(mix(1.0, ${RAYS.onCloud}, uClear), 0.0, sky);
  float hides = max(light.r, max(light.g, light.b));
  float shaded = ${RAYS.shaded} * up * much.g * max(uColour.r, max(uColour.g, uColour.b));
  // Dithered only where there is light to dither: none added anywhere else.
  colour = vec4(max(light, 0.0) + (max(hides, shaded) > 0.002 ? (spread(gl_FragCoord.xy) - 0.5) / 255.0 : 0.0), hides + shaded - hides * shaded);
}`;

export interface SunRays {
  /**
   * The rays over the map's framebuffer, `mapWidth` by `mapHeight`, from the
   * clouds as `clouds` has them (premultiplied, laid over the whole map) and
   * the map's depths in `depth`, `width` by `height`; seen as `main` sees.
   */
  draw(clouds: WebGLTexture, depth: WebGLRenderbuffer, width: number, height: number, mapWidth: number, mapHeight: number, main: Mat4): void;
  dispose(): void;
}

function link(context: WebGL2RenderingContext, fragment: string, vertex = VERTEX): WebGLProgram {
  const program = context.createProgram()!;
  context.attachShader(program, compile(context, context.VERTEX_SHADER, vertex));
  context.attachShader(program, compile(context, context.FRAGMENT_SHADER, fragment));
  context.linkProgram(program);
  if (!context.getProgramParameter(program, context.LINK_STATUS)) {
    throw new Error(context.getProgramInfoLog(program) ?? "sun rays would not link");
  }
  return program;
}

/** How far up the eye of a picture drawn with `main` is, km. */
export function eyeKmOf(main: Mat4): number {
  const back = invert(main);
  if (!back) return 0;
  const [, y, z] = cameraOf(back);
  return (z * EARTH_CIRCUMFERENCE_M) / Math.cosh(Math.PI * (1 - 2 * y)) / VERTICAL_SCALE / 1000;
}

export function makeSunRays(context: WebGL2RenderingContext): SunRays {
  let programs: { open: WebGLProgram; rays: WebGLProgram; lay: WebGLProgram } | false | null = null;
  const uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  const at = (program: WebGLProgram, name: string) => {
    let known = uniforms.get(program);
    if (!known) uniforms.set(program, (known = new Map()));
    if (!known.has(name)) known.set(name, context.getUniformLocation(program, name));
    return known.get(name) ?? null;
  };
  /** The open sky's picture over the clouds' depths, and the rays', each with its framebuffer; `false` once a machine has refused them. */
  let open: { framebuffer: WebGLFramebuffer; picture: WebGLTexture; depth: WebGLRenderbuffer; width: number; height: number; levels: number } | null = null;
  let rays: { framebuffer: WebGLFramebuffer; picture: WebGLTexture; width: number; height: number } | null = null;
  let refused = false;
  /** Faint rays are a few steps of eight bits, and a whole fan of them went a step up or down at once: in floats where they can be drawn into. */
  let fine = Boolean(context.getExtension("EXT_color_buffer_float") || context.getExtension("EXT_color_buffer_half_float"));

  function texture(width: number, height: number, format: number, levels: number): WebGLTexture {
    const made = context.createTexture()!;
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_2D, made);
    context.texStorage2D(context.TEXTURE_2D, levels, format, width, height);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, levels > 1 ? context.LINEAR_MIPMAP_LINEAR : context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    context.bindTexture(context.TEXTURE_2D, null);
    return made;
  }

  function framed(picture: WebGLTexture, depth: WebGLRenderbuffer | null): WebGLFramebuffer | null {
    const framebuffer = context.createFramebuffer()!;
    context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
    context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, context.TEXTURE_2D, picture, 0);
    if (depth) context.framebufferRenderbuffer(context.FRAMEBUFFER, context.DEPTH_STENCIL_ATTACHMENT, context.RENDERBUFFER, depth);
    const whole = context.checkFramebufferStatus(context.FRAMEBUFFER) === context.FRAMEBUFFER_COMPLETE;
    context.bindFramebuffer(context.FRAMEBUFFER, null);
    if (!whole) context.deleteFramebuffer(framebuffer);
    return whole ? framebuffer : null;
  }

  function drop(): void {
    for (const made of [open, rays]) {
      if (!made) continue;
      context.deleteFramebuffer(made.framebuffer);
      context.deleteTexture(made.picture);
    }
    open = null;
    rays = null;
  }

  /** The two pictures for these sizes, made again where they differ; false where this machine will not have them. */
  function picturesFor(depth: WebGLRenderbuffer, width: number, height: number, mapWidth: number, mapHeight: number): boolean {
    const [raysWidth, raysHeight] = [Math.max(1, Math.ceil(mapWidth / 4)), Math.max(1, Math.ceil(mapHeight / 4))];
    if (open && rays && open.depth === depth && open.width === width && open.height === height
      && rays.width === raysWidth && rays.height === raysHeight) return true;
    drop();
    const levels = Math.floor(Math.log2(Math.max(width, height))) + 1;
    const openPicture = texture(width, height, fine ? context.RGBA16F : context.RGBA8, levels);
    const raysPicture = texture(raysWidth, raysHeight, fine ? context.RG16F : context.RG8, 1);
    const openFramebuffer = framed(openPicture, depth);
    const raysFramebuffer = framed(raysPicture, null);
    if (openFramebuffer) open = { framebuffer: openFramebuffer, picture: openPicture, depth, width, height, levels };
    else context.deleteTexture(openPicture);
    if (raysFramebuffer) rays = { framebuffer: raysFramebuffer, picture: raysPicture, width: raysWidth, height: raysHeight };
    else context.deleteTexture(raysPicture);
    if (open && rays) return true;
    drop();
    if (fine) {
      fine = false;
      return picturesFor(depth, width, height, mapWidth, mapHeight);
    }
    refused = true;
    return false;
  }

  return {
    draw(clouds, depth, width, height, mapWidth, mapHeight, main) {
      if (refused) return;
      const light = flightLight.now;
      const now = raysNow(main, light, eyeKmOf(main));
      if (!now) return;
      const back = invert(main);
      if (!back) return;
      if (programs === null) {
        try {
          programs = { open: link(context, OPEN_FRAGMENT), rays: link(context, RAYS_FRAGMENT), lay: link(context, LAY_FRAGMENT) };
        } catch (error) {
          console.warn("The sun's rays would not compile", error);
          programs = false;
        }
      }
      if (!programs || !picturesFor(depth, width, height, mapWidth, mapHeight)) return;
      const { open: openProgram, rays: raysProgram, lay: layProgram } = programs;
      const sky = open!, shafts = rays!;
      // The ray through each corner of the picture, on the map, as the sun's own are worked out (scenicPass.ts).
      const corners = ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).flatMap(([x, y]) => {
        const [nx, ny, nz, nw] = apply(back, x, y, -1);
        const [fx, fy, fz, fw] = apply(back, x, y, 1);
        const ray = [fx / fw - nx / nw, fy / fw - ny / nw, fz / fw - nz / nw];
        const length = Math.hypot(...ray) || 1;
        return ray.map((part) => part / length);
      });

      context.disable(context.SCISSOR_TEST);
      context.disable(context.CULL_FACE);
      context.disable(context.STENCIL_TEST);
      context.colorMask(true, true, true, true);

      // The open sky, where the map's depths say there is sky.
      context.bindFramebuffer(context.FRAMEBUFFER, sky.framebuffer);
      context.viewport(0, 0, sky.width, sky.height);
            context.disable(context.BLEND);
      context.enable(context.DEPTH_TEST);
      context.depthFunc(context.LEQUAL);
      context.depthMask(false);
      context.useProgram(openProgram);
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D, clouds);
      context.uniform1i(at(openProgram, "uClouds"), 0);
      context.uniform3fv(at(openProgram, "uRay"), new Float32Array(corners));
      context.uniform3f(at(openProgram, "uSun"), now.sun[0], -now.sun[1], now.sun[2]);
      context.disable(context.DEPTH_TEST);
      context.uniform1i(at(openProgram, "uSky"), 0);
      context.drawArrays(context.TRIANGLES, 0, 3);
      context.enable(context.DEPTH_TEST);
      context.uniform1i(at(openProgram, "uSky"), 1);
      context.drawArrays(context.TRIANGLES, 0, 3);
      context.disable(context.DEPTH_TEST);
      context.bindTexture(context.TEXTURE_2D, sky.picture);
      context.generateMipmap(context.TEXTURE_2D);

      // The rays, from the open sky.
      context.bindFramebuffer(context.FRAMEBUFFER, shafts.framebuffer);
      context.viewport(0, 0, shafts.width, shafts.height);
      context.useProgram(raysProgram);
      context.uniform1i(at(raysProgram, "uOpen"), 0);
      context.uniform2f(at(raysProgram, "uSunAt"), 0.5 + 0.5 * now.at[0], 0.5 + 0.5 * now.at[1]);
      context.uniform2f(at(raysProgram, "uViewport"), shafts.width, shafts.height);
      context.uniform1f(at(raysProgram, "uLevels"), sky.levels - 1);
      context.uniform1f(at(raysProgram, "uRound"), Math.min(sky.levels - 1, Math.max(0, Math.log2(sky.height / 20))));
      context.drawArrays(context.TRIANGLES, 0, 3);

      // Over the map, laid on it by how bright they are: added whole, what is bright already came out one white.
      context.bindFramebuffer(context.FRAMEBUFFER, null);
      context.viewport(0, 0, mapWidth, mapHeight);
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.useProgram(layProgram);
      context.activeTexture(context.TEXTURE1);
      context.bindTexture(context.TEXTURE_2D, sky.picture);
      context.uniform1i(at(layProgram, "uOpen"), 1);
      context.activeTexture(context.TEXTURE2);
      context.bindTexture(context.TEXTURE_2D, clouds);
      context.uniform1i(at(layProgram, "uClouds"), 2);
      context.uniform1f(at(layProgram, "uClear"), light.dome.share);
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D, shafts.picture);
      context.uniform1i(at(layProgram, "uRays"), 0);
      const strength = now.strength * Number(RAYS.bright);
      const [r, g, b] = light.disc;
      context.uniform3f(at(layProgram, "uColour"), r * strength, g * strength, b * strength);
      context.drawArrays(context.TRIANGLES, 0, 3);
      for (const unit of [context.TEXTURE2, context.TEXTURE1, context.TEXTURE0]) {
        context.activeTexture(unit);
        context.bindTexture(context.TEXTURE_2D, null);
      }
    },

    dispose() {
      drop();
      if (programs) for (const program of Object.values(programs)) context.deleteProgram(program);
      programs = null;
      uniforms.clear();
    },
  };
}
