/**
 * What a scenic sky draws besides its clouds' shape (cellVolumeLayer's
 * `ScenicPass`): its sun, the smaller picture its clouds are drawn in
 * before they are laid over the map, the core of a storm seen through,
 * over its cloud and, where other cloud hides it, with a light round it (stormOutline.ts), and the
 * satellite's cloud deck they stand in.
 *
 * Studio's flight has such a sky and brings this with it: the storm layer
 * is the map's, loaded by everyone who opens it, and none of this is.
 */
import type { Cutaway } from "../lib/cellCutaway";
import {
  DECK_ASH, DECK_BASE_GLSL, DECK_CEILING_M, DECK_DEPTHS, DECK_DUST, DECK_ICE_M, DECK_KIND_TEXELS, DECK_STEP_M, deckMarks, deckRanges, deckRoof, deckSun, type CloudDeck,
} from "../lib/cloudDeck";
import { cameraOf } from "../lib/drawOrder";
import { NOISE_SIZE } from "../lib/studio/flight/cloudNoise";
import {
  CIRRUS_STREAM_M_S, DECK_AROUND_LOD, DECK_FRINGE_IN, DECK_FRINGE_OUT,
  DECK_NEAR_EASE, DECK_NEAR_M, DECK_REPEAT_M, DECK_SHAPE_GLSL, deckAcrossM, deckDrift, deckNoiseBytes,
  EARTH_CIRCUMFERENCE_M, STOREY_COVER,
} from "../lib/studio/flight/deckShape";
import { groundDepths } from "../lib/studio/flight/groundDepths";
import { flightLight, HAZE_SHARE_GLSL, SUN_TONE_GLSL } from "../lib/studio/flight/light";
import type { NightLight } from "../lib/studio/flight/night";
import { cloudShades, cloudWhite, shadeRound } from "../lib/studio/flight/skyDome";
import { OPENED_GLSL } from "../lib/studio/flight/exposure";
import { makeLightMeter, type LightMeter } from "./lightMeter";
import { followed, outlineAt, surround, type Surround } from "../lib/studio/flight/outline";
import { flightSettings } from "../lib/studio/flight/settings";
import { raysNow, sunOf } from "../lib/studio/flight/sunRays";
import { STYLE_FIELD } from "../lib/cloudStyle";
import { drawnPart, echoPart, holdsAny, overlap, type BoxPart } from "../lib/volumeBox";
import type { Map as GlMap } from "maplibre-gl";
import { get } from "svelte/store";
import { cockpitMask } from "./cockpitMask";
import { apply, compile, depthRangeSet, HIDDEN_GLSL, invert, multiply, screenRect, SKY_EXPOSURE, WEAVE_WAY_GLSL, CORE_FRONT_GLSL, type ClearBubble, type Mat4, type ScenicPass } from "./cellVolumeLayer";
import { makeCloudShadows } from "./cloudShadow";
import { makeNightPass, type NightPass } from "./nightPass";
import { DOME_GLSL, makeSkyPass, SHADED_HAZE, SUN_LAID_GLSL, type SkyPass } from "./skyPass";
import { asideOf, makeRayWeave, wayKmOf, wovenScale } from "./rayWeave";
import { makeStormOutline, pointsWithin, type Front, type StormOutline, type Within } from "./stormOutline";
import { eyeKmOf, makeSunRays, type SunRays } from "./sunRays";
import { VERTICAL_SCALE } from "./terrain";
import { makeWetGround } from "./wetGround";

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
uniform vec3 uDisc;
out vec4 colour;
${SUN_LAID_GLSL}
void main() {
  vec3 ray = normalize(mix(mix(uRay[0], uRay[1], vAt.x), mix(uRay[2], uRay[3], vAt.x), vAt.y));
  float towards = max(dot(ray, uSun), 0.0);
  float disc = smoothstep(0.99972, 0.99988, towards);
  // Its glare, tight round the disc: the wide one, and a low sun's warm band along the horizon, are the sky's (skyPass.ts).
  float glare = 0.75 * pow(towards, 900.0) + 0.3 * pow(towards, 150.0);
  // Laid on the sky by how bright it is: added whole, the red and green of a bright sky were full before its blue, a yellow-green ring.
  colour = sunLaid(uDisc, disc * 1.3 + glare);
}`;

/** The map's depths as a texture, and what they are copied into it through. */
interface Ground {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
}

/*
 * A picture drawn somewhere else, laid over this one: the clouds, which are
 * drawn smaller and stretched.
 *
 * Smoothed as it is stretched: each point is the plain average of the nine
 * of the picture's points round it. A thin cloud, or the edge of a thick
 * one, lies between two of a ray's steps: one ray meets it and the next
 * misses it, and the picture has it as dots. Where each ray's steps start
 * (the cloud shader's `dither`) is spread evenly over any three by three
 * points, so nine together meet it as often as it is thick. All nine count
 * the same, however unlike: leaving out those unlike the middle one, to keep
 * edges sharp, kept the dots, which differ as much as an edge does.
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
uniform float uOpened;   // how many times its light it is shown with: lib/studio/flight/exposure.ts
out vec4 colour;
${OPENED_GLSL}
void main() {
  vec2 texel = 1.0 / vec2(textureSize(uPicture, 0));
  vec4 sum = vec4(0.0);
  vec4 near = vec4(0.0);
  float shade = 0.0, shades = 0.0;
  vec2 slope = vec2(0.0);
  for (int y = -1; y <= 1; y += 1) {
    for (int x = -1; x <= 1; x += 1) {
      vec4 point = texture(uPicture, vAt + vec2(x, y) * texel);
      float at = point.a + 0.5 * (point.r + point.g);
      sum += point;
      near += point * (x == 0 ? 0.6 : 0.2) * (y == 0 ? 0.6 : 0.2);
      shade += at; shades += at * at;
      slope += vec2(x, y) * at;
    }
  }
  // How much of how the nine differ is one slope across them: all of it at an edge, next to none among dots.
  float differ = shades - shade * shade / 9.0;
  float edge = dot(slope, slope) / 6.0 / max(differ, 1e-5);
  colour = mix(sum / 9.0, near, smoothstep(0.35, 0.7, edge));
  if (uOpened > 1.0 && colour.a > 0.0) colour.rgb = colour.a * openedUp(colour.rgb / colour.a, uOpened);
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

/**
 * How far in front of a core the cloud it stands in reaches, looked for back
 * along the ray from where that meets it: every `stepKm`, for `most` steps at
 * the most, up to `clearKm` of air with no echo a cloud is drawn from. What is
 * nearer than that is another cloud. A storm's rain can lie tens of kilometres
 * deep before its core, and is no less the storm that is looked at. Its tile
 * ends sooner than its cloud does now and then, and what is past that is not
 * known: `beyondKm` more are taken to be its own.
 */
const OWN = { stepKm: "1.5", most: 40, clearKm: "4.5", beyondKm: "15.0" } as const;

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
uniform float uWayKm;      // what one of clip space's w is worth, km
layout(location = 0) out vec4 colour;
layout(location = 1) out vec4 way;   // how far off the cloud it stands in begins, as the clouds say it (fragWay)
${WEAVE_WAY_GLSL}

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
  if (uWayKm <= 0.0) {
    way = vec4(0.0);
    return;
  }
  float kmPerT = length(direction * uExtentKm);
  float edge = first, clear = 0.0, more = 0.0;
  for (int i = 1; i <= ${OWN.most}; i += 1) {
    float t = first - float(i) * ${OWN.stepKm} / kmPerT;
    vec3 p = origin + direction * t;
    if (t <= 0.0) break;
    if (p != clamp(p, 0.0, 1.0)) {
      // Out of the tile, by its side or by its top: over that there is no more of it.
      more = p.z > 1.0 ? 0.0 : ${OWN.beyondKm};
      break;
    }
    vec2 raw = texture(uVolume, p).rg;
    if (raw.g > 0.5 && raw.r * 255.0 / uDbzScale + uDbzFloor > ${STYLE_FIELD.sky.floor.toFixed(1)}) {
      edge = t;
      clear = 0.0;
    } else {
      clear += ${OWN.stepKm};
      if (clear >= ${OWN.clearKm}) break;
    }
  }
  // Told in clip space's w, which grows evenly along the ray.
  float edgeW = (uForward * vec4(origin + direction * (edge - more / kmPerT), 1.0)).w;
  float kept = wayKept(edgeW * uWayKm) * alpha;
  way = vec4(kept, kept, 0.0, alpha);
}`;

/*
 * The satellite's cloud deck (lib/cloudDeck.ts): white cloud over every
 * place it measured a cloud top, from the base made up for it to that top,
 * rounded at its edges; where the top is high, a streaked veil of cirrus
 * the sky shows through. Near the eye it is cut into the sort of cloud it
 * is, heaps or a sheet or pads (`nearCloud`, flight/deckShape.ts), which is
 * what an aircraft goes through; what follows is how it is drawn beyond.
 *
 * Drawn after the radar's clouds and told how far off they are, it is laid
 * over them as far as it is nearer than they are, and under them beyond: a
 * storm stands in the deck, hidden by what of it is in front. Laid under
 * them all, a storm's foot far behind the deck was drawn on top of it, and
 * slid across it as the aircraft moved. Only where they cannot say how far
 * off they are is it drawn first, and they over it.
 *
 * One pass over the whole picture. Each ray is stepped through the box the
 * deck is in, finely near the eye and coarsely further on, and gathers the
 * cloud it goes through, front to back: the deck is cloud, not a surface a
 * ray stops at, near and far alike. How much of each step is in the cloud
 * is worked out from the heights the step goes between and the cloud's
 * base and top (`layerMean`), not looked at at points along it, so it
 * changes smoothly from one pixel to the next: looked at at points, or
 * stopped at, a deck seen edgewise was cut into slices by where they fell,
 * and drawn as a surface near and as cloud far off, a seam where the one
 * gave way to the other. The deck is looked up where the step is in the
 * cloud, over as many texels as that part of the step and a pixel there
 * span (the deck's mipmaps), so it is sharp near and smooth far off
 * without sparkling.
 *
 * The base is worked out from the top (`deckBase`), as the flight's own
 * clouds' is from the stations; base and top close in towards a cloud's
 * edge (`slabSpan`), and its cover is smoothed between texels as a cubic
 * B-spline (`deckAt`), so no edge runs in a texel's steps. Its shade is by
 * how far up in the cloud a ray sees into it: lit as its top from over it,
 * as its underside from under it, and between, edgewise, with no line
 * where the one turns into the other. All of it fades into the flight's
 * haze with distance, and to nothing at the block's edges.
 *
 * Cirrus is a layer of its own round a gently rolling sheet (`sheetM`),
 * gathered as the deck is, thin, streaked, and lit alike from over it or
 * under it. Where the satellite's class says the high cloud is thick, a
 * storm's top or its anvil, it is drawn in that layer as cloud nothing is
 * seen through, deeper under the same top (THICK); looked up only where the
 * deck is marked as having any (deckMarks), so a ray through a deck without
 * it asks nothing more than it did.
 *
 * The box is the block of tiles the deck covers, from the sea up, in the
 * map's Mercator units. A Mercator unit upwards is more metres the nearer
 * the equator, which over a block a thousand kilometres from north to
 * south differs by a fifth: each step's height is worked out at its own
 * latitude.
 */
/** How far off the deck is looked for at least, metres: as far as a flight looking level is drawn (Cells3DCapability.ts, `FLIGHT_FAR_LEAST_M`). */
const DECK_REACH_M = 200_000;
/**
 * How the deck is drawn: steps along a ray at most; how bright its top (by
 * how high the sun is) and its underside are; how bright cirrus is, from
 * over it or under it alike; how thick cloud is; and the haze what is far
 * off fades into.
 */
const DECK = {
  steps: 24, top: "0.8", sunlit: "0.28", under: "0.66", veil: "0.97",
  // How much brighter cirrus is right in front of the sun than anywhere else.
  onward: "2.0",
  /* The underside: how bright under cloud hardly any light is lost in and under the deepest, and how deep, metres, each is;
     how much its cells make of that, dark under each one's middle and light in the seams; and how much more of a thin
     one's light comes from where the sun is behind it. As photographs from under it have it. */
  underside: { thin: "0.92", deep: "0.46", fromM: 200, toM: 2600, cells: "0.95", sunward: "0.3" },
  // How far down the deck's mipmaps the cirrus sheet's height is looked up: over 8 by 8 texels.
  sheetLod: 3,
  // How many metres of the deck hide about two thirds of what is behind it, and over how many its top and base fade, either side.
  solidM: 70, softM: 150,
  // How deep cirrus is round its sheet, half of it either side, and over how many metres it fades into the clear air; how many times through it at most a step counts.
  veilM: DECK_DEPTHS[DECK_DEPTHS.length - 1].depthM, veilSoftM: 300, veilMost: "4.0",
  // Into how many pieces a step's part in the deck is cut: always as many, or where it is cut moves by a jump, a line across the picture.
  pieces: 4,
  /* Over how many pixels, at the least, the deck's and cirrus's tops and
     bases fade, seen edgewise far off: hundreds of kilometres off, a
     layer's rise and fall is a fraction of a pixel's height, and a ray
     that just passed under it there and the next that just met it were a
     line across the picture. */
  blurDeck: 3, blurVeil: 10,
  // How far off cloud is two thirds of the way into the haze, which is the flight's sky at its horizon (light.ts).
  hazeM: 70000,
  // That at the sea; and how far up the air is thinner by e, haze and all.
  hazeThinsM: 6000,
  // How much of a shade's light is the sun's: of what the sun does not reach, where cloud is thick over it, and the rest of it for what it does.
  sunShare: ["0.04", "0.62"],
  // How far off two thirds of what cloud hides is seen through: far off, it is gone into the haze.
  fadeM: 150000,
  /* Near, the deck is cut into its shapes (flight/deckShape.ts), stepped
     through this many times at most, the shortest step so many metres and
     so much of how far off it is. And how far towards the sun the cloud is looked at for
     its light and shade, metres. */
  nearSteps: 80, nearest: [26, "0.009"], sunM: 170,
  // Through how many metres of cloud the sun's light is down to a third: most of it soon, the rest, scattered many times, far in.
  litM: [140, 900],
  /* The ring round the sun in an even veil of ice: how far from it, degrees, and how much more of the veil is seen in it.
     And the sundogs on it (the reader's `sundogs`): how much more than the ring, and up to how high a sun, degrees. */
  halo: { deg: 22, more: "0.45", dogs: "1.6", dogsTo: 55 },
} as const;

/**
 * High cloud the satellite could not see through (cloudDeck.ts `deckLooks`),
 * drawn in cirrus's place and round its sheet, but as cloud that hides what
 * is behind it and has a top in the sun and an underside in shade. How much
 * deeper than cirrus it goes under its top, metres: any of it, and an anvil
 * more; how much of what is behind it a passage through it hides; how bright
 * its underside is, and an anvil's; how much of an anvil's edge is drawn
 * out in cirrus's fibres, where the rest of it ends as evenly as its cover,
 * and from how much ice cloud round a place inwards it is less and none;
 * and between how much ice cloud round a place that place is its rim and well
 * inside it; from how much deeper than cirrus on its fibres are those straight
 * over a place; and how much brighter and darker they make an anvil's top.
 */
const THICK = { deeperM: [1000, 1500], hides: "0.96", under: ["0.7", "0.56"], fibrous: "0.9", fringe: ["0.7", "1.0"], rim: ["0.45", "0.95"], plumbM: 600, silk: "0.05" } as const;
const THICK_GLSL = `
/*
 * How much deeper than cirrus the cloud at a place goes, metres, by its looks
 * there and how much ice cloud there is round it (around, of sheetM()): all of
 * it well inside, and no deeper than cirrus at its rim, so that it thins
 * towards its edge under a top that stays level.
 */
float deeperBy(vec4 look, float around) {
  return (${THICK.deeperM[0]}.0 * look.r + ${THICK.deeperM[1]}.0 * look.g) * smoothstep(${THICK.rim[0]}, ${THICK.rim[1]}, around);
}
/*
 * How far the cloud at a place is the thick cloud's body, 0 to 1: all of it
 * inside, and none where it frays out (fray, of frayed()); towards an
 * anvil's rim (around, of sheetM()) the sooner where its fibres (about 1
 * over all of them) are thin, so that it ends in them.
 */
float thickBody(vec4 look, float fray, float fibres, float around) {
  float drawn = ${THICK.fibrous} * look.g * (1.0 - smoothstep(${THICK.fringe[0]}, ${THICK.fringe[1]}, around));
  return look.r * smoothstep(0.3, 0.9, fray * mix(1.0, min(fibres * fibres, 1.0), drawn));
}
/*
 * Its shade, so far up it from its base (0 to 1) under a top lit so bright;
 * an anvil's top silky with its fibres. At its rim (around, of sheetM()) there
 * is too little of it over its underside to shade that.
 */
float thickShade(vec4 look, float up, float lit, float fibres, float around) {
  float top = smoothstep(0.0, 1.0, up);
  float under = mix(lit, mix(${THICK.under[0]}, ${THICK.under[1]}, look.g), smoothstep(${THICK.rim[0]}, ${THICK.rim[1]}, around));
  return mix(under, lit, top) + ${THICK.silk} * look.g * top * (min(fibres, 2.0) - 1.0);
}`;

/**
 * A storm's body under its anvil, where the satellite's class is the only
 * word of it: the anvil alone was a plate of cloud in the sky with clear air
 * under it. From how high above the sea it stands, and over how many metres
 * its base, top and sides fade; from how far an anvil the cloud round a place
 * is, inwards, it stands there, so that the anvil overhangs it; between how
 * far under and over the tops far round it (`wideLod`) its own top is for it
 * to stand there at all, so that a wide anvil has towers under it and not one
 * wall; how much of the country round it (`roundLod`, about 100 km) is such
 * cloud for it to be a storm's and no longer: a front's shield is of the same
 * class over hundreds of kilometres, with no storm under nearly all of it, and
 * had a solid dark body down to its foot; how far over those tops it stands
 * there all the same, a storm in the shield; how high its own top may stand over the anvil's, a dome; through how
 * many metres of it two thirds of what is behind it is hidden; from how far
 * an anvil it is looked for at all; how wide its bulges are, metres, how far
 * they move its sides in and out, metres, and how much
 * brighter and darker they are; how bright its foot is and its side under the anvil; and in how many
 * pieces a step far off looks for it.
 */
