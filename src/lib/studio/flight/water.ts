/**
 * Lakes and rivers under a flight that read as water: the sky in them where
 * they are seen at a slant, the sun's glitter on them towards the sun, and
 * a ripple that moves. On the imagery a lake is a dark shape and on the
 * drawn map a flat one, and from a cockpit neither looks like water.
 *
 * The water's shapes are the basemap's own (`BASEMAP_SOURCE`, its `water`
 * layer): the tiles the map has loaded to draw the ground with, flight or
 * not, so nothing is fetched for it and no one new is credited. Over the
 * satellite imagery as well, where the basemap draws no water of its own
 * but its tiles still carry it.
 *
 * A layer of its own GL (MapLibre's custom layer), not a fill: a fill is
 * draped over the terrain, one colour however the camera looks at it, and
 * water is all about how it is looked at. A custom layer is not draped, so
 * each surface is put at its height itself (waterMesh.ts says how high), a
 * little over the ground so the ground does not show through it.
 *
 * ## How it looks
 *
 * Seen from straight above, water reflects little and the lake bed's own
 * colour, which is what the imagery shows, comes through; at a slant it
 * reflects more and more, until near the horizon it is a mirror of the sky
 * (Fresnel). The sky it reflects is the flight's (light.ts), deep blue
 * overhead and pale at the horizon, read off the map.
 *
 * Its surface is a handful of waves summed, from a few metres to fifty
 * long, each running at the speed of real water's waves of its length,
 * worked out per pixel: nothing is downloaded and nothing held on the GPU
 * but the shapes. A wave too fine for the pixels to show is not drawn, or
 * it would flicker as noise; it roughens the surface instead, which spreads
 * the sun's glitter wider and dimmer, the way a far lake's is. Patches of a
 * few hundred metres are rougher than others, as a gust leaves them.
 *
 * The sun is the one the flight's clouds are lit by (light.ts), and its
 * glitter on the water follows it and the camera, as glitter does; where a
 * cloud's shadow lies on the water there is none. The
 * far water fades into the haze as the ground does, by the map's own rule
 * for its fog, or a lake on the horizon would stand out bright against it.
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as GlMap, OverscaledTileID } from "maplibre-gl";
import { invert, multiply } from "../../../layers/cellVolumeLayer";
import { bindShadows, SHADOW_GLSL, shadowFoot, shadowsIn } from "../../../layers/cloudShadow";
import { fogNear } from "../../../layers/flightGround";
import { BASEMAP_SOURCE } from "../../../layers/maplibreStyle";
import { VERTICAL_SCALE } from "../../../layers/terrain";
import { cameraOf } from "../../drawOrder";
import { drapeAnchor, isHandheld } from "../../gpuBudget";
import { FAR_WATER } from "./farGround";
import { flightLight } from "./light";
import { groundAt, groundTileAt, groundUnder, meshHeight, sameGround, standIns, type GroundTile, type Place, type StandIn } from "./waterGround";
import { heightsOf, piecesOf, surfaceHeights, type Piece, type WaterFeature } from "./waterMesh";

export const FLIGHT_WATER = "flight-water";

/** The basemap's layer of water, in each of its tiles. */
const SOURCE_LAYER = "water";

/**
 * The sea as well as the lakes. It is the most water there is under a
 * flight, and its glitter and its sky are as much of what a coast looks like
 * from the air as a lake's.
 */
const WITH_SEA = true;

/**
 * How far over the ground a surface is drawn, metres as drawn. The ground is
 * a mesh between the points its heights are known at, and near a shore that
 * mesh can lie a metre or two over the water's own height: with nothing
 * between them, the land would show through the water in specks there.
 */
const LIFT_M = 2 * VERTICAL_SCALE;

/**
 * How much higher than it is the water is taken to be where it meets the
 * ground drawn in front of or over it, as a share of its distance from the
 * eye. Its corners are on the ground as the map draws it (`meshHeight`), but
 * between them, a sixteenth of a tile apart, that ground is its own: on a
 * coast it rises where the basemap's shore says sea, and on a river between
 * steep banks it bulges over the water. There it hid the water, and the sea
 * round an island showed in grey shards, a river in pieces. The further off,
 * the coarser the ground the map draws, and the higher it rose: up to a
 * thousandth of the distance and a little more.
 *
 * Moved towards the eye along its own line of sight, the water is drawn
 * where it was on the screen, and only wins against the ground as though it
 * lay this much higher: a few pixels' worth of height, which a low bank in
 * front of the water gives up to it, and no more.
 */
const RISE = 0.0015;

/**
 * How far each tile's water reaches into its neighbours', in a tile's units
 * (4096 across). Cut exactly at the tile's edge, two tiles' water meets on
 * one line, but each tile is put on screen through numbers of its own,
 * rounded differently: a pixel here and there along the seam fell between
 * the two and was not drawn, and another was drawn by both, a dotted line of
 * dark and bright specks across a lake. Overlapping, none falls between, and
 * the stencil keeps any from being drawn twice.
 */
const SEAM = 0.5;

/** The Earth round the equator, metres: what one of Mercator's units is there. */
const EARTH_M = 40075016.686;

/** How long a frame may spend cutting new tiles' water into triangles, ms: a tile that does not fit waits for the next. */
const BUILD_MS = 4;

/** How long a tile's water is kept once the map stops drawing it, in case it comes back, ms: long enough for a look about, up and down again. */
const KEEP_MS = 30_000;

/** How often the ground under the surfaces is looked at again for having changed, at most, ms. */
const CHECK_MS = 1000;

/** How long a frame may spend measuring the ground under them, ms: what does not fit waits for the next. */
const MEASURE_MS = 3;

