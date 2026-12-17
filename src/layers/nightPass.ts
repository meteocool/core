/**
 * A flight's sky after sunset, for its scenic pass (scenicPass.ts): twilight
 * over where the sun went down and the pink belt opposite, the moon with the
 * part of it that is lit, the planets, the stars and the Milky Way, all
 * where they stand over the aircraft (lib/studio/flight/night.ts). With the
 * sun still up, its disc and glare as well: then this is drawn in place of
 * the pass's own sun.
 *
 * All of it is light added to the map's own sky, at the far end of the depth
 * range: the ground hides it, and the clouds, drawn after, do too.
 */
import { compile, type Mat4 } from "./cellVolumeLayer";
import type { NightLight } from "../lib/studio/flight/night";
import { starColour } from "../lib/studio/flight/nightSky";
import { MILKY_WAY, stars } from "../lib/studio/flight/starCatalogue";
import { sunward } from "../lib/studio/flight/sun";

const SKY_VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vAt = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 1.0, 1.0);
}`;

/** The moon's radius as it is drawn, against what it is: its own quarter of a degree is a few dots across, and its shape lost. */
const MOON_LARGER = 1.7;

const SKY_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform vec3 uRay[4];      // the picture's corners: bottom left, bottom right, top left, top right; east, south and up
uniform vec3 uSun;         // ways are east, north and up
uniform vec3 uDisc;
uniform vec3 uBand;
uniform vec3 uLow;         // twilight's three, and the belt's colour and the sine of its height
uniform vec3 uMiddle;
uniform vec3 uHigh;
uniform vec4 uBelt;
uniform vec3 uMoon;
uniform vec4 uMoonLit;     // which way the sun lights it, across its face, up it and towards the eye; and its radius, 0 for no moon
uniform vec3 uMoonTone;
uniform mat3 uTurn;        // from the equator of J2000 to east, north and up
uniform vec3 uGalaxyNorth;
uniform vec3 uGalaxyCentre;
uniform float uMilkyWay;
out vec4 colour;

float hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float rough(vec3 p) { return 0.5 * noise(p) + 0.27 * noise(p * 2.1) + 0.14 * noise(p * 4.3) + 0.09 * noise(p * 8.7); }

/** A dark sea of the moon: where its middle is on the face, how wide and how tall. */
float sea(vec2 p, vec4 at) { vec2 d = (p - at.xy) / at.zw; return exp(-dot(d, d) * dot(d, d)); }

void main() {
  vec3 ray = normalize(mix(mix(uRay[0], uRay[1], vAt.x), mix(uRay[2], uRay[3], vAt.x), vAt.y));
  ray.y = -ray.y;
  float up = max(ray.z, 0.0);
  // Over the horizon, where the ground has no depth to hide what is under it.
  float over = smoothstep(-0.0015, 0.0015, ray.z);

  // Twilight: along the horizon over the sun, higher and wider over that, and a last blue over half the sky.
  float along = dot(normalize(ray.xy + 1e-6), normalize(uSun.xy + 1e-6));
  float side = 0.5 + 0.5 * along;
  float lowDown = pow(side, 2.6) * exp(-up * 9.0);
  // That low the light has lost its blue on the way, and so has the sky there: added to a blue one, orange came out pink.
  float reddened = min(uLow.r * 1.35, 0.8) * lowDown;
  vec3 light = uLow * lowDown
    + uMiddle * pow(side, 1.7) * exp(-up * 4.0)
    + uHigh * (0.3 + 0.7 * side) * exp(-up * 2.2);
  // Opposite, the last of the sun on the air over the earth's own shadow.
  float off = (up - uBelt.w) / (0.05 + 0.35 * uBelt.w);
  light += uBelt.rgb * (1.0 - side) * exp(-off * off);

  // The sun as long as it is up: scenicPass.ts's own.
  float towards = max(dot(ray, uSun), 0.0);
  float risen = smoothstep(-0.02, 0.01, uSun.z);
  float disc = smoothstep(0.99972, 0.99988, towards) * over;
  light += risen * uDisc * (disc * 1.3 + 0.5 * pow(towards, 700.0) + 0.17 * pow(towards, 70.0) + 0.06 * pow(towards, 9.0));
  light += uBand * pow(towards, 4.0) * exp(-5.0 * up);

  if (uMilkyWay > 0.0) {
    vec3 far = ray * uTurn;
    vec3 across = cross(uGalaxyNorth, uGalaxyCentre);
    float b = dot(far, uGalaxyNorth);
    float inward = 0.5 + 0.5 * dot(normalize(far - b * uGalaxyNorth), uGalaxyCentre);
    float clumps = rough(far * 7.0);
    float width = mix(0.11, 0.24, inward * inward) * (0.75 + 0.5 * clumps);
    float band = exp(-(b * b) / (width * width)) * mix(0.33, 1.0, inward * inward);
    // The dust in front of it: a dark lane along its middle, broken, widest towards the centre.
    float lane = b + 0.05 * (rough(far * 5.0 + 9.0) - 0.5);
    float dust = exp(-(lane * lane) / 0.0016) * smoothstep(0.35, 0.65, rough(far * 9.0 + across * 3.0)) * smoothstep(0.2, 0.7, inward);
    band *= (0.45 + 1.1 * clumps * clumps * 1.6) * (1.0 - 0.75 * dust);
    // The air takes it before the horizon.
    light += uMilkyWay * band * vec3(0.86, 0.92, 1.0) * smoothstep(0.02, 0.4, up);
  }

  if (uMoonLit.w > 0.0) {
    vec3 right = normalize(cross(uMoon, vec3(0.0, 0.0, 1.0)));
    vec3 top = cross(right, uMoon);
    float facing = dot(ray, uMoon);
    vec2 face = vec2(dot(ray, right), dot(ray, top)) / uMoonLit.w;
    float far2 = dot(face, face);
    if (facing > 0.0 && far2 < 1.3) {
      vec3 ball = vec3(face, sqrt(max(1.0 - far2, 0.0)));
      float rim = length(vec2(dFdx(face.x), dFdy(face.x))) * 1.2;
      float inside = 1.0 - smoothstep(1.0 - rim, 1.0, sqrt(far2));
      // Dust lights as well at a slant as square on: the full moon is flat, and the line between day and night short.
      float lit = smoothstep(-0.02, 0.16, dot(ball, uMoonLit.xyz));
      float seas = sea(face, vec4(-0.45, 0.42, 0.36, 0.3)) + sea(face, vec4(0.22, 0.42, 0.24, 0.2)) + sea(face, vec4(0.42, 0.16, 0.26, 0.2))
        + sea(face, vec4(0.78, 0.3, 0.12, 0.16)) + sea(face, vec4(-0.62, 0.0, 0.3, 0.46)) + sea(face, vec4(0.62, -0.1, 0.2, 0.22)) + sea(face, vec4(-0.25, -0.35, 0.3, 0.2));
      float ground = 1.0 - 0.36 * min(seas, 1.0) - 0.16 * (rough(vec3(face * 5.0, 2.0)) - 0.5) + 0.12 * exp(-dot(face - vec2(-0.1, -0.72), face - vec2(-0.1, -0.72)) * 60.0);
      light += uMoonTone * inside * over * ground * max(lit, 0.015);
    }
    float near = max(facing, 0.0);
    light += uMoonTone * over * (0.5 + 0.5 * uMoonLit.z) * (0.16 * pow(near, 9000.0) + 0.075 * pow(near, 900.0) + 0.035 * pow(near, 60.0));
  }
  // A dark sky has few steps between its shades: a little grain, or they show as rings.
  light += (hash(vec3(gl_FragCoord.xy, 7.0)) - 0.35) / 255.0;
  colour = vec4(max(light, 0.0), reddened);
}`;