const TOWER = {
  baseM: 1400, softM: 320, core: ["0.72", "0.96"], stands: [0, 500], ownLod: 1, wideLod: 5, roundLod: 4, alone: ["0.3", "0.5"], over: [600, 1400], domeM: 2500, solidM: 300,
  within: "0.2", bulgeM: [11000, 3200], bulges: [9000, 2600], shaded: "0.3", foot: ["0.34", "0.6"], pieces: 6, nearKm: 25,
} as const;
const TOWER_GLSL = `
/*
 * How far a storm's body is pushed out of place at a place (metres) and a
 * height, metres east and north: its bulges, of two sizes, another at each
 * height, so that its sides are heaped and not a wall.
 */
vec2 bulge(vec2 metres, float h) {
  vec2 wide = metres / ${TOWER.bulgeM[0]}.0, fine = metres / ${TOWER.bulgeM[1]}.0;
  return ${TOWER.bulges[0]}.0 * (vec2(noise(wide + h / 5200.0), noise(wide + 31.0 - h / 4300.0)) - 0.5)
    + ${TOWER.bulges[1]}.0 * (vec2(noise(fine + 7.0 + h / 1900.0), noise(fine + 53.0 - h / 1700.0)) - 0.5);
}
/*
 * The storm's body at a place of the deck (uv) and a height, by the deck's
 * looks there (near): how much of one there is (x), how high its top is,
 * metres (y), and how far it bulges there, about nought (z). None where the
 * cloud is not well inside an anvil.
 */
vec3 towerAt(vec2 uv, float h, vec4 near) {
  if (near.g < ${TOWER.within}) return vec3(0.0);
  vec2 size = vec2(textureSize(uDeck, 0)) * uTexelM;
  vec2 out_ = bulge(uv * size, h);
  vec2 at = uv + out_ / size;
  vec4 look = textureLod(uLook, at, 0.0);
  float around;
  float top = sheetM(at, around) + HALF_VEIL_M;
  float own = deckTop(textureLod(uDeck, at, ${TOWER.ownLod}.0).ba);
  float wide = deckTop(textureLod(uDeck, at, ${TOWER.wideLod}.0).ba);
  float core = smoothstep(${TOWER.core[0]}, ${TOWER.core[1]}, look.g)
    * smoothstep(${THICK.rim[0]}, ${THICK.rim[1]}, around)
    * max(smoothstep(${TOWER.stands[0]}.0, ${TOWER.stands[1]}.0, own - wide)
        * (1.0 - smoothstep(${TOWER.alone[0]}, ${TOWER.alone[1]}, textureLod(uLook, at, ${TOWER.roundLod}.0).g)),
      smoothstep(${TOWER.over[0]}.0, ${TOWER.over[1]}.0, own - wide));
  return vec3(core * look.r, top + look.g * clamp(own - top, 0.0, ${TOWER.domeM}.0), (out_.x + out_.y) / ${TOWER.bulges[0] + TOWER.bulges[1]}.0);
}
/*
 * Its shade so far up it (0 to 1) under a top lit so bright: in its anvil's
 * shadow from its foot nearly to its top, the darker the lower, and lit
 * where it comes out on top; its bulges lighter and darker.
 */
float towerShade(float up, float lit, float out_) {
  return mix(mix(${TOWER.foot[0]}, ${TOWER.foot[1]}, up), lit, smoothstep(0.86, 1.0, up)) + ${TOWER.shaded} * out_;
}
/*
 * How far a stretch of it so far off (km) is taken as behind the storm the
 * ray meets: where radar has the storm itself, that is drawn, and the body
 * round it stands behind it and not over it. Not for an eye in the body
 * (eyeInTower, 0 to 1), which has it all round and sees no storm through it.
 */
float eyeInTower = 0.0;
float towerBehind(float behind, float km) {
  return storm.a > 0.0 && km > meets.x - ${TOWER.nearKm}.0 ? mix(1.0, behind, eyeInTower) : behind;
}`;

/**
 * What is in the air and no cloud (cloudDeck.ts `deckLooks`): dust, a haze
 * with no shapes in it, in a layer of one height all over the deck
 * (`DECK_DUST`), and a volcano's ash, another (`DECK_ASH`). Over how many
 * metres their tops and bases fade; how bright each is in the light there is
 * and what colour, dust a tan and ash a dark grey-brown; how far it tints
 * the cloud it is in towards that, where it is all dust or ash; and how much
 * of what is behind it a stretch of either hides at the most.
 *
 * It is no surface: the ground is not looked up here, so a ray's dust is all
 * of it down to the sea, and a hill standing in it, nearer than the dust
 * hides much, is behind as much of it as the land far off.
 */
const HAZE = {
  softM: 400, most: "0.985",
  dust: { shade: "0.88", tint: "vec3(1.0, 0.85, 0.62)", stains: "0.75" },
  ash: { shade: "0.5", tint: "vec3(1.0, 0.9, 0.8)", stains: "0.6" },
} as const;

/**
 * Cirrus's fibres and its frayed edges (`cirrus`), by where on its sheet a
 * ray meets it (`onSheet`), in metres, and how many metres of it a pixel
 * spans there.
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
/*
 * Cirrus at a place on its sheet (metres), seen so that a pixel spans so many
 * metres of it (footprint), up metres over the middle of the sheet: how much
 * of it its fibres leave there, about 1 over all of them (x), and how ragged
 * an edge of it is there, 0 where it reaches furthest out to 5.6 (y).
 *
 * The fibres run west-south-west to east-north-east and stream along
 * themselves, and they bend, as the wind that draws them out does, no two
 * stretches of sky the same way: all straight, they were a fan of rays from
 * under them and ruled lanes from over them. Each is the line along which a
 * drawn-out noise passes its middle, so it is thin and long with clear air
 * beside it, where the noise itself was a row of soft pillows. Each set
 * fades to its mean where a pixel spans more than it is across, far off, or
 * it would sparkle. With height they are drawn out downwind, as ice falling
 * out of them is left behind: a trail seen from the side hangs from its head.
 */
float thread(float value, float kept) {
  return mix(0.5, 1.0 - abs(2.0 * value - 1.0), kept);
}
vec2 cirrus(vec2 metres, float up, float footprint) {
  vec2 p = mat2(0.94, 0.34, -0.34, 0.94) * (metres - up * vec2(2.6, -0.9));
  p.x -= uStream;
  vec2 bend = p / 47000.0;
  p.y += 9000.0 * (noise(bend + 3.0) - 0.5) + 3400.0 * (noise(bend * 3.7 + 19.0) - 0.5) + 800.0 * (noise(bend * 13.0 + 53.0) - 0.5);
  // Where there is more of it, in bands; and its fibres of three sizes.
  float bands = mix(0.5, noise(p / vec2(15000.0, 4200.0)), 1.0 - smoothstep(2000.0, 7000.0, footprint));
  float coarse = thread(noise(p / vec2(8000.0, 1100.0) + 17.0), 1.0 - smoothstep(350.0, 1400.0, footprint));
  float fine = thread(noise(p / vec2(2900.0, 330.0) + 41.0), 1.0 - smoothstep(100.0, 420.0, footprint));
  float hair = thread(noise(p / vec2(1000.0, 105.0) + 7.0), 1.0 - smoothstep(32.0, 130.0, footprint));
  float drawn = 0.45 * coarse + 0.33 * fine + 0.22 * hair;
  float dense = smoothstep(0.2, 0.8, bands);
  float wide = mix(0.5, noise(p / vec2(30000.0, 4600.0) + 5.0), 1.0 - smoothstep(4500.0, 13000.0, footprint));
  float wisp = mix(0.5, noise(p / vec2(11000.0, 1400.0) + 29.0), 1.0 - smoothstep(1200.0, 4500.0, footprint));
  return vec2(
    mix(0.25, 1.8, smoothstep(0.1, 0.95, 0.45 * dense + 0.55 * drawn)) * mix(0.6, 1.3, dense),
    2.6 * wide + 1.8 * wisp + 1.2 * (1.0 - drawn));
}
/*
 * The fibres as an even veil has them, less, and as broken cirrus does, by
 * the sort of cloud there (kind).
 */
float strands(float fibres, vec2 kind) {
  float streaked = max(kind.x, 1.0 - smoothstep(0.6, 0.98, kind.y));
  return mix(1.0, fibres, 0.45 + 0.55 * streaked);
}
/*
 * How much of a veil there is where the satellite saw so much ice cloud: all
 * of it inside one, and towards its edge, where the cover falls, frayed into
 * wisps the way its fibres run (ragged), and thinner from top to base (off,
 * from the sheet's middle in half its depths). As smooth as the cover is
 * read and as deep as the rest, a patch a texel or two across was a blurred
 * box in the sky.
 */
float frayed(float ragged, float off, float cover) {
  return smoothstep(0.05, 0.95, cover * max(1.0 + (1.0 - cover) * (3.5 - ragged - 2.0 * off * off), 0.0));
}
/*
 * Where the ray through a place meets the middle of cirrus's sheet (xy,
 * metres), and how far over it the ray still is there (z): up is the place's
 * height over the sheet's middle and way the ray, of length one. Its fibres
 * are looked up there, the same place from each of a ray's steps through
 * the sheet: looked up where each step fell, a fibre thinner than a step
 * was a different one each time, and all of them a blur. A ray along the
 * sheet meets its middle far off or never, so it is followed 4 km and no
 * further, and the fibres smoothed by the step again from half of that
 * (the answer of smoothed()).
 */
