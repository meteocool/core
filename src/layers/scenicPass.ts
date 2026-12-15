/**
 * What a scenic sky draws besides its clouds' shape (cellVolumeLayer's
 * `ScenicPass`): its sun, the smaller picture its clouds are drawn in
 * before they are laid over the map, the core of a storm seen through,
 * over its cloud, and the satellite's cloud deck under them all.
 *
 * Studio's flight has such a sky and brings this with it: the storm layer
 * is the map's, loaded by everyone who opens it, and none of this is.
 */
import type { Cutaway } from "../lib/cellCutaway";
import { DECK_BASE_GLSL, DECK_CEILING_M, DECK_DEPTHS, type CloudDeck } from "../lib/cloudDeck";
import { drawnPart, echoPart, holdsAny, overlap, type BoxPart } from "../lib/volumeBox";
import type { Map as GlMap } from "maplibre-gl";
import { apply, compile, depthRangeSet, invert, multiply, screenRect, type Mat4, type ScenicPass } from "./cellVolumeLayer";
import { VERTICAL_SCALE } from "./terrain";

/*
 * The sun: a disc and its glare, in the open sky only.
 *
 * Drawn at the far end of the depth range, so the ground hides it, and
 * before the clouds, so they do. Where it is in the picture comes from the
 * four rays through the picture's corners, worked out outside the shader:
 * on the map a ray's two ends differ by a few millionths, which a shader's
 * floats lose.
 */
const SUN_VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vAt = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 1.0, 1.0);
}`;

const SUN_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform vec3 uRay[4];   // bottom left, bottom right, top left, top right
uniform vec3 uSun;
out vec4 colour;
void main() {
  vec3 ray = normalize(mix(mix(uRay[0], uRay[1], vAt.x), mix(uRay[2], uRay[3], vAt.x), vAt.y));
  float towards = max(dot(ray, uSun), 0.0);
  float disc = smoothstep(0.99972, 0.99988, towards);
  // Its glare: tight round the disc, and a wide faint one that whitens that quarter of the sky.
  float glare = 0.5 * pow(towards, 700.0) + 0.17 * pow(towards, 70.0) + 0.06 * pow(towards, 9.0);
  colour = vec4(vec3(1.0, 0.96, 0.88) * (disc * 1.3 + glare), 0.0);
}`;

/*
 * A picture drawn somewhere else, laid over this one: the clouds, which are
 * drawn smaller and stretched.
 *
 * Smoothed as it is stretched, by its edges: each point is the average of
 * the picture's points round it, each weighed by how like the middle one it
 * is. The steps a cloud is marched in leave a fine weave in it, a few
 * hundredths either way, which this averages out; the edge of a cloud
 * against the sky, or of a core against its cloud, differs by far more, and
 * is left as sharp as it was drawn.
 */
const LAY_VERTEX = `#version 300 es
out vec2 vAt;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vAt = corner;
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const LAY_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uPicture;
out vec4 colour;
// How unlike the middle a neighbour may be and still count: the weave's few hundredths, not an edge's tenths.
const float LIKE = 32.0;
void main() {
  vec2 texel = 1.0 / vec2(textureSize(uPicture, 0));
  vec4 middle = texture(uPicture, vAt);
  vec4 sum = middle;
  float weight = 1.0;
  for (int y = -1; y <= 1; y += 1) {
    for (int x = -1; x <= 1; x += 1) {
      if (x == 0 && y == 0) continue;
      vec4 near = texture(uPicture, vAt + vec2(x, y) * texel);
      vec4 apart = near - middle;
      // The corners count for less than the sides: a round blur, not a square one.
      float w = exp(-dot(apart, apart) * LIKE) * (x == 0 || y == 0 ? 1.0 : 0.6);
      sum += near * w;
      weight += w;
    }
  }
  colour = sum / weight;
}`;

/*
 * A storm seen through: its core, over the picture of its cloud.
 *
 * The white cloud is opaque a few hundred metres in, so nothing drawn as
 * part of it shows from inside it. This is drawn after it instead, over the
 * picture the clouds are in, and by the echo alone: each ray goes through
 * the whole of the box, and what it finds of the core is laid over whatever
 * cloud the picture has there. The cloud stays as it was all round it.
 *
 * In the colour of the strongest echo the ray meets, which is how the radar
 * beneath is read: a pixel in the palette's red has that much somewhere
 * along it, with nothing weaker in front to tint it another colour. How
 * solid it is drawn is how much core the ray goes through, so the core is
 * soft where it is thin, at its edge, and the cloud's own shading shows
 * through it there.
 *
 * What it costs: one lookup a step, where the cloud spends a dozen on its
 * shape and its light, and only through the part of the box that holds
 * echo that strong (`coreBox`), which of a storm's tile is a small part.
 * In a picture as small as the clouds' own, whatever the map's pixels are.
 */
/**
 * How a core is drawn. `from` is the most its floor is ever put at, in dBZ:
 * echo that strong is core in any storm, however much stronger the storm's
 * own is. It comes in over `band` dBZ from its floor, a kilometre of it
 * `perKm` solid. What it hides of the cloud it is in goes by the strongest
 * echo on the ray, from `least` at the floor to `most` at `full` dBZ over
 * it: the weak part round a core is a tint on the cloud, which still shows
 * its light and shade through it, and the core itself is nearly solid.
 * Never quite: that is what keeps it inside the cloud and not on it.
 */
const CORE = { from: 40, band: 6, full: 14, perKm: "0.7", least: "0.25", most: "0.94" } as const;

const CORE_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vAt;
uniform sampler3D uVolume;
uniform sampler2D uRamp;
uniform mat4 uInverse;
uniform mat4 uForward;
uniform vec2 uViewport;
uniform vec3 uExtentKm;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform float uDbzFloor;
uniform float uDbzScale;
uniform float uSteps;
uniform float uLow;
uniform float uWeight;
uniform vec2 uDepthRange;
uniform vec2 uAt;
uniform float uReach;
out vec4 colour;

vec3 unproject(vec2 ndc, float z) {
  vec4 p = uInverse * vec4(ndc, z, 1.0);
  return p.xyz / p.w;
}

