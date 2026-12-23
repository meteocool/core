/**
 * Draws one satellite (lib/satelliteMesh.ts) by itself with WebGL, into a
 * canvas with nothing behind it.
 *
 * The sun stands still over the reader's shoulder while the satellite turns,
 * and the earth, which it looks at, shines blue-white from above. The sun is
 * drawn twice: once from where it stands, for what it does not reach, and
 * then the picture.
 */
import { SURFACES, reachOf } from "../lib/satelliteMesh";
import type { Mesh, Reach, Vec3 } from "../lib/satelliteMesh";

/** Up and down, degrees. A long lens, so the wing in front is not twice the one behind. */
const FOV = 22;
/** The way to the sun: to the reader's right, up, and out of the screen. */
const SUN: Vec3 = [0.52, 0.5, 0.69];
const SHADOW = 1536;
/** Room round the satellite at its widest. */
const MARGIN = 1.07;
const MOST_MATERIALS = 16;

const VERTEX = `#version 300 es
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in float material;
uniform mat4 model;
uniform mat4 camera;
uniform mat4 sunCamera;
out vec3 onModel;
out vec3 modelNormal;
out vec3 world;
out vec4 fromSun;
flat out int of;
void main() {
  vec4 at = model * vec4(position, 1.0);
  onModel = position;
  modelNormal = normal;
  world = at.xyz;
  // A little off the surface, so it does not shade itself.
  fromSun = sunCamera * vec4(at.xyz + mat3(model) * normal * 0.02, 1.0);
  of = int(material + 0.5);
  gl_Position = camera * at;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 onModel;
in vec3 modelNormal;
in vec3 world;
in vec4 fromSun;
flat in int of;
uniform mat4 model;
uniform vec3 eye;
uniform vec3 sun;
uniform vec4 materials[${MOST_MATERIALS}];
uniform sampler2DShadow shade;
out vec4 colour;

float hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float noise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float folds(vec3 p) {
  return abs(noise(p * 3.1) - 0.5) + 0.5 * abs(noise(p * 6.7 + 9.0) - 0.5);
}

/** What is round it: black space, and the earth overhead. */
vec3 surroundings(vec3 way) {
  float earth = smoothstep(0.35, 0.8, way.y);
  return mix(vec3(0.012, 0.014, 0.02), vec3(0.42, 0.58, 0.82), earth) + vec3(0.05, 0.055, 0.07) * max(0.0, way.z);
}

/** A line's share of this pixel, on a grid of cells \`size\` apart. */
float grid(vec2 p, vec2 size, vec2 width) {
  vec2 q = p / size;
  vec2 soft = fwidth(q);
  vec2 from = abs(fract(q - 0.5) - 0.5);
  vec2 line = 1.0 - smoothstep(width / size * 0.5, width / size * 0.5 + soft, from);
  // Finer than the pixels, it is an even tint.
  line = mix(line, width / size, smoothstep(0.25, 0.7, soft));
  return max(line.x, line.y);
}

void main() {
  vec4 material = materials[of];
  int surface = int(material.a + 0.5);
  vec3 n = normalize(modelNormal);
  vec3 base = material.rgb;
  float rough = 0.6;
  float metal = 0.0;
  if (surface == ${SURFACES.indexOf("foil")}) {
    float e = 0.02;
    float h = folds(onModel);
    vec3 slope = vec3(folds(onModel + vec3(e, 0, 0)) - h, folds(onModel + vec3(0, e, 0)) - h, folds(onModel + vec3(0, 0, e)) - h) / e;
    n = normalize(n - 0.22 * (slope - n * dot(slope, n)));
    rough = 0.34;
    metal = 0.75;
  } else if (surface == ${SURFACES.indexOf("cells")}) {
    vec3 a = abs(n);
    // The panel's own two ways, whichever way it faces: along the wing, and across.
    vec2 on = a.x > 0.7 ? onModel.yz : vec2(onModel.x, a.y > a.z ? onModel.z / a.y : onModel.y / a.z);
    float lines = grid(on, vec2(0.082, 0.16), vec2(0.008));
    base = mix(base, vec3(0.34, 0.36, 0.4), lines * 0.8);
    rough = 0.22;
    metal = 0.25;
  } else if (surface == ${SURFACES.indexOf("mirror")}) {
    rough = 0.3;
    metal = 0.85;
  }
  n = normalize(mat3(model) * n);
  vec3 v = normalize(eye - world);
  if (dot(n, v) < 0.0) n = -n;

  vec3 at = fromSun.xyz * 0.5 + 0.5;
  float lit = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
    lit += texture(shade, vec3(at.xy + vec2(x, y) / ${SHADOW.toFixed(1)}, at.z - 0.0012));
  }
  lit /= 9.0;

  float nl = max(0.0, dot(n, sun));
  float nv = max(0.04, dot(n, v));
  vec3 h = normalize(v + sun);
  float nh = max(0.0, dot(n, h));
  float a2 = pow(rough, 4.0);
  float d = a2 / (3.14159 * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
  float k = rough * rough * 0.5;
  float g = 1.0 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k) * 4.0);
  vec3 f0 = mix(vec3(0.04), base, metal);
  vec3 f = f0 + (1.0 - f0) * pow(1.0 - max(0.0, dot(h, v)), 5.0);
  vec3 diffuse = base * (1.0 - metal);
  vec3 light = (diffuse / 3.14159 + f * min(d * g, 12.0)) * nl * lit * 4.6;

  vec3 edge = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - nv, 5.0);
  light += diffuse * (vec3(0.05, 0.055, 0.07) + vec3(0.26, 0.36, 0.52) * (0.5 + 0.5 * n.y) * 0.7);
  light += edge * surroundings(reflect(-v, n)) * 1.1;
  // As film takes it, then for the screen.
  light = (light * (2.51 * light + 0.03)) / (light * (2.43 * light + 0.59) + 0.14);
  colour = vec4(pow(clamp(light, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}`;