/**
 * The pattern the ripples and gusts repeat in, metres. Tiles are drawn each
 * from its own corner, in single precision, and each is told where its corner
 * lies in the pattern, modulo this: the pattern then runs on across the
 * seams. Every wave fits it a whole number of times, and so do the gusts'
 * cells (`GUST_CELLS`), so the modulo is not seen either.
 */
const PATTERN_M = 24576;
const GUST_CELLS = 64;

/**
 * The waves, each as how many of it fit across the pattern east and north
 * (the way it runs and its length), its steepness and where it starts: the
 * longest first, 60 m, down to 2 m. Mostly one way, as the wind sends them,
 * spread forty-five degrees or so either side, no two the same way, each
 * starting at a phase of its own. Eight drew a lattice up close, the few that
 * were seen crossing in a weave, and the gusts that broke it up each wave in
 * its own patches left the glitter in blots: sixteen sum to a surface with no
 * pattern in it. The short ones are the steep ones, as on real water; long
 * ones as steep, seen from a few thousand feet, drew a lattice across the
 * glitter.
 */
const WAVES: ReadonlyArray<readonly [number, number, number, number]> = Array.from({ length: 16 }, (_, index) => {
  const share = index / 15;
  const length = 60 * (2 / 60) ** share;
  // The golden angle: each wave's way far from the one before's, and from all the others'.
  const angle = 0.17 + 0.78 * Math.sin(index * 2.39996);
  const east = Math.round((PATTERN_M * Math.cos(angle)) / length);
  const north = Math.round((PATTERN_M * Math.sin(angle)) / length);
  return [east, north, 0.009 + 0.023 * share, ((index * 0.618034) % 1) * 2 * Math.PI] as const;
});

/** How rough the water is beside its waves, as a mean square slope: a light breeze's (Cox and Munk). */
const ROUGH = 0.006;

/** The texture unit the clouds' shadows are read from. */
const SHADOW_UNIT = 1;

const VERTEX = `#version 300 es
uniform mat4 uMatrix;
uniform float uUnit;
uniform vec2 uPhase;
uniform vec3 uEye;
// The eye as the corners are given: in the tile's units east and south, and metres up.
uniform vec3 uEyeTile;
// A corner of the water: east and south of its tile's corner in the tile's units, and how high, metres as drawn.
in vec3 aPosition;
// Where it is in the ripples' pattern, metres east and north.
out vec2 vAt;
out vec3 vToEye;
// How far it is from the eye along the view, in the map's units, for the haze.
out float vDistance;
// Where the clouds' shadows are looked up for it: its tile's corner from the eye and a tile unit, in the map's units, and how far a metre up moves it.
uniform vec3 uShadowTile;
uniform vec2 uShadowLift;
out vec2 vShadowAt;
// Where it is in its tile, for the square it is cut to.
out vec2 vTileAt;
void main() {
  vTileAt = aPosition.xy;
  vShadowAt = uShadowTile.xy + aPosition.xy * uShadowTile.z + aPosition.z * uShadowLift;
  vec3 here = vec3(aPosition.x * uUnit, -aPosition.y * uUnit, aPosition.z);
  vAt = here.xy + uPhase;
  vToEye = uEye - here;
  vDistance = (uMatrix * vec4(aPosition, 1.0)).w;
  // As near the eye as RISE higher would bring it, along the line to it: the same pixel, nearer.
  float above = vToEye.z;
  float nearer = above > 0.0 ? min(${RISE} * length(vToEye) / above, 0.5) : 0.0;
  gl_Position = uMatrix * vec4(mix(aPosition, uEyeTile, nearer), 1.0);
}`;

/**
 * The water's look, with `waves` of `WAVES` drawn and the rest left to its
 * roughness; `shaded` by the clouds' shadows or not; `cut` to a square of its
 * tile, or drawn whole.
 */