void main() {
  vec2 ndc = (gl_FragCoord.xy / uViewport) * 2.0 - 1.0;
  vec3 origin = unproject(ndc, -1.0);
  vec3 direction = normalize(unproject(ndc, 1.0) - origin);
  vec3 a = (uBoxMin - origin) / direction;
  vec3 b = (uBoxMax - origin) / direction;
  vec3 low = min(a, b), high = max(a, b);
  float near = max(max(max(low.x, low.y), low.z), 0.0);
  float far = min(min(high.x, high.y), high.z);
  if (far <= near) discard;

  float count = clamp(ceil((far - near) * uSteps), 4.0, uSteps);
  float dt = (far - near) / count;
  float stepKm = dt * length(direction * uExtentKm);
  float strongest = -100.0;
  // The samples either side of the strongest: it lies between them, a little higher than any of the three.
  float before = -100.0;
  float after = -100.0;
  float last = -100.0;
  bool rising = false;
  float through = 0.0;
  float first = -1.0;
  for (float i = 0.0; i < uSteps; i += 1.0) {
    if (i >= count) break;
    // Every ray's samples at the same places along it: stepped at random
    // as the cloud's are, the strongest one found differs from each pixel to
    // the next, and where the palette changes colour that is grain.
    float t = near + dt * (i + 0.5);
    vec3 p = origin + direction * t;
    vec2 raw = texture(uVolume, p).rg;
    float dbz = raw.r * 255.0 / uDbzScale + uDbzFloor;
    float was = last;
    last = dbz;
    if (rising) after = dbz;
    rising = false;
    float core = smoothstep(uLow, uLow + ${CORE.band}.0, dbz) * raw.g;
    if (core <= 0.0) continue;
    // The storm looked into and what stands round it, thinning away with distance: there is no edge to it.
    core *= 1.0 - smoothstep(0.6 * uReach, uReach, length((p.xy - uAt) * uExtentKm.xy));
    if (core <= 0.0) continue;
    if (first < 0.0) first = t;
    if (dbz > strongest) {
      strongest = dbz;
      before = was;
      after = was;
      rising = true;
    }
    through += core * stepKm;
  }
  if (first < 0.0) discard;
  // The top of the curve through the three, where they are one: or a core
  // narrower than a step is as strong as wherever the steps happen to fall,
  // and its outline is a comb.
  float bend = before - 2.0 * strongest + after;
  if (before > -50.0 && bend < -1e-3) strongest += (before - after) * (before - after) / (-8.0 * bend);
  // The ground hides it, as it does the cloud it is in.
  vec4 clip = uForward * vec4(origin + direction * first, 1.0);
  gl_FragDepth = mix(uDepthRange.x, uDepthRange.y, clamp(0.5 + 0.5 * clip.z / clip.w, 0.0, 1.0));
  float strength = smoothstep(uLow, uLow + ${CORE.full}.0, strongest);
  float alpha = (1.0 - exp(-through * uWeight * ${CORE.perKm})) * mix(${CORE.least}, ${CORE.most}, strength);
  vec3 paint = texture(uRamp, vec2(clamp((strongest + 32.0) / 96.0, 0.0, 1.0), 0.5)).rgb;
  colour = vec4(paint * alpha, alpha);
}`;

/** Where the sun of the white cloud stands (the cloud shader's `SUN`), and of the glitter on the flight's water: east, north and up. */
export const SUN_DIRECTION: [number, number, number] = [-0.8, -0.25, 0.55];

/*
 * The satellite's cloud deck (lib/cloudDeck.ts): an opaque white slab over
 * every place it measured a cloud top, from the base made up for it to that
 * top, rounded at its edges; where the top is high, a streaked veil of
 * cirrus the sky shows through.
 *
 * Drawn first, into whatever the clouds are drawn into, and the radar's
 * clouds over it: where the radar has echo its cloud is drawn as it always
 * was. Neither writes depth, so from above the deck a shower under it still
 * shows through.
 *
 * One pass over the whole picture. Each ray is stepped through the box the
 * deck is in, finely near the eye and coarsely further on. Near, it stops
 * at the first step whose heights overlap a solid slab: a thin sheet seen
 * steeply is crossed within one step, and is found all the same. The base
 * is worked out from the top (`deckBase`), as the flight's own clouds' is
 * from the stations, and base and top close in towards a slab's edge
 * (`slabSpan`). Far off, where a pixel spans many texels, the deck is cloud
 * the ray goes through rather than a slab it stops at, looked up over all
 * the texels a step goes over (the deck's mipmaps). All of it fades into
 * the flight's haze with distance.
 *
 * Cirrus near is not stepped to: stepped, its veil was cut into bands and
 * blocks by where the steps fell, which a solid white slab hides and a
 * veil does not. It is a sheet in the middle of where the veil would be,
 * where each ray meets it worked out (`sheet`), laid in front of or behind
 * the solid deck by which is nearer. Far off it is cloud gone through, as
 * the solid deck is.
 *
 * The box is the block of tiles the deck covers, from the sea up, in the
 * map's Mercator units. A Mercator unit upwards is more metres the nearer
 * the equator, which over a block a thousand kilometres from north to
 * south differs by a fifth: each step's height is worked out at its own
 * latitude.
 */
/**
 * How the deck is drawn: steps along a ray at most; how bright its top (by
 * how it faces the sun) and its underside are; how bright cirrus is, from
 * over it or under it alike, and how smooth its sheet; how thick cloud is
 * far off; and the haze what is far off fades into.
 */
const DECK = {
  steps: 24, top: "0.8", sunlit: "0.36", under: "0.74", veil: "0.97",
  // How far down the deck's mipmaps the cirrus sheet's height is looked up: over 8 by 8 texels.
  sheetLod: 3,
  // How many metres through it, far off, cloud hides about two thirds of what is behind it; over how many its top and base fade.
  thickM: 3000, softM: 150,
  // The flight's sky at its horizon (Cells3DCapability's FLIGHT_SKY), how far off two thirds of the way into it, and at the most.
  haze: "0.843, 0.902, 0.957", hazeM: 70000, hazeMost: "0.92",
} as const;

/**
 * Cirrus's streaks, as how much of `CIRRUS_OPACITY` a place of it has, about
 * 0.2 to 1.8 and 1 on the whole: long fibres tens of kilometres along and a
 * few across, all one way, as high wind draws them out, with finer ones in
 * them. From where on the deck it is, in metres, and how many metres of it
 * a pixel spans.
 */
const FIBRES_GLSL = `
float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fibres(vec2 metres, float footprint) {
  // Along, west-south-west to east-north-east, and across.
  vec2 p = mat2(0.94, 0.34, -0.34, 0.94) * metres;
  // Each set of fibres fades to its mean where a pixel spans more than it is across, far off, or it would sparkle.
  float coarse = mix(0.5, noise(p / vec2(30000.0, 4000.0)), 1.0 - smoothstep(1500.0, 6000.0, footprint));
  float fine = mix(0.5, noise(p / vec2(9000.0, 1200.0) + 17.0), 1.0 - smoothstep(400.0, 1600.0, footprint));
  return mix(0.2, 1.8, smoothstep(0.2, 0.8, 0.65 * coarse + 0.35 * fine));
}`;

/** MapLibre's Earth, round which a Mercator unit is so many metres. */
const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6371008.8;

const DECK_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uDeck;
uniform mat4 uInverse;
uniform mat4 uForward;
uniform vec2 uViewport;
uniform vec2 uDepthRange;
// The block's north edge and how far it reaches south, in Mercator; and its highest top, in its box.
uniform vec3 uBlock;
// Metres up the box's height is at the north edge, over that latitude's cosine.
uniform float uCeiling;
uniform float uStation;
uniform float uSteps;
uniform float uTexelM;
uniform vec3 uSun;
// The deck's usual cirrus height, metres above the sea: the sheet's where no top says otherwise; 0 with no cirrus.
uniform float uCirrus;
out vec4 colour;
${DECK_BASE_GLSL}
${FIBRES_GLSL}

vec3 unproject(vec2 ndc, float z) {
  vec4 p = uInverse * vec4(ndc, z, 1.0);
  return p.xyz / p.w;
}

// How many metres a box unit upwards is at a point of it: its latitude's cosine is one over the cosh of its Mercator y.
float upward(vec3 p) {
  return uCeiling / cosh(3.14159265 * (1.0 - 2.0 * (uBlock.x + p.y * uBlock.y)));
}

// How high a point of the box is, metres above the sea.
float metres(vec3 p) {
  return p.z * upward(p);
}

// A way through the box at a point of it, in metres: across, and up.
vec3 inMetres(vec3 way, vec3 at) {
  return vec3(way.xy * vec2(textureSize(uDeck, 0)) * uTexelM, way.z * upward(at));
}

/*
 * How far above the cirrus sheet a point of the box is, metres. The sheet
 * is the middle of the veil under each high top, half its depth down, and
 * at the deck's usual cirrus height (uCirrus) where there is none; from the
 * tops and the coverage averaged over a few texels (the deck's mipmaps), so
 * it is one gently rolling surface over the whole block. From the texels
 * alone, a top kilometres from the next, seen edgewise from under it far
 * off, was a step, and the veil's far edge a staircase.
 */
float aboveSheet(vec3 p) {
  vec2 cell = textureLod(uDeck, p.xy, ${DECK.sheetLod}.0).rg;
  return metres(p) - mix(uCirrus, deckTop(cell) - ${(DECK_DEPTHS[DECK_DEPTHS.length - 1].depthM / 2).toFixed(1)}, cell.g);
}

/*
 * Where a ray first meets the cirrus sheet, as how far along it, or -1 for
 * nowhere in the box. Stepped as the deck is, to where the ray goes from
 * one side of the sheet to the other, and halved down to the crossing from
 * there: being smooth, the sheet is crossed smoothly from one pixel to the
 * next, which a crossing looked for by guessing a height and correcting it
 * was not, edgewise far off.
 */
float sheet(vec3 origin, vec3 ray, float near, float far) {
  if (uCirrus <= 0.0) return -1.0;
  float was = near;
  float side = aboveSheet(origin + ray * near);
  for (float i = 1.0; i <= ${DECK.steps}.0; i += 1.0) {
    if (i > uSteps) break;
    float share = i / uSteps;
    float t = near + (far - near) * share * share;
    float now = aboveSheet(origin + ray * t);
    if ((side > 0.0) != (now > 0.0)) {
      float low = was, high = t;
      for (int k = 0; k < 8; k += 1) {
        float middle = 0.5 * (low + high);
        if ((aboveSheet(origin + ray * middle) > 0.0) == (side > 0.0)) low = middle;
        else high = middle;
      }
      return 0.5 * (low + high);
    }
    was = t;
    side = now;
  }
  return -1.0;
}

/*
 * The deck's picture at a place (uv), looked up as far down its mipmaps as
 * lod; near, where that is its own texels, smoothed as a cubic B-spline
 * over the four by four of them round the place, from four bilinear
 * lookups. A cloud's edge, where its cover is halfway, then curves as a
 * cloud's does: smoothed bilinearly alone, from texels kilometres across,
 * it ran in steps a texel long, seen from close under it.
 */
vec2 deckAt(vec2 uv, float lod) {
  vec2 coarse = textureLod(uDeck, uv, lod).rg;
  if (lod >= 1.5) return coarse;
  vec2 size = vec2(textureSize(uDeck, 0));
  vec2 at = uv * size - 0.5;
  vec2 i = floor(at), f = at - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 p0 = (i - 0.5 + w1 / g0) / size, p1 = (i + 1.5 + w3 / g1) / size;
  vec2 smoothed = g0.y * (g0.x * textureLod(uDeck, p0, 0.0).rg + g1.x * textureLod(uDeck, vec2(p1.x, p0.y), 0.0).rg)
    + g1.y * (g0.x * textureLod(uDeck, vec2(p0.x, p1.y), 0.0).rg + g1.x * textureLod(uDeck, p1, 0.0).rg);
  return mix(smoothed, coarse, smoothstep(0.5, 1.5, lod));
}

/*
 * How high the solid deck's slab reaches at a place, its base and its top,
 * from the deck's picture there (cell) looked up at lod: from base to top
 * where it is all cloud, and closing in to halfway between them towards
 * its edge, where the cover is halfway, rounded as a cloud's edge is. With
 * straight sides, a slab seen level with it from the side was a box. Far
 * off, where the cover is a share of many texels, it closes in only where
 * that share is small.
 */
vec2 slabSpan(vec2 cell, float lod) {
  float top = deckTop(cell);
  float base = deckBase(top, uStation);
  float edge = mix(0.5, 0.0, clamp(lod / 3.0, 0.0, 1.0));
  float reach = 0.5 * (top - base) * sqrt(smoothstep(edge, edge + 0.4, cell.g));
  return vec2(0.5 * (base + top) - reach, 0.5 * (base + top) + reach);
}

// Whether a point of the box is in the solid deck's slab, the deck looked up as far down its mipmaps as lod.
bool inSlab(vec3 p, float lod) {
  vec2 cell = deckAt(p.xy, lod);
  vec2 span = slabSpan(cell, lod);
  float up = metres(p);
  return cell.g > 0.5 && cirrusShare(deckTop(cell)) < 0.6 && up >= span.x && up <= span.y;
}

/*
 * Where in a step the ray first goes into the slab, as how far along it, or
 * -1 where none of the points looked at is in it (a sheet thinner than they
 * are apart): looked at evenly through the step, and halved down to the
 * edge from the first one in.
 */
float enterSlab(vec3 origin, vec3 ray, float from, float to, float lod) {
  float outside = from;
  for (float k = 1.0; k <= 8.0; k += 1.0) {
    float t = mix(from, to, k / 8.0);
    if (inSlab(origin + ray * t, lod)) {
      float low = outside, high = t;
      for (int j = 0; j < 6; j += 1) {
        float middle = 0.5 * (low + high);
        if (inSlab(origin + ray * middle, lod)) high = middle;
        else low = middle;
      }
      return high;
    }
    outside = t;
  }
  return -1.0;
}

/*
 * What is far off is seen through the air between, and fades into the haze
 * of the flight's sky at its horizon, as the ground does into its fog.
 * Unfaded, the underside of a deck on the horizon was a band of flat grey
 * against a pale sky.
 */
vec3 hazed(float shade, float far) {
  return mix(vec3(shade), vec3(${DECK.haze}), min(1.0 - exp(-far / ${DECK.hazeM}.0), ${DECK.hazeMost}));
}

// Laid behind what the ray has gathered so far, front to back, seen from far metres off; the first thing it meets is where its depth is.
void lay(inout vec3 paint, inout float alpha, float opacity, float shade, vec3 hit, float far) {
  if (opacity <= 0.0) return;
  if (alpha == 0.0) {
    // The ground hides it, as it does the clouds.
    vec4 clip = uForward * vec4(hit, 1.0);
    gl_FragDepth = mix(uDepthRange.x, uDepthRange.y, clamp(0.5 + 0.5 * clip.z / clip.w, 0.0, 1.0));
  }
  paint += (1.0 - alpha) * opacity * hazed(shade, far);
  alpha += (1.0 - alpha) * opacity;
}

void main() {
  vec2 ndc = (gl_FragCoord.xy / uViewport) * 2.0 - 1.0;
  vec3 origin = unproject(ndc, -1.0);
  vec3 ray = unproject(ndc, 1.0) - origin;
  vec3 a = -origin / ray;
  vec3 b = (vec3(1.0, 1.0, uBlock.z) - origin) / ray;
  vec3 low = min(a, b), high = max(a, b);
  float near = max(max(max(low.x, low.y), low.z), 0.0);
  float far = min(min(min(high.x, high.y), high.z), 1.0);
  if (far <= near) discard;
  // How far apart the rays of two pixels are, radians, near enough.
  vec2 nextRow = ndc + vec2(0.0, 2.0 / uViewport.y);
  vec3 besideRay = unproject(nextRow, 1.0) - unproject(nextRow, -1.0);
  float pixel = length(normalize(inMetres(besideRay, origin)) - normalize(inMetres(ray, origin)));

  /* The cirrus sheet first: where the ray meets it, worked out and not
     stepped to, so its edges and streaks are as smooth as the tops it is
     made from and do not band where the steps fall. */
  float veilAt = sheet(origin, ray, near, far);
  float veilOpacity = 0.0;
  float veilFar = 0.0;
  if (veilAt > 0.0) {
    vec3 hit = origin + ray * veilAt;
    vec3 metresAlong = inMetres(ray, hit);
    float upright = abs(metresAlong.z) / length(metresAlong);
    veilFar = veilAt * length(metresAlong);
    /* How many metres of the sheet a pixel spans, longer the more edgewise
       it is seen; worked out, not taken from how the sheet's place changes
       from one pixel to the next, which jumps where the sheet is grazed and
       made blocks of four pixels along its far edge. */
    float footprint = veilFar * pixel / max(upright, 0.02);
    // The top and whether there is cloud, over as many texels as the pixel spans: far off, one texel a pixel picks would sparkle.
    vec2 cell = textureLod(uDeck, hit.xy, log2(max(footprint / uTexelM, 1.0))).rg;
    float top = deckTop(cell), covered = cell.g;
    // How much is cloud there, the coverage smoothed between texels, and streaked.
    float thin = CIRRUS_OPACITY * fibres(hit.xy * vec2(textureSize(uDeck, 0)) * uTexelM, footprint);
    float amount = cirrusShare(top) * smoothstep(0.05, 0.95, covered) * min(thin, 0.9);
    // Seen edgewise, far off, the ray goes through more of it: a thin veil overhead, nearly white at the horizon.
    veilOpacity = 1.0 - pow(1.0 - amount, clamp(1.0 / max(upright, 1e-3), 1.0, 5.0));
    // Far off it is cloud the ray goes through, as the solid deck is (in the march below), and not a sheet.
    veilOpacity *= 1.0 - smoothstep(1.0, 3.0, log2(max(footprint / uTexelM, 1.0)));
  }

  float was = near;
  vec3 from = origin + ray * near;
  float fromM = metres(from);
  // What the ray has gathered, front to back, premultiplied.
  vec3 paint = vec3(0.0);
  float alpha = 0.0;
  bool veilLaid = veilOpacity <= 0.001;
  bool inside = false;
  // The deck far off, as its tops are lit on the whole from over it, and as its underside from under it.
  float distantShade = ray.z < 0.0 ? min(${DECK.top} + ${DECK.sunlit} * max(uSun.z, 0.0), 1.0) : ${DECK.under};
  for (float i = 1.0; i <= ${DECK.steps}.0; i += 1.0) {
    if (i > uSteps) break;
    float share = i / uSteps;
    float t = near + (far - near) * share * share;
    vec3 to = origin + ray * t;
    float toM = metres(to);
    vec3 middle = 0.5 * (from + to);
    vec3 alongM = inMetres(ray, middle);
    float perT = length(alongM);
    float away = 0.5 * (was + t) * perT;
    /* How many metres of the deck the step goes over, and one pixel spans
       of a level deck there, longer the more edgewise it is seen. The step
       is looked up over all it goes over, so no cloud between where the
       steps fall is missed; where the ray goes in, over what a pixel spans.
       Far off and edgewise, a row of pixels meets the deck kilometres
       beyond the last, and looked up a texel a row the deck was striped
       across by which texel each row landed on. */
    float stepAcross = (t - was) * length(alongM.xy);
    float spans = away * pixel / max(abs(alongM.z) / perT, 0.02);
    float lodStep = log2(max(max(stepAcross, spans) / uTexelM, 1.0));
    float lodHit = log2(max(max(stepAcross / 8.0, spans) / uTexelM, 1.0));
    vec2 cell = deckAt(middle.xy, lodStep);
    float top = deckTop(cell);
    // How high the slab reaches here, from its base to its roof.
    vec2 span = slabSpan(cell, lodStep);
    float base = span.x, roof = span.y;
    /* Solid up to halfway into cirrus, and not at all past it, which the
       sheet draws: a slab seen through is cut into bands by where the steps
       fall, which one seen as solid white hides. Between, a narrow fade. */
    float solid = 1.0 - smoothstep(0.4, 0.6, cirrusShare(top));
    bool overlaps = cell.g > 0.01 && solid > 0.02 && max(fromM, toM) >= base && min(fromM, toM) <= roof;
    // Within a few hundred metres of it, for the cloud far off, which thins out over them.
    bool nearby = cell.g > 0.01 && solid > 0.02 && max(fromM, toM) >= base - ${DECK.softM}.0 && min(fromM, toM) <= roof + ${DECK.softM}.0;
    /* Far off, where a pixel spans texels, the deck is not a surface the
       ray stops at but cloud it goes through: as much as the step goes
       through between the slabs' base and top, as cloudy as what it goes
       over is on the whole. Both change smoothly from one row of pixels to
       the next, so the deck thins out evenly towards the horizon where a
       surface stepped to was cut into bands. Nearer, a surface. */
    float distant = smoothstep(1.0, 3.0, lodHit);
    if (nearby && distant > 0.0) {
      /* How much of the step is between the base and the top, each softened
         over softM: nearly level, far off, a step's heights are a few
         hundred metres apart, and counted as in or out a row of pixels
         went from none of it to a third. */
      float lowM = min(fromM, toM) - ${DECK.softM}.0, highM = max(fromM, toM) + ${DECK.softM}.0;
      float through = clamp((min(highM, roof) - max(lowM, base)) / (highM - lowM), 0.0, 1.0);
      float opacity = distant * solid * cell.g * (1.0 - exp(-through * (t - was) * perT / ${DECK.thickM}.0));
      if (!veilLaid && veilAt < 0.5 * (was + t)) {
        lay(paint, alpha, veilOpacity, ${DECK.veil}, origin + ray * veilAt, veilFar);
        veilLaid = true;
      }
      lay(paint, alpha, opacity, distantShade, middle, away);
    }
    /* Cirrus far off, as cloud the ray goes through as well: as much of the
       step as is within its veil, the sheet's depth round it. Met as a
       sheet, a ray grazing it far off met it in front of a rise in it or
       behind it, and the veil there was cut into blocks by which. */
    if (distant > 0.0 && uCirrus > 0.0) {
      float sheetM = metres(middle) - aboveSheet(middle);
      float lowM = min(fromM, toM) - ${DECK.softM}.0, highM = max(fromM, toM) + ${DECK.softM}.0;
      float veilHalf = ${(DECK_DEPTHS[DECK_DEPTHS.length - 1].depthM / 2).toFixed(1)};
      float within = clamp((min(highM, sheetM + veilHalf) - max(lowM, sheetM - veilHalf)) / (highM - lowM), 0.0, 1.0);
      float amount = cirrusShare(top) * smoothstep(0.05, 0.95, cell.g) * CIRRUS_OPACITY;
      float veil = 1.0 - pow(1.0 - amount, min(within * (t - was) * perT / (2.0 * veilHalf), 5.0));
      lay(paint, alpha, distant * veil, ${DECK.veil}, middle, away);
    }
    // Counted once, where the ray goes in: the steps after, still in the same slab, are not a second layer.
    if (overlaps && !inside && distant < 1.0) {
      /* In through its top from above or through its base from below, at
         where the ray crosses it. A step that began level with the slab
         came in through its side, or passed over a lower top a step ago
         and is under this one's now, which far off, where the steps are
         long, is most of a deck seen from above: lit as its top to a ray
         going down and as its underside to one going up, so the deck is
         one white and not striped by where the steps fell. */
      float at = was;
      if (fromM > roof) at = mix(was, t, (fromM - roof) / (fromM - toM));
      else if (fromM < base) at = mix(was, t, (base - fromM) / (toM - fromM));
      // A step is kilometres long further off: where in it the ray goes in is found more closely, or the deck's edges band.
      float entered = enterSlab(origin, ray, was, t, lodHit);
      if (entered >= 0.0) at = entered;
      vec3 hit = origin + ray * at;
      float shade = ${DECK.under};
      if (fromM > roof || (fromM >= base && toM <= fromM)) {
        // Its slope from its roof either side, east and south, as far apart as the texels it is looked up over.
        vec2 apart = exp2(lodHit) / vec2(textureSize(uDeck, 0));
        float east = slabSpan(textureLod(uDeck, hit.xy + vec2(apart.x, 0.0), lodHit).rg, lodHit).y - slabSpan(textureLod(uDeck, hit.xy - vec2(apart.x, 0.0), lodHit).rg, lodHit).y;
        float south = slabSpan(textureLod(uDeck, hit.xy + vec2(0.0, apart.y), lodHit).rg, lodHit).y - slabSpan(textureLod(uDeck, hit.xy - vec2(0.0, apart.y), lodHit).rg, lodHit).y;
        vec3 normal = normalize(vec3(-east, south, 2.0 * uTexelM * exp2(lodHit)));
        shade = min(${DECK.top} + ${DECK.sunlit} * max(dot(normal, uSun), 0.0), 1.0);
      }
      // The veil, where it is nearer than this.
      if (!veilLaid && veilAt < at) {
        lay(paint, alpha, veilOpacity, ${DECK.veil}, origin + ray * veilAt, veilFar);
        veilLaid = true;
      }
      lay(paint, alpha, (1.0 - distant) * solid, shade, hit, at * perT);
    }
    if (alpha > 0.98) break;
    inside = overlaps;
    was = t;
    from = to;
    fromM = toM;
  }
  if (!veilLaid && alpha <= 0.98) lay(paint, alpha, veilOpacity, ${DECK.veil}, origin + ray * veilAt, veilFar);
  if (alpha <= 0.0) discard;
  colour = vec4(paint, alpha);
}`;