const SHADOW_FRAGMENT = `#version 300 es
precision mediump float;
void main() {}`;

/* Matrices by columns, as WebGL takes them. */
type Mat4 = Float32Array;

function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    }
  }
  return out;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crossOf = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unitOf = (a: Vec3): Vec3 => {
  const long = Math.hypot(...a);
  return [a[0] / long, a[1] / long, a[2] / long];
};

/** Looking at the middle from `from`, y up. */
function lookFrom(from: Vec3): Mat4 {
  const z = unitOf(from);
  const x = unitOf(crossOf([0, 1, 0], z));
  const y = crossOf(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, from), -dot(y, from), -dot(z, from), 1]);
}

function perspective(tangent: number, aspect: number, near: number, far: number): Mat4 {
  return new Float32Array([
    1 / (tangent * aspect), 0, 0, 0, 0, 1 / tangent, 0, 0,
    0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0,
  ]);
}

/** A box `half` each way about the middle, seen from far off. */
const parallel = (half: number, far: number): Mat4 => new Float32Array([
  1 / half, 0, 0, 0, 0, 1 / half, 0, 0, 0, 0, -1 / far, 0, 0, 0, 0, 1,
]);

export interface SatelliteView {
  /** How far it has turned, and how high the eye is over it, degrees. */
  yaw: number;
  pitch: number;
}

export interface SatelliteRenderer {
  /** The satellite to draw, turning about the upright line through `pivot`. */
  show(mesh: Mesh, pivot: Vec3): void;
  /** Draw it, at the canvas' size. */
  draw(view: SatelliteView): void;
  dispose(): void;
}

/** How far off the eye must be for a shape to stay in the picture however it is turned, looked at from `pitch` degrees above. */
export function eyeDistance({ radius, low, high, outline }: Reach, pitch: number, aspect: number): number {
  const tangent = Math.tan((FOV * Math.PI) / 360);
  const [c, s] = [Math.cos((pitch * Math.PI) / 180), Math.sin((pitch * Math.PI) / 180)];
  const middle = (low + high) / 2;
  // To the side: a circle of that radius, whose nearer half looks bigger.
  let away = Math.hypot(radius, radius / (tangent * aspect));
  // Up and down: each height's circle at its nearest to the eye and at its furthest.
  for (const at of outline) {
    for (const out of [at.radius, -at.radius]) {
      const y = at.y - middle;
      away = Math.max(away, Math.abs(y * c - out * s) / tangent + out * c + y * s);
    }
  }
  return MARGIN * away;
}