function fragment(waves: number, shaded: boolean, cut: boolean): string {
  const drawn = WAVES.slice(0, waves);
  const list = drawn.map(([east, north, steep, start]) => `vec4(${east.toFixed(1)}, ${north.toFixed(1)}, ${steep.toFixed(4)}, ${start.toFixed(4)})`).join(", ");
  // The waves left out are roughness only.
  const left = WAVES.slice(waves).reduce((sum, [, , steep]) => sum + 0.5 * steep * steep, 0);
  return `#version 300 es
precision highp float;
in vec2 vAt;
in vec3 vToEye;
in float vDistance;
uniform vec3 uSun;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uFogColour;
uniform vec3 uFogHorizon;
// The haze: from how near and to how far, where on the ground it begins and where it turns the horizon's colour, how much of it.
uniform vec4 uFog;
uniform float uFogShare;
uniform vec4 uBody;
uniform float uTime;
out vec4 colour;

const float TAU = 6.2831853;
const float PATTERN = ${PATTERN_M.toFixed(1)};
${drawn.length ? `const vec4 WAVES[${drawn.length}] = vec4[${drawn.length}](${list});` : ""}
uniform vec3 uGlitter;
// How much of the glitter's strength is left for the sun's height; see light.ts.
uniform float uGlint;
// What the water's own colour is multiplied by in the sun, and where a cloud has taken the sun away.
uniform vec3 uLit;
uniform vec3 uShaded;
in vec2 vShadowAt;
${shaded ? SHADOW_GLSL : ""}
${cut ? "in vec2 vTileAt;\nuniform vec4 uOnly;" : ""}

// A cell's own value, 0 to 1. In whole numbers: a float's remainder can come out a hair under 0, and a cell's value wildly wrong, in a speck.
float cell(ivec2 at, int cells) {
  uvec2 q = uvec2(at & (cells - 1)) * uvec2(1597334673u, 3812015801u);
  return float((q.x ^ q.y) * 1597334673u) * (1.0 / 4294967295.0);
}

/** Smooth noise, 0 to 1, over cells a unit across that repeat every \`cells\` (a power of two). */
float noise(vec2 at, int cells) {
  ivec2 i = ivec2(floor(at));
  vec2 f = fract(at);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(cell(i, cells), cell(i + ivec2(1, 0), cells), u.x),
    mix(cell(i + ivec2(0, 1), cells), cell(i + 1, cells), u.x), u.y);
}

vec3 sky(vec3 ray) {
  return mix(uHorizon, uZenith, smoothstep(0.0, 1.0, pow(clamp(ray.z, 0.0, 1.0), 0.5)));
}

float fresnel(float facing) {
  return 0.02 + 0.98 * pow(1.0 - clamp(facing, 0.0, 1.0), 5.0);
}

void main() {
  ${cut ? "if (any(lessThan(vTileAt, uOnly.xy)) || any(greaterThanEqual(vTileAt, uOnly.zw))) discard;" : ""}
  vec3 toEye = normalize(vToEye);
  // How many metres of water one pixel covers: finer waves than a few pixels are roughness, not waves.
  float footprint = max(length(dFdx(vAt)), length(dFdy(vAt)));
  // Gusts: patches a few hundred metres across, rougher or calmer, drifting
  // downwind, and each wave a little stronger in some than in others, one
  // half of them by the broad patches and the other by the fine. Lightly: as
  // strong as the waves, they left the sun's glitter in blots.
  vec2 drift = vec2(4.0, 1.0) * uTime;
  float broad = noise((vAt - drift) / ${(PATTERN_M / GUST_CELLS).toFixed(1)}, ${GUST_CELLS});
  float fine = noise((vAt - drift * 0.7) / ${(PATTERN_M / GUST_CELLS / 2).toFixed(1)}, ${GUST_CELLS * 2});
  float gust = 0.8 + 0.4 * (0.65 * broad + 0.35 * fine);
  // The crests bent a few metres this way and that, as no real wave runs straight for a kilometre.
  vec2 at = vAt + (vec2(broad, fine) - 0.5) * 12.0;
  vec2 slope = vec2(0.0);
  float rough = ${(ROUGH + left).toFixed(5)};
  ${drawn.length ? `for (int i = 0; i < ${drawn.length}; i += 1) {
    vec2 k = WAVES[i].xy * (TAU / PATTERN);
    float wavenumber = length(k);
    float steep = WAVES[i].z;
    float seen = smoothstep(2.5, 7.0, TAU / wavenumber / footprint);
    // Deep water's waves: the longer, the faster.
    float phase = dot(k, at) - sqrt(9.81 * wavenumber) * uTime + WAVES[i].w;
    float here = 0.6 + 0.8 * ((i & 1) == 0 ? broad : fine);
    slope += steep * seen * here * cos(phase) * k / wavenumber;
    rough += 0.5 * steep * steep * (1.0 - seen * seen);
  }` : ""}
  rough *= gust;
  vec3 normal = normalize(vec3(-slope, 1.0));
  float facing = max(dot(normal, toEye), 0.0);
  float reflected = fresnel(facing);
  vec3 ray = reflect(-toEye, normal);

  // The sun's glitter: the share of the surface's facets that tilt to send it to the eye (Beckmann's).
  vec3 halfway = normalize(toEye + uSun);
  float c = max(dot(halfway, normal), 1e-3);
  float c2 = c * c;
  float facets = exp((c2 - 1.0) / (c2 * rough)) / (3.14159 * rough * c2 * c2);
  float glitter = 1.6 * facets * fresnel(dot(halfway, toEye)) / (4.0 * max(facing, 0.05)) * step(0.0, uSun.z);

  glitter *= uGlint;
  // Brought down smoothly from bright to white rather than cut off at it: cut, the heart of the glitter was one flat white blot, its waves gone.
  glitter = 2.0 * (1.0 - exp(-glitter / 2.0));
  float sun = ${shaded ? "sunThrough(vShadowAt)" : "1.0"};
  vec3 lit = uBody.rgb * mix(uShaded, uLit, sun) * uBody.a * (1.0 - reflected) + sky(ray) * reflected + uGlitter * glitter * sun;
  float alpha = uBody.a * (1.0 - reflected) + reflected;

  // The haze, as the map lays it on the ground under: the ground there is in it already, so this is too.
  float depth = uFog.y / (uFog.y - uFog.x) * (1.0 - uFog.x / max(vDistance, 1e-3));
  float haze = 0.0;
  if (depth > uFog.z) {
    haze = pow((depth - uFog.z) / (1.0 - uFog.z), 2.0) * uFogShare;
  }
  vec3 hazeColour = mix(uFogColour, uFogHorizon, smoothstep(0.0, 1.0, max((depth - uFog.w) / (1.0 - uFog.w), 0.0)));
  colour = vec4(lit * (1.0 - haze) + hazeColour * alpha * haze, alpha);
}`;
}

/** The colours of the flight's sky and haze, as the map has them, or as the flight sets them. */
interface Sky {
  zenith: [number, number, number];
  horizon: [number, number, number];
  fog: [number, number, number];
  groundBlend: number;
  horizonBlend: number;
}

/** "#rrggbb" to 0–1 channels; `otherwise` for anything else. */
function rgb(value: unknown, otherwise: [number, number, number]): [number, number, number] {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) return otherwise;
  const packed = parseInt(value.slice(1), 16);
  return [((packed >> 16) & 255) / 255, ((packed >> 8) & 255) / 255, (packed & 255) / 255];
}