function link(context: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = context.createProgram()!;
  context.attachShader(program, compile(context, context.VERTEX_SHADER, vertex));
  context.attachShader(program, compile(context, context.FRAGMENT_SHADER, fragment));
  context.linkProgram(program);
  if (!context.getProgramParameter(program, context.LINK_STATUS)) {
    throw new Error(context.getProgramInfoLog(program) ?? "scenic pass would not link");
  }
  return program;
}

/** Where each volume holds echo of a floor or more: a pass over its voxels, kept while the floor stays, which is as long as one storm is looked into. */
const strongParts = new WeakMap<Pick<Cutaway, "header" | "voxels">, { low: number; part: BoxPart | null }>();

/**
 * The part of a storm's box its core is marched in: what holds any echo of
 * `low` dBZ or more, is its own to draw (`drawnPart`), and is within
 * `reachKm` of where the storm is looked into (`at`, on the ground, in the
 * box's cube); null with none. A ray's steps are spent only there, which of
 * a tile is a small part.
 */
export function coreBox(
  cutaway: Pick<Cutaway, "header" | "voxels" | "extentM">, low: number, at: readonly [number, number], reachKm: number,
): BoxPart | null {
  let known = strongParts.get(cutaway);
  if (known?.low !== low) {
    const echo = echoPart(cutaway, low);
    known = { low, part: echo && overlap(drawnPart(cutaway.header), echo) };
    strongParts.set(cutaway, known);
  }
  if (!known.part) return null;
  const [across, along] = [(reachKm * 1000) / cutaway.extentM[0], (reachKm * 1000) / cutaway.extentM[1]];
  const box = overlap(known.part, { min: [at[0] - across, at[1] - along, 0], max: [at[0] + across, at[1] + along, 1] });
  return box.min.every((least, axis) => least < box.max[axis]) ? box : null;
}