vec3 onSheet(vec2 metres, float up, vec3 way) {
  float run = clamp(-up / (abs(way.z) < 0.01 ? (way.z < 0.0 ? -0.01 : 0.01) : way.z), -4000.0, 4000.0);
  return vec3(metres + way.xy * run, up + way.z * run);
}
float smoothed(float up, vec3 way) {
  return smoothstep(2000.0, 4000.0, abs(up) / max(abs(way.z), 0.01));
}`;

/** A number as GLSL's floats are written. */
const f = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : String(value));

/** Where the deck looks for what is drawn over it, whether or not it is drawn last: a unit no other of its samplers is on. */
const DECK_BEFORE_UNIT = 4;
const DECK_WAY_UNIT = 5;
/** And for its looks: one the storms have nothing on either. */
const DECK_LOOK_UNIT = 13;
const DECK_CORE_UNIT = 14;
/** And of its storeys: the storms' ground, which they have set again for each picture they draw. */
const DECK_STOREY_UNIT = 15;
/** And of the clear sky's table: where the storms have their light, a picture in three dimensions. */
const DECK_DOME_UNIT = 7;
/** Over how much either side of how far off a storm is the deck goes from in front of it to behind it: of how far that is, and km. */
const MEETS = { share: "0.04", km: "0.15" } as const;
/**
 * How a storm goes into the deck round and over it, which is one cloud with
 * it and was drawn from another picture: cut off level where the deck's
 * underside begins, its puffs in full sun stood under a grey ceiling like a
 * wall. Over how many metres under that underside it turns into the deck's
 * own colour, and over how many above the deck's top it is itself again; how
 * much higher and lower that begins from place to place, and how far apart
 * those places are, metres; how much of its own light and shade it keeps on
 * the way; and how much of the sun a deck between the two takes from it,
 * looked for so many metres towards the sun at the most. The deck is looked
 * for at the storm and so many metres in front of it, less the further: where
 * it hangs lower there, that is what the storm goes up behind.
 *
 * Among heaps that stand apart there is no ceiling to go up into: only so
 * much of it turns (apart), from so many metres under them (apartM). Turned as
 * under a sheet, whose base is higher, a shower was all one flat grey down to
 * the ground, its rain and its rainbow with it.
 */
const JOINS = { underM: 1700, overM: 700, raggedM: 1000, patchM: 3500, relief: "0.7", shades: "0.6", sunwardM: 30000, before: [0, 5000, 12000, 22000], fades: 40000, apart: "0.5", apartM: 400 } as const;
/**
 * The satellite's cloud where a bubble of clear air round the aircraft
 * (flight/bubble.ts) cuts it: how much of the film's light it takes right
 * at the wall, over how much of the bubble's reach and at the least how
 * many metres that fades into the cloud, and the light's colour.
 */
const BUBBLE_WALL = { light: "0.3", deep: "0.04", leastM: 30, colour: "vec3(0.72, 0.88, 1.0)" } as const;

const DECK_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vAt;
uniform sampler2D uDeck;   // cloud of water in the first two channels, of ice in the last two: lib/cloudDeck.ts deckMosaic
uniform sampler2D uKind;   // what sort of cloud it is: lib/cloudDeck.ts deckKinds
uniform sampler3D uNoise;  // what its shapes near the eye are cut with: flight/cloudNoise.ts
// The eye in the box, and the rays through the picture's corners from it: where each begins, from the eye, and how far it goes.
uniform vec3 uEye;
uniform vec3 uStart[4];    // bottom left, bottom right, top left, top right
uniform vec3 uRay[4];
uniform vec3 uEyeM;        // the eye in the noise, metres, the wind's drift and all
uniform float uStream;     // how far cirrus's fibres have streamed along themselves, metres
uniform float uDogs;       // 1 with sundogs beside a low sun in a veil of ice, 0 without
uniform float uNearSteps;
uniform sampler2D uRange;  // where the deck's tops reach: lib/cloudDeck.ts deckRanges; and in a third channel, where it has looks: deckMarks
uniform sampler2D uLook;   // what the satellite's classes have drawn of their own: lib/cloudDeck.ts deckLooks
uniform float uRangeTop;   // its coarsest level
uniform mat4 uForward;
uniform vec2 uViewport;
uniform vec3 uWeave;       // which rays of the picture these are, and how far off what they meet is, as the clouds have it
uniform float uWayKm;
uniform sampler2D uBefore; // the storms, drawn already where the deck is drawn last
uniform sampler2D uBeforeWay; // and how far off they are, as they say it (fragWay)
uniform bool uNearFirst;
uniform float uStagger;    // how much further on the samples start than the first time, where pictures are added up
uniform vec2 uDepthRange;
// The block's north edge and how far it reaches south, in Mercator; and its highest top, in its box.
uniform vec3 uBlock;
// Metres up the box's height is at the north edge, over that latitude's cosine.
uniform float uCeiling;
uniform float uStation;
uniform float uSteps;
uniform float uTexelM;
uniform vec3 uSun;
uniform vec3 uHaze;   // the flight's sky at its horizon, and how much of it is the clear sky that way (skyPass.ts) instead
uniform float uClear;
uniform float uShades;   // how much less the picture is opened up towards the sun, stops: skyDome.ts cloudShades
uniform vec2 uShadeRound;   // how far round from it that goes, radians, and how it falls off: skyDome.ts shadeRound
uniform vec3 uWhite;     // and what is white there: skyDome.ts cloudWhite
uniform float uGlow;     // how much glare there is round the sun in ice cloud before it: with a low sun
${DOME_GLSL}uniform vec3 uSkyHaze;     // the haze the storms were drawn into, how much warmer under the sun, and what it is out of the sun: light.ts
uniform vec3 uHazeGlow;
uniform vec3 uHazeShade;
uniform bool uAired;       // whether that haze was laid by the air the ray comes through (airedShare), or by how far off alone
${SUN_TONE_GLSL}${HAZE_SHARE_GLSL}
// The deck's usual cirrus height, metres above the sea: the sheet's where no top says otherwise; 0 with no cirrus.
uniform float uCirrus;
uniform vec2 uHazeM;       // how high the deck's dust reaches, and its ash, metres, 0 with none: lib/cloudDeck.ts DECK_DUST
uniform sampler2D uStorey; // the deck's cloud of water in two storeys where its tops jump, lib/cloudStoreys.ts: the lower one's two bytes, the upper one's
uniform bool uStoreyed;    // whether the deck has any
uniform vec4 uBubble;      // a bubble of clear air round the aircraft: its middle from the eye, metres east, south and up, and how far it reaches as it is drawn; none at 0
layout(location = 0) out vec4 colour;
layout(location = 1) out vec4 way;
${WEAVE_WAY_GLSL}
${CORE_FRONT_GLSL}
/*
 * The storms this ray meets, premultiplied, and between how far off and how
 * far, km, the deck goes from in front of them to behind them. What the ray
 * gathers of the deck is kept as two, what is in front and what is behind,
 * each with how far off it is, and the storms put between the two at the
 * end. With none met, all of it is in front.
 */
vec4 storm = vec4(0.0);
float stormWay = 0.0, stormSeen = 0.0, stormFront = 0.0;
// Nearer than this, as wayKept has it, cloud is in front of the core of a storm seen through: how much is kept beside how far off it is.
float frontAt = 0.0;
vec2 meets = vec2(1e9, 2e9);
struct Gathered { vec4 paint; float way; float front; };
Gathered nearer = Gathered(vec4(0.0), 0.0, 0.0), beyond = Gathered(vec4(0.0), 0.0, 0.0);

// How much of what is behind it the deck hides, storms or none.
float deckHides() {
  return 1.0 - (1.0 - nearer.paint.a) * (1.0 - beyond.paint.a);
}
// And how much of what the ray meets so far off is hidden by all there is before it.
float hiddenAt(float km) {
  return 1.0 - (1.0 - nearer.paint.a) * (km > meets.y ? (1.0 - storm.a) * (1.0 - beyond.paint.a) : 1.0);
}
// How far off a place in the box is, km, as the storms' own distances are told.
float kmTo(vec3 p) {
  return (uForward * vec4(p, 1.0)).w * uWayKm;
}
${DECK_BASE_GLSL}
const float HALF_VEIL_M = ${(DECK.veilM / 2).toFixed(1)};
${FIBRES_GLSL}
${THICK_GLSL}
${DECK_SHAPE_GLSL}

vec3 cornered(vec3 corner[4], vec2 at) {
  return mix(mix(corner[0], corner[1], at.x), mix(corner[2], corner[3], at.x), at.y);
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
 * The deck's picture at a place (uv), at one of its mipmap levels, smoothed
 * as a cubic B-spline over the four by four texels round the place, from
 * four bilinear lookups. Bilinear alone, a cloud's edge, where its cover is
 * halfway, ran straight along the texels' edges, and a texel's cloud was a
 * square: near, from texels kilometres across, in steps a texel long; far
 * off, from a level's texels tens of kilometres across, a block of cloud
 * with straight sides on the horizon.
 */
vec4 splineOf(sampler2D picture, vec2 uv, float level) {
  vec2 size = vec2(textureSize(picture, int(level)));
  vec2 at = uv * size - 0.5;
  vec2 i = floor(at), f = at - i;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 p0 = (i - 0.5 + w1 / g0) / size, p1 = (i + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(picture, p0, level) + g1.x * textureLod(picture, vec2(p1.x, p0.y), level))
    + g1.y * (g0.x * textureLod(picture, vec2(p0.x, p1.y), level) + g1.x * textureLod(picture, p1, level));
}

vec4 splineAt(vec2 uv, float level) {
  return splineOf(uDeck, uv, level);
}

// The deck's picture at a place, as far down its mipmaps as lod: smoothed at the two levels either side, and between them.
vec4 deckAt(vec2 uv, float lod) {
  float level = floor(lod);
  return mix(splineAt(uv, level), splineAt(uv, level + 1.0), lod - level);
}

/*
 * The cirrus sheet's height under a place of the box (uv), metres above
 * the sea: the middle of the veil under each high top, half its depth down,
 * and the deck's usual cirrus height (uCirrus) where there is none; from
 * the tops and the coverage averaged over a few texels (the deck's
 * mipmaps), so it is one gently rolling surface over the whole block. From
 * the texels alone, a top kilometres from the next, seen edgewise from
 * under it far off, was a step, and the veil's far edge a staircase.
 */
float sheetM(vec2 uv, out float around) {
  vec2 cell = splineAt(uv, ${DECK.sheetLod}.0).ba;
  around = cell.g;
  return mix(uCirrus, deckTop(cell) - ${(DECK.veilM / 2).toFixed(1)}, cell.g);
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
vec2 slabSpan(vec2 cell, float base, float top, float lod) {
  float edge = mix(0.5, 0.0, clamp(lod / 3.0, 0.0, 1.0));
  float reach = 0.5 * (top - base) * sqrt(smoothstep(edge, edge + 0.4, cell.g));
  return vec2(0.5 * (base + top) - reach, 0.5 * (base + top) + reach);
}

/*
 * How much of a layer a stretch of a ray goes through, on average, 0 to 1:
 * the stretch from h0 to h1 metres up, the layer one through from base to
 * top and fading to nothing over soft metres either side of each. Worked
 * out from the heights, as the area under the layer's profile between
 * them, so that it changes smoothly as the ray does.
 */
float rampArea(float h, float from, float over) {
  float x = clamp(h - from, 0.0, over);
  return x * x / (2.0 * over) + max(h - from - over, 0.0);
}
float layerMean(float h0, float h1, float base, float top, float soft) {
  float over = 2.0 * soft;
  if (abs(h1 - h0) < 1.0) {
    float h = 0.5 * (h0 + h1);
    return clamp((h - base + soft) / over, 0.0, 1.0) - clamp((h - top + soft) / over, 0.0, 1.0);
  }
  float area = rampArea(h1, base - soft, over) - rampArea(h1, top - soft, over)
    - rampArea(h0, base - soft, over) + rampArea(h0, top - soft, over);
  return area / (h1 - h0);
}

// How much of a stretch of a ray, from km0 to km1 off, is behind the storms, 0 to 1.
float behindStorm(float km0, float km1) {
  if (km1 <= meets.x) return 0.0;
  if (km0 >= meets.y) return 1.0;
  float over = meets.y - meets.x;
  if (km1 - km0 < 1e-4) return clamp((km0 - meets.x) / over, 0.0, 1.0);
  return clamp((rampArea(km1, meets.x, over) - rampArea(km0, meets.x, over)) / (km1 - km0), 0.0, 1.0);
}
// What hides so much, cut to a share of its length.
float shareOf(float hides, float share) {
  return share <= 0.0 ? 0.0 : share >= 1.0 ? hides : 1.0 - pow(1.0 - hides, share);
}

// Where along a stretch of a ray, 0 at its start and 1 at its end, it is between low and high metres up: from x to y, none where y < x.
vec2 between(float h0, float h1, float low, float high) {
  if (abs(h1 - h0) < 1.0) return h0 >= low && h0 <= high ? vec2(0.0, 1.0) : vec2(1.0, 0.0);
  vec2 u = clamp((vec2(low, high) - h0) / (h1 - h0), 0.0, 1.0);
  return vec2(min(u.x, u.y), max(u.x, u.y));
}

/*
 * The lowest and the highest top, metres, of the deck a stretch of a ray
 * acrossM long can meet, looked up at a place along it (uv): at the level of
 * deckRanges a texel of which is longer than the stretch, so that the
 * texel and those round it hold all of it.
 */
bool towered = false;
vec2 topsAround(vec2 uv, float acrossM, out bool marked) {
  int level = int(clamp(ceil(log2(max(acrossM / uTexelM, 1.0))), 0.0, uRangeTop));
  ivec2 size = textureSize(uRange, level);
  vec3 range = texelFetch(uRange, clamp(ivec2(uv * vec2(size)), ivec2(0), size - 1), level).rgb * 255.0;
  marked = range.b > 0.0;
  towered = range.b > 200.0;
  return vec2(range.g, range.r) * ${DECK_STEP_M.toFixed(1)};
}

// The deck's looks at a place, over so many metres of it: asked only where the stretch is marked as having any (topsAround).
vec4 lookAt(vec2 uv, float acrossM) {
  return textureLod(uLook, uv, log2(max(acrossM / (${DECK_KIND_TEXELS}.0 * uTexelM), 1.0)));
}

${TOWER_GLSL}

// Towards the block's edges the deck fades to nothing, so where the satellite's tiles end is no line on the horizon.
float inBlock(vec2 uv) {
  return smoothstep(0.0, 0.06, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
}

/*
 * A shade of grey of the deck, painted for one afternoon, in the light there
 * is: the sun's at that height for as much of it as the sun lights
 * (sunned), the sky's for the rest. They are the storms' sun and sky, so a
 * layer is the colour of the storm standing in it: orange where a low sun
 * is on it and blue-grey in its shade, and not one pale tint all over.
 * Brightened and darkened as the storms are, along the curve they are
 * exposed by, which leaves the grey as it is in the painted light.
 */
float shadedHere = 1.0;    // set at the start: how far the picture is opened up the way this ray looks, less towards the sun
vec3 whiteHere = vec3(1.0);   // and what is white there: more for the blue than the red
float orangeHere = 1.0;    // how much less green there is in the sun's light there: what is warm is orange in a photograph, and by three colours alone a green yellow
float whiteSky = 0.3;      // and how much of that is for the sky's own light, which is given blue here: by all of it the shade was a plain blue
vec3 inLight(float shade, float heightM, float sunned) {
  vec3 light = shadedHere * mix(uSkyTone * mix(vec3(1.0), whiteHere, whiteSky), sunToneAt(heightM / 1000.0) * whiteHere * vec3(1.0, orangeHere, 1.0), ${DECK.sunShare[0]} + ${DECK.sunShare[1]} * clamp(sunned, 0.0, 1.0));
  return 1.0 - pow(vec3(1.0 - clamp(shade, 0.0, 0.995)), light);
}

/*
 * What is far off is seen through the air between: its colour turns to the
 * haze of the flight's sky at its horizon, as the ground's does to its fog,
 * and further off it is gone into it, hiding nothing. Unfaded, the
 * underside of a deck on the horizon was a band of flat grey against a
 * pale sky; and only recoloured, the deck ended in a line where it ended,
 * hundreds of kilometres off, against whatever was under it there.
 */
/*
 * How bright the underside is of cloud so deep, metres, where its cells are
 * so (cells, 0 in the seams between them to 1 under their middles), looked at
 * so near towards the sun.
 */
float underside(float deepM, float cells, float sunward) {
  float dark = clamp(log(max(deepM, 1.0) / ${DECK.underside.fromM}.0) / ${Math.log(DECK.underside.toM / DECK.underside.fromM).toFixed(4)} + ${DECK.underside.cells} * (cells - 0.65), 0.0, 1.0);
  // Short of white, which stays white however little light there is (inLight).
  return min(mix(${DECK.underside.thin}, ${DECK.underside.deep}, dark) + ${DECK.underside.sunward} * sunward * (1.0 - dark), 0.9);
}
float eyeThin = 1.0;       // set at the start: how thin the air is where the eye is, against the sea's
float sunwardHere = 0.0;   // set at the start: how near towards the sun this ray looks
vec3 hazeHere = vec3(0.0);   // set at the start: the sky low down the way this ray looks
// How much of the colour of cloud so far off and so high up is the haze's: the less the thinner the air is up there and round the eye.
float inHaze(float far, float heightM) {
  return 1.0 - exp(-far / ${DECK.hazeM}.0 * 0.5 * (exp(-max(heightM, 0.0) / ${DECK.hazeThinsM}.0) + eyeThin));
}
vec3 hazed(float shade, float far, float heightM, float sunned) {
  return mix(inLight(shade, heightM, sunned), hazeHere, inHaze(far, heightM));
}
// Cirrus: ice throws the sun's light mostly onwards, so it is brightest round the sun (iceHere, set at the start) however little the picture is opened up there.
float iceHere = 1.0;
float glowHere = 0.0;      // and how much of the sun's own glare comes through it there
float iceSunned = 1.0;     // and how much of its light is the sun's: round a low sun most, and some way from it the blue sky's
vec3 veiled(float far, float heightM) {
  float cloud = shadedHere;
  shadedHere = iceHere;
  whiteSky = 0.8;
  vec3 colour = hazed(${DECK.veil}, far, heightM, iceSunned);
  whiteSky = 0.3;
  shadedHere = cloud;
  vec3 sun = sunToneAt(heightM / 1000.0) * whiteHere;
  float whole = max(sun.r, max(sun.g, sun.b));
  // With no sun or moon on it, it is no darker than the night behind it: what light there is comes through it.
  colour = mix(max(colour, 0.7 * hazeHere), colour, smoothstep(0.02, 0.2, whole));
  if (glowHere < 0.004) return colour;
  sun /= max(whole, 1e-4);
  return mix(colour, mix(sun, vec3(1.0), 0.35 + 0.5 * glowHere), glowHere);
}
float faded(float far) {
  return exp(-far / ${DECK.fadeM}.0);
}

/*
 * The deck at a place (uv) looked up at lod, as a ray far off there sees
 * it: its slab's base and top (slabSpan), where the whole cloud begins there, how much of it is cloud that
 * hides what is behind it, the whole cloud's top there, and how far that
 * stands over the tops round it, -1 to 1. Cirrus is a layer of its own.
 */
struct Slab { float base; float top; float floor; float cover; float crown; float standing; float apart; };
Slab slabAt(vec2 uv, float lod, float away) {
  vec2 cell = deckAt(uv, lod).rg;
  float crown = deckTop(cell);
  float around = deckTop(splineAt(uv, floor(lod) + 2.0).rg);
  vec2 kind = texture(uKind, uv).rg;
  float heaped = deckHeaped(kind);
  float top = around > 0.0 ? deckCrown(crown, around, heaped) : crown;
  float base = deckFloor(top, around > 0.0 ? around : top, uStation, heaped, deckLow(top));
  vec2 span = slabSpan(cell, base, top, lod);
  float cover = cell.g * inBlock(uv) * faded(away);
  float standing = clamp((crown - around) / 600.0, -1.0, 1.0);
  return Slab(span.x, span.y, base, cover, top, standing, heaped * deckBroken(kind));
}

/*
 * How far a storm so high up at a place is in a layer from base to top, 0 to
 * 1: some way under it already, by share of JOINS.underM, and hardly over it.
 */
float joined(float h, float base, float top, float share, float ragged) {
  return smoothstep(base - share * ${JOINS.underM}.0, base, h + share * ragged) * (1.0 - smoothstep(top, top + ${JOINS.overM}.0, h));
}
/*
 * How much of the sun high cloud takes from what is under it, by how thick it
 * is (the looks' first): the lower the sun, the longer its way through. By how
 * much is seen through it from straight under, a storm in an overcast stood
 * in a red evening sun.
 */
float slantwise(float thick, vec3 sunWay) {
  // The thinnest takes some too: a tenth from straight above.
  return 1.0 - pow(0.9 * (1.0 - min(thick, 0.99)), clamp(0.5 / max(sunWay.z, 0.02), 1.0, 6.0));
}
/* And how much both layers do, by how much of each is on the way: where one takes over from the other neither is whole, and the sun came between. */
float lidded(float over) { return smoothstep(0.4, 0.9, over); }
/*
 * How much of the haze on the way to a storm is out of the sun, 0 to 1: from
 * three places on that way and the storm's own (shade). By the storm's alone,
 * one that stood under a gap far off was seen through sunlit haze from under
 * an overcast. The layers are taken as high as they are at the storm.
 */
float hazeShade(vec3 p, vec3 way, float away, vec3 sunWay, vec2 across, float crown, float sheet, float shade) {
  float all = shade;
  for (int k = 0; k < 3; k += 1) {
    vec3 q = p - way * away * (0.2 + 0.3 * float(k));
    float h = metres(q), over = 0.0;
    if (h < crown) {
      vec2 there = q.xy + sunWay.xy * min((crown - h) / max(sunWay.z, 0.02), ${JOINS.sunwardM}.0) * across;
      over += textureLod(uDeck, there, 2.0).g * inBlock(there);
    }
    if (uCirrus > 0.0 && h < sheet) {
      vec2 there = q.xy + sunWay.xy * min((sheet - h) / max(sunWay.z, 0.02), ${JOINS.sunwardM}.0) * across;
      over += slantwise(lookAt(there, 0.0).r, sunWay) * textureLod(uDeck, there, 2.0).a * inBlock(there);
    }
    all += lidded(over);
  }
  return all / 4.0;
}
/*
 * A storm's colour with so much of the sun taken off it by a deck between the
 * two: off the cloud (shade, 0 to 1), and off the haze in front of it (dull,
 * hazeShade). A far storm is mostly haze, which glows red towards a low sun,
 * and under a whole overcast it stood there pink. The haze is taken out of
 * the colour as it was put in (light.ts), and laid again as it is with no sun
 * on it.
 */
vec3 unsunned(vec3 own, vec3 look, vec3 sunWay, float away, float h, float lit, float shade, float dull) {
  float share = uAired ? airedShare(away / 1000.0, max(metres(uEye), 0.0) / 1000.0, h / 1000.0) : hazedShare(away / 1000.0);
  vec3 haze = uSkyHaze + uHazeGlow * pow(max(dot(look, sunWay), 0.0), 4.0);
  // The storms are exposed as they are drawn (cellVolumeLayer.ts), and the haze is light from before that.
  vec3 light = -log(1.0 - min(own, vec3(0.995))) / ${SKY_EXPOSURE};
  vec3 cloud = 1.0 - exp(-${SKY_EXPOSURE} * max(light - share * haze, vec3(0.0)));
  vec3 sunless = min(inLight(${DECK.under}, h, 0.0) / max(inLight(lit, h, 1.0), vec3(0.01)), vec3(1.0));
  cloud *= mix(vec3(1.0), sunless, ${JOINS.shades} * shade);
  light = -log(1.0 - cloud) / ${SKY_EXPOSURE} + share * mix(haze, uHazeShade, dull);
  return 1.0 - exp(-${SKY_EXPOSURE} * light);
}
/*
 * The storm where this ray meets it, at a place (p) so far off (away, metres),
 * as it is with the deck round and over it (JOINS): the colour of the deck's
 * underside where it goes up into that, so that there is no line where the
 * one hides the other, and out of the sun where the deck is over it that way.
 * lit is how bright the deck's top is. True where that changed anything.
 */
bool joinStorm(vec3 p, vec3 way, float away, float lit) {
  if (min(p.x, p.y) < 0.0 || max(p.x, p.y) > 1.0) return false;
  float h = metres(p);
  vec2 across = 1.0 / (vec2(textureSize(uDeck, 0)) * uTexelM);
  vec2 patchAt = p.xy / across / ${JOINS.patchM}.0;
  float ragged = ${JOINS.raggedM}.0 * (0.65 * noise(patchAt + h / ${JOINS.patchM}.0) + 0.35 * noise(patchAt * 2.7 - h / 1300.0 + 11.0));
  vec3 own = storm.rgb / storm.a;
  vec3 sunWay = normalize(vec3(uSun.x, -uSun.y, uSun.z));
  Slab slab = slabAt(p.xy, 0.0, 0.0);
  float around = 0.0;
  float sheet = uCirrus > 0.0 ? sheetM(p.xy, around) : 0.0;

  // Out of the sun, where the light would have to come through either layer.
  float over = 0.0;
  // With none of the lower over it, as high as that is round about: the way to a low sun goes under a veil and through what is beside it.
  float crown = slab.cover > 0.0 ? slab.crown : deckTop(textureLod(uDeck, p.xy, 5.0).rg);
  if (h < crown) {
    vec2 there = p.xy + sunWay.xy * min((crown - h) / max(sunWay.z, 0.02), ${JOINS.sunwardM}.0) * across;
    over += splineAt(there, 0.0).g * inBlock(there);
  }
  if (uCirrus > 0.0 && h < sheet) {
    vec2 there = p.xy + sunWay.xy * min((sheet - h) / max(sunWay.z, 0.02), ${JOINS.sunwardM}.0) * across;
    over += slantwise(lookAt(there, 0.0).r, sunWay) * splineAt(there, ${DECK.sheetLod}.0).a * inBlock(there);
  }
  float open = 1.0 - lidded(over);
  float dull = hazeShade(p, way, away, sunWay, across, crown, sheet, 1.0 - open);
  vec3 colour = max(1.0 - open, dull) > 0.0 ? unsunned(own, normalize(inMetres(way, uEye)), sunWay, away, h, lit, 1.0 - open, dull) : own;

  // How bright this place of it is against the deck's underside: what is left of its puffs on the way.
  float relief = clamp(dot(colour, vec3(0.33)) / max(dot(hazed(${DECK.under}, away, h, 0.3), vec3(0.33)), 0.01), 0.75, 1.15);

  // Into the deck of water, lit as that is: near the eye as a heap in it is, a little way in (nearCloud), and beyond as its slab.
  const float BEFORE[${JOINS.before.length}] = float[](${JOINS.before.map(f).join(", ")});
  float into = 0.0, deckH = h, deckAway = away;
  for (int k = 0; k < ${JOINS.before.length}; k += 1) {
    if (BEFORE[k] > 0.8 * away) break;
    vec3 q = p - way * BEFORE[k];
    if (min(q.x, q.y) < 0.0 || max(q.x, q.y) > 1.0) break;
    float qh = metres(q);
    Slab there = slabAt(q.xy, 0.0, 0.0);
    float joins = mix(joined(qh, there.floor, there.crown, 1.0, ragged),
      ${JOINS.apart} * joined(qh, there.floor, there.crown, ${f(JOINS.apartM / JOINS.underM)}, ragged), there.apart);
    float share = joins * there.cover * (1.0 - BEFORE[k] / ${JOINS.fades}.0);
    if (share > into) {
      into = share;
      slab = there;
      deckH = qh;
      deckAway = away - BEFORE[k];
    }
  }
  if (into > 0.0) {
    float up = clamp((deckH - slab.floor) / max(slab.crown - slab.floor, 1.0), 0.0, 1.0);
    float shaped = (1.0 - smoothstep(${f(DECK_NEAR_M * DECK_NEAR_EASE)}, ${f(DECK_NEAR_M)}, deckAway)) * (0.3 + 0.7 * deckHeaped(texture(uKind, p.xy).rg));
    float sided = clamp(0.62 + 0.3 * up, 0.0, 1.0);
    vec3 deck = hazed(mix(mix(${DECK.under}, lit, smoothstep(0.0, 1.0, up)), mix(${DECK.under} - 0.12, lit, sided), shaped),
      deckAway, clamp(deckH, slab.floor, slab.crown), mix(smoothstep(0.0, 1.0, up), sided, shaped)) - shaped * (1.0 - sided) * vec3(0.05, 0.02, -0.02);
    colour = mix(colour, deck * mix(1.0, relief, ${JOINS.relief} * (1.0 - into)), into);
  }
  // And into the thick high cloud.
  if (around > 0.0) {
    vec4 look = lookAt(p.xy, 0.0);
    float deeper = deeperBy(look, around);
    float base = sheet - HALF_VEIL_M - deeper;
    float up = clamp((h - base) / (2.0 * HALF_VEIL_M + deeper), 0.0, 1.0);
    into = joined(h, base, sheet + HALF_VEIL_M, 1.0, ragged);
    vec3 deck = hazed(thickShade(look, up, lit, 1.0, around), away, clamp(h, base, sheet + HALF_VEIL_M), smoothstep(0.0, 1.0, up));
    colour = mix(colour, deck * mix(1.0, relief, ${JOINS.relief} * (1.0 - into)), into * look.r * smoothstep(0.3, 0.9, around) * inBlock(p.xy));
  }
  storm.rgb = colour * storm.a;
  return any(greaterThan(abs(colour - own), vec3(0.002)));
}

/*
 * What a step met, laid behind what the ray has gathered so far, front to
 * back: the solid deck (a) and cirrus (b), each with how much it hides, its
 * colour, and where along the step it is (0 to 1), in the order the ray
 * meets them; where they are met at much the same place, blended between
 * the two orders, or the colour would jump where they change places. Where
 * the ray's depth is, for the ground to hide it, is the last thing met
 * before much was hidden: at the first wisp near the eye, a hill in front of
 * the cloud was drawn over by the cloud behind it.
 */
void lay(inout Gathered onto, float a, vec3 aColour, float aAt, vec3 aHit, float b, vec3 bColour, float bAt, vec3 bHit) {
  float both = 1.0 - (1.0 - a) * (1.0 - b);
  if (both <= 0.0) return;
  vec4 clip = uForward * vec4(a > 0.0 && (b <= 0.0 || aAt <= bAt) ? aHit : bHit, 1.0);
  float open = 1.0 - onto.paint.a;
  onto.way += open * both * wayKept(clip.w * uWayKm);
  if (wayKept(clip.w * uWayKm) < frontAt) onto.front += open * both;
  if (deckHides() < 0.25) {
    gl_FragDepth = mix(uDepthRange.x, uDepthRange.y, clamp(0.5 + 0.5 * clip.z / clip.w, 0.0, 1.0));
  }
  vec3 aFirst = a * aColour + (1.0 - a) * b * bColour;
  vec3 bFirst = b * bColour + (1.0 - b) * a * aColour;
  onto.paint += open * vec4(mix(bFirst, aFirst, smoothstep(-0.1, 0.1, bAt - aAt)), both);
}

/*
 * A haze over a stretch of a ray, from one place to another so high, so long
 * and beginning so far off, laid behind what the ray has gathered: so much of it (its
 * looks there), in a layer under top as deep and as clear as kind says
 * (metres deep, metres seen through, and its shade), of a colour. It is
 * where the stretch comes into the layer, for the ground to hide it, where
 * nothing nearer is.
 */
void layHaze(vec3 from, vec3 to, float fromM, float toM, float lengthM, float away, float amount, float top, vec3 kind, vec3 tint) {
  if (amount <= 0.0 || top <= 0.0) return;
  vec2 part = between(fromM, toM, top - kind.x - ${f(HAZE.softM)}, top + ${f(HAZE.softM)});
  if (part.y <= part.x) return;
  float through = layerMean(fromM, toM, top - kind.x, top, ${f(HAZE.softM)}) * lengthM;
  /* How far off the stretch comes into the layer: it fades and is coloured as
     what is there, not as the stretch's middle, or each stretch of a ray
     through the one layer was another colour, in bands. And the less of it
     there is far off, not the less it hides: one stretch through all of it
     let more through than two, a pale line where a ray had only the one. */
  away += part.x * lengthM;
  float hides = min(1.0 - exp(-amount * faded(away) * through / kind.y), ${HAZE.most});
  if (hides <= 0.0) return;
  vec3 hit = mix(from, to, part.x);
  vec3 colour = mix(inLight(kind.z, clamp(mix(fromM, toM, part.x), top - kind.x, top), 1.0) * tint, hazeHere, inHaze(away, top));
  float behind = behindStorm(kmTo(hit), kmTo(mix(from, to, part.y)));
  vec4 clip = uForward * vec4(hit, 1.0);
  if (deckHides() <= 0.0) gl_FragDepth = mix(uDepthRange.x, uDepthRange.y, clamp(0.5 + 0.5 * clip.z / clip.w, 0.0, 1.0));
  float open = 1.0 - nearer.paint.a, share = shareOf(hides, 1.0 - behind);
  nearer.way += open * share * wayKept(clip.w * uWayKm);
  bool before = wayKept(clip.w * uWayKm) < frontAt;
  if (before) nearer.front += open * share;
  nearer.paint += open * share * vec4(colour, 1.0);
  open = 1.0 - beyond.paint.a;
  share = shareOf(hides, behind);
  beyond.way += open * share * wayKept(clip.w * uWayKm);
  if (before) beyond.front += open * share;
  beyond.paint += open * share * vec4(colour, 1.0);
}
// All the hazes of a stretch, by the deck's looks there.
void layHazes(vec3 from, vec3 to, float fromM, float toM, float lengthM, float away, vec4 look) {
  // Whichever is lower first for a ray going up, and last for one going down.
  bool dustFirst = (uHazeM.x < uHazeM.y) == (toM > fromM);
  if (dustFirst) layHaze(from, to, fromM, toM, lengthM, away, look.b, uHazeM.x, vec3(${f(DECK_DUST.depthM)}, ${f(DECK_DUST.seenM)}, ${HAZE.dust.shade}), ${HAZE.dust.tint});
  layHaze(from, to, fromM, toM, lengthM, away, look.a, uHazeM.y, vec3(${f(DECK_ASH.depthM)}, ${f(DECK_ASH.seenM)}, ${HAZE.ash.shade}), ${HAZE.ash.tint});
  if (!dustFirst) layHaze(from, to, fromM, toM, lengthM, away, look.b, uHazeM.x, vec3(${f(DECK_DUST.depthM)}, ${f(DECK_DUST.seenM)}, ${HAZE.dust.shade}), ${HAZE.dust.tint});
}
/*
 * The deck's looks for a stretch of a ray going so far across the deck: where
 * it is in the hazes' layers, or at its middle where it is in neither. Looked
 * up at the stretch's middle, a long one had the haze of a place its part in
 * the layer was nowhere near: a band of clear sky across a plume.
 */
vec4 hazeLook(vec3 from, vec3 to, float fromM, float toM, float acrossM) {
  float low = min(uHazeM.x > 0.0 ? uHazeM.x - ${f(DECK_DUST.depthM)} : 1e6, uHazeM.y > 0.0 ? uHazeM.y - ${f(DECK_ASH.depthM)} : 1e6);
  vec2 part = between(fromM, toM, low - ${f(HAZE.softM)}, max(uHazeM.x, uHazeM.y) + ${f(HAZE.softM)});
  if (part.y <= part.x) part = vec2(0.0, 1.0);
  vec3 at = mix(from, to, 0.5 * (part.x + part.y));
  return lookAt(at.xy, acrossM * (part.y - part.x)) * inBlock(at.xy);
}
// What they tint the cloud they are in by.
vec3 stained(vec4 look) {
  return mix(vec3(1.0), ${HAZE.dust.tint}, ${HAZE.dust.stains} * look.b) * mix(vec3(1.0), ${HAZE.ash.shade} * ${HAZE.ash.tint}, ${HAZE.ash.stains} * look.a);
}

/*
 * How much more of an even veil of ice is seen in the ring it makes round
 * the sun: light bent by the crystals' faces, none of it by less than the
 * ring's inner edge, which is why that is the sharp one. And in the two
 * sundogs on the ring, left and right of a sun that is not high: flat
 * crystals falling level bend it sideways only. They stand a little
 * outside the ring the higher the sun is, and are gone with it high.
 */
float halo(vec3 way, vec2 kind) {
  // As tall as the map draws the world, as the sun itself is placed.
  vec3 drawn = normalize(way * vec3(1.0, 1.0, ${f(VERTICAL_SCALE)}));
  vec3 sun = normalize(vec3(uSun.x, -uSun.y, uSun.z));
  float off = degrees(acos(clamp(dot(drawn, sun), -1.0, 1.0))) - ${DECK.halo.deg}.0;
  float ring = off < 0.0 ? exp(-off * off / 0.5) : exp(-off * off / 5.0);
  float high = degrees(asin(clamp(sun.z, -1.0, 1.0)));
  float dogs = 0.0;
  if (uDogs > 0.0 && high > -2.0 && high < ${DECK.halo.dogsTo}.0 && length(sun.xy) > 1e-3) {
    float apart = radians(${DECK.halo.deg}.0 + 0.003 * high * high);
    float level = length(sun.xy);
    float turn = acos(clamp((cos(apart) - sun.z * sun.z) / (level * level), -1.0, 1.0));
    for (float side = -1.0; side <= 1.0; side += 2.0) {
      float c = cos(turn * side), s = sin(turn * side);
      vec3 dog = vec3(mat2(c, s, -s, c) * sun.xy, sun.z);
      float away = degrees(acos(clamp(dot(drawn, dog), -1.0, 1.0)));
      dogs += exp(-away * away / 3.0);
    }
    dogs *= 1.0 - smoothstep(${DECK.halo.dogsTo}.0 - 20.0, ${DECK.halo.dogsTo}.0, high);
  }
  return (ring + ${DECK.halo.dogs} * dogs) * (1.0 - smoothstep(0.1, 0.7, kind.x)) * smoothstep(0.7, 1.0, kind.y);
}

// Which ninth of a step this pixel's samples are shifted by: another for each of any three by three.
float shifted() {
  ivec2 at = (ivec2(gl_FragCoord.xy) * int(uWeave.z) + ivec2(uWeave.xy)) % 3;
  return fract((float((at.x * 3 + at.y * 4 + (at.y / 2) * 3) % 9) + 0.5) / 9.0 + uStagger);
}

/*
 * The cloud within DECK_NEAR_M of the eye, cut into its shapes
 * (flight/deckShape.ts) and gathered sample by sample: what an aircraft
 * flies among, into and out of. Further off, and the more of it the further,
 * it is the slab the deck is drawn as beyond, so the one becomes the other
 * with no edge between.
 *
 * How far inside the cloud a place is says how far off the cloud is from
 * outside it, so the steps are long through clear air and short at its
 * edge: in steps all of a length, what lay level with the eye was cut into
 * terraces. The samples stand a ninth of a step apart from one pixel to the
 * next, over each three by three, which laying the picture over the map
 * averages (LAY_FRAGMENT).
 *
 * start and way are the ray's beginning from the eye and its direction,
 * metres; reach how far it goes through it, metres. Answers how far it got.
 */
float nearCloud(vec3 start, vec3 way, float reach, float pixel, float lit) {
  // Between which heights there is any cloud round here, and where along the ray those are.
  bool marked;
  vec2 tops = topsAround(uEye.xy, ${f(DECK_NEAR_M / 2)}, marked);
  vec2 wet = tops.y > 0.0 ? vec2(deckBase(tops.x, uStation) - 250.0, tops.y + 250.0) : vec2(1e6, -1e6);
  bool iced = splineAt(uEye.xy, 5.0).a > 0.002;
  vec2 iceBand = vec2(${f(DECK_ICE_M - DECK_DEPTHS[DECK_DEPTHS.length - 1].depthM - 300)}, uBlock.z * ${f(DECK_CEILING_M)} + 250.0);
  // Thick cloud goes deeper under its top than a veil.
  if (marked) iceBand.x -= ${f(THICK.deeperM[0] + THICK.deeperM[1])};
  // And a storm's body under an anvil stands from far under it.
  bool towers = towered;
  if (towers) {
    iceBand.x = min(iceBand.x, ${f(TOWER.baseM - TOWER.softM)});
    float eyeM = metres(uEye);
    vec3 tower = towerAt(uEye.xy, eyeM, lookAt(uEye.xy, 0.0));
    eyeInTower = smoothstep(0.0, 0.5, tower.x) * smoothstep(${f(TOWER.baseM - TOWER.softM)}, ${f(TOWER.baseM + TOWER.softM)}, eyeM)
      * (1.0 - smoothstep(tower.y - ${f(TOWER.softM)}, tower.y + ${f(TOWER.softM)}, eyeM));
  }
  if (!iced) iceBand = vec2(1e6, -1e6);
  vec2 band = vec2(min(wet.x, iceBand.x), max(wet.y, iceBand.y));
  if (band.y <= band.x) return reach;
  float perBox = upward(uEye);
  float h0 = uEye.z * perBox + start.z;
  vec2 part = between(h0, h0 + way.z * reach, band.x, band.y);
  if (part.y <= part.x) return reach;
  part *= reach;
  // A bubble of clear air round the aircraft (flight/bubble.ts): the cloud begins where the ray leaves it, and a ray
  // from an eye outside it goes through it (gap) in one step.
  float wallAt = -1.0;
  vec2 gap = vec2(0.0);
  if (uBubble.w > 0.0) {
    // Round as it is drawn, which is taller than it is.
    vec3 tall = vec3(1.0, 1.0, ${f(VERTICAL_SCALE)});
    vec3 out_ = (start - uBubble.xyz) * tall, along = way * tall;
    float a = dot(along, along), b = dot(out_, along), within = b * b - a * (dot(out_, out_) - uBubble.w * uBubble.w);
    if (within > 0.0 && (sqrt(within) - b) / a > part.x) {
      wallAt = (sqrt(within) - b) / a;
      if ((-sqrt(within) - b) / a <= part.x) part.x = wallAt;
      else gap = vec2((-sqrt(within) - b) / a, wallAt);
      if (part.y <= part.x) return reach;
    }
  }
  vec2 across = 1.0 / (vec2(textureSize(uDeck, 0)) * uTexelM);
  float shift = shifted();
  vec3 sunWay = normalize(vec3(uSun.x, -uSun.y, uSun.z));
  float finest = ${DECK.nearest[0]}.0 * ${DECK.nearSteps}.0 / uNearSteps;
  float d = part.x + shift * (finest + ${DECK.nearest[1]} * part.x);
  float was = part.x;
  // How thick the cloud was a step back: a step hides what the mean of its two ends does, not what the one it happened to land on does, or thin cloud showed where each ray's steps fell, in rings.
  float thickWas = 0.0;
  vec3 entered = vec3(-2.0);
  float kmWas = kmTo(uEye + vec3((start.xy + way.xy * was) * across, (start.z + way.z * was) / perBox));
  for (float i = 0.0; i < uNearSteps; i += 1.0) {
    if (d >= part.y) return reach;
    vec3 rel = start + way * d;
    vec3 p = uEye + vec3(rel.xy * across, rel.z / perBox);
    if (min(p.x, p.y) < 0.0 || max(p.x, p.y) > 1.0) return reach;
    float km = kmTo(p);
    if (hiddenAt(km) > 0.985) return reach;
    if (d > gap.x && d < gap.y) {
      was = d;
      kmWas = km;
      thickWas = 0.0;
      entered = vec3(-2.0);
      d = gap.y + finest;
      continue;
    }
    float h = metres(p);
    // In the clear air between the two layers, straight on to the next: stepped through, a ray down from high up had no steps left for the cloud.
    if ((h < wet.x || h > wet.y) && (h < iceBand.x || h > iceBand.y)) {
      float next = way.z < 0.0 ? wet.y - h : iceBand.x - h;
      was = d;
      kmWas = km;
      thickWas = 0.0;
      entered = vec3(-2.0);
      d += max(next / (abs(way.z) < 1e-4 ? 1e-4 : way.z), 0.0) + finest;
      continue;
    }
    vec4 both = splineAt(p.xy, 0.0);
    vec4 kinds = texture(uKind, p.xy);
    // Its cloud of water, in two storeys where its tops jump (lib/cloudStoreys.ts), and as one again by where the deck beyond has it as one.
    vec4 storeys = vec4(both.rg, 0.0, 0.0);
    if (uStoreyed && both.g > 0.0) {
      storeys = mix(splineOf(uStorey, p.xy, 0.0), storeys, smoothstep(${f(DECK_NEAR_M * 0.75)}, ${f(DECK_NEAR_M * 0.98)}, d));
    }
    // The shortest step worth taking here, and the longest that does not go over a cloud's edge unseen.
    float shortest = finest + ${DECK.nearest[1]} * d;
    float stride = min(shortest * 3.0 + 0.03 * d, 1200.0);
    // Through a veil of ice, so many to it: it is thin cloud, and worked out over the step.
    float around = 0.0;
    float sheet = both.a > 0.02 ? sheetM(p.xy, around) : 0.0;
    vec4 look = marked && both.a > 0.02 ? lookAt(p.xy, 0.0) : vec4(0.0);
    float deeper = deeperBy(look, around);
    if (both.a > 0.02 && h - sheet < ${f(DECK.veilM / 2 + DECK.veilSoftM)} + stride && sheet - h < ${f(DECK.veilM / 2 + DECK.veilSoftM)} + stride + deeper) {
      stride = min(stride, max(shortest * 3.0, 350.0));
    }
    bool under = towers && look.g > ${TOWER.within} && h > ${f(TOWER.baseM - TOWER.softM)} - stride && h < sheet + ${f(DECK.veilM / 2 + TOWER.domeM + TOWER.softM)} + stride;
    if (under) stride = min(stride, max(shortest * 3.0, 350.0));
    float edge = inBlock(p.xy) * faded(d);

    float solid = 0.0, thick = 0.0;
    vec3 solidColour = vec3(0.0), solidHit = p;
    // Also as the steps run out, or where they did was an edge.
    float slab = max(smoothstep(${f(DECK_NEAR_M * DECK_NEAR_EASE)}, ${f(DECK_NEAR_M)}, d), smoothstep(0.65, 0.95, i / uNearSteps));
    vec3 at = uEyeM + rel;
    float span = max(shortest, d * pixel);
    // Of the two storeys, the one there is more cloud of here is the one seen: its form, and how far inside it this is.
    Form form;
    float inside = -1e6, longest = stride;
    vec2 lower = vec2(0.0);
    bool reached = false;
    for (int storey = 0; storey < 2; storey += 1) {
      vec2 cell = storey == 0 ? storeys.rg : storeys.ba;
      if (cell.g <= 0.02) continue;
      float crown = deckTop(cell);
      vec4 wide = uStoreyed ? textureLod(uStorey, p.xy, ${f(DECK_AROUND_LOD)}) : textureLod(uDeck, p.xy, ${f(DECK_AROUND_LOD)});
      float around = deckTop(storey == 0 ? wide.rg : wide.ba);
      Form its = deckForm(crown, around > 0.0 ? around : crown, uStation, cell.g, kinds.rg, lower);
      lower = vec2(crown, smoothstep(${f(STOREY_COVER[0])}, ${f(STOREY_COVER[1])}, cell.g));
      float top = its.base + its.thick;
      // Over and under all of it, how far it is to it.
      float off = max(its.base - 220.0 - h, h - top - 220.0);
      if (off > 0.0) {
        stride = min(stride, clamp(off / max(abs(way.z), 0.02) * 0.8, shortest, longest));
        continue;
      }
      vec2 slabbed = slabSpan(cell, its.base, top, 0.0);
      float within = mix(deckInside(its, at, h, span), min(slabbed.y - h, h - slabbed.x), slab);
      float soft = mix(its.soft, ${2 * DECK.softM}.0, slab);
      // To its edge from outside, and through the thin of it, in short steps; deep in, in longer.
      float fringe = its.fringe * (1.0 - slab) * ${f(DECK_FRINGE_OUT)};
      stride = min(stride, within < -fringe ? clamp(-0.45 * (within + fringe), shortest, longest)
        : shortest * (1.0 + max(within - fringe * ${f(DECK_FRINGE_IN / DECK_FRINGE_OUT)}, 0.0) / soft));
      // The slab hides no more than its cover of what is behind it, as it does beyond (main), or where that begins was an edge.
      float deep = max(slabbed.y - slabbed.x, 1.0);
      float slabPerM = -log(1.0 - min(cell.g * (1.0 - exp(-deep / ${DECK.solidM}.0)), 0.999)) * (abs(way.z) / deep + sqrt(1.0 - way.z * way.z) / uTexelM);
      float share = clamp(within / soft + 0.5 * slab, 0.0, 1.0);
      if (slab < 1.0) share = mix(deckThick(its, within, at, span), share, slab);
      float dense = mix(its.perM, slabPerM, slab) * share;
      if (!reached || dense > thick || (dense == thick && within > inside)) {
        form = its;
        inside = within;
      }
      thick = max(thick, dense);
      reached = true;
    }
    if (reached && thick + thickWas > 0.0) {
      solid = (1.0 - exp(-0.5 * (thick + thickWas) * (d - was))) * edge;
      // Met where the ray went into it, not where it was looked at: under fog, that could be in the ground, which then hid the fog.
      float back = min(d - was, inside / max(abs(way.z), 0.1));
      solidHit = p - vec3(way.xy * across, way.z / perBox) * back;
      // Far off, where a step is as long as fog is deep, where it went in the step before counts.
      if (entered.z > -1.0 && shortest > 100.0) solidHit = entered;
      /* Lit by how much cloud the sun's light has come through to it: none
         at the edge towards the sun and in the thin of it, most of it
         gone deep in and on the far side. That, and not which way a
         face looks, is what makes it a cloud's light and not a solid's:
         thin edges glow, and what is thick is grey from below. */
      float sunny = 0.5;
      if (slab < 1.0 && solid * (1.0 - hiddenAt(km)) > 0.02) {
        vec3 sunward = sunWay * ${DECK.sunM}.0;
        float beyond = deckInside(form, at + sunward, h + sunward.z, max(span, 60.0));
        float through = beyond > 0.0
          ? ${DECK.sunM}.0 * (inside > 0.0 ? 1.0 : beyond / (beyond - inside)) + beyond
          : (inside > 0.0 ? ${DECK.sunM}.0 * inside / (inside - beyond) : 0.0);
        sunny = 0.55 * exp(-through / ${DECK.litM[0]}.0) + 0.45 * exp(-through / ${DECK.litM[1]}.0);
      }
      float up = clamp((h - form.base) / form.thick, 0.0, 1.0);
      // The cells it is made of, as its heaps stand where it has any (deckInside).
      // And a sheet's thicker and thinner stretches, which are of all sizes and drawn out along the wind.
      float cells = 0.0;
      if (up < 1.0) {
        vec3 column = vec3(at.xy, at.z * 0.35);
        /* In two sizes, kilometres across and hundreds of metres. Turned and drawn out by whole numbers only: the
           eye's place is kept as where it is in one repeat, and by any others all of it jumped as that began again. */
        float broad = deckNoise(vec3(at.x, at.x + 3.0 * at.y, column.z), ${f(DECK_REPEAT_M)}, 3.0 * span).b;
        float small = deckNoise(vec3(3.0 * at.x - at.y, 2.0 * at.x + 5.0 * at.y, 3.0 * column.z) + 911.0, ${f(DECK_REPEAT_M)}, 5.0 * span).b;
        cells = smoothstep(0.28, 0.72, 0.58 * broad + 0.42 * small);
        // Heaps apart from one another are dark in their middles. A deck they close has no such pattern: its thin places are where it is thin.
        if (form.heaped * form.broken > 0.0) {
          float apart = form.low < 0.5 ? deckNoise(column, ${f(DECK_REPEAT_M / 4)}, span).g : deckNoise(column, ${f(DECK_REPEAT_M / 2)}, span).g;
          cells = mix(cells, 0.4 * (1.0 - smoothstep(0.05, 0.75, apart)) + 0.6 * cells, form.heaped * form.broken);
        }
      }
      float below = underside(form.thick, mix(cells, 0.5, slab), sunwardHere);
      float shade = mix(below, lit, smoothstep(0.0, 1.0, up));
      // A heap has a lit side and a shaded one; a sheet's light comes through it from over it alike.
      // And under a deck that is closed there is no sun: what comes through its thin places is spread out in them. Lit as an edge is, every
      // corner between its evenly spaced pads was a pale fleck.
      sunny *= mix(clamp(1.4 * up - 0.2, 0.0, 1.0), 1.0, form.broken);
      float sided = clamp(0.2 * up + 0.95 * sunny - 0.04, 0.0, 1.0);
      float shaped = mix(below - 0.1, lit, sided);
      float own = (1.0 - slab) * (0.3 + 0.7 * form.heaped);
      // What the sun does not reach is lit by the sky, and is a little blue.
      solidColour = hazed(mix(shade, shaped, own), d, h, mix(smoothstep(0.0, 1.0, up), sided, own)) - own * (1.0 - sided) * vec3(0.05, 0.02, -0.02);
    }

    float veil = 0.0;
    vec3 veilColour = vec3(0.0);
    if (both.a > 0.02) {
      float rise = 0.5 * stride * way.z;
      float over = layerMean(h - rise, h + rise,
        sheet - ${(DECK.veilM / 2).toFixed(1)} - deeper, sheet + ${(DECK.veilM / 2).toFixed(1)}, ${DECK.veilSoftM}.0);
      if (over > 0.0) {
        // Deep cloud has the fibres of the sheet straight over each place: followed along the ray, a deep one's were another's just over and just under level.
        vec3 on = onSheet(p.xy / across, h - sheet, way);
        if (deeper > 0.0) on = mix(on, vec3(p.xy / across, 0.0), min(deeper / ${THICK.plumbM}.0, 1.0));
        vec2 here = cirrus(on.xy, on.z, max(d * pixel, 0.5 * stride * smoothed(h - sheet, way)));
        float thin = min(CIRRUS_OPACITY * strands(here.x, kinds.ba), 0.9);
        float fray = frayed(here.y, (h - sheet + 0.5 * deeper) / (HALF_VEIL_M + 0.5 * deeper), both.a);
        float amount = cirrusShare(deckTop(both.ba)) * fray * thin * edge;
        float ring = halo(way, kinds.ba);
        veilColour = veiled(d, sheet) + vec3(0.03, 0.01, -0.02) * ring;
        if (look.r > 0.0) {
          // Thick cloud: its body hides what a veil lets through, with no ring round the sun in it, and is shaded as cloud is.
          float body = thickBody(look, fray, here.x, around);
          float up = clamp((h - sheet + HALF_VEIL_M + deeper) / (${DECK.veilM.toFixed(1)} + deeper), 0.0, 1.0);
          amount = mix(mix(cirrusShare(deckTop(both.ba)), 1.0, look.r) * thin, ${THICK.hides}, body) * fray * edge;
          ring *= 1.0 - body;
          veilColour = mix(veilColour, hazed(thickShade(look, up, lit, here.x, around), d, h, smoothstep(0.0, 1.0, up)), body);
        }
        veil = 1.0 - pow(1.0 - min(amount * (1.0 + ${DECK.halo.more} * ring), 0.95), over * stride / ${DECK.veilM.toFixed(1)});
      }
    }
    entered = solid > 0.0 ? solidHit : vec3(-2.0);
    float behind = behindStorm(kmWas, km);
    float veilBehind = behind;
    if (under) {
      // A storm's body under its anvil: cloud nothing is seen through, from its foot to its top.
      vec3 tower = towerAt(p.xy, h, look);
      float rise = 0.5 * stride * way.z;
      float hides = tower.x > 0.0
        ? (1.0 - exp(-tower.x * layerMean(h - rise, h + rise, ${f(TOWER.baseM)}, tower.y, ${f(TOWER.softM)}) * stride / ${f(TOWER.solidM)})) * edge : 0.0;
      if (hides > 0.0) {
        float up = clamp((h - ${f(TOWER.baseM)}) / max(tower.y - ${f(TOWER.baseM)}, 1.0), 0.0, 1.0);
        vec3 colour = hazed(towerShade(up, lit, tower.z), d, h, smoothstep(0.86, 1.0, up));
        float both_ = 1.0 - (1.0 - veil) * (1.0 - hides);
        float share = (1.0 - veil) * hides / both_;
        veilColour = mix(veilColour, colour, share);
        veilBehind = mix(behind, towerBehind(behind, km), share);
        veil = both_;
      }
    }
    if (wallAt >= 0.0 && d >= wallAt) {
      // Where it is pressed against the bubble the cloud takes a little of the film's cold light: its wall is seen as one.
      float wall = ${BUBBLE_WALL.light} * exp(-(d - wallAt) / (${BUBBLE_WALL.deep} * uBubble.w + ${BUBBLE_WALL.leastM}.0));
      solidColour = mix(solidColour, ${BUBBLE_WALL.colour}, wall);
      veilColour = mix(veilColour, ${BUBBLE_WALL.colour}, wall);
    }
    lay(nearer, shareOf(solid, 1.0 - behind), solidColour, 0.5, solidHit, shareOf(veil, 1.0 - veilBehind), veilColour, 0.5, p);
    lay(beyond, shareOf(solid, behind), solidColour, 0.5, solidHit, shareOf(veil, veilBehind), veilColour, 0.5, p);
    was = d;
    kmWas = km;
    thickWas = thick;
    d += stride;
  }
  return min(d, reach);
}

void main() {
  frontAt = coreFront();
  if (uNearFirst) {
    storm = texelFetch(uBefore, ivec2(gl_FragCoord.xy), 0);
    if (storm.a > 0.0) {
      // Weighed by its opacity, which it has beside it; right at the eye where it is the cockpit (cockpitMask.ts), or where nobody can say.
      vec4 far = texelFetch(uBeforeWay, ivec2(gl_FragCoord.xy), 0);
      stormWay = far.r;
      stormSeen = far.g;
      stormFront = far.b;
      float km = uWayKm > 0.0 && far.a > 0.0 ? wayOf(min(far.r / far.a, 1.0)) : 0.0;
      if (km <= 0.0 && storm.a >= 1.0 - ${HIDDEN_GLSL}) discard;
      float either = ${MEETS.share} * km + ${MEETS.km};
      meets = km > 0.0 ? vec2(km - either, km + either) : vec2(-1.0);
    }
  }
  vec3 start = cornered(uStart, vAt);
  vec3 ray = cornered(uRay, vAt);
  vec3 origin = uEye + start;
  vec3 a = -origin / ray;
  vec3 b = (vec3(1.0, 1.0, uBlock.z) - origin) / ray;
  vec3 low = min(a, b), high = max(a, b);
  float near = max(max(max(low.x, low.y), low.z), 0.0);
  float far = min(min(min(high.x, high.y), high.z), 1.0);
  if (far <= near) discard;
  vec3 rayM = inMetres(ray, uEye);
  vec3 lookWay = normalize(rayM);
  vec3 sunLies = vec3(uSun.x, -uSun.y, uSun.z);
  eyeThin = exp(-max(metres(uEye), 0.0) / ${DECK.hazeThinsM}.0);
  sunwardHere = pow(max(dot(lookWay, sunLies), 0.0), 5.0);
  float fromSun = acos(clamp(dot(lookWay, sunLies), -1.0, 1.0));
  float facing = exp(-pow(fromSun / uShadeRound.x, uShadeRound.y));
  whiteHere = mix(vec3(1.0), uWhite, facing);
  shadedHere = exp2(-uShades * facing);
  iceHere = min(shadedHere * (1.0 + ${DECK.onward} * exp(-fromSun * fromSun / 0.06)), 1.0);
  // As wide round a low sun as in a photograph of one: some five degrees of white, and a shine over three times that.
  glowHere = uGlow * (0.75 * exp(-fromSun * fromSun / 0.0050) + 0.3 * exp(-fromSun * fromSun / 0.045));
  orangeHere = 1.0 - 0.12 * uGlow * facing;
  iceSunned = 1.0 - 0.75 * uGlow * facing * (1.0 - exp(-fromSun * fromSun / 0.11));
  // The storms are as they were drawn, for a picture opened up everywhere alike.
  if (storm.a > 0.0 && meets.y > 0.0) storm.rgb = storm.a * (1.0 - pow(1.0 - clamp(storm.rgb / storm.a, 0.0, 0.995), shadedHere * mix(vec3(1.0), whiteHere, 0.5)));
  hazeHere = mix(uHaze, domeSky(vec3(lookWay.xy, max(lookWay.z, 0.02)), sunLies), uClear);
  // Under an overcast it is in the shade, and grey.
  vec4 overhead = textureLod(uDeck, uEye.xy + lookWay.xy * 12000.0 / (vec2(textureSize(uDeck, 0)) * uTexelM), 4.0);
  float roofed = smoothstep(0.7, 1.0, overhead.g) * smoothstep(0.0, 500.0, deckTop(overhead.rg) - metres(uEye));
  hazeHere = mix(hazeHere, vec3(dot(hazeHere, vec3(0.2126, 0.7152, 0.0722))) * vec3(0.97, 1.0, 1.05) * ${SHADED_HAZE}, roofed);
  // How far apart the rays of two pixels are, radians, near enough.
  vec3 besideRay = cornered(uRay, vAt + vec2(0.0, 1.0 / uViewport.y));
  float pixel = length(normalize(inMetres(besideRay, uEye)) - normalize(rayM));
  vec2 texels = vec2(textureSize(uDeck, 0));

  // How bright the deck's top is, lit by the sun from above it.
  float shift = shifted();
  float lit = min(${DECK.top} + ${DECK.sunlit} * max(uSun.z, 0.0), 1.0);
  // The storm this ray meets, where it is: as far along the ray as it says it is off.
  bool joins = false;
  if (storm.a > 0.0 && meets.x > 0.0) {
    float eyeW = (uForward * vec4(origin, 1.0)).w, rayW = (uForward * vec4(ray, 0.0)).w;
    float at = (0.5 * (meets.x + meets.y) / uWayKm - eyeW) / rayW;
    joins = joinStorm(origin + ray * at, ray / length(rayM), at * length(rayM), lit);
  }
  // The cloud near the eye first, in its shapes; then the deck from where that ends.
  float perNear = length(rayM);
  float reach = min(far, ${f(DECK_NEAR_M)} / perNear);
  /* Dust and ash near the eye: over the stretch the shapes are gathered on, in two
     halves, one laid before them and one after, and their cloud tinted by
     what the two have. Asked only in a deck that has any, and there only
     where it is marked as near. */
  bool hazy = false;
  vec4 hazeLooks[2];
  vec3 hazeMid = origin;
  float hazeFrom = near, hazeTo = 0.5 * (near + reach);
  vec4 clearNearer = vec4(0.0), clearBeyond = vec4(0.0);
  if (uHazeM.x + uHazeM.y > 0.0 && reach > near) topsAround(uEye.xy, ${f(DECK_NEAR_M / 2)}, hazy);
  if (hazy) {
    vec3 hazeStart = origin + ray * hazeFrom;
    hazeMid = origin + ray * hazeTo;
    float halfM = (hazeTo - hazeFrom) * perNear;
    vec3 hazeEnds = origin + ray * reach;
    hazeLooks[0] = hazeLook(hazeStart, hazeMid, metres(hazeStart), metres(hazeMid), halfM);
    hazeLooks[1] = hazeLook(hazeMid, hazeEnds, metres(hazeMid), metres(hazeEnds), halfM);
    layHazes(hazeStart, hazeMid, metres(hazeStart), metres(hazeMid), halfM, hazeFrom * perNear, hazeLooks[0]);
    clearNearer = nearer.paint;
    clearBeyond = beyond.paint;
  }
  near = max(near, nearCloud(inMetres(start, uEye), rayM / perNear, reach * perNear, pixel, lit) / perNear);
  if (hazy) {
    vec3 stain = stained(0.5 * (hazeLooks[0] + hazeLooks[1]));
    nearer.paint.rgb = clearNearer.rgb + (nearer.paint.rgb - clearNearer.rgb) * stain;
    beyond.paint.rgb = clearBeyond.rgb + (beyond.paint.rgb - clearBeyond.rgb) * stain;
    float hazeEnd = max(near, hazeTo);
    vec3 hazeLast = origin + ray * hazeEnd;
    layHazes(hazeMid, hazeLast, metres(hazeMid), metres(hazeLast), (hazeEnd - hazeTo) * perNear, hazeTo * perNear, hazeLooks[1]);
  }
  float was = near;
  vec3 from = origin + ray * near;
  float fromM = metres(from);
  float fromKm = kmTo(from);
  // The deck's looks where the step before ended, how much deeper the cloud there goes by them and how much ice cloud is round it; and whether that was asked.
  vec4 lookFrom = vec4(0.0);
  vec2 deepFrom = vec2(0.0);
  bool looked = false;
  for (float i = 1.0; i <= ${DECK.steps}.0; i += 1.0) {
    if (i > uSteps || far <= near || hiddenAt(fromKm) > 0.98) break;
    float share = i / uSteps;
    float t = near + (far - near) * share * share;
    vec3 to = origin + ray * t;
    float toM = metres(to);
    float toKm = kmTo(to);
    vec3 middle = 0.5 * (from + to);
    vec3 alongM = inMetres(ray, middle);
    float perT = length(alongM);
    // How long the step is, metres, how far it goes across the deck, and how upright the ray is.
    float stepM = (t - was) * perT;
    float acrossM = (t - was) * length(alongM.xy);
    float upright = max(abs(alongM.z) / perT, 0.02);
    // The tops of all the deck the step goes over: where in it the deck's slab can be.
    bool marked;
    vec2 tops = topsAround(middle.xy, acrossM, marked);

    // How far off the step is, and over how many metres a layer's top and base fade there, the deck's and cirrus's.
    float stepAway = 0.5 * (was + t) * perT;
    float deckSoft = ${DECK.softM}.0 + ${DECK.blurDeck}.0 * pixel * stepAway;
    float veilSoft = ${DECK.veilSoftM}.0 + ${DECK.blurVeil}.0 * pixel * stepAway;

    /* The solid deck: how much of it the step goes through, where the step
       can meet it at all (topsAround). A step far off goes kilometres
       across the deck, and seen from under or beside it the slab is
       somewhere else at each place along it: looked up at one place, each
       step showed the slab as it was there, a plate of cloud a step deep,
       stacked over the next step's with sky between. So the step is cut
       into pieces, the deck looked up where each begins and ends, and the
       slab taken as straight between: where one piece ends the next
       begins, and the slab along the step is one. Always the whole step,
       in as many pieces, each looked up over as much as it goes across:
       cut where it was in the deck, the pieces moved by a jump wherever
       that was looked up from the next texel, and so did the slab, a line
       across the picture. */
    float solidAt = 2.0;
    vec3 solidHit = middle;
    // What of it is in front of the storms and what is behind them, premultiplied.
    vec4 solid = vec4(0.0), solidBeyond = vec4(0.0);
    if (tops.y > 0.0) {
      vec2 part = between(fromM, toM, deckBase(tops.x, uStation) - deckSoft, tops.y + deckSoft);
      if (part.y > part.x) {
        float lod = log2(max(max(acrossM / ${DECK.pieces}.0, ${DECK.blurDeck}.0 * stepAway * pixel / upright) / uTexelM, 1.0));
        Slab begins = slabAt(from.xy, lod, was * perT);
        float sine = abs(alongM.z) / perT;
        for (float j = 0.0; j < ${DECK.pieces}.0; j += 1.0) {
          float u0 = j / ${DECK.pieces}.0, u1 = (j + 1.0) / ${DECK.pieces}.0;
          Slab ends = slabAt(mix(from, to, u1).xy, lod, mix(was, t, u1) * perT);
          float h0 = mix(fromM, toM, u0), h1 = mix(fromM, toM, u1);
          // The slab between the two, as the ray sees it: its base, and how high over it the ray goes, each straight from one end to the other.
          float thick = max(0.5 * (begins.top - begins.base + ends.top - ends.base), 1.0);
          float through = layerMean(h0 - begins.base, h1 - ends.base, 0.0, thick, deckSoft);
          float cover = 0.5 * (begins.cover + ends.cover);
          /* How much of what is behind it the cloud the piece goes through
             hides. Where only some of the place is cloud, a ray straight
             down goes through one cloud or none, and one edgewise through a
             cloud a texel across, then the next: how much it hides is
             spread over as many metres through the deck as that takes, and
             a piece hides its share of it by how many of them it goes
             through. Hiding the cover's share in each piece, a cloud one
             ended in and the next began in was counted twice: a bright
             line along where they met. */
          float onePasses = 1.0 - min(cover * (1.0 - exp(-thick / ${DECK.solidM}.0)), 0.999);
          float perM = -log(onePasses) * (sine / thick + sqrt(1.0 - sine * sine) / uTexelM);
          float hides = 1.0 - exp(-perM * through * (u1 - u0) * stepM);
          if (hides > 0.0) {
            /* How far up in the cloud the ray sees into it: where it goes
               in, and a little further along. Lit as the top near it,
               shaded as the underside near the base, both of the whole
               cloud there, where its base and top are before they close in
               towards its edge: an edge is lit as its top from over it and
               shaded as its underside from under it. Shaded by how far up
               the thinned edge itself the ray went in, the edges were lit
               from under them, a bright rim round every cloud. Where a top
               stands over the tops round it, lit a little more, so the deck
               has a shape. */
            float crown = 0.5 * (begins.crown + ends.crown);
            float base = 0.5 * (begins.floor + ends.floor);
            float into = clamp(h0, base, crown) + (toM - fromM) / max(stepM, 1.0) * 2.0 * ${DECK.solidM}.0;
            float up = clamp((into - base) / max(crown - base, 1.0), 0.0, 1.0);
            float standing = 0.5 * (begins.standing + ends.standing);
            vec3 shade = hazed(mix(underside(crown - base, 0.5, sunwardHere), lit, smoothstep(0.0, 1.0, up)) + 0.06 * standing, mix(was, t, 0.5 * (u0 + u1)) * perT, into, smoothstep(0.0, 1.0, up));
            if (solidAt > 1.0) {
              solidAt = u0;
              solidHit = mix(from, to, u0);
            }
            float behind = behindStorm(mix(fromKm, toKm, u0), mix(fromKm, toKm, u1));
            solid += (1.0 - solid.a) * shareOf(hides, 1.0 - behind) * vec4(shade, 1.0);
            solidBeyond += (1.0 - solidBeyond.a) * shareOf(hides, behind) * vec4(shade, 1.0);
          }
          begins = ends;
        }
      }
    }
    // Cirrus: as the deck, thinner, round its sheet, and streaked.
    float veil = 0.0, veilAt = 2.0, veilBehind = 0.0;
    vec3 veilColour = vec3(0.0), veilHit = middle;
    vec4 lookTo = vec4(0.0);
    vec2 deepTo = vec2(0.0);
    if (uCirrus > 0.0) {
      float around;
      float sheet = sheetM(middle.xy, around);
      /* Thick cloud goes deeper under its top than a veil: by its looks where
         the step begins and where it ends, and straight between the two, as
         the deck's slab is. Looked up once for the step, each step's cloud
         was a plate as deep as it was there, with an edge where the next
         began. Where a step ends the next begins, so each asks once. */
      if (marked && between(fromM, toM, sheet - ${f(DECK.veilM / 2 + THICK.deeperM[0] + THICK.deeperM[1])} - veilSoft, sheet + ${(DECK.veilM / 2).toFixed(1)} + veilSoft).y > 0.0) {
        if (!looked) {
          lookFrom = lookAt(from.xy, acrossM);
          deepFrom.y = splineAt(from.xy, ${DECK.sheetLod}.0).a;
          deepFrom.x = deeperBy(lookFrom, deepFrom.y);
        }
        lookTo = lookAt(to.xy, acrossM);
        deepTo.y = splineAt(to.xy, ${DECK.sheetLod}.0).a;
        deepTo.x = deeperBy(lookTo, deepTo.y);
        looked = true;
      } else {
        looked = false;
        lookFrom = vec4(0.0);
        deepFrom = vec2(0.0);
      }
      float deeper = max(deepFrom.x, deepTo.x);
      vec2 part = between(fromM, toM, sheet - ${(DECK.veilM / 2).toFixed(1)} - deeper - veilSoft, sheet + ${(DECK.veilM / 2).toFixed(1)} + veilSoft);
      if (part.y > part.x) {
        veilAt = 0.5 * (part.x + part.y);
        veilHit = mix(from, to, veilAt);
        veilBehind = behindStorm(mix(fromKm, toKm, part.x), mix(fromKm, toKm, part.y));
        float away = mix(was, t, veilAt) * perT;
        // How many metres of it each pixel there spans, longer the more edgewise it is seen, over which its tops and its streaks are smoothed: one place a pixel picks would sparkle.
        float footprint = away * pixel / upright;
        /* Looked up at a few places along the part, not the same ones from
           one pixel to the next: a step out there is tens of kilometres long,
           and one place for all of it had a small cloud in one step's place
           and not in the next row's, a comb of lines across it. */
        float amount = 0.0, ring = 0.0;
        vec3 thick = vec3(0.0);
        // Its fibres where the ray meets the sheet's middle, once for all of the part.
        vec3 wayM = alongM / perT;
        float upM = metres(veilHit) - sheet;
        vec3 on = onSheet(veilHit.xy * texels * uTexelM, upM, wayM);
        // Deep cloud has the fibres of the sheet straight over each place.
        if (deeper > 0.0) on = mix(on, vec3(veilHit.xy * texels * uTexelM, 0.0), min(deeper / ${THICK.plumbM}.0, 1.0));
        vec2 here = cirrus(on.xy, on.z, max(footprint, 0.25 * stepM * (part.y - part.x) * smoothed(upM, wayM)));
        for (float k = 0.0; k < ${DECK.pieces}.0; k += 1.0) {
          vec3 at = mix(from, to, mix(part.x, part.y, (k + shift) / ${DECK.pieces}.0));
          vec2 cell = deckAt(at.xy, log2(max(max(footprint, 0.5 * acrossM * (part.y - part.x) / ${DECK.pieces}.0) / uTexelM, 1.0))).ba;
          vec2 kind = texture(uKind, at.xy).ba;
          float thin = min(CIRRUS_OPACITY * strands(here.x, kind), 0.9);
          float shine = halo(alongM / perT, kind);
          float along = looked ? mix(part.x, part.y, (k + shift) / ${DECK.pieces}.0) : 0.0;
          float deep = mix(deepFrom.x, deepTo.x, along);
          float fray = frayed(here.y, (metres(at) - sheet + 0.5 * deep) / (HALF_VEIL_M + 0.5 * deep), cell.g);
          vec4 look = mix(lookFrom, lookTo, along);
          if (look.r > 0.0) {
            // Thick cloud: its body hides what a veil lets through, and has no ring round the sun in it.
            float body = thickBody(look, fray, here.x, mix(deepFrom.y, deepTo.y, along));
            shine *= 1.0 - body;
            float share = fray * inBlock(at.xy) / ${DECK.pieces}.0;
            amount += mix(min(thin * (1.0 + ${DECK.halo.more} * shine), 0.95) * mix(cirrusShare(deckTop(cell)), 1.0, look.r), ${THICK.hides}, body) * share;
            // How much of what the part hides is its body's, and what that looks like.
            thick += vec3(look.rg, 1.0) * (${THICK.hides} * body * share);
          } else amount += min(thin * (1.0 + ${DECK.halo.more} * shine), 0.95) * cirrusShare(deckTop(cell)) * fray * inBlock(at.xy) / ${DECK.pieces}.0;
          ring += shine / ${DECK.pieces}.0;
        }
        // How many times through the whole of it the step's part in it comes to: seen edgewise, more, nearly white at the horizon.
        float through = layerMean(fromM, toM, sheet - ${(DECK.veilM / 2).toFixed(1)}, sheet + ${(DECK.veilM / 2).toFixed(1)}, veilSoft) * stepM / ${DECK.veilM.toFixed(1)};
        if (deeper > 0.0) {
          // Its base, and how high over it the ray goes, each straight from one end of the step to the other.
          through = layerMean(fromM - sheet + HALF_VEIL_M + deepFrom.x, toM - sheet + HALF_VEIL_M + deepTo.x,
            0.0, ${DECK.veilM.toFixed(1)} + 0.5 * (deepFrom.x + deepTo.x), veilSoft) * stepM / ${DECK.veilM.toFixed(1)};
        }
        veil = (1.0 - pow(1.0 - amount, min(through, ${DECK.veilMost}))) * faded(away);
        veilColour = veiled(away, sheet) + vec3(0.03, 0.01, -0.02) * ring;
        if (thick.b > 0.0) {
          // Shaded by how far up it the ray goes into it: its top from over it, its underside from under it.
          float deep = mix(deepFrom.x, deepTo.x, part.x);
          float into = clamp(mix(fromM, toM, part.x), sheet - HALF_VEIL_M - deep, sheet + HALF_VEIL_M);
          float up = (into - sheet + HALF_VEIL_M + deep) / (${DECK.veilM.toFixed(1)} + deep);
          vec3 shade = hazed(thickShade(vec4(thick.rg / thick.b, 0.0, 0.0), up, lit, here.x, mix(deepFrom.y, deepTo.y, part.x)), away, into, smoothstep(0.0, 1.0, up));
          veilColour = mix(veilColour, shade, min(thick.b / amount, 1.0));
        }
      }
    }

    /* A storm's body under its anvil, where the deck is marked as having
       one: looked for at a few places along the step's part between its
       foot and the highest its top can be, not the same ones from one pixel
       to the next, as cirrus is. */
    if (towered && uCirrus > 0.0) {
      float around;
      vec2 part = between(fromM, toM, ${f(TOWER.baseM - TOWER.softM)}, sheetM(middle.xy, around) + ${f(DECK.veilM / 2 + TOWER.domeM + TOWER.softM)});
      if (part.y > part.x) {
        float pieceM = stepM * (part.y - part.x) / ${TOWER.pieces}.0;
        float soft = ${f(TOWER.softM)} + ${DECK.blurVeil}.0 * pixel * stepAway;
        float open = 1.0, first = 2.0, behindBody = 0.0;
        vec3 body = vec3(0.0);
        for (float k = 0.0; k < ${TOWER.pieces}.0; k += 1.0) {
          float u = mix(part.x, part.y, (k + shift) / ${TOWER.pieces}.0);
          vec3 at = mix(from, to, u);
          float h = mix(fromM, toM, u);
          vec3 tower = towerAt(at.xy, h, lookAt(at.xy, 0.0));
          if (tower.x <= 0.0) continue;
          float inside = smoothstep(${f(TOWER.baseM)} - soft, ${f(TOWER.baseM)} + soft, h) * (1.0 - smoothstep(tower.y - soft, tower.y + soft, h));
          float away = mix(was, t, u) * perT;
          float hides = (1.0 - exp(-tower.x * inside * pieceM / ${f(TOWER.solidM)})) * inBlock(at.xy) * faded(away);
          if (hides <= 0.0) continue;
          float up = clamp((h - ${f(TOWER.baseM)}) / max(tower.y - ${f(TOWER.baseM)}, 1.0), 0.0, 1.0);
          body += open * hides * hazed(towerShade(up, lit, tower.z), away, h, smoothstep(0.86, 1.0, up));
          float km = mix(fromKm, toKm, u);
          behindBody += open * hides * towerBehind(behindStorm(km, km), km);
          first = min(first, u);
          open *= 1.0 - hides;
        }
        float hides = 1.0 - open;
        if (hides > 0.0) {
          float both_ = 1.0 - (1.0 - veil) * (1.0 - hides);
          // Whichever the ray meets first hides the other.
          float share = first < veilAt ? hides / both_ : (1.0 - veil) * hides / both_;
          veilColour = mix(veilColour, body / hides, share);
          veilBehind = mix(veilBehind, behindBody / hides, share);
          if (first < veilAt) {
            veilAt = first;
            veilHit = mix(from, to, first);
          }
          veil = both_;
        }
      }
    }

    /* Dust and ash, where the deck is marked as having looks and has either at all: looked up once
       for the step. It tints the step's cloud, and its layer is laid before
       that for a ray going up, which meets it first, and after it for one
       going down. */
    vec4 hazeAfter = vec4(0.0);
    if (marked && uHazeM.x + uHazeM.y > 0.0) {
      vec4 look = hazeLook(from, to, fromM, toM, acrossM);
      vec3 stain = stained(look);
      solid.rgb *= stain;
      solidBeyond.rgb *= stain;
      veilColour *= stain;
      if (toM > fromM) layHazes(from, to, fromM, toM, stepM, was * perT, look);
      else hazeAfter = look;
    }
    lay(nearer, solid.a, solid.rgb / max(solid.a, 1e-5), solidAt, solidHit, shareOf(veil, 1.0 - veilBehind), veilColour, veilAt, veilHit);
    lay(beyond, solidBeyond.a, solidBeyond.rgb / max(solidBeyond.a, 1e-5), solidAt, solidHit, shareOf(veil, veilBehind), veilColour, veilAt, veilHit);
    if (hazeAfter.b + hazeAfter.a > 0.0) layHazes(from, to, fromM, toM, stepM, was * perT, hazeAfter);
    lookFrom = lookTo;
    deepFrom = deepTo;
    was = t;
    from = to;
    fromM = toM;
    fromKm = toKm;
  }
  // None of it: the storms stay as they are, or are only the deck's colour, where the ground has let them be drawn already.
  if (deckHides() <= 0.0) {
    if (!joins) discard;
    gl_FragDepth = uDepthRange.x;
  }
  colour = nearer.paint + (1.0 - nearer.paint.a) * (storm + (1.0 - storm.a) * beyond.paint);
  float waySum = nearer.way + (1.0 - nearer.paint.a) * (stormWay + (1.0 - storm.a) * beyond.way);
  float seenSum = nearer.way + (1.0 - nearer.paint.a) * (stormSeen + (1.0 - storm.a) * beyond.way);
  float frontSum = nearer.front + (1.0 - nearer.paint.a) * (stormFront + (1.0 - storm.a) * beyond.front);
  way = vec4(waySum, seenSum, frontSum, colour.a);
  // Where the deck is as good as opaque, what is left of it is cloud like the last of it.
  if (deckHides() > 0.985) {
    way /= colour.a;
    colour /= colour.a;
  }
}`;