function skyOf(gl: GlMap): Sky {
  const sky = gl.getSky() ?? {};
  const number = (value: unknown, otherwise: number) => (typeof value === "number" ? value : otherwise);
  return {
    zenith: rgb(sky["sky-color"], [0.12, 0.37, 0.72]),
    horizon: rgb(sky["horizon-color"], [0.84, 0.9, 0.96]),
    fog: rgb(sky["fog-color"], [0.8, 0.86, 0.92]),
    groundBlend: number(sky["fog-ground-blend"], 0.35),
    horizonBlend: number(sky["horizon-fog-blend"], 0.75),
  };
}

/**
 * The water's own colour, and how much of what is under it it hides seen
 * from straight above. Over the imagery nearly all: the imagery's lakes are
 * a patchwork, each tile's photo taken on another day by another country
 * or satellite, green in one square and black in the next, and seen through
 * the water the squares were what a lake looked like. A little of it still
 * shows, the shallows paler than the deep. Over the drawn map's flat water
 * a little, which is the depth the drawing does not have; over the dark map
 * its water is nearly black, and is left as it is.
 */
export interface WaterLook {
  satellite: boolean;
  dark: boolean;
}

function bodyOf(look: WaterLook): [number, number, number, number] {
  if (look.satellite) return [0.035, 0.08, 0.095, 0.85];
  return look.dark ? [0.02, 0.04, 0.06, 0.1] : [0.1, 0.17, 0.22, 0.14];
}

/** A piece's ground, as measured (`heightsOf`). */
type Measured = ReturnType<typeof heightsOf>;

/** One tile's water, on the GPU and as it was cut up. */
interface TileWater {
  id: OverscaledTileID;
  extent: number;
  pieces: Piece[];
  /** Where each piece's corners begin among the tile's. */
  starts: number[];
  /** Which of its pieces are of each lake (`Piece.lake`). */
  lakes: Map<string, number[]>;
  /** Each piece's heights as last measured, and its own one height where it is level. */
  measured: Measured[] | null;
  /** The ground it was measured on (`groundUnder`). */
  ground: GroundTile[];
  /** The ground it is to be measured on, and its pieces measured so far; null where what it has will do. */
  next: { ground: GroundTile[]; measured: Measured[] } | null;
  /** The zoom of the terrain it was measured on: the finer, the truer. */
  terrainZoom: number;
  /** The corners as uploaded: x, y, height. */
  corners: Float32Array;
  buffer: WebGLBuffer;
  indices: WebGLBuffer;
  vertexArray: WebGLVertexArrayObject;
  count: number;
  seen: number;
}

/** What a vector tile's feature index offers the water. */
interface FeatureSource {
  loadVTLayers(): Record<string, { length: number; extent: number; feature(index: number): WaterFeature } | undefined>;
}

/**
 * How much of the water's look a flight's sharpness (`setFlightQuality`)
 * leaves: how many of its waves are worked out, or none of it drawn at all.
 * A phone works out half of them from the start: the fine ones it drops are
 * mostly too fine for its pixels below a few hundred feet anyway.
 */
export function wavesFor(quality: number, handheld: boolean): number | null {
  if (quality < 0.2) return null;
  if (quality < 0.4) return 0;
  return handheld || quality < 0.7 ? WAVES.length / 2 : WAVES.length;
}

export interface WaterLayer extends CustomLayerInterface {
  setQuality(share: number): void;
}

export type CoverageIndex = NonNullable<ReturnType<NonNullable<GlMap["terrain"]>["getCoverageIndex"]>>;

/** The terrain tile the map draws the ground at a point from, Mercator's units: its key and where in it the point is. */
function drawnTile(index: CoverageIndex, wrap: number, x: number, y: number) {
  for (const z of index.zooms) {
    const scale = 2 ** z;
    const tileX = Math.floor(x * scale);
    const tileY = Math.floor(y * scale);
    const key = `${wrap}/${z}/${tileX}/${tileY}`;
    if (index.samplerPerTile.has(key)) return { z, sampler: index.samplerPerTile.get(key) ?? null, x: x * scale - tileX, y: y * scale - tileY };
  }
  return null;
}

/**
 * The ground's height at a point as the map draws it, metres as drawn, or
 * null where it draws none yet. Not the finest heights it holds there: far
 * off it draws the ground from coarser tiles of them, and water measured on
 * finer ones than were drawn lay under the ground drawn, a tile at a time.
 */
export function drawnGround(index: CoverageIndex, exaggeration: number, wrap: number, x: number, y: number): number | null {
  const found = drawnTile(index, wrap, x, y);
  if (!found?.sampler) return null;
  return meshHeight(found.sampler, found.x, found.y) * exaggeration;
}

const placeOf = ({ wrap, canonical: { z, x, y } }: OverscaledTileID): Place => ({ wrap, z, x, y });