const STAR_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec4 aStar;     // a way on the equator of J2000, and the magnitude
layout(location = 1) in vec3 aColour;
uniform mat4 uToPicture;   // from the equator of J2000 to the picture, all of it infinitely far off
uniform vec3 uZenith;      // the way straight up, as the stars' ways are
uniform float uFaintest;
uniform float uDots;       // the picture's dots to one of the page's
out vec3 vColour;
out float vSize;
void main() {
  float up = dot(aStar.xyz, uZenith);
  // The air between: a fifth of a magnitude for each time as much of it as overhead.
  float magnitude = aStar.w + 0.2 * (1.0 / (max(up, 0.0) + 0.04) - 1.0);
  float over = uFaintest - magnitude;
  gl_Position = uToPicture * vec4(aStar.xyz, 0.0);
  gl_Position.z = gl_Position.w;
  if (up < 0.0 || over < 0.0) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  // An eye's scale, not the light's: a star ten times as bright is drawn some two and a half times as bright, and then larger.
  float bright = 0.3 * pow(10.0, 0.19 * over) * smoothstep(0.0, 0.5, over);
  float larger = sqrt(max(bright, 1.0));
  vSize = (2.1 + 1.2 * min(larger - 1.0, 2.2) + 0.9 * smoothstep(0.3, 1.0, bright)) * uDots;
  gl_PointSize = vSize + 1.0;
  vColour = mix(vec3(1.0), aColour, 0.45) * min(bright, 1.0);
}`;

const STAR_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vColour;
in float vSize;
out vec4 colour;
void main() {
  vec2 from = (gl_PointCoord - 0.5) * (vSize + 1.0) / vSize;
  colour = vec4(vColour * exp(-dot(from, from) * 13.0), 0.0);
}`;