/** Null where the browser cannot draw it. */
export function makeSatelliteRenderer(gl: WebGL2RenderingContext): SatelliteRenderer | null {
  const compile = (kind: number, source: string) => {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  };
  const link = (fragment: string) => {
    const program = gl.createProgram();
    const shaders = [compile(gl.VERTEX_SHADER, VERTEX), compile(gl.FRAGMENT_SHADER, fragment)];
    for (const shader of shaders) if (shader) gl.attachShader(program, shader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.warn("satellite shader", ...shaders.map((shader) => shader && gl.getShaderInfoLog(shader)));
      return null;
    }
    const places = new Map<string, WebGLUniformLocation | null>();
    const uniform = (name: string) => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
      return places.get(name) ?? null;
    };
    return { program, uniform };
  };
  const picture = link(FRAGMENT);
  const shadow = link(SHADOW_FRAGMENT);
  if (!picture || !shadow) return null;

  const depth = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, depth);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  const target = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);

  const sun = unitOf(SUN);
  let buffers: WebGLBuffer[] = [];
  let array: WebGLVertexArrayObject | null = null;
  let shown: { count: number; pivot: Vec3; reach: Reach; materials: Float32Array } | null = null;

  const drop = () => {
    buffers.forEach((buffer) => gl.deleteBuffer(buffer));
    buffers = [];
    if (array) gl.deleteVertexArray(array);
    array = null;
    shown = null;
  };

  return {
    show(mesh, pivot) {
      drop();
      array = gl.createVertexArray();
      gl.bindVertexArray(array);
      const fill = (kind: number, data: Float32Array | Uint8Array | Uint32Array) => {
        const buffer = gl.createBuffer();
        gl.bindBuffer(kind, buffer);
        gl.bufferData(kind, data as BufferSource, gl.STATIC_DRAW);
        buffers.push(buffer);
      };
      const attribute = (place: number, data: Float32Array | Uint8Array, size: number, type: number) => {
        fill(gl.ARRAY_BUFFER, data);
        gl.enableVertexAttribArray(place);
        gl.vertexAttribPointer(place, size, type, false, 0, 0);
      };
      attribute(0, mesh.positions, 3, gl.FLOAT);
      attribute(1, mesh.normals, 3, gl.FLOAT);
      attribute(2, mesh.material, 1, gl.UNSIGNED_BYTE);
      fill(gl.ELEMENT_ARRAY_BUFFER, mesh.indices);
      gl.bindVertexArray(null);
      const materials = new Float32Array(MOST_MATERIALS * 4);
      mesh.materials.slice(0, MOST_MATERIALS).forEach(({ colour, surface }, i) => materials.set([...colour, SURFACES.indexOf(surface)], i * 4));
      shown = { count: mesh.indices.length, pivot, reach: reachOf(mesh, pivot), materials };
    },

    draw({ yaw, pitch }) {
      const { width, height } = gl.canvas;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (!shown || !width || !height) return;
      const { pivot, reach } = shown;
      const [c, s] = [Math.cos((yaw * Math.PI) / 180), Math.sin((yaw * Math.PI) / 180)];
      const middle = (reach.low + reach.high) / 2;
      const model = new Float32Array([
        c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0,
        -(c * pivot[0] + s * pivot[2]), -pivot[1] - middle, s * pivot[0] - c * pivot[2], 1,
      ]);
      const away = eyeDistance(reach, pitch, width / height);
      const size = Math.hypot(reach.radius, (reach.high - reach.low) / 2);
      const over = (pitch * Math.PI) / 180;
      const eye: Vec3 = [0, Math.sin(over) * away, Math.cos(over) * away];
      const camera = multiply(perspective(Math.tan((FOV * Math.PI) / 360), width / height, Math.max(0.1, away - size * 1.2), away + size * 1.2), lookFrom(eye));
      const sunCamera = multiply(parallel(size, size * 2), lookFrom([sun[0] * 0.001, sun[1] * 0.001, sun[2] * 0.001]));

      gl.bindVertexArray(array);
      gl.useProgram(shadow.program);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(shadow.uniform("model"), false, model);
      gl.uniformMatrix4fv(shadow.uniform("camera"), false, sunCamera);
      gl.drawElements(gl.TRIANGLES, shown.count, gl.UNSIGNED_INT, 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.useProgram(picture.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, depth);
      gl.uniform1i(picture.uniform("shade"), 0);
      gl.uniformMatrix4fv(picture.uniform("model"), false, model);
      gl.uniformMatrix4fv(picture.uniform("camera"), false, camera);
      gl.uniformMatrix4fv(picture.uniform("sunCamera"), false, sunCamera);
      gl.uniform3fv(picture.uniform("eye"), eye);
      gl.uniform3fv(picture.uniform("sun"), sun);
      gl.uniform4fv(picture.uniform("materials"), shown.materials);
      gl.drawElements(gl.TRIANGLES, shown.count, gl.UNSIGNED_INT, 0);
      gl.bindVertexArray(null);
    },

    dispose() {
      drop();
      gl.deleteTexture(depth);
      gl.deleteFramebuffer(target);
      gl.deleteProgram(picture.program);
      gl.deleteProgram(shadow.program);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