function makeWaterLayer(look: WaterLook, quality: number): WaterLayer {
  let map: GlMap | null = null;
  let context: WebGL2RenderingContext | null = null;
  const programs = new Map<string, { program: WebGLProgram; at: Map<string, WebGLUniformLocation | null> }>();
  const tiles = new Map<string, TileWater>();
  let drawn: TileWater[] = [];
  /** What is to be cut; `spare`, not drawn itself, only to stand in for others. */
  let queue: Array<{ key: string; id: OverscaledTileID; source: FeatureSource; spare?: boolean }> = [];
  /** Water kept from before, drawn where a tile's own is not ready yet (`standIns`). */
  let standing: StandIn<TileWater>[] = [];
  /** The tiles the map draws, or will once they are in, without water of their own yet. */
  let awaited: Place[] = [];
  /** The tiles with a piece of each lake, and the level it is drawn at. */
  const lakes = new Map<string, { tiles: Set<TileWater>; level: number | null }>();
  /** The ground the map draws, and the map's own index of it that was made from: a new one is new ground. */
  let ground: { of: unknown; tiles: GroundTile[] } = { of: null, tiles: [] };
  let checkedAt = -Infinity;
  let checkedOn: unknown = null;
  let waves = wavesFor(quality, isHandheld());
  const body = bodyOf(look);
  const started = performance.now();

  function programFor(count: number, shaded: boolean, cut: boolean) {
    const gl = context!;
    const key = `${count}${shaded ? " shaded" : ""}${cut ? " cut" : ""}`;
    let found = programs.get(key);
    if (found) return found;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "water shader would not compile");
      return shader;
    };
    const program = gl.createProgram()!;
    const shaders = [compile(gl.VERTEX_SHADER, VERTEX), compile(gl.FRAGMENT_SHADER, fragment(count, shaded, cut))];
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.bindAttribLocation(program, 0, "aPosition");
    gl.linkProgram(program);
    for (const shader of shaders) gl.deleteShader(shader);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "water shader would not link");
    found = { program, at: new Map() };
    programs.set(key, found);
    return found;
  }

  function drop(tile: TileWater) {
    const gl = context;
    if (!gl) return;
    gl.deleteBuffer(tile.buffer);
    gl.deleteBuffer(tile.indices);
    gl.deleteVertexArray(tile.vertexArray);
    for (const name of tile.lakes.keys()) {
      const lake = lakes.get(name);
      lake?.tiles.delete(tile);
      if (!lake?.tiles.size) lakes.delete(name);
    }
  }

  /**
   * Which of the tiles the map draws the water is drawn from: those of the
   * basemap with data, and of a tile and its own finer ones (the map keeps a
   * coarser tile while the finer ones load) only the coarser. Drawn both, the
   * water there would be drawn twice over.
   */
  function scan(gl: GlMap, now: number) {
    const manager = gl.style?.tileManagers?.[BASEMAP_SOURCE];
    if (!manager) return;
    const found = new Map<string, { id: OverscaledTileID; source: FeatureSource }>();
    awaited = [];
    for (const key of manager.getIds()) {
      const tile = manager.getTileByID(key);
      if (!tile) continue;
      const source = tile.latestFeatureIndex as unknown as FeatureSource | null | undefined;
      if (!source) {
        awaited.push(placeOf(tile.tileID));
        continue;
      }
      const { z, x, y } = tile.tileID.canonical;
      const name = `${tile.tileID.wrap}/${z}/${x}/${y}`;
      if (!found.has(name)) found.set(name, { id: tile.tileID, source });
    }
    const covered = (id: OverscaledTileID) => {
      const { z, x, y } = id.canonical;
      for (let up = 1; up <= z; up += 1) {
        if (found.has(`${id.wrap}/${z - up}/${x >> up}/${y >> up}`)) return true;
      }
      return false;
    };
    const wanted = [...found].filter(([, { id }]) => !covered(id));
    queue = wanted.filter(([key]) => !tiles.has(key)).map(([key, { id, source }]) => ({ key, id, source }));
    // The coarse ones after those, held ready for ground the view has only just turned to (`standIns`).
    const far = gl.style?.tileManagers?.[FAR_WATER];
    for (const key of far?.getRenderableIds() ?? []) {
      const tile = far!.getTileByID(key);
      const source = tile?.latestFeatureIndex as unknown as FeatureSource | null | undefined;
      if (!tile || !source) continue;
      const { z, x, y } = tile.tileID.canonical;
      const name = `${tile.tileID.wrap}/${z}/${x}/${y}`;
      const had = tiles.get(name);
      if (had) had.seen = now;
      else if (!found.has(name)) queue.push({ key: name, id: tile.tileID, source, spare: true });
    }
    drawn = [];
    for (const [key] of wanted) {
      const tile = tiles.get(key);
      if (!tile) continue;
      tile.seen = now;
      drawn.push(tile);
    }
    for (const [key, tile] of tiles) {
      if (now - tile.seen > KEEP_MS) {
        drop(tile);
        tiles.delete(key);
      }
    }
  }

  /** What stands in, this frame, for the tiles whose own water is still to be cut or measured. */
  function stand(now: number) {
    const missing = [
      ...awaited,
      ...queue.filter(({ spare }) => !spare).map(({ id }) => placeOf(id)),
      ...drawn.filter((tile) => tile.pieces.length && !tile.measured).map(({ id }) => placeOf(id)),
    ];
    standing = [];
    if (!missing.length) return;
    // One with no water at all stands in as well: over land, there is none to draw.
    const kept = [...tiles.values()].filter((tile) => tile.measured || !tile.pieces.length).map((tile) => ({ ...placeOf(tile.id), tile }));
    standing = standIns(missing, kept).map(({ tile: { tile }, over }) => ({ tile, over }));
    // In use, so not to be let go of.
    for (const { tile } of standing) tile.seen = now;
  }

  /** Cut queued tiles' water into triangles, as long as the frame can spare. */
  function build(now: number) {
    const gl = context!;
    const until = performance.now() + BUILD_MS;
    while (queue.length && performance.now() < until) {
      const { key, id, source, spare } = queue.shift()!;
      const layer = source.loadVTLayers()[SOURCE_LAYER];
      const features: WaterFeature[] = [];
      for (let index = 0; layer && index < layer.length; index += 1) features.push(layer.feature(index));
      const extent = layer?.extent ?? 4096;
      const pieces = layer ? piecesOf(features, extent, WITH_SEA, SEAM) : [];
      const cornerCount = pieces.reduce((sum, piece) => sum + piece.points.length / 2, 0);
      const corners = new Float32Array(cornerCount * 3);
      const indices = new Uint32Array(pieces.reduce((sum, piece) => sum + piece.triangles.length, 0));
      const starts: number[] = [];
      const ofLake = new Map<string, number[]>();
      let corner = 0;
      let index = 0;
      for (const [at, piece] of pieces.entries()) {
        starts.push(corner);
        if (piece.lake !== null) ofLake.set(piece.lake, [...ofLake.get(piece.lake) ?? [], at]);
        for (const triangle of piece.triangles) indices[index++] = corner + triangle;
        for (let point = 0; point < piece.points.length; point += 2) {
          corners[corner * 3] = piece.points[point];
          corners[corner * 3 + 1] = piece.points[point + 1];
          corner += 1;
        }
      }
      const buffer = gl.createBuffer()!;
      const indexBuffer = gl.createBuffer()!;
      const vertexArray = gl.createVertexArray()!;
      gl.bindVertexArray(vertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      const tile: TileWater = {
        id, extent, pieces, starts, lakes: ofLake, measured: null, ground: [], next: null, terrainZoom: 0,
        corners, buffer, indices: indexBuffer, vertexArray, count: indices.length, seen: now,
      };
      tiles.set(key, tile);
      for (const name of ofLake.keys()) {
        const lake = lakes.get(name);
        if (lake) lake.tiles.add(tile);
        else lakes.set(name, { tiles: new Set([tile]), level: null });
      }
      if (!pieces.length) continue;
      tile.next = { ground: underTile(tile), measured: [] };
      if (!spare) drawn.push(tile);
    }
  }

  /** The terrain tiles the map draws now, each with what its heights are read from. */
  function groundNow(gl: GlMap): GroundTile[] {
    const terrain = gl.terrain;
    const index = terrain?.getCoverageIndex() ?? null;
    if (index === ground.of) return ground.tiles;
    const found: GroundTile[] = [];
    for (const tile of (index && terrain?.tileManager.getRenderableTiles()) || []) {
      if (!tile) continue;
      const { wrap, canonical: { z, x, y } } = tile.tileID;
      found.push({
        wrap, z, x, y,
        heights: terrain!.tileManager.getSourceTile(tile.tileID, true)?.dem ?? null,
        sampler: index!.samplerPerTile.get(`${wrap}/${z}/${x}/${y}`) ?? null,
      });
    }
    ground = { of: index, tiles: found };
    return found;
  }

  /** The ground under a tile's water now. */
  function underTile(tile: TileWater): GroundTile[] {
    const { wrap, canonical: { z, x, y } } = tile.id;
    return groundUnder(groundNow(map!), { wrap, z, x, y }, SEAM / tile.extent);
  }

  /**
   * Have the water measured again whose ground is drawn from other heights
   * than it was measured on. Water with no ground drawn under it is out of
   * view, and left as it is: it is often back with the same ground under it.
   */
  function check() {
    for (const tile of tiles.values()) {
      if (!tile.pieces.length) continue;
      const under = underTile(tile);
      if (tile.measured && (!under.length || sameGround(under, tile.ground))) tile.next = null;
      else if (!tile.next || !sameGround(under, tile.next.ground)) tile.next = { ground: under, measured: [] };
    }
  }

  /** Whether the relief under a tile is in, or there is none to wait for. */
  const hasRelief = (gl: GlMap, tile: TileWater) => !gl.terrain || Boolean(gl.terrain.tileManager.getSourceTile(tile.id, true)?.dem);

  /**
   * Measure the ground under one tile's water until `until`, as many of its
   * pieces as that allows and at least one; whether that was all of it. The
   * ground as the map draws it, which is not always the finest it has: far
   * off it draws it from coarser heights (see `drawnGround`). A tile with no
   * terrain loaded under it yet is left unmeasured, and undrawn: drawn at
   * sea level it would be under the ground.
   */
  function measure(gl: GlMap, tile: TileWater, next: NonNullable<TileWater["next"]>, until: number): boolean {
    const terrain = gl.terrain;
    const under = terrain?.tileManager.getSourceTile(tile.id, true);
    if (terrain && !under?.dem) {
      // Its relief is still to come: asked again as frames go by, on the ground there is by then. The map draws one when it is in.
      tile.next = { ground: underTile(tile), measured: [] };
      return false;
    }
    const { z, x, y } = tile.id.canonical;
    const span = 1 / 2 ** z;
    const originX = x * span;
    const originY = y * span;
    const unit = span / tile.extent;
    const top = tile.extent - 1;
    const height = (px: number, py: number) => {
      if (!terrain) return 0;
      const at = groundAt(next.ground, originX + px * unit, originY + py * unit);
      if (at !== null) return at * terrain.exaggeration;
      return terrain.getElevation(tile.id, Math.min(Math.max(px, 0), top), Math.min(Math.max(py, 0), top), tile.extent);
    };
    do {
      next.measured.push(heightsOf(tile.pieces[next.measured.length], height));
    } while (next.measured.length < tile.pieces.length && performance.now() < until);
    if (next.measured.length < tile.pieces.length) return false;
    tile.terrainZoom = groundTileAt(next.ground, originX + span / 2, originY + span / 2)?.z ?? under?.tileID.overscaledZ ?? 0;
    tile.measured = next.measured;
    tile.ground = next.ground;
    tile.next = null;
    return true;
  }

  /**
   * A lake's level from its pieces measured on the finest ground, and of
   * those the lowest. Coarse ground is the fine one averaged, a lake's own
   * with its shores, and a lake put at a height measured on it was tens of
   * metres over its own surface where the ground is drawn from finer
   * heights. Where the ground drawn is higher than that level, the water is
   * drawn at the ground (`surfaceHeights`).
   */
  function levelOf(name: string, among: Iterable<TileWater>): number | null {
    let zoom = -1;
    let lowest: number | null = null;
    for (const tile of among) {
      for (const at of (tile.measured && tile.lakes.get(name)) || []) {
        const level = tile.measured![at].level;
        if (level === null || tile.terrainZoom < zoom) continue;
        lowest = tile.terrainZoom > zoom || lowest === null ? level : Math.min(lowest, level);
        zoom = tile.terrainZoom;
      }
    }
    return lowest;
  }

  /** Put one piece of a measured tile at its height, a lake's at its lake's; whether that moved it by enough to see. */
  function place(tile: TileWater, at: number): boolean {
    const { heights, level } = tile.measured![at];
    const { lake } = tile.pieces[at];
    const whole = lake !== null && level !== null ? lakes.get(lake)?.level ?? undefined : undefined;
    let corner = tile.starts[at];
    let changed = false;
    for (const surface of surfaceHeights(heights, level, whole)) {
      const height = surface + LIFT_M;
      if (Math.abs(tile.corners[corner * 3 + 2] - height) > 0.25) changed = true;
      tile.corners[corner * 3 + 2] = height;
      corner += 1;
    }
    return changed;
  }

  /**
   * Measure what waits to be, as long as the frame can spare, and put its
   * surfaces at their heights (waterMesh.ts), the pieces of one lake in every
   * tile at one. Water in view only, and what is not drawn yet for want of
   * a height first. Whether any is still waiting.
   */
  function settle(gl: GlMap): boolean {
    const showing = new Set(drawn);
    // What is drawn first, then what is held to stand in; of each, what has no height at all yet before what has an old one.
    const rank = (tile: TileWater) => (showing.has(tile) ? 0 : 2) + (tile.measured ? 1 : 0);
    const waiting = [...tiles.values()].filter((tile) => tile.next && (showing.has(tile) || !tile.measured)).sort((a, b) => rank(a) - rank(b));
    if (!waiting.length) return false;
    const until = performance.now() + MEASURE_MS;
    const moved = new Set<TileWater>();
    for (const tile of waiting) {
      if (measure(gl, tile, tile.next!, until)) {
        for (const name of tile.lakes.keys()) {
          const lake = lakes.get(name)!;
          const level = levelOf(name, lake.tiles);
          if (level === lake.level) continue;
          lake.level = level;
          for (const other of lake.tiles) {
            if (other === tile || !other.measured) continue;
            for (const at of other.lakes.get(name)!) if (place(other, at)) moved.add(other);
          }
        }
        for (let at = 0; at < tile.pieces.length; at += 1) if (place(tile, at)) moved.add(tile);
      }
      if (performance.now() >= until) break;
    }
    const webgl = context!;
    for (const tile of moved) {
      webgl.bindBuffer(webgl.ARRAY_BUFFER, tile.buffer);
      webgl.bufferSubData(webgl.ARRAY_BUFFER, 0, tile.corners);
    }
    // Not for those still without their relief: that brings a frame of its own.
    return waiting.some((tile) => tile.next && (tile.next.measured.length || hasRelief(gl, tile)));
  }

  return {
    id: FLIGHT_WATER,
    type: "custom",
    renderingMode: "3d",

    setQuality(share) {
      waves = wavesFor(share, isHandheld());
    },

    onAdd(added: GlMap, gl: WebGL2RenderingContext) {
      map = added;
      context = gl;
    },

    onRemove(_removed: GlMap, gl: WebGL2RenderingContext) {
      for (const tile of tiles.values()) drop(tile);
      tiles.clear();
      lakes.clear();
      drawn = [];
      queue = [];
      for (const { program } of programs.values()) gl.deleteProgram(program);
      programs.clear();
      map = null;
      context = null;
    },

    render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
      if (!map || waves === null) return;
      const now = performance.now();
      // Every frame, and a couple of dozen tiles to look through: at four times a second, a tile the view came back to was without its water until the next look.
      scan(map, now);
      build(now);
      const coverage = map.terrain?.getCoverageIndex() ?? null;
      if (coverage !== checkedOn && now - checkedAt > CHECK_MS) {
        checkedOn = coverage;
        checkedAt = now;
        check();
      }
      // Tiles still to cut or to measure: another frame for them, whether or not the camera moves.
      if (settle(map) || queue.length) map.triggerRepaint();
      stand(now);
      if (!drawn.length && !standing.length) return;

      const main = options.defaultProjectionData.mainMatrix;
      const back = invert(main);
      if (!back) return;
      // The eye, in Mercator's units: east, south and up.
      const [eyeX, eyeY, eyeZ] = cameraOf(back);
      // The ripples are laid out in metres at a latitude near the eye's, the
      // same for every tile, so that they meet at the seams. To the nearest
      // five degrees: the pattern jumps when that changes, once in a long
      // flight north or south, where with the eye's own it would crawl.
      const eyeLat = Math.atan(Math.sinh(Math.PI * (1 - 2 * eyeY))) * 180 / Math.PI;
      const metre = 1 / (EARTH_M * Math.cos((Math.round(eyeLat / 5) * 5 * Math.PI) / 180));
      const sky = skyOf(map);
      // The haze's near end as the flight works it out for its ground (flightFog, from the eye's height), and its far one.
      const transform = map._camera.transform;
      const near = fogNear(transform.getCameraAltitude() * transform.pixelsPerMeter, transform.pitch, transform.nearZ, options.farZ);
      const fogShare = transform.pitch < 60 ? 0 : transform.pitch < 70 ? (transform.pitch - 60) / 10 : 1;
      const { toward: [east, north, up], glitter, glint, ground: { lit, shaded: inShade }, litGround } = flightLight.now;
      const sunLength = Math.hypot(east, north, up);

      const shaded = litGround && shadowsIn(gl);
      const { program, at } = programFor(waves, shaded, standing.length > 0);
      const uniform = (name: string) => {
        if (!at.has(name)) at.set(name, gl.getUniformLocation(program, name));
        return at.get(name) ?? null;
      };
      gl.useProgram(program);
      gl.uniform3f(uniform("uSun"), east / sunLength, north / sunLength, up / sunLength);
      gl.uniform3f(uniform("uGlitter"), ...glitter);
      gl.uniform1f(uniform("uGlint"), glint);
      // Over a ground left as it is, for the radar's colours on it, its own colour is left too.
      const [red, green, blue] = litGround ? lit : [1, 1, 1];
      gl.uniform3f(uniform("uLit"), red, green, blue);
      gl.uniform3f(uniform("uShaded"), ...inShade);
      if (shaded) {
        bindShadows(gl, uniform, SHADOW_UNIT, [eyeX, eyeY]);
        gl.uniform2f(uniform("uShadowLift"), ...shadowFoot([east, north, up], eyeY));
      }
      gl.uniform3f(uniform("uZenith"), ...sky.zenith);
      gl.uniform3f(uniform("uHorizon"), ...sky.horizon);
      gl.uniform3f(uniform("uFogColour"), ...sky.fog);
      gl.uniform3f(uniform("uFogHorizon"), ...sky.horizon);
      gl.uniform4f(uniform("uFog"), near, options.farZ, sky.groundBlend, sky.horizonBlend);
      gl.uniform1f(uniform("uFogShare"), fogShare);
      gl.uniform4f(uniform("uBody"), ...body);
      gl.uniform1f(uniform("uTime"), ((now - started) / 1000) % 3600);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      // Tested, not written: what is drawn after it over the ground (the storms' rain) meets the ground's depth there, which is the water's.
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      // Each pixel drawn once, however many tiles or shapes cover it: where
      // two tiles reach into each other at a seam (`SEAM`), or two of the
      // tiles' shapes lie over each other, the water would otherwise be drawn
      // twice there, twice as bright. On a stencil of its own, cleared before
      // and after, and the map told so, which keeps its own in the stencil
      // between layers.
      gl.disable(gl.SCISSOR_TEST);
      gl.stencilMask(0xff);
      gl.clearStencil(0);
      gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(gl.EQUAL, 0, 0xff);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);

      const wrapped = (value: number) => ((value % PATTERN_M) + PATTERN_M) % PATTERN_M;
      // Each tile's own first, and what stands in for one that has none over that one's ground only: its shores are coarser than its neighbours' own.
      for (const { tile, over } of [...drawn.map((own) => ({ tile: own, over: null })), ...standing]) {
        if (!tile.measured || !tile.count) continue;
        const { z, x, y } = tile.id.canonical;
        const span = 1 / 2 ** z;
        const originX = tile.id.wrap + x * span;
        const originY = y * span;
        const unit = span / tile.extent;
        // Its own metres up, at its own latitude.
        const tileLat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (originY + span / 2)))) * 180 / Math.PI;
        const upward = 1 / (EARTH_M * Math.cos((tileLat * Math.PI) / 180));
        const matrix = multiply(main, [unit, 0, 0, 0, 0, unit, 0, 0, 0, 0, upward, 0, originX, originY, 0, 1]);
        gl.uniformMatrix4fv(uniform("uMatrix"), false, new Float32Array(matrix));
        gl.uniform3f(uniform("uShadowTile"), originX - eyeX, originY - eyeY, unit);
        gl.uniform1f(uniform("uUnit"), unit / metre);
        gl.uniform2f(uniform("uPhase"), wrapped(originX / metre), wrapped(-originY / metre));
        gl.uniform3f(uniform("uEye"), (eyeX - originX) / metre, -(eyeY - originY) / metre, eyeZ / upward);
        gl.uniform3f(uniform("uEyeTile"), (eyeX - originX) / unit, (eyeY - originY) / unit, eyeZ / upward);
        if (standing.length) {
          const scale = over ? 2 ** (z - over.z) * tile.extent : 0;
          const [west, north] = over ? [over.x * scale - x * tile.extent, over.y * scale - y * tile.extent] : [-1e6, -1e6];
          gl.uniform4f(uniform("uOnly"), west, north, over ? west + scale : 1e6, over ? north + scale : 1e6);
        }
        gl.bindVertexArray(tile.vertexArray);
        gl.drawElements(gl.TRIANGLES, tile.count, gl.UNSIGNED_INT, 0);
      }
      gl.bindVertexArray(null);
      if (shaded) {
        gl.activeTexture(gl.TEXTURE0 + SHADOW_UNIT);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.disable(gl.STENCIL_TEST);
      gl.depthMask(true);
      map.painter.currentStencilSource = undefined as unknown as string;
      map.painter.nextStencilID = 1;
    },
  };
}

/**
 * Lay the water on, or take it off. Called again after every new style:
 * a custom layer survives a style the map could diff against the old one,
 * and adding it a second time would fail, so what is there goes first.
 *
 * Over the ground and everything draped on it, the imagery among them;
 * under the storms and the names (see `drapeAnchor`: it goes in just under
 * the first layer that stands up).
 */
function add(gl: GlMap, look: WaterLook, quality: number): void {
  remove(gl);
  if (!gl.getSource(BASEMAP_SOURCE)) return;
  gl.addLayer(makeWaterLayer(look, quality), drapeAnchor(gl.getStyle().layers));
}

function remove(gl: GlMap): void {
  if (gl.getLayer(FLIGHT_WATER)) gl.removeLayer(FLIGHT_WATER);
}

/** The flight's sharpness changed (`setFlightQuality`): as many waves as it leaves room for. */
function quality(gl: GlMap, share: number): void {
  const layer = gl.getLayer(FLIGHT_WATER) as unknown as { implementation?: WaterLayer } | undefined;
  layer?.implementation?.setQuality(share);
}

/** Handed to the 3D map with the rest of the flight's code (support.ts). */
export const water = { add, remove, quality };