/**
 * Laying the cores over the map later than the clouds are: after whatever
 * else is drawn over the world that a storm seen through should be seen
 * through too, which is the cloud round the eye (weatherPass.ts). `asked`
 * once somebody has: from then on a frame's cores wait for it.
 */
let layLate: (() => void) | null = null;
let asked = false;

/**
 * Lay the cores of the storm seen through over the map now, this frame's,
 * where there are any. For whoever draws over the world after the clouds:
 * called every frame from there, the cores go over that as well; never
 * called, they are laid with the clouds.
 */
export function layCoresLate(): void {
  asked = true;
  layLate?.();
}

export function makeScenicPass(context: WebGL2RenderingContext, map: GlMap | null = null): ScenicPass {
  const sunProgram = link(context, SUN_VERTEX, SUN_FRAGMENT);
  const layProgram = link(context, LAY_VERTEX, LAY_FRAGMENT);
  // Looked up once: both are set every frame.
  const sunAt = { ray: context.getUniformLocation(sunProgram, "uRay"), sun: context.getUniformLocation(sunProgram, "uSun") };
  const layPictureAt = context.getUniformLocation(layProgram, "uPicture");
  /** The shader a storm's core is drawn with, made the first time one is looked into. */
  let coreProgram: WebGLProgram | null = null;
  const coreUniforms = new Map<string, WebGLUniformLocation | null>();
  /**
   * Where the clouds are drawn before they are laid over the map: a picture
   * of their own, smaller than the map's. Their shader is several times the
   * map's own, and a cloud has no edge that a half-size picture loses; with
   * the map's depths copied into it, the ground still hides them. `false`
   * once a machine has refused it: then they are drawn straight onto the
   * map, at its size and cost.
   */
  let aside: { framebuffer: WebGLFramebuffer; picture: WebGLTexture; depth: WebGLRenderbuffer; width: number; height: number } | false | null = null;
  let tried = false;
  /** Whether the clouds are being drawn into that picture now: between `begin` and `end`. */
  let begun = false;
  /**
   * A second picture of that size, with the same depths under it, for the
   * cores of a storm seen through where they are not drawn straight into
   * the clouds' own; `false` once a machine has refused it.
   */
  let over: { framebuffer: WebGLFramebuffer; picture: WebGLTexture } | false | null = null;
  /** The map's size, while a frame's cores wait in that picture to be laid over it; see `layCoresLate`. */
  let waiting: { width: number; height: number } | null = null;
  /**
   * The deck's shader, made the first time there is a deck to draw, `false`
   * once a machine would not build it; its picture, and the deck that is up in it.
   */
  let deckProgram: WebGLProgram | false | null = null;
  const deckUniforms = new Map<string, WebGLUniformLocation | null>();
  let deckTexture: WebGLTexture | null = null;
  let deckUp: CloudDeck | null = null;

  function drop(): void {
    if (over) {
      context.deleteFramebuffer(over.framebuffer);
      context.deleteTexture(over.picture);
    }
    over = null;
    if (!aside) return;
    context.deleteFramebuffer(aside.framebuffer);
    context.deleteTexture(aside.picture);
    context.deleteRenderbuffer(aside.depth);
    aside = null;
  }

  /** A texture to draw a picture into and stretch over the map after. */
  function pictureOf(width: number, height: number): WebGLTexture {
    const picture = context.createTexture()!;
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_2D, picture);
    context.texImage2D(context.TEXTURE_2D, 0, context.RGBA8, width, height, 0, context.RGBA, context.UNSIGNED_BYTE, null);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    context.bindTexture(context.TEXTURE_2D, null);
    return picture;
  }

  /** A framebuffer of a picture over a depth buffer; null where this machine will not have it. */
  function framed(picture: WebGLTexture, depth: WebGLRenderbuffer): WebGLFramebuffer | null {
    const framebuffer = context.createFramebuffer()!;
    context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
    context.framebufferTexture2D(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, context.TEXTURE_2D, picture, 0);
    context.framebufferRenderbuffer(context.FRAMEBUFFER, context.DEPTH_STENCIL_ATTACHMENT, context.RENDERBUFFER, depth);
    const whole = context.checkFramebufferStatus(context.FRAMEBUFFER) === context.FRAMEBUFFER_COMPLETE;
    context.bindFramebuffer(context.FRAMEBUFFER, null);
    if (!whole) context.deleteFramebuffer(framebuffer);
    return whole ? framebuffer : null;
  }

  /** The picture, made or made again for the map's size; null where there is to be none. */
  function asideFor(width: number, height: number) {
    if (aside === false) return null;
    if (aside && aside.width === width && aside.height === height) return aside;
    drop();
    const picture = pictureOf(width, height);
    const depth = context.createRenderbuffer()!;
    context.bindRenderbuffer(context.RENDERBUFFER, depth);
    context.renderbufferStorage(context.RENDERBUFFER, context.DEPTH24_STENCIL8, width, height);
    context.bindRenderbuffer(context.RENDERBUFFER, null);
    const framebuffer = framed(picture, depth);
    tried = false;
    if (!framebuffer) {
      context.deleteTexture(picture);
      context.deleteRenderbuffer(depth);
      aside = false;
      return null;
    }
    aside = { framebuffer, picture, depth, width, height };
    return aside;
  }

  /**
   * That picture at a share of the map's size, with the map's depths in it,
   * so its ground hides what is drawn there as it would here; null where
   * there is to be none.
   */
  function asideWithDepths(mapWidth: number, mapHeight: number, scale: number) {
    const width = Math.max(1, Math.ceil(mapWidth * scale));
    const height = Math.max(1, Math.ceil(mapHeight * scale));
    const apart = asideFor(width, height);
    if (!apart) return null;
    context.bindFramebuffer(context.READ_FRAMEBUFFER, null);
    context.bindFramebuffer(context.DRAW_FRAMEBUFFER, apart.framebuffer);
    context.blitFramebuffer(0, 0, mapWidth, mapHeight, 0, 0, width, height, context.DEPTH_BUFFER_BIT, context.NEAREST);
    if (!tried) {
      // Asked once: a machine that will not copy depths between the two says so here.
      tried = true;
      if (context.getError() !== context.NO_ERROR) {
        context.bindFramebuffer(context.FRAMEBUFFER, null);
        drop();
        aside = false;
        return null;
      }
    }
    return apart;
  }

  /** The cores' own picture over the clouds' depths, made the first time it is wanted; null where there is to be none. */
  function overFor(apart: { depth: WebGLRenderbuffer; width: number; height: number }): WebGLFramebuffer | null {
    if (over === null) {
      const picture = pictureOf(apart.width, apart.height);
      const framebuffer = framed(picture, apart.depth);
      if (!framebuffer) context.deleteTexture(picture);
      over = framebuffer ? { framebuffer, picture } : false;
    }
    return over ? over.framebuffer : null;
  }

  /** Stretch a picture over the map: the ground has had its say in it already. */
  function lay(picture: WebGLTexture, mapWidth: number, mapHeight: number): void {
    context.bindFramebuffer(context.FRAMEBUFFER, null);
    context.viewport(0, 0, mapWidth, mapHeight);
    context.disable(context.DEPTH_TEST);
    context.useProgram(layProgram);
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_2D, picture);
    context.uniform1i(layPictureAt, 0);
    context.drawArrays(context.TRIANGLES, 0, 3);
    context.bindTexture(context.TEXTURE_2D, null);
  }

  /** The cores that are waiting, over the map: from wherever in the frame, so with nothing taken as set. */
  const layWaiting = () => {
    if (!waiting || !over) return;
    const { width, height } = waiting;
    waiting = null;
    context.disable(context.SCISSOR_TEST);
    context.disable(context.STENCIL_TEST);
    context.disable(context.CULL_FACE);
    context.colorMask(true, true, true, true);
    context.enable(context.BLEND);
    context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
    lay(over.picture, width, height);
  };
  layLate = layWaiting;

  return {
    drawSun(main: Mat4) {
      const back = invert(main);
      if (!back) return;
      // The ray through each corner of the picture, on the map: east, south (as its y runs) and up.
      const rays = ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).flatMap(([x, y]) => {
        const [nx, ny, nz, nw] = apply(back, x, y, -1);
        const [fx, fy, fz, fw] = apply(back, x, y, 1);
        const ray = [fx / fw - nx / nw, fy / fw - ny / nw, fz / fw - nz / nw];
        const length = Math.hypot(...ray) || 1;
        return ray.map((part) => part / length);
      });
      const [east, north, up] = SUN_DIRECTION;
      const length = Math.hypot(east, north, up);
      context.useProgram(sunProgram);
      context.uniform3fv(sunAt.ray, new Float32Array(rays));
      context.uniform3f(sunAt.sun, east / length, -north / length, up / length);
      context.enable(context.DEPTH_TEST);
      context.depthFunc(context.LEQUAL);
      context.depthMask(false);
      context.disable(context.CULL_FACE);
      context.disable(context.SCISSOR_TEST);
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE);
      context.drawArrays(context.TRIANGLES, 0, 3);
    },

    begin(mapWidth, mapHeight, scale) {
      const apart = asideWithDepths(mapWidth, mapHeight, scale);
      if (!apart) return null;
      const { width, height } = apart;
      context.bindFramebuffer(context.FRAMEBUFFER, apart.framebuffer);
      context.viewport(0, 0, width, height);
      context.disable(context.SCISSOR_TEST);
      context.colorMask(true, true, true, true);
      context.clearColor(0, 0, 0, 0);
      context.clear(context.COLOR_BUFFER_BIT);
      begun = true;
      return { width, height };
    },

    end(mapWidth, mapHeight) {
      begun = false;
      if (aside) lay(aside.picture, mapWidth, mapHeight);
    },

    drawCores(cores, floor, reachKm, ramp, mapWidth, mapHeight, scale) {
      // A frame's cores never fetched: nobody lays them late any more.
      if (waiting) asked = false;
      waiting = null;
      // Into the clouds' picture while that is being drawn and the two are
      // laid together. Else into one of their own, as small: laid later,
      // over more than the clouds; or at once, where the clouds went
      // straight onto the map, which is many times the pixels.
      const among = begun && aside ? aside : null;
      const apart = among && !asked ? null : among ?? asideWithDepths(mapWidth, mapHeight, scale);
      const own = apart && overFor(apart);
      const { width, height } = own ? apart! : among ?? { width: mapWidth, height: mapHeight };
      context.bindFramebuffer(context.FRAMEBUFFER, own || (among ? among.framebuffer : null));
      context.viewport(0, 0, width, height);
      if (own) {
        context.disable(context.SCISSOR_TEST);
        context.colorMask(true, true, true, true);
        context.clearColor(0, 0, 0, 0);
        context.clear(context.COLOR_BUFFER_BIT);
      }
      const low = Math.min(floor, CORE.from);
      coreProgram ??= link(context, LAY_VERTEX, CORE_FRAGMENT);
      const program = coreProgram;
      const at = (name: string) => {
        if (!coreUniforms.has(name)) coreUniforms.set(name, context.getUniformLocation(program, name));
        return coreUniforms.get(name) ?? null;
      };
      // As the clouds were drawn: over what is there, the ground's depths tested and none written.
      context.useProgram(program);
      context.activeTexture(context.TEXTURE1);
      context.bindTexture(context.TEXTURE_2D, ramp);
      context.uniform1i(at("uRamp"), 1);
      context.uniform1i(at("uVolume"), 0);
      context.uniform2f(at("uViewport"), width, height);
      const [depthNear, depthFar] = depthRangeSet(map, context);
      context.uniform2f(at("uDepthRange"), depthNear, depthFar);
      context.uniform1f(at("uLow"), low);
      context.uniform1f(at("uReach"), reachKm);
      context.activeTexture(context.TEXTURE0);
      context.enable(context.SCISSOR_TEST);
      for (const { cutaway, texture, forward, inverse, at: where, steps, weight, part } of cores) {
        const { header, extentM } = cutaway;
        // A cloud drawn over part of its tile has its core there alone: the rest is its finer tiles'.
        const whole = coreBox(cutaway, low, where, reachKm);
        const box = whole && part ? overlap(whole, part) : whole;
        if (!box || !holdsAny(box)) continue;
        const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((corner): [number, number, number] => [
          corner & 1 ? box.max[0] : box.min[0], corner & 2 ? box.max[1] : box.min[1], corner & 4 ? box.max[2] : box.min[2],
        ]);
        const rect = screenRect(forward, corners, width, height);
        if (!rect) continue;
        context.scissor(rect[0], rect[1], rect[2], rect[3]);
        context.bindTexture(context.TEXTURE_3D, texture);
        context.uniformMatrix4fv(at("uForward"), false, new Float32Array(forward));
        context.uniformMatrix4fv(at("uInverse"), false, new Float32Array(inverse));
        context.uniform3f(at("uExtentKm"), extentM[0] / 1000, extentM[1] / 1000, extentM[2] / 1000);
        context.uniform3f(at("uBoxMin"), ...box.min);
        context.uniform3f(at("uBoxMax"), ...box.max);
        // Twice the cloud's: a step is one lookup here, and the strongest echo along a ray is found only as finely as it is looked for.
        context.uniform1f(at("uSteps"), Math.max(16, Math.round(steps * 2)));
        context.uniform1f(at("uDbzFloor"), header.dbz_floor);
        context.uniform1f(at("uDbzScale"), header.dbz_scale);
        context.uniform1f(at("uWeight"), weight);
        context.uniform2f(at("uAt"), where[0], where[1]);
        context.drawArrays(context.TRIANGLES, 0, 3);
      }
      if (!own) return;
      // Back to where the clouds are drawn, for what the layer does next.
      context.bindFramebuffer(context.FRAMEBUFFER, among ? among.framebuffer : null);
      if (!among) context.viewport(0, 0, mapWidth, mapHeight);
      context.disable(context.SCISSOR_TEST);
      waiting = { width: mapWidth, height: mapHeight };
      if (!asked) layWaiting();
    },

    drawDeck(deck, stationM, main, width, height, share) {
      if (deckProgram === null) {
        try {
          deckProgram = link(context, LAY_VERTEX, DECK_FRAGMENT);
        } catch (error) {
          // The radar's clouds are drawn all the same, without it.
          console.warn("The satellite's cloud deck would not compile", error);
          deckProgram = false;
        }
      }
      if (!deckProgram) return;
      const program = deckProgram;
      const at = (name: string) => {
        if (!deckUniforms.has(name)) deckUniforms.set(name, context.getUniformLocation(program, name));
        return deckUniforms.get(name) ?? null;
      };
      // The box: the block, from the sea up to the most a tile can say, as tall as the map draws the world.
      const [west, north, east, south] = deck.bounds;
      const cosine = (y: number) => 1 / Math.cosh(Math.PI * (1 - 2 * y));
      const tall = (DECK_CEILING_M * VERTICAL_SCALE) / (EARTH_CIRCUMFERENCE_M * cosine(north));
      const forward = multiply(main, [
        east - west, 0, 0, 0,
        0, south - north, 0, 0,
        0, 0, tall, 0,
        west, north, 0, 1,
      ]);
      const inverse = invert(forward);
      if (!inverse) return;
      context.activeTexture(context.TEXTURE0);
      if (deckUp !== deck) {
        deckTexture ??= context.createTexture()!;
        context.bindTexture(context.TEXTURE_2D, deckTexture);
        context.pixelStorei(context.UNPACK_ALIGNMENT, 1);
        context.texImage2D(context.TEXTURE_2D, 0, context.RG8, deck.size, deck.size, 0, context.RG, context.UNSIGNED_BYTE, deck.texels);
        // Smoothed: where cloud ends is where its second byte is halfway, between texels, not along their edges.
        // Mipmapped: far off, where a pixel or a step spans many texels, they are looked up all at once.
        context.generateMipmap(context.TEXTURE_2D);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR_MIPMAP_LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
        deckUp = deck;
      }
      context.useProgram(program);
      context.bindTexture(context.TEXTURE_2D, deckTexture);
      context.uniform1i(at("uDeck"), 0);
      context.uniformMatrix4fv(at("uForward"), false, new Float32Array(forward));
      context.uniformMatrix4fv(at("uInverse"), false, new Float32Array(inverse));
      context.uniform2f(at("uViewport"), width, height);
      const [depthNear, depthFar] = depthRangeSet(map, context);
      context.uniform2f(at("uDepthRange"), depthNear, depthFar);
      context.uniform3f(at("uBlock"), north, south - north, deck.highestM / DECK_CEILING_M);
      context.uniform1f(at("uCeiling"), DECK_CEILING_M / cosine(north));
      context.uniform1f(at("uStation"), stationM);
      context.uniform1f(at("uSteps"), Math.max(12, Math.round(DECK.steps * share)));
      context.uniform1f(at("uTexelM"), ((east - west) / deck.size) * EARTH_CIRCUMFERENCE_M * cosine((north + south) / 2));
      context.uniform1f(at("uCirrus"), deck.cirrusM);
      const [sunEast, sunNorth, sunUp] = SUN_DIRECTION;
      const length = Math.hypot(sunEast, sunNorth, sunUp);
      context.uniform3f(at("uSun"), sunEast / length, sunNorth / length, sunUp / length);
      // Over the ground's depths and writing none, as the clouds are drawn after it; blended as they are, for cirrus.
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.disable(context.SCISSOR_TEST);
      context.disable(context.CULL_FACE);
      context.enable(context.DEPTH_TEST);
      context.depthFunc(context.LESS);
      context.depthMask(false);
      context.drawArrays(context.TRIANGLES, 0, 3);
      context.bindTexture(context.TEXTURE_2D, null);
    },

    dispose() {
      if (layLate === layWaiting) layLate = null;
      drop();
      context.deleteProgram(sunProgram);
      context.deleteProgram(layProgram);
      if (coreProgram) context.deleteProgram(coreProgram);
      if (deckProgram) context.deleteProgram(deckProgram);
      if (deckTexture) context.deleteTexture(deckTexture);
      deckUp = null;
    },
  };
}