/** Two pictures of two bytes a texel as one of four. */
function together(first: Uint8Array, second: Uint8Array): Uint8Array {
  const out = new Uint8Array(first.length * 2);
  for (let from = 0, to = 0; from < first.length; from += 2, to += 4) {
    out[to] = first[from];
    out[to + 1] = first[from + 1];
    out[to + 2] = second[from];
    out[to + 3] = second[from + 1];
  }
  return out;
}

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
  const echo = echoPart(cutaway, low);
  if (!echo) return null;
  const [across, along] = [(reachKm * 1000) / cutaway.extentM[0], (reachKm * 1000) / cutaway.extentM[1]];
  const box = overlap(overlap(drawnPart(cutaway.header), echo), { min: [at[0] - across, at[1] - along, 0], max: [at[0] + across, at[1] + along, 1] });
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
  const sunAt = {
    ray: context.getUniformLocation(sunProgram, "uRay"), sun: context.getUniformLocation(sunProgram, "uSun"),
    disc: context.getUniformLocation(sunProgram, "uDisc"),
  };
  const layPictureAt = context.getUniformLocation(layProgram, "uPicture");
  const layOpenedAt = context.getUniformLocation(layProgram, "uOpened");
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
  let aside: {
    framebuffer: WebGLFramebuffer; picture: WebGLTexture; way: WebGLTexture | null; depth: WebGLRenderbuffer; width: number; height: number;
    ground: Ground | null;
  } | false | null = null;
  /** A copy of it as far as it is drawn (`drawnSoFar`), as large. */
  let sofar: WebGLTexture | null = null;
  /** And one of how far off what is drawn is. */
  let sofarWay: WebGLTexture | null = null;
  /** The pictures before, where only some of a picture's rays are drawn each time, and whether this one's are. */
  const weave = makeRayWeave(context);
  let weaving = false;
  let tried = false;
  /** The same of the depths a shader reads (`groundOf`). */
  let triedGround = false;
  /** Twilight, the moon and the stars, made the first time a flight has them. */
  let night: NightPass | null = null;
  let clearSky: SkyPass | null = null;
  /** How bright the clouds are and how far they are opened up, made with the first of them, null on a machine that will not have it. */
  let meter: LightMeter | null | undefined;
  /** Whether there have been any since the sky was last drawn. */
  let clouded = false;
  /** The deck as it was last drawn: how much of the sky over the eye it closes is asked before it is drawn. */
  let overDeck: CloudDeck | null = null;
  /** Whether the clouds are being drawn into that picture now: between `begin` and `end`. */
  let begun = false;
  /**
   * A second picture, of all of that one's rays where only a quarter of them
   * are drawn at a time, with the map's depths under it as well, for the
   * cores of a storm seen through; `false` once a machine has refused it,
   * and they are drawn straight into the clouds' own.
   */
  let over: {
    framebuffer: WebGLFramebuffer; picture: WebGLTexture; way: WebGLTexture | null; depth: WebGLRenderbuffer; width: number; height: number;
  } | false | null = null;
  /** What one of clip space's w is worth in the picture begun, km; 0 where it does not say how far off its clouds are. */
  let begunKm = 0;
  /** And how far aside of its points its rays are (`asideOf`). */
  let begunAside: [number, number] = [0, 0];
  /** The map's size, while a frame's cores wait in that picture to be laid over it; see `layCoresLate`. */
  let waiting: { width: number; height: number; round: Surround; within: Within; pickedAt: number; front: Front | null } | null = null;
  /** The light round them, made the first time there are any, null on a machine that will not have it; and who asks for less motion. */
  let outline: StormOutline | null | undefined;
  /** Whether what a storm seen through is drawn with has been made ready; see `ready`. */
  let readied = false;
  /** What its pulse runs round, as last drawn, of the storm picked when. */
  let ran: { round: Surround; at: number; pickedAt: number } | null = null;
  const still = typeof matchMedia === "undefined" ? null : matchMedia("(prefers-reduced-motion: reduce)");
  /**
   * The deck's shader, made the first time there is a deck to draw, `false`
   * once a machine would not build it; its picture, and the deck that is up in it.
   */
  let deckProgram: WebGLProgram | false | null = null;
  const deckUniforms = new Map<string, WebGLUniformLocation | null>();
  let deckTexture: WebGLTexture | null = null;
  let rangeTexture: WebGLTexture | null = null;
  let kindTexture: WebGLTexture | null = null;
  let lookTexture: WebGLTexture | null = null;
  let storeyTexture: WebGLTexture | null = null;
  let rangeTop = 0;
  let deckUp: CloudDeck | null = null;
  let bubble: ClearBubble | null = null;
  /** The shadows the clouds throw, where the flight is to have them (cloudShadow.ts). */
  const shadows = makeCloudShadows(context, map);
  /** The ground wet under their rain, where the reader has it (wetGround.ts). */
  const wet = makeWetGround(context);
  /** The noise a flight's sky is shaped by (cloudNoise.ts), made the first time one asks. */
  let noise: WebGLTexture | null = null;
  /** The sun's rays through the haze (sunRays.ts), made the first time a flight has them, and what this frame's sun was drawn with. */
  let rays: SunRays | null = null;
  let sunMain: Mat4 | null = null;

  function dropOver(): void {
    if (over) {
      context.deleteFramebuffer(over.framebuffer);
      context.deleteTexture(over.picture);
      if (over.way) context.deleteTexture(over.way);
      context.deleteRenderbuffer(over.depth);
    }
    over = null;
  }

  function drop(): void {
    if (sofar) context.deleteTexture(sofar);
    sofar = null;
    if (sofarWay) context.deleteTexture(sofarWay);
    sofarWay = null;
    if (!aside) return;
    context.deleteFramebuffer(aside.framebuffer);
    context.deleteTexture(aside.picture);
    if (aside.way) context.deleteTexture(aside.way);
    context.deleteRenderbuffer(aside.depth);
    dropGround(aside.ground);
    aside = null;
  }

  /**
   * The map's depths once more, as a shader can read them: a texture, which
   * the picture's own depths are not, and which could not be read while it is
   * drawn over. The storms end their rays at the ground by it. Null where a
   * machine will not have one.
   */
  function groundOf(width: number, height: number): Ground | null {
    const texture = context.createTexture()!;
    context.bindTexture(context.TEXTURE_2D, texture);
    context.texStorage2D(context.TEXTURE_2D, 1, context.DEPTH24_STENCIL8, width, height);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.NEAREST);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.NEAREST);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    context.bindTexture(context.TEXTURE_2D, null);
    const framebuffer = context.createFramebuffer()!;
    context.bindFramebuffer(context.FRAMEBUFFER, framebuffer);
    context.framebufferTexture2D(context.FRAMEBUFFER, context.DEPTH_STENCIL_ATTACHMENT, context.TEXTURE_2D, texture, 0);
    const whole = context.checkFramebufferStatus(context.FRAMEBUFFER) === context.FRAMEBUFFER_COMPLETE;
    context.bindFramebuffer(context.FRAMEBUFFER, null);
    const ground = { texture, framebuffer };
    if (whole) return ground;
    dropGround(ground);
    return null;
  }

  function dropGround(ground: Ground | null): void {
    if (!ground) return;
    context.deleteFramebuffer(ground.framebuffer);
    context.deleteTexture(ground.texture);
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

  /** A depth buffer of the map's own kind, for the map's depths to be copied into. */
  function depthOf(width: number, height: number): WebGLRenderbuffer {
    const depth = context.createRenderbuffer()!;
    context.bindRenderbuffer(context.RENDERBUFFER, depth);
    context.renderbufferStorage(context.RENDERBUFFER, context.DEPTH24_STENCIL8, width, height);
    context.bindRenderbuffer(context.RENDERBUFFER, null);
    return depth;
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
  function asideFor(width: number, height: number, withWay: boolean) {
    if (aside === false) return null;
    if (aside && aside.width === width && aside.height === height && !!aside.way === withWay) return aside;
    drop();
    const picture = pictureOf(width, height);
    const depth = depthOf(width, height);
    const framebuffer = framed(picture, depth);
    tried = false;
    if (!framebuffer) {
      context.deleteTexture(picture);
      context.deleteRenderbuffer(depth);
      aside = false;
      return null;
    }
    aside = { framebuffer, picture, way: withWay ? weave.wayOnto(framebuffer, width, height) : null, depth, width, height, ground: groundOf(width, height) };
    triedGround = false;
    return aside;
  }

  /**
   * That picture at a share of the map's size, with the map's depths in it,
   * so its ground hides what is drawn there as it would here; null where
   * there is to be none.
   */
  function asideWithDepths(mapWidth: number, mapHeight: number, scale: number, turn: readonly [number, number] | null = null, withWay = false) {
    const width = Math.max(1, Math.ceil(mapWidth * scale));
    const height = Math.max(1, Math.ceil(mapHeight * scale));
    const apart = asideFor(width, height, withWay);
    if (!apart) return null;
    context.bindFramebuffer(context.READ_FRAMEBUFFER, null);
    context.bindFramebuffer(context.DRAW_FRAMEBUFFER, apart.framebuffer);
    // Where each ray is: a little aside, for every fourth of them (layers/rayWeave.ts), or the ground's edge against the cloud is as coarse as they are.
    const [right, up] = turn ? [Math.round(((turn[0] - 0.5) * mapWidth) / (width * 2)), Math.round(((turn[1] - 0.5) * mapHeight) / (height * 2))] : [0, 0];
    context.blitFramebuffer(right, up, mapWidth + right, mapHeight + up, 0, 0, width, height, context.DEPTH_BUFFER_BIT, context.NEAREST);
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
    if (apart.ground) {
      // The same depths again, where a shader reads them.
      context.bindFramebuffer(context.DRAW_FRAMEBUFFER, apart.ground.framebuffer);
      context.blitFramebuffer(right, up, mapWidth + right, mapHeight + up, 0, 0, width, height, context.DEPTH_BUFFER_BIT, context.NEAREST);
      if (!triedGround) {
        triedGround = true;
        if (context.getError() !== context.NO_ERROR) {
          dropGround(apart.ground);
          apart.ground = null;
        }
      }
      context.bindFramebuffer(context.DRAW_FRAMEBUFFER, apart.framebuffer);
    }
    return apart;
  }

  /** The cores' own picture, with the map's depths in it, made or made again for its size; null where there is to be none. */
  function overFor(mapWidth: number, mapHeight: number, width: number, height: number) {
    // A machine that would not have the clouds' picture will not have this one, which is made of the same.
    if (over === false || aside === false) return null;
    if (over && (over.width !== width || over.height !== height)) dropOver();
    const fresh = over === null;
    if (over === null) {
      const picture = pictureOf(width, height);
      const depth = depthOf(width, height);
      const framebuffer = framed(picture, depth);
      if (!framebuffer) {
        context.deleteTexture(picture);
        context.deleteRenderbuffer(depth);
        over = false;
        return null;
      }
      over = { framebuffer, picture, way: weave.possible() ? weave.wayOnto(framebuffer, width, height) : null, depth, width, height };
    }
    context.bindFramebuffer(context.READ_FRAMEBUFFER, null);
    context.bindFramebuffer(context.DRAW_FRAMEBUFFER, over.framebuffer);
    context.disable(context.SCISSOR_TEST);
    context.blitFramebuffer(0, 0, mapWidth, mapHeight, 0, 0, width, height, context.DEPTH_BUFFER_BIT, context.NEAREST);
    // Asked as of the clouds' own (`asideWithDepths`), and only where there has been none: the answer
    // is waited for until the graphics card has done all it was given, on the frame a storm is picked.
    if (fresh && aside === null && context.getError() !== context.NO_ERROR) {
      context.bindFramebuffer(context.FRAMEBUFFER, null);
      dropOver();
      over = false;
      return null;
    }
    return over;
  }

  /** Stretch a picture over the map, or the part of it there is anything in, with so many times its light: the ground has had its say in it already. */
  function lay(picture: WebGLTexture, mapWidth: number, mapHeight: number, within: Within | null = null, opened = 1): void {
    context.bindFramebuffer(context.FRAMEBUFFER, null);
    context.viewport(0, 0, mapWidth, mapHeight);
    if (within) {
      context.enable(context.SCISSOR_TEST);
      context.scissor(...pointsWithin(within, mapWidth, mapHeight, 0));
    }
    context.disable(context.DEPTH_TEST);
    context.useProgram(layProgram);
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_2D, picture);
    context.uniform1i(layPictureAt, 0);
    context.uniform1f(layOpenedAt, opened);
    context.drawArrays(context.TRIANGLES, 0, 3);
    context.bindTexture(context.TEXTURE_2D, null);
    if (within) context.disable(context.SCISSOR_TEST);
  }

  /**
   * What a storm seen through is drawn with, made before there is one: made
   * the moment a storm is picked, the flight stood still while the graphics
   * card built it. Drawn with once, where nothing comes of it, since a card
   * builds the last of a shader only for a draw. While the first clouds are
   * drawn, whose own shader takes far longer.
   */
  function ready(apart: { framebuffer: WebGLFramebuffer; picture: WebGLTexture; width: number; height: number }, mapWidth: number, mapHeight: number): void {
    if (readied) return;
    readied = true;
    coreProgram ??= link(context, LAY_VERTEX, CORE_FRAGMENT);
    context.useProgram(coreProgram);
    context.uniform1i(context.getUniformLocation(coreProgram, "uRamp"), 1);
    context.uniform1i(context.getUniformLocation(coreProgram, "uVolume"), 0);
    context.activeTexture(context.TEXTURE1);
    context.bindTexture(context.TEXTURE_2D, null);
    context.activeTexture(context.TEXTURE0);
    context.bindTexture(context.TEXTURE_3D, noiseTexture());
    context.bindFramebuffer(context.FRAMEBUFFER, apart.framebuffer);
    context.viewport(0, 0, apart.width, apart.height);
    context.enable(context.DEPTH_TEST);
    // As the cores are blended: that is built into it too.
    context.enable(context.BLEND);
    context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
    context.enable(context.SCISSOR_TEST);
    context.scissor(0, 0, 1, 1);
    // With its box and its matrices nought, every ray misses.
    context.drawArrays(context.TRIANGLES, 0, 3);
    context.disable(context.SCISSOR_TEST);
    context.disable(context.DEPTH_TEST);
    context.bindTexture(context.TEXTURE_3D, null);
    if (outline === undefined) outline = makeStormOutline(context);
    outline?.draw(apart.picture, null, [0.5, 0.5, 1, 1], [0, 0, 0, 0], mapWidth, mapHeight, { shown: 1e-6, lap: 0, pulse: 0, moving: false });
  }

  /** The cores that are waiting, over the map: from wherever in the frame, so with nothing taken as set. */
  const layWaiting = () => {
    if (!waiting || !over) return;
    const { width, height, round, within, pickedAt, front } = waiting;
    waiting = null;
    context.disable(context.SCISSOR_TEST);
    context.disable(context.STENCIL_TEST);
    context.disable(context.CULL_FACE);
    context.colorMask(true, true, true, true);
    context.enable(context.BLEND);
    context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
    lay(over.picture, width, height, within);
    if (outline === undefined) outline = makeStormOutline(context);
    if (!outline) return;
    const moment = outlineAt((performance.now() - pickedAt) / 1000, still?.matches ?? false);
    outline.draw(over.picture, front, round, within, width, height, moment);
    if (moment.moving) map?.triggerRepaint();
  };
  layLate = layWaiting;

  /** How far the deck closes the sky over the eye, 0 to 1. */
  function roofedOver(main: Mat4, deck: CloudDeck): number {
    const back = invert(main);
    if (!back) return 0;
    const [x, y] = cameraOf(back);
    return deckRoof(deck, x, y, eyeKmOf(main) * 1000);
  }

  /** How much of the sun is seen past the deck, 0 to 1. */
  function seenSun(main: Mat4, deck: CloudDeck): number {
    const back = invert(main);
    if (!back) return 1;
    const [x, y] = cameraOf(back);
    return deckSun(deck, x, y, eyeKmOf(main) * 1000, sunOf(flightLight.now), EARTH_CIRCUMFERENCE_M / Math.cosh(Math.PI * (1 - 2 * y)));
  }

  /** The noise the flight's clouds and the deck's near shapes are cut with, as a texture: made the first time, and kept. */
  function noiseTexture(): WebGLTexture {
    if (noise) return noise;
    noise = context.createTexture()!;
    context.bindTexture(context.TEXTURE_3D, noise);
    context.pixelStorei(context.UNPACK_ALIGNMENT, 1);
    context.texImage3D(context.TEXTURE_3D, 0, context.RGBA8, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE, 0,
      context.RGBA, context.UNSIGNED_BYTE, deckNoiseBytes());
    // Repeating, and with smaller copies of itself: far off its detail is read blurred, not as grain.
    context.generateMipmap(context.TEXTURE_3D);
    for (const axis of [context.TEXTURE_WRAP_S, context.TEXTURE_WRAP_T, context.TEXTURE_WRAP_R]) {
      context.texParameteri(context.TEXTURE_3D, axis, context.REPEAT);
    }
    context.texParameteri(context.TEXTURE_3D, context.TEXTURE_MIN_FILTER, context.LINEAR_MIPMAP_LINEAR);
    context.texParameteri(context.TEXTURE_3D, context.TEXTURE_MAG_FILTER, context.LINEAR);
    return noise;
  }

  return {
    castShadows(casters, low, high, baseKm, main) {
      shadows.cast(casters, low, high, baseKm, main);
      if (get(flightSettings).wetGround && flightLight.now.litGround) wet.cast(casters, main, () => map?.triggerRepaint());
      else wet.dry();
    },

    drawSun(main: Mat4) {
      sunMain = main;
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
      const { toward: [east, north, up], disc, dome } = flightLight.now;
      if (dome.share > 0) {
        clearSky ??= makeSkyPass(context);
        if (!clouded) meter?.rest();
        clouded = false;
        const [e, n, u] = flightLight.now.night?.sun ?? [east, north, up];
        clearSky.draw(new Float32Array(rays), [e, -n, u], dome.elevation, eyeKmOf(main), dome.share, groundDepths.now, overDeck ? roofedOver(main, overDeck) : 0,
          overDeck ? seenSun(main, overDeck) : 1, meter?.opened ?? 1);
        groundDepths.now = null;
        overDeck = null;
      }
      if (flightLight.now.night) {
        night ??= makeNightPass(context);
        const { drawingBufferWidth: dots, canvas } = context;
        night.draw(flightLight.now as NightLight, new Float32Array(rays), main, dots / ((canvas as HTMLCanvasElement).clientWidth || dots));
        return;
      }
      const length = Math.hypot(east, north, up);
      context.useProgram(sunProgram);
      context.uniform3fv(sunAt.ray, new Float32Array(rays));
      context.uniform3f(sunAt.sun, east / length, -north / length, up / length);
      context.uniform3f(sunAt.disc, ...disc);
      context.enable(context.DEPTH_TEST);
      context.depthFunc(context.LEQUAL);
      context.depthMask(false);
      context.disable(context.CULL_FACE);
      context.disable(context.SCISSOR_TEST);
      context.enable(context.BLEND);
      context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.drawArrays(context.TRIANGLES, 0, 3);
    },

    begin(mapWidth, mapHeight, scale, main) {
      // Every fourth ray of the same picture and the rest from the frames before, on every flight that can
      // (rayWeave.ts): half as many points each way, and what the finer clouds are paid for with.
      weaving = main !== null && weave.possible();
      // How far off the clouds are is kept beside them, woven or not: the deck is laid among them by it.
      const apart = asideWithDepths(mapWidth, mapHeight, weaving ? wovenScale(scale) : scale, weaving ? weave.turn() : null, main !== null && weave.possible());
      if (!apart) return null;
      const { width, height } = apart;
      if (weaving && !apart.way) weaving = false;
      const woven = weaving && main ? weave.begin(main, width, height) : null;
      if (!woven) weave.forget();
      context.bindFramebuffer(context.FRAMEBUFFER, apart.framebuffer);
      context.viewport(0, 0, width, height);
      context.disable(context.SCISSOR_TEST);
      context.colorMask(true, true, true, true);
      context.clearColor(0, 0, 0, 0);
      context.clear(context.COLOR_BUFFER_BIT);
      begun = true;
      begunKm = main && apart.way ? wayKmOf(main) : 0;
      begunAside = woven ? asideOf(woven.turn, width, height) : [0, 0];
      return { width, height, woven, wayKm: begunKm, ground: apart.ground?.texture ?? null };
    },

    end(mapWidth, mapHeight) {
      begun = false;
      if (!aside) return;
      const whole = weaving && aside.way ? weave.end(aside.picture, aside.way) : aside.picture;
      if (meter === undefined) meter = makeLightMeter(context, () => {
        if (map?.getContainer().isConnected) map.triggerRepaint();
      });
      clouded = true;
      meter?.meter(whole, aside.ground?.texture ?? null, depthRangeSet(map, context)[1], flightLight.now.dome.share);
      lay(whole, mapWidth, mapHeight, null, meter?.opened ?? 1);
      // Over the clouds, from what of the sky they and the ground leave open.
      if (sunMain && get(flightSettings).sunRays) {
        rays ??= makeSunRays(context);
        rays.draw(whole, aside.depth, aside.width, aside.height, mapWidth, mapHeight, sunMain);
      }
      sunMain = null;
      ready(aside, mapWidth, mapHeight);
      if (!asked) layWaiting();
    },

    drawCores(cores, floor, reachKm, ramp, mapWidth, mapHeight, scale, pickedAt) {
      // A frame's cores never fetched: nobody lays them late any more.
      if (waiting) asked = false;
      waiting = null;
      // Into a picture of their own, as small as the clouds': laid later,
      // over more than the clouds, or right after them (`end`). Straight
      // onto the map is many times the pixels.
      const among = begun && aside ? aside : null;
      const each = among && weaving ? 2 : 1;
      const own = overFor(mapWidth, mapHeight,
        among ? among.width * each : Math.max(1, Math.ceil(mapWidth * scale)), among ? among.height * each : Math.max(1, Math.ceil(mapHeight * scale)));
      const { width, height } = own ?? among ?? { width: mapWidth, height: mapHeight };
      context.bindFramebuffer(context.FRAMEBUFFER, own ? own.framebuffer : among ? among.framebuffer : null);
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
      context.uniform1f(at("uWayKm"), among ? begunKm : 0);
      context.activeTexture(context.TEXTURE0);
      context.enable(context.SCISSOR_TEST);
      const outer: Array<[number, number]> = [];
      const within: [number, number, number, number] = [1, 1, 0, 0];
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
        for (const corner of corners) {
          const [x, y, , w] = apply(forward, ...corner);
          if (w > 0) outer.push([0.5 + x / w / 2, 0.5 + y / w / 2]);
        }
        context.scissor(rect[0], rect[1], rect[2], rect[3]);
        within[0] = Math.min(within[0], rect[0] / width);
        within[1] = Math.min(within[1], rect[1] / height);
        within[2] = Math.max(within[2], (rect[0] + rect[2]) / width);
        within[3] = Math.max(within[3], (rect[1] + rect[3]) / height);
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
      if (!own) return null;
      // Back to where the clouds are drawn, for what the layer does next.
      context.bindFramebuffer(context.FRAMEBUFFER, among ? among.framebuffer : null);
      context.viewport(0, 0, among ? among.width : mapWidth, among ? among.height : mapHeight);
      context.disable(context.SCISSOR_TEST);
      const now = performance.now();
      const is = surround(outer);
      // Nothing of it in the picture: nothing to lay.
      if (!is) return null;
      const way = among?.way && begunKm > 0 ? own.way : null;
      ran = { round: ran?.pickedAt === pickedAt ? followed(ran.round, is, (now - ran.at) / 1000) : is, at: now, pickedAt };
      waiting = { width: mapWidth, height: mapHeight, round: ran.round, within, pickedAt, front: way && among?.way ? { picture: among.way, aside: begunAside } : null };
      if (!asked && !among) layWaiting();
      return way;
    },

    fillCockpit() {
      if (!begun) return false;
      // The sun's rays look at all of the clouds' picture, in a frame that has any: with the sun well out of the picture none has.
      if (get(flightSettings).sunRays && sunMain && raysNow(sunMain, flightLight.now, eyeKmOf(sunMain))) return false;
      return cockpitMask(context).fill();
    },

    drawnSoFar(unit, wayUnit) {
      if (!aside) return;
      const { width, height } = aside;
      const copied = (onto: number, kept: WebGLTexture | null): WebGLTexture => {
        context.activeTexture(context.TEXTURE0 + onto);
        const copy = kept ?? context.createTexture()!;
        context.bindTexture(context.TEXTURE_2D, copy);
        if (!kept) {
          context.texStorage2D(context.TEXTURE_2D, 1, context.RGBA8, width, height);
          context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.NEAREST);
          context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.NEAREST);
        }
        context.copyTexSubImage2D(context.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);
        return copy;
      };
      sofar = copied(unit, sofar);
      if (wayUnit === undefined || !aside.way) return;
      context.readBuffer(context.COLOR_ATTACHMENT1);
      sofarWay = copied(wayUnit, sofarWay);
      context.readBuffer(context.COLOR_ATTACHMENT0);
    },

    drawDeck(deck, stationM, seconds, main, width, height, share, woven, before) {
      overDeck = deck;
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
        context.texImage2D(context.TEXTURE_2D, 0, context.RGBA8, deck.size, deck.size, 0, context.RGBA, context.UNSIGNED_BYTE,
          together(deck.texels, deck.ice));
        // Smoothed: where cloud ends is where its second byte is halfway, between texels, not along their edges.
        // Mipmapped: far off, where a pixel or a step spans many texels, they are looked up all at once.
        context.generateMipmap(context.TEXTURE_2D);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR_MIPMAP_LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
        // Where its tops reach, looked up texel by texel at each level: lib/cloudDeck.ts deckRanges.
        rangeTexture ??= context.createTexture()!;
        context.bindTexture(context.TEXTURE_2D, rangeTexture);
        const ranges = deckRanges(deck.texels, deck.size);
        // And where the deck has looks of its own, in a third channel; a deck with none is as it was without them.
        const marks = deck.looks && deckMarks(deck.looks, deck.kindSize, deck.size);
        ranges.forEach((level, at) => {
          const width = Math.round(Math.sqrt(level.length / 2));
          if (!marks) {
            context.texImage2D(context.TEXTURE_2D, at, context.RG8, width, width, 0, context.RG, context.UNSIGNED_BYTE, level);
            return;
          }
          const marked = new Uint8Array(width * width * 3);
          for (let texel = 0; texel < width * width; texel += 1) marked.set([level[texel * 2], level[texel * 2 + 1], marks[at][texel]], texel * 3);
          context.texImage2D(context.TEXTURE_2D, at, context.RGB8, width, width, 0, context.RGB, context.UNSIGNED_BYTE, marked);
        });
        rangeTop = ranges.length - 1;
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAX_LEVEL, rangeTop);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.NEAREST_MIPMAP_NEAREST);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.NEAREST);
        // What sort of cloud it is, smoothed: lib/cloudDeck.ts deckKinds.
        kindTexture ??= context.createTexture()!;
        context.bindTexture(context.TEXTURE_2D, kindTexture);
        context.texImage2D(context.TEXTURE_2D, 0, context.RGBA8, deck.kindSize, deck.kindSize, 0, context.RGBA, context.UNSIGNED_BYTE,
          together(deck.kinds, deck.iceKinds));
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
        context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
        if (deck.looks) {
          // Its looks, smoothed, and with smaller copies for a step far off, which goes over many of its places.
          lookTexture ??= context.createTexture()!;
          context.bindTexture(context.TEXTURE_2D, lookTexture);
          context.texImage2D(context.TEXTURE_2D, 0, context.RGBA8, deck.kindSize, deck.kindSize, 0, context.RGBA, context.UNSIGNED_BYTE, deck.looks);
          context.generateMipmap(context.TEXTURE_2D);
          context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR_MIPMAP_LINEAR);
          context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
          context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
          context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
        }
        if (deck.storeys) {
          // Its storeys, smoothed as its picture is, with smaller copies for how high each is round a place.
          storeyTexture ??= context.createTexture()!;
          context.bindTexture(context.TEXTURE_2D, storeyTexture);
          context.texImage2D(context.TEXTURE_2D, 0, context.RGBA8, deck.size, deck.size, 0, context.RGBA, context.UNSIGNED_BYTE, deck.storeys);
          context.generateMipmap(context.TEXTURE_2D);
          context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR_MIPMAP_LINEAR);
          context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
          context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
          context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
        }
        deckUp = deck;
      }
      const shapes = noiseTexture();
      context.useProgram(program);
      context.activeTexture(context.TEXTURE1);
      context.bindTexture(context.TEXTURE_2D, rangeTexture);
      context.uniform1i(at("uRange"), 1);
      context.uniform1f(at("uRangeTop"), rangeTop);
      context.activeTexture(context.TEXTURE2);
      context.bindTexture(context.TEXTURE_2D, kindTexture);
      context.uniform1i(at("uKind"), 2);
      // Never looked at in a deck without looks, where it is the sorts' picture again, for want of one of its own.
      context.activeTexture(context.TEXTURE0 + DECK_LOOK_UNIT);
      context.bindTexture(context.TEXTURE_2D, deck.looks ? lookTexture : kindTexture);
      context.uniform1i(at("uLook"), DECK_LOOK_UNIT);
      context.activeTexture(context.TEXTURE0 + DECK_STOREY_UNIT);
      context.bindTexture(context.TEXTURE_2D, deck.storeys ? storeyTexture : deckTexture);
      context.uniform1i(at("uStorey"), DECK_STOREY_UNIT);
      context.uniform1i(at("uStoreyed"), deck.storeys ? 1 : 0);
      context.activeTexture(context.TEXTURE3);
      context.bindTexture(context.TEXTURE_3D, shapes);
      context.uniform1i(at("uNoise"), 3);
      context.activeTexture(context.TEXTURE0);
      context.bindTexture(context.TEXTURE_2D, deckTexture);
      context.uniform1i(at("uDeck"), 0);
      context.uniformMatrix4fv(at("uForward"), false, new Float32Array(forward));
      /* The eye and the rays through the picture's corners, worked out here:
         a box a thousand kilometres across leaves a shader's floats metres
         to be wrong by, which near cloud shows as a shiver. */
      const eye = cameraOf(inverse);
      const corners = ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const).map(([x, y]) => {
        const [nx, ny, nz, nw] = apply(inverse, x, y, -1);
        const [fx, fy, fz, fw] = apply(inverse, x, y, 1);
        const start = [nx / nw, ny / nw, nz / nw];
        return { start: start.map((from, axis) => from - eye[axis]), ray: [fx / fw - start[0], fy / fw - start[1], fz / fw - start[2]] };
      });
      const acrossM = deckAcrossM(deck);
      // They end where the map does, which low down and looking down a little is a few kilometres off, short of any cloud
      // in the sky over that ground: then they go on as far as the deck is to be seen.
      const reachesM = Math.min(...corners.map(({ ray: [x, y, z] }) => Math.hypot(x * acrossM, y * acrossM, z * DECK_CEILING_M)));
      const further = Math.max(1, DECK_REACH_M / reachesM);
      context.uniform3f(at("uEye"), ...eye);
      context.uniform3fv(at("uStart"), new Float32Array(corners.flatMap(({ start }) => start)));
      context.uniform3fv(at("uRay"), new Float32Array(corners.flatMap(({ ray }) => ray.map((part) => part * further))));
      const drift = deckDrift(seconds);
      const eyeM = [eye[0] * acrossM, eye[1] * acrossM, (eye[2] * DECK_CEILING_M * cosine(north + eye[1] * (south - north))) / cosine(north)]
        .map((metres, axis) => (((metres - drift[axis]) % DECK_REPEAT_M) + DECK_REPEAT_M) % DECK_REPEAT_M) as [number, number, number];
      context.uniform3f(at("uEyeM"), ...eyeM);
      context.uniform1f(at("uStream"), CIRRUS_STREAM_M_S * seconds);
      context.uniform1f(at("uDogs"), get(flightSettings).sundogs ? 1 : 0);
      context.uniform1f(at("uNearSteps"), Math.max(20, Math.round(DECK.nearSteps * share)));
      const apart = woven ? 2 : 1;
      context.uniform2f(at("uViewport"), width * apart, height * apart);
      context.uniform3f(at("uWeave"), woven?.turn[0] ?? 0, woven?.turn[1] ?? 0, apart);
      context.uniform1f(at("uStagger"), woven?.stagger ?? 0);
      context.uniform1f(at("uWayKm"), before?.wayKm ?? woven?.wayKm ?? 0);
      context.uniform1i(at("uCored"), before?.coreUnit == null ? 0 : 1);
      context.uniform1i(at("uCoreWay"), before?.coreUnit ?? DECK_CORE_UNIT);
      context.uniform1i(at("uNearFirst"), before === undefined ? 0 : 1);
      context.uniform1i(at("uBefore"), before?.unit ?? DECK_BEFORE_UNIT);
      context.uniform1i(at("uBeforeWay"), before?.wayUnit ?? DECK_WAY_UNIT);
      const [depthNear, depthFar] = depthRangeSet(map, context);
      context.uniform2f(at("uDepthRange"), depthNear, depthFar);
      // Its highest top and the fade over it.
      context.uniform3f(at("uBlock"), north, south - north, (deck.highestM + DECK.softM) / DECK_CEILING_M);
      context.uniform1f(at("uCeiling"), DECK_CEILING_M / cosine(north));
      context.uniform1f(at("uStation"), stationM);
      context.uniform1f(at("uSteps"), Math.max(12, Math.round(DECK.steps * share)));
      context.uniform1f(at("uTexelM"), acrossM / deck.size);
      context.uniform1f(at("uCirrus"), deck.cirrusM);
      context.uniform2f(at("uHazeM"), deck.dustM, deck.ashM);
      // The bubble's middle is the aircraft: from the eye, the other way to where the eye stands from it. Its height is drawn stretched, and true here.
      if (bubble) context.uniform4f(at("uBubble"), -bubble.eye.east, bubble.eye.north, -bubble.eye.up / VERTICAL_SCALE, bubble.radius);
      else context.uniform4f(at("uBubble"), 0, 0, 0, 0);
      const { toward: [sunEast, sunNorth, sunUp], deck: lit, dome } = flightLight.now;
      const length = Math.hypot(sunEast, sunNorth, sunUp);
      context.uniform3f(at("uSun"), sunEast / length, sunNorth / length, sunUp / length);
      context.uniform3f(at("uHaze"), ...lit.haze);
      context.activeTexture(context.TEXTURE0 + DECK_DOME_UNIT);
      context.bindTexture(context.TEXTURE_2D, clearSky?.dome ?? null);
      context.uniform1i(at("uDome"), DECK_DOME_UNIT);
      context.uniform1f(at("uClear"), clearSky ? dome.share : 0);
      context.uniform1f(at("uShades"), clearSky ? dome.share * cloudShades(dome.elevation, eyeKmOf(main), seenSun(main, deck)) : 0);
      const [round, falls] = shadeRound(dome.elevation);
      context.uniform2f(at("uShadeRound"), (round * Math.PI) / 180, falls);
      const white = clearSky && dome.share > 0 ? cloudWhite(dome.elevation, eyeKmOf(main)) : null;
      context.uniform3f(at("uWhite"), white?.[0] ?? 1, white?.[1] ?? 1, white?.[2] ?? 1);
      context.uniform1f(at("uGlow"), clearSky ? dome.share * Math.min(Math.max((20 - dome.elevation) / 12, 0), 1) : 0);
      context.uniform1i(at("uAired"), get(flightSettings).fineClouds ? 1 : 0);
      for (const name of ["uSunGain", "uSunAir", "uSkyTone", "uEarthShade", "uSkyHaze", "uHazeGlow", "uHazeShade"] as const) context.uniform3f(at(name), ...flightLight.now.uniforms[name]);
      // Over the ground's depths and writing none, as the clouds are drawn after it; blended as they are, for cirrus.
      // Drawn after them, it has put them in their place itself, and what it draws is all there is.
      if (before === undefined) {
        context.enable(context.BLEND);
        context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      } else context.disable(context.BLEND);
      context.disable(context.SCISSOR_TEST);
      context.disable(context.CULL_FACE);
      context.enable(context.DEPTH_TEST);
      context.depthFunc(context.LESS);
      context.depthMask(false);
      context.drawArrays(context.TRIANGLES, 0, 3);
      context.enable(context.BLEND);
      context.activeTexture(context.TEXTURE3);
      context.bindTexture(context.TEXTURE_3D, null);
      for (const unit of [DECK_DOME_UNIT, DECK_STOREY_UNIT, DECK_LOOK_UNIT, 2, 1, 0]) {
        context.activeTexture(context.TEXTURE0 + unit);
        context.bindTexture(context.TEXTURE_2D, null);
      }
    },

    noise: noiseTexture,

    setBubble(next) {
      bubble = next;
    },

    dispose() {
      if (layLate === layWaiting) layLate = null;
      if (noise) context.deleteTexture(noise);
      noise = null;
      shadows.dispose();
      wet.dispose();
      night?.dispose();
      clearSky?.dispose();
      meter?.dispose();
      rays?.dispose();
      outline?.dispose();
      weave.dispose();
      dropOver();
      drop();
      context.deleteProgram(sunProgram);
      context.deleteProgram(layProgram);
      if (coreProgram) context.deleteProgram(coreProgram);
      if (deckProgram) context.deleteProgram(deckProgram);
      if (deckTexture) context.deleteTexture(deckTexture);
      if (rangeTexture) context.deleteTexture(rangeTexture);
      if (kindTexture) context.deleteTexture(kindTexture);
      if (lookTexture) context.deleteTexture(lookTexture);
      if (storeyTexture) context.deleteTexture(storeyTexture);
      deckUp = null;
    },
  };
}