export interface NightPass {
  /** Draws what there is, over the map's sky: `rays` through the picture's corners as `SUN_FRAGMENT` has them, `dots` the picture's to one of the page's. */
  draw(light: NightLight, rays: Float32Array, main: Mat4, dots: number): void;
  dispose(): void;
}

const RADIANS = Math.PI / 180;

export function makeNightPass(context: WebGL2RenderingContext): NightPass {
  const programs: WebGLProgram[] = [];
  function link(vertex: string, fragment: string) {
    const program = context.createProgram()!;
    for (const [type, source] of [[context.VERTEX_SHADER, vertex], [context.FRAGMENT_SHADER, fragment]] as const) {
      const shader = compile(context, type, source);
      context.attachShader(program, shader);
      context.deleteShader(shader);
    }
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error(`night sky: ${context.getProgramInfoLog(program)}`);
    programs.push(program);
    const places = new Map<string, WebGLUniformLocation | null>();
    return {
      program,
      at: (name: string) => {
        if (!places.has(name)) places.set(name, context.getUniformLocation(program, name));
        return places.get(name) ?? null;
      },
    };
  }
  const sky = link(SKY_VERTEX, SKY_FRAGMENT);
  const points = link(STAR_VERTEX, STAR_FRAGMENT);

  // The stars, which stay where they are among one another, and after them the planets, which are written anew as they move.
  const catalogue = stars();
  const PLANETS = 5;
  const buffer = context.createBuffer();
  const array = context.createVertexArray();
  const before = context.getParameter(context.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
  const data = new Float32Array((catalogue.count + PLANETS) * 7);
  for (let star = 0; star < catalogue.count; star += 1) {
    data.set(catalogue.positions.subarray(star * 3, star * 3 + 3), star * 7);
    data[star * 7 + 3] = catalogue.magnitudes[star];
    data.set(catalogue.colours.subarray(star * 3, star * 3 + 3), star * 7 + 4);
  }
  context.bindVertexArray(array);
  context.bindBuffer(context.ARRAY_BUFFER, buffer);
  context.bufferData(context.ARRAY_BUFFER, data, context.DYNAMIC_DRAW);
  context.enableVertexAttribArray(0);
  context.vertexAttribPointer(0, 4, context.FLOAT, false, 28, 0);
  context.enableVertexAttribArray(1);
  context.vertexAttribPointer(1, 3, context.FLOAT, false, 28, 16);
  context.bindVertexArray(before);
  let placed: NightLight["night"] | null = null;

  /** The planets where they stand, on the stars' own equator. */
  function placePlanets({ planets, turn }: NightLight["night"]): number {
    const wanted = planets.slice(0, PLANETS);
    const rows = new Float32Array(wanted.length * 7);
    wanted.forEach((planet, index) => {
      const [east, north, up] = sunward(planet);
      // Back by the turn's transpose, its rows being its columns' other way round.
      for (let axis = 0; axis < 3; axis += 1) rows[index * 7 + axis] = turn[axis * 3] * east + turn[axis * 3 + 1] * north + turn[axis * 3 + 2] * up;
      rows[index * 7 + 3] = planet.magnitude;
      rows.set(planet.colour ?? starColour(planet.bv), index * 7 + 4);
    });
    context.bindBuffer(context.ARRAY_BUFFER, buffer);
    context.bufferSubData(context.ARRAY_BUFFER, catalogue.count * 28, rows);
    return wanted.length;
  }
  let planets = 0;

  return {
    draw({ night, disc, band }, rays, main, dots) {
      context.enable(context.DEPTH_TEST);
      context.depthFunc(context.LEQUAL);
      context.depthMask(false);
      context.disable(context.CULL_FACE);
      context.disable(context.SCISSOR_TEST);
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA); // the stars' alpha is nothing: added

      context.useProgram(sky.program);
      context.uniform3fv(sky.at("uRay"), rays);
      context.uniform3f(sky.at("uSun"), ...night.sun);
      context.uniform3f(sky.at("uDisc"), ...disc);
      context.uniform3f(sky.at("uBand"), ...band);
      context.uniform3f(sky.at("uLow"), ...night.glow.low);
      context.uniform3f(sky.at("uMiddle"), ...night.glow.middle);
      context.uniform3f(sky.at("uHigh"), ...night.glow.high);
      context.uniform4f(sky.at("uBelt"), ...night.belt.colour, night.belt.at);
      context.uniformMatrix3fv(sky.at("uTurn"), false, night.turn);
      context.uniform3f(sky.at("uGalaxyNorth"), ...MILKY_WAY.north);
      context.uniform3f(sky.at("uGalaxyCentre"), ...MILKY_WAY.centre);
      context.uniform1f(sky.at("uMilkyWay"), night.milkyWay);
      if (night.moon) {
        const { way, place, tone } = night.moon;
        // The sun as the moon has it: full, behind the eye; new, behind the moon; and off to the side its lit edge is on.
        const behind = 2 * place.lit - 1;
        const aside = Math.sqrt(Math.max(0, 1 - behind * behind));
        const limb = place.brightLimb * RADIANS;
        context.uniform3f(sky.at("uMoon"), ...way);
        context.uniform4f(sky.at("uMoonLit"), Math.sin(limb) * aside, Math.cos(limb) * aside, behind, place.radius * MOON_LARGER * RADIANS);
        context.uniform3f(sky.at("uMoonTone"), ...tone);
      } else context.uniform4f(sky.at("uMoonLit"), 0, 0, 0, 0);
      context.drawArrays(context.TRIANGLES, 0, 3);

      if (night.faintest <= -4) return;
      const bound = context.getParameter(context.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
      context.bindVertexArray(array);
      if (placed !== night) {
        planets = placePlanets(night);
        placed = night;
      }
      // The map's matrix for a way and not a place, its y running south; scaled to what a float holds well, which a way does not mind.
      const { turn } = night;
      const matrix = new Float64Array(16);
      for (let column = 0; column < 3; column += 1) {
        const [east, north, up] = [turn[column * 3], turn[column * 3 + 1], turn[column * 3 + 2]];
        for (let row = 0; row < 4; row += 1) matrix[column * 4 + row] = main[row] * east - main[4 + row] * north + main[8 + row] * up;
      }
      const largest = Math.max(...matrix.map(Math.abs)) || 1;
      context.useProgram(points.program);
      context.uniformMatrix4fv(points.at("uToPicture"), false, new Float32Array(matrix.map((part) => part / largest)));
      context.uniform3f(points.at("uZenith"), turn[2], turn[5], turn[8]);
      context.uniform1f(points.at("uFaintest"), night.faintest);
      context.uniform1f(points.at("uDots"), dots);
      context.drawArrays(context.POINTS, 0, catalogue.count + planets);
      context.bindVertexArray(bound);
    },

    dispose() {
      for (const program of programs) context.deleteProgram(program);
      context.deleteBuffer(buffer);
      context.deleteVertexArray(array);
    },
  };
}
