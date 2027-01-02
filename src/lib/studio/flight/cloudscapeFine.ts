/**
 * The sky of a flight drawn finer: the same clouds as cloudscape.ts makes
 * of the radar's field, the same assumptions of what is cloud and what is
 * rain, with an edge that is a surface and billows on it down to a couple
 * of hundred metres. The sky a first flight has (settings.ts `fineClouds`),
 * and a copy of that one where the two do not differ: read that file first.
 *
 * What is different:
 *
 * - It defines SKY_FINE, and the storm layer marches it in two kinds of
 *   step (cellVolumeLayer.ts `marchSky`): long ones that only look for
 *   cloud, and short ones through its edge, which is all of a cloud that is
 *   seen. The long ones ask with `skyFinePhase` false and get the cloud
 *   without the tips of its billows; the short ones get all of it.
 * - Of the noise both read from a texture (cloudNoise.ts), it takes the
 *   fine billows as well: three sizes of them summed, for one read.
 * - The field a shape is made from is read half as fine (`skyField`): with
 *   a hard edge, the radar's own columns, a voxel wide, stood on the cloud
 *   as curtains and spires.
 * - What changes over kilometres (the shade of the cloud towards the sun,
 *   and how open the sky is above it) is read from what the storm layer
 *   worked out once for the whole cloud (its `skyLit`), and reaches as far
 *   as the cloud does.
 * - A cloud's outline is read coarser than its echo (`skyShape`), it is
 *   knobbly in some stretches and smooth in others (`lastRough`), and its
 *   puffs are shaded more than its billows: without the three it was a
 *   slab with a pattern on it.
 * - Its anvil begins higher and is blown out one way (cloudShape.ts
 *   `CLOUD_SHAPE_FINE`): far downwind, a little upwind, some to the sides.
 *   Which way is the storm layer's to say (`uSkyWind`): the way the storms
 *   go, once that is known (`anvilWindFrom`).
 *   Where the anvils lie is worked out for all the clouds at once
 *   (`skyAnvilEcho` and `skyAnvilBlown`, kept by the storm layer and read
 *   as `skyAnvilAt`), so one crosses from tile to tile, and shades what is
 *   under it.
 * - What the radar does not see of a storm can be drawn by rule, each a
 *   trial of its own (`FineSkyRules`): so far, pouches under its anvil
 *   (`skyAnvilPouched`).
 */
import { DETAIL_CELLS, SCATTER_CELLS, VALUE_CELLS } from "./cloudNoise";
import type { SkyWind } from "../../../layers/cellVolumeLayer";
import { ANVIL_OUT, anvilReachKm, anvilWind, CLOUD_SHAPE_FINE, cloudShapeGlsl, type AnvilOut, type AnvilWind } from "./cloudShape";
import { SKY_LIGHT_GLSL } from "./light";
import { VERTICAL_SCALE } from "../../../layers/terrain";

/**
 * How far a cloud stands out past its echo every way, km, before its anvil
 * is counted: its puffs and its drift (the storm layer's own allowance).
 */
const REACH_KM = 6.5;

/** How an anvil is looked for (\`skyAnvilBlown\`): at this many places along the wind and across it. */
const ANVIL_BAKE = { along: 37, across: 9 } as const;

/** How opaque the cloud is to its own shadows, per kilometre: as in cloudscape.ts. */
const SHADOW_PER_KM = "1.15";

/**
 * How far across the fine billows repeat, km (cloudNoise.ts): the largest
 * of them a quarter of that, the smallest a sixteenth. The storm layer
 * reads them blurred from far off by what a texel of them is
 * (`SKY_FINE.texelKm` there: this over the texture's size).
 */
const DETAIL_KM = 4.4;

/** How coarse the radar's field is read for a cloud's outline, km: five voxels of a tile close by. */
const SHAPE_KM = "1.25";
/** How far the puffs push a cloud's sides out and in, km: an echo that ends at once is a wall, which nothing that only eats its edge makes a cloud of. */
const BULGE_KM = "1.50";

/**
 * How much cloud towards the sun a point at the cloud's lit edge is read as
 * having, km: its light is kept coarser than the edge is drawn, so a point
 * on a lit face reads some of what is just behind it, and would be dimmed
 * by its own cloud.
 */
const LIGHT_SKIN_KM = "0.25";

/** How far a swirl carries a billow close by, km at most: what tears it into wisps (\`SKY_WISPS\`). */
const WISP_KM = "0.30";

/** And how far out in front of a surface its light is read, km. */
const LIGHT_OUT_KM = "0.9";

/** How far each way a cloud's surface is felt for, to tell which way it faces, km: rounder than its finest billows, finer than its puffs. */
const FACE_KM = "0.2";

const VALUE = (1 / VALUE_CELLS).toFixed(5);
const SCATTER = (1 / SCATTER_CELLS).toFixed(5);
const DETAIL = (1 / DETAIL_KM).toFixed(5);
const FINE_DETAIL = (4 / DETAIL_KM).toFixed(5);

/** What the fine sky draws by rule of what the radar does not see, each a trial (settings.ts `anvilPouches`). */
export interface FineSkyRules {
  /** Pouches hanging from the underside of an anvil, mammatus. */
  pouches?: boolean;
  /** One puff's shadow on the next, and a lining on thin edges against the sun (settings.ts \`puffShadows\`). */
  shadows?: boolean;
  /** Edges torn into wisps close by (settings.ts \`cloudWisps\`). */
  wisps?: boolean;
  /** A shelf, a lowered base, scud and virga under a strong storm (settings.ts \`stormAnatomy\`). */
  anatomy?: boolean;
}

/** The lines that turn those on in the sky's GLSL: none for none, so a sky without them is the same text as before there were any. */
export const fineSkyRuleDefines = ({ pouches = false, shadows = false, wisps = false, anatomy = false }: FineSkyRules): string =>
  (pouches ? "#define SKY_POUCHES 1\n" : "") + (shadows ? "#define SKY_PUFF_SHADE 1\n" : "")
  + (wisps ? "#define SKY_WISPS 1\n" : "") + (anatomy ? "#define SKY_ANATOMY 1\n" : "");

/** What the storm layer is told for this sky's anvils to be blown another way than its own. */
export const fineSkyWind = (toward: AnvilWind, outKm: AnvilOut = ANVIL_OUT): SkyWind => ({ toward, outKm, reachKm: anvilReachKm(REACH_KM, toward, outKm) });

export const fineCloudscape = (baseKm: number, rules: FineSkyRules = {}): string => `
#define SKY_FINE 1
${fineSkyRuleDefines(rules)}// How far this cloud stands out past its echo, km west, east, south and north: read by the storm layer, which marches that much more.
#define SKY_REACH_KM vec4(${anvilReachKm(REACH_KM).map((km) => km.toFixed(1)).join(", ")})
// And from how high up it stands out that far, km: lower it keeps to the storm layer's own allowance. A neighbouring tile is marched for it only above this.
#define SKY_REACH_FROM_KM ${CLOUD_SHAPE_FINE.anvilKm.toFixed(1)}

${cloudShapeGlsl(baseKm, CLOUD_SHAPE_FINE)}
// The way its anvils are blown before the storm layer is told another, a unit east and north: read by the storm layer too.
#define SKY_WIND vec2(${anvilWind().map((part) => part.toFixed(4)).join(", ")})
/** The way an anvil is blown, a unit east and north (the storm layer's to say), and how far it stands out from its echo: downwind, upwind and to either side, km. */
uniform vec2 uSkyWind;
#define ANVIL_WIND uSkyWind
// And how far before it is told otherwise, km downwind, upwind and to either side: read by the storm layer too.
#define SKY_OUT_KM vec3(${ANVIL_OUT.map((km) => km.toFixed(1)).join(", ")})
uniform vec3 uSkyOut;
#define ANVIL_OUT_KM uSkyOut
/** How much lower an anvil begins where it leaves its tower, km. */
const float FLARE_KM = 2.20;
/** How far the strongest updraft goes through the lid, km. */
const float DOME_KM = 1.60;
/** How far under the base a wall cloud hangs, a shelf's thick end, and the lowest scud, km (\`SKY_ANATOMY\`). */
const float WALL_KM = 0.55;
const float SHELF_KM = 0.80;
const float SCUD_KM = 0.60;
/** The sky's noise (cloudNoise.ts), and the radar's field with smaller copies of itself: the layer gives both to a sky that asks. */
uniform highp sampler3D uNoise;
uniform highp sampler3D uVolumeSoft;
/** Where in that copy of the field a place in the cube is kept, east and north, a scale and an offset: it holds some of the tiles round this one too. */
uniform vec4 uWideGrid;
/** And which of the tile's sides have no tile next to them: west, east, south, north. A cloud is let down to nothing there, not cut off. */
uniform vec4 uBare;

/**
 * Set by the march: whether this sample is one that is drawn, or only asks
 * whether there is cloud about for the short steps to go back for; how
 * blurred the fine billows are to be read (a texture's level): as a pixel
 * shows them for one drawn, over a long step for one that asks; and how
 * long the step it is laid over, km.
 */
bool skyFinePhase = false;
float skyLod = 0.0;
float skyStepKm = 0.5;

/**
 * The field a cloud's shape is made from, read from a copy half as fine, and
 * on past the tile's side: the copy holds three kilometres of its neighbours,
 * which is as far as anything here asks, so two tiles agree where they meet.
 * A tile with none (\`uWideGrid\` then only what it had) is read finer at its side.
 */
vec2 skyFieldAt(vec3 p, float most) {
  vec2 at = p.xy * uWideGrid.xy + uWideGrid.zw;
  vec2 inside = min(at, 1.0 - at) * vec2(textureSize(uVolumeSoft, 0).xy);
  vec2 raw = textureLod(uVolumeSoft, vec3(at, p.z), clamp(min(inside.x, inside.y) * 0.5, 0.0, most)).rg;
  return vec2(raw.r * 255.0 / uDbzScale + uDbzFloor, raw.g);
}
/**
 * The copy to read for a field so many kilometres coarse: a tile far off has
 * voxels four times as wide as one close by, and the cloud is to be the same.
 */
float skyLodOf(float km) {
  float voxelKm = uExtentKm.x / (float(textureSize(uVolumeSoft, 0).x) * uWideGrid.x);
  return log2(max(km / voxelKm, 1.0));
}
vec2 skyField(vec3 p) { return skyFieldAt(p, skyLodOf(0.5)); }
/**
 * The same read coarser still, for the cloud's outline. An echo ends within
 * a voxel, and an outline that follows it is a wall: the puffs and billows
 * can only dent what falls from all to nothing in a few hundred metres. Read
 * this coarse it falls away over a kilometre or so, and they cut into it as
 * deep as they are wide: lobes with sides, not a pattern on a slab.
 */
vec2 skyShape(vec3 p) { return skyFieldAt(p, skyLodOf(${SHAPE_KM})); }

/** How much of an anvil a height is: none below where a storm's top spreads, all of one a kilometre and a half above. */
float skySheet(float heightKm) { return smoothstep(ANVIL_KM, ANVIL_KM + 1.5, heightKm); }

#ifdef SKY_BAKE
/**
 * What a place's echo counts for towards an anvil, 0 to 1 for twenty
 * decibels from fifteen under the weakest echo drawn, and never more than
 * that weakest echo does: an anvil is as long from a strong core as from
 * its edge. The storm layer draws every cloud's into one map of them all
 * (its \`ANVIL_MAP\`), which is why an anvil knows nothing of tiles.
 */
float skyAnvilEcho(vec3 p, float lod) {
  return clamp((min(skyFieldAt(p, lod).x, uLow + 1.0) - (uLow - 15.0)) / 20.0, 0.0, 1.0);
}
#endif

#ifdef SKY_BLOW
/**
 * Where the anvils lie, at one place of that map: the echo at its height
 * that the anvil's wind could have blown here, the strongest there is after
 * taking off what the way costs. The storm layer has \`skyEchoBy\`, the
 * map's echo so many kilometres east and north of the place. Half of the
 * scale (ten decibels) over the whole of each reach, so that the anvil of
 * the weakest echo drawn ends where those reaches do: an egg, long downwind
 * and blunt upwind.
 *
 * \`covered\` is how much of the ground round the place has a cloud to
 * draw it in, 0 to 1 over a few kilometres. Short of all of it, nothing is
 * drawn a little further on: the anvil is let down to the echo there is
 * here, and ends in a slope and not in a wall.
 */
float skyAnvilBlown(float covered) {
  vec2 along = ANVIL_WIND;
  vec2 across = vec2(-ANVIL_WIND.y, ANVIL_WIND.x);
  float blown = 0.0;
  for (int i = 0; i < ${ANVIL_BAKE.along}; i += 1) {
    // From its upwind reach behind the place to its downwind reach ahead, closer together near it.
    float way = float(i) / ${(ANVIL_BAKE.along - 1).toFixed(1)} * 2.0 - 1.0;
    float back = way > 0.0 ? way * sqrt(way) * ANVIL_OUT_KM.x : way * ANVIL_OUT_KM.y;
    float lengthways = back > 0.0 ? back / ANVIL_OUT_KM.x : -back / ANVIL_OUT_KM.y;
    for (int j = 0; j < ${ANVIL_BAKE.across}; j += 1) {
      float side = float(j) / ${(ANVIL_BAKE.across - 1).toFixed(1)} * 2.0 - 1.0;
      float cost = length(vec2(lengthways, side));
      if (cost > 1.0) continue;
      // Past the last of the reach it is let fall away, or a strong echo's anvil would end there in a wall.
      blown = max(blown, skyEchoBy(across * side * ANVIL_OUT_KM.z - along * back) - 0.5 * cost - 0.6 * smoothstep(0.8, 1.0, cost));
    }
  }
  return max(blown - 0.7 * (1.0 - smoothstep(0.5, 1.0, covered)), skyEchoBy(vec2(0.0)));
}
#endif

/**
 * How much anvil there is at a point, 0 to 1, from how much of one was
 * worked out to lie there (\`lies\`, as \`skyAnvil\` reads it). Thinner the
 * further out it is blown: its underside rises to its tip, a wedge and not a
 * slab. \`hang\` lets its underside down so many km, and nothing else of it.
 */
float skyAnvilLying(float lies, float heightKm, float hang) {
  float blown = smoothstep(0.1, 0.6, lies);
  // Over the storm itself it begins lower: the tower opens out into its anvil, as a trumpet does, and is not a lid on a pot.
  float under = ANVIL_KM + 1.9 * (1.0 - blown) - FLARE_KM * smoothstep(0.72, 0.98, lies);
  // Its top comes down to its edge as well, a little: thin there, and not a rim.
  float over = LID_KM - 1.3 * (1.0 - blown) * (1.0 - blown);
  // Let down by \`hang\` km, its underside alone: a point low in it is read as one that much higher, and one half way up as itself.
  heightKm += hang * (1.0 - smoothstep(under + 0.3, under + 1.1, heightKm));
  return blown * smoothstep(under, under + 1.5, heightKm) * (1.0 - smoothstep(over - 0.9, over, heightKm));
}
/**
 * The same at a point, from where it was worked out to lie. \`ragged\` is
 * how much more or less of it there is here than where it was worked out,
 * which is a kilometre coarse: its edge is drawn by whoever asks.
 */
float skyAnvil(vec3 p, float heightKm, float ragged) {
  if (heightKm <= ANVIL_KM - FLARE_KM) return 0.0;
  return skyAnvilLying(skyAnvilAt(p) + ragged, heightKm, 0.0);
}

/**
 * The cloud a point is before its puffs, and none below the base: all of it
 * from a little outside the weakest echo that is drawn, since a cloud is as
 * opaque to the sun where its rain is light as where it is heavy. For its
 * light, which needs no more, and is worked out from this alone: the storm
 * layer keeps it for each cloud (its \`skyLit\`) and asks for the sky with
 * SKY_BAKE set to make it, which leaves out all that follows.
 */
float skyBody(vec3 p) {
  vec2 field = skyField(p);
  return smoothstep(uLow - 4.0, uLow + 6.0, field.x) * field.y * smoothstep(BASE_KM - 0.2, BASE_KM + 0.5, p.z * uExtentKm.z);
}

/**
 * The same with the cloud's anvil, which is thinner: what stands between a
 * point and the sun, and between it and the sky overhead.
 */
float skyCover(vec3 p) {
  float heightKm = p.z * uExtentKm.z;
  return max(skyBody(p), 0.45 * skyAnvil(p, heightKm, 0.0) * (1.0 - smoothstep(LID_KM - 0.9, LID_KM, heightKm)));
}

#ifndef SKY_BAKE
${SKY_LIGHT_GLSL}
/** Two smooth noises at once, each 0 to 1, a cell a unit across. */
vec2 skyNoises(vec3 p) { return textureLod(uNoise, p * ${VALUE}, 0.0).ra; }

/** How far to the nearest of a scatter of points, one to a cell: 0 on one, towards 1 between them. */
float scatter(vec3 p) { return textureLod(uNoise, p * ${SCATTER}, 0.0).g; }

/**
 * Heights count for half as much again in all of these: they are drawn so
 * much taller than they are, and a billow is to look round, not stretched.
 *
 * Puffs: 1 in the middle of one, 0 in the creases between. Three kilometres across, with ones of half that on them.
 */
float puffs(vec3 w) {
  // Round on top and sharp between, as heads of cauliflower are, and not cones: by the square of how far the middle is.
  // Welling up slowly, the small ones faster than the large: never the same cloud twice.
  float large = scatter(welling(w, 1.0) * vec3(0.32, 0.32, 0.48));
  float small = scatter(welling(w, 1.6) * vec3(0.62, 0.62, 0.93) + 11.0);
  return 1.0 - 0.64 * large * large - 0.36 * small * small;
}

/** Fine billows, 0 in a crease to 1 in the middle of one: ${((DETAIL_KM / DETAIL_CELLS) * 1000).toFixed(0)} m across, with ones of a half and a quarter of that on them. */
float skyDetail(vec3 at) {
  // Carried up with the puffs they are on.
  vec3 w = welling(at, 1.0);
  // Close by, smaller ones on those: the same, four times as fine, as much of them as a pixel shows.
  float near = 1.0 - smoothstep(0.8, 2.8, skyLod);
#ifdef SKY_WISPS
  // And close by they are torn: read from where a slow swirl, some hundreds of metres across and turning over as
  // the tops heave, has carried them from, so a round billow is drawn out into shreds. Far off it is the billow it was.
  if (near > 0.0) {
    vec2 one = skyNoises(w * 1.7 + vec3(5.3, 1.1, heaved() * 3.0)) - 0.5;
    vec2 other = skyNoises(w.zxy * 1.7 + vec3(9.1, heaved() * 3.0, 2.7)) - 0.5;
    w += near * ${WISP_KM} * vec3(one.x + other.y, one.y - other.x, 0.6 * (other.y - one.x));
  }
#endif
  float billow = 1.0 - textureLod(uNoise, w * vec3(1.0, 1.0, 1.5) * ${DETAIL}, skyLod).b;
  float rounded = 1.0 - billow * billow;
  if (near > 0.0) {
    float small = 1.0 - textureLod(uNoise, w.yzx * ${FINE_DETAIL} + 0.37, skyLod + 2.0).b;
#ifdef SKY_WISPS
    // The shreds eat deeper than the small billows did, and have finer ones on them, where a pixel is fine enough to show those.
    float shred = 1.0 - textureLod(uNoise, w.zxy * (2.0 * ${FINE_DETAIL}) + 0.61, skyLod + 3.0).b;
    small = mix(small, max(small, shred), 0.6 * (1.0 - smoothstep(0.0, 1.2, skyLod)));
    rounded -= near * 0.52 * (small * small - 0.3) * (0.4 + 0.6 * rounded);
#else
    rounded -= near * 0.38 * (small * small - 0.3) * (0.4 + 0.6 * rounded);
#endif
  }
  return clamp(rounded, 0.0, 1.0);
}

/** How deep in a puff the point last asked of skyDensity was, 0 in a crease to 1, and the same of the fine billows: its light is asked next. */
float lastPuff = 1.0;
float lastDetail = 1.0;
/** And how knobbly the cloud is there, 0 where it is worn smooth to 1. */
float lastRough = 0.5;
/** How far inside the cloud's surface the point last asked of skyDensity was: 0 on it, up to 1 in the middle, less than nothing outside. */
float lastInside = -0.4;
/** And whether the cloud is a thick one there, with a surface, 1, or a veil that light goes through, 0. */
float lastFirm = 0.0;
/** And how steady the rain is there, 0 to 1. */
float lastSteady = 0.0;
/** And how heavy the rain there, 0 to 1, where it was under the base: a heavier shaft is darker. */
float lastShaft = 0.0;
/** And how much of it is cloud that hangs under the base, 0 to 1 (\`SKY_ANATOMY\`): lit as cloud in shade, not as rain. */
float lastHung = 0.0;
/** And whether it was rain and nothing else: no surface in it, and so nothing a short step would show (read by the march). */
bool lastRain = false;

/** Rain under the base: a shaft as heavy as its echo is strong, in streaks that run down it. */
float rainShaft(vec3 w, vec2 field, float above) {
  float heavy = smoothstep(uLow - 4.0, uHigh + 12.0, field.x) * field.y;
  lastShaft = heavy;
  float streak = 0.5 + 0.5 * skyNoises(vec3(w.xy * 1.7, w.z * 0.12)).x;
#ifdef SKY_ANATOMY
  // Light rain does not reach the ground: it is gone a kilometre or so under the base, in streaks of its own length. Heavy rain does.
  float fallsKm = mix(0.7, BASE_KM + 1.0, smoothstep(0.12, 0.4, heavy)) * (0.7 + 0.6 * streak);
  streak *= smoothstep(BASE_KM - fallsKm, BASE_KM - 0.45 * fallsKm, w.z);
#endif
  return heavy * sqrt(heavy) * streak * (1.0 - above) * 0.3;
}

#ifdef SKY_POUCHES
/** How deep the pouches under an anvil hang, km, and how many to a kilometre. */
const float POUCH_KM = 0.4;
const float POUCH_EVERY = 0.62;
/** How much the point last asked of skyDensity was under an anvil that hangs in pouches, 0 to 1. */
float pouchWhere = 0.0;
/**
 * The same as \`skyAnvil\`, with pouches hanging from its underside
 * (mammatus): round, packed close, a kilometre or two across, where the
 * anvil is blown out past its storm, and none over the storm itself or out
 * at its thin edge. Each the cap of a ball under the point of a scatter
 * nearest it, so they are round below and meet in creases; the scatter is
 * read on a slant through the noise, so no two stretches of them are alike.
 */
float skyAnvilPouched(vec3 p, vec3 w, float heightKm, float ragged, vec2 drift) {
  pouchWhere = 0.0;
  if (heightKm <= ANVIL_KM - FLARE_KM - POUCH_KM) return 0.0;
  float lies = skyAnvilAt(p) + ragged;
  float where = smoothstep(0.45, 0.7, lies) * (1.0 - smoothstep(0.95, 1.0, lies));
  pouchWhere = where;
  float hang = 0.0;
  if (where > 0.0) {
    float from = scatter(vec3(w.xy * POUCH_EVERY, 2.5 + 1.6 * drift.x)) / 0.55;
    hang = POUCH_KM * where * sqrt(max(1.0 - from * from, 0.0));
  }
  return skyAnvilLying(lies, heightKm, hang);
}
#endif

float skyDensity(vec3 p, vec2 field) {
  vec3 w = worldKm(p);
  // Where the cloud stands, pushed a kilometre or two this way and that by
  // slow noise, differently at each height: a wall of echo becomes bulges.
  vec2 drift = skyNoises(welling(w, 0.3) * vec3(0.17, 0.17, 0.3) + 3.1) - 0.5;
  vec3 from = p - vec3(drift * DRIFT_KM, 0.0) / uExtentKm;
  // And by a quicker one, a mile from bulge to bulge: an echo read between few beams stands in columns, the same from its foot to its top.
  vec2 bulge = skyNoises(welling(w, 0.6) * vec3(0.55, 0.55, 0.75) + 7.7) - 0.5;
  from.xy -= bulge * (${BULGE_KM} * (1.0 - skySheet(w.z))) / uExtentKm.xy;
  // How much of an anvil this height is, and how much anvil lies here: blown out from the echo, and worked out before.
  float sheet = skySheet(w.z);
  vec3 swell = vec3(0.0, 0.0, SWELL_KM / uExtentKm.z) * (1.0 - 0.8 * sheet);
  // Its fibres, long the way it is blown (the world's frame runs south, the wind's north): they fray its edge,
  // and with the slow noise they lift and let down its underside and its top, which are level only from far off.
  float fibre = 0.5;
  float anvil = 0.0;
#ifdef SKY_POUCHES
  pouchWhere = 0.0;
#endif
  if (w.z > ANVIL_KM - FLARE_KM - 0.85) {
    vec2 lay = vec2(dot(w.xy, vec2(ANVIL_WIND.x, -ANVIL_WIND.y)), dot(w.xy, ANVIL_WIND.yx));
    fibre = skyNoises(vec3(lay.x * 0.22, lay.y * 0.9, 4.0)).x;
    float height = w.z + 1.1 * drift.y + 0.5 * (fibre - 0.5);
#ifdef SKY_POUCHES
    anvil = skyAnvilPouched(from, w, height, 0.16 * (fibre - 0.5), drift);
#else
    anvil = skyAnvil(from, height, 0.16 * (fibre - 0.5));
#endif
  }
  // The base, level and a little uneven, and with it (one read) where the tops stand higher: asked only this low, or once there is cloud.
  bool low = w.z < BASE_KM + 0.65;
  vec2 lie = vec2(0.5);
  float above = 1.0;
  vec2 falling = field;
  // Cloud that hangs under the base (SKY_ANATOMY): how much, and how far inside its surface the point is.
  float hung = 0.0;
  lastHung = 0.0;
  if (low) {
    // The rain's outline as soft as the cloud's, and pushed about as it is: read as it was measured, it hangs in boxes.
    falling = skyFieldAt(from, skyLodOf(1.0));
    lie = skyNoises(vec3(w.xy * 0.2, 1.7 + heaved()));
    float base = BASE_KM + 0.3 * (lie.x - 0.5);
#ifdef SKY_ANATOMY
    // Under the strongest updraft the base is lower: a wall cloud. Told, as the dome on the storm's top is, by echo still strong high up.
    base -= WALL_KM * smoothstep(uLow + 16.0, uLow + 30.0, skyShape(vec3(from.xy, (ANVIL_KM - 1.5) / uExtentKm.z)).x);
#endif
    above = smoothstep(base - 0.1, base + 0.45, w.z);
    if (above < 1.0) {
      // Under the base, what falls out of the cloud above it: the echo just inside the base, a little weaker for the way down.
      vec2 inside = skyFieldAt(vec3(from.xy, (BASE_KM + 0.6) / uExtentKm.z), skyLodOf(1.0));
#ifdef SKY_ANATOMY
      float here = max(inside.x, falling.x);
      if (w.z > BASE_KM - SHELF_KM - 0.2) {
        // A shelf along the storm's leading edge: where heavy rain stands a few kilometres back the way the storm came
        // from and little falls yet, the air it pushes out lifts a smooth wedge of cloud, thick and low by the rain and
        // thinning away from it, its top level with the base.
        vec2 back = vec2(ANVIL_WIND.x, -ANVIL_WIND.y) / uExtentKm.xy;
        float inKm = (BASE_KM + 0.6) / uExtentKm.z;
        float close = smoothstep(uLow + 12.0, uLow + 24.0, skyFieldAt(vec3(from.xy - back * 1.6, inKm), skyLodOf(1.0)).x);
        float far = smoothstep(uLow + 12.0, uLow + 24.0, skyFieldAt(vec3(from.xy - back * 4.0, inKm), skyLodOf(1.0)).x);
        float ahead = max(close, 0.75 * far) * (1.0 - smoothstep(uLow + 4.0, uLow + 14.0, here));
        if (ahead > 0.0) {
          // Its underside, in long rolls along the edge and lower by the rain; its top a little under where the base is.
          float under = base - SHELF_KM * (0.35 + 0.65 * close) * ahead * (0.8 + 0.4 * lie.y);
          hung = ahead * min(smoothstep(under, under + 0.22, w.z), 1.0 - smoothstep(base - 0.05, base + 0.3, w.z));
        }
      }
      if (w.z > BASE_KM - SCUD_KM - 0.1 && w.z < BASE_KM + 0.2) {
        // Scud: shreds of cloud hanging in the damp air where rain has begun to fall, ragged and never the same for long.
        float damp = smoothstep(uLow + 2.0, uLow + 12.0, here) * (1.0 - 0.6 * smoothstep(uLow + 22.0, uLow + 34.0, here));
        // None of it under steady rain.
        if (damp > 0.0) damp *= 1.0 - skySteadyAt(p);
        if (damp > 0.0) {
          vec3 drifted = welling(w, -0.5);
          float shreds = 0.5 * (skyNoises(drifted * vec3(1.1, 1.1, 1.6) + 13.3).y + skyNoises(drifted * vec3(2.6, 2.6, 3.4) + 4.7).x);
          // Fewer and thinner the further down, and torn by the fine billows all through: as many at every height
          // filled the damp air whole, and hung under the base as loaves as wide as the rain.
          float down = (BASE_KM + 0.1 - w.z) / (SCUD_KM * (0.7 + 0.6 * lie.y));
          float torn = shreds - mix(0.54, 0.95, clamp(down, 0.0, 1.0));
          // The billows are several reads: asked only where they could leave anything.
          if (torn > -0.1) torn += 0.5 * (skyDetail(drifted) - 0.8);
          hung = max(hung, 0.7 * damp * smoothstep(0.0, 0.16, torn) * (1.0 - smoothstep(BASE_KM - 0.1, BASE_KM + 0.2, w.z)));
        }
      }
#endif
      if (inside.x - 4.0 > falling.x) falling = vec2(inside.x - 4.0, inside.y);
    }
  }
  lastInside = -0.4;
  lastFirm = 0.0;
  lastRain = hung <= 0.0;
  // Nothing there, and nothing under it for a puff to lift up to here: no
  // cloud, and no more worked out. Asked only by a long step: a short one
  // is where a long one found some.
  if (!skyFinePhase) {
    float reach = max(max(max(field.x, skyShape(from).x), skyShape(from - 0.9 * swell).x), falling.x);
    if (reach <= uLow - 13.0 && anvil <= 0.0 && hung <= 0.0) return 0.0;
  }

  // Let down to nothing over the last of a tile with none next to it: its cloud and its rain go no further, and are not cut off.
  float letDown = 1.0;
  if (uBare != vec4(0.0)) {
    vec4 left = vec4(p.x, 1.0 - p.x, p.y, 1.0 - p.y) * uExtentKm.xxyy;
    vec4 down = mix(vec4(1.0), smoothstep(0.2, 2.6, left), uBare);
    letDown = min(min(down.x, down.y), min(down.z, down.w));
  }
  // Under the base it is rain, where it falls.
  float rain = above < 1.0 ? rainShaft(w, falling, above) * letDown : 0.0;
  // What hangs under the base is cloud in its own right, thin at its edge: seen whether or not there is more above it.
  hung *= letDown;
  if (hung > 0.0) {
    lastHung = smoothstep(0.0, 0.3, hung);
    lastInside = hung;
    lastFirm = smoothstep(0.2, 0.6, hung);
    rain = max(rain, smoothstep(0.0, 0.35, hung) * 1.1);
  }
  if (above <= 0.0) {
    if (rain > 0.0) lastSteady = skySteadyAt(p);
    return rain;
  }
  float hungInside = lastInside, hungFirm = lastFirm;

  // How steady the rain is here (the storm layer's \`STEADY\`): its cloud is a sheet, not heaps.
  float steady = skySteadyAt(p);
  lastSteady = steady;
  float puff = mix(puffs(w), 0.9, 0.75 * steady);
  lastPuff = puff;
  if (!low) lie = skyNoises(vec3(w.xy * 0.2, 1.7 + heaved()));
  // Turrets: stretches a few kilometres across where the top stands higher, and lower between.
  float turret = (lie.y - 0.5) * (1.0 - sheet) * (1.0 - steady);
  // The field read where the puff pushes it from: tops and sides stand out where a puff is, and sink in the creases.
  vec3 lifted = from - (puff - 0.72 + 0.9 * turret) * swell;
  vec2 pushed = skyShape(lifted);
  // And the echo as it is there: read coarse, a cell a kilometre across is
  // thinned to nothing. So a cloud is its echo with the coarse outline for
  // a skirt round it, which is where the puffs and billows cut deep.
  float core = skyFieldAt(lifted, skyLodOf(0.8)).x - 5.0;
  float echo = max(pushed.x, core);
  // A sheet is whole wherever it rains at all: the weaker places of an even echo are no gaps in it.
  float body = max(smoothstep(uLow - 12.0, mix(uHigh - 3.0, uLow, steady), echo) * max(pushed.y, sheet), anvil);
  body *= letDown;
  // The air above lets it no higher than the lid, and there it ends as a
  // surface too: rounded off, not cut. Over the strongest updrafts, told by
  // how strong the echo still is up there, it goes through: a dome.
  if (w.z > LID_KM - 1.6) {
    float lid = LID_KM + 0.5 * turret + DOME_KM * smoothstep(uLow + 6.0, uLow + 26.0, skyShape(vec3(p.xy, (LID_KM - 0.6) / uExtentKm.z)).x);
    body *= clamp((lid - w.z) / 1.4, 0.0, 1.0);
  }
  if (body <= 0.0) return rain;
  // Its edge eaten by the creases; its inside left whole.
  float eaten = 1.5 * (1.0 - puff);
  // An anvil is drawn out, not heaped up: its fibres in place of puffs, and an edge that thins away.
  if (sheet > 0.0) eaten = mix(eaten, 0.34 * (1.0 - fibre) + 0.16 * (1.0 - puff), sheet);
#ifdef SKY_POUCHES
  // Where an anvil hangs in pouches, its underside is them, smooth and round, and not the puffs and creases of a tower.
  float pouched = pouchWhere * clamp(5.0 * (anvil - smoothstep(uLow - 12.0, uHigh - 3.0, echo) * max(pushed.y, sheet)), 0.0, 1.0);
  eaten = mix(eaten, 0.2 * (1.0 - fibre), pouched);
#define POUCH_CALM (1.0 - 0.7 * pouched)
#else
#define POUCH_CALM 1.0
#endif
  // And eaten again by the fine billows; less in an anvil, which is smooth.
  // A sample that only asks reads them blurred over its long step, and
  // takes them for a little fuller than that: the cloud it finds is then
  // all but the tips of what the short steps draw, and not the whole of
  // the edge before it was eaten, which they would cross for nothing.
  lastDetail = mix(skyDetail(w), 0.9, 0.85 * steady);
  // Not the same all over: a cloud has stretches that are knobbly, where it
  // is growing, and stretches worn smooth, a few kilometres of each.
  lastRough = smoothstep(-0.22, 0.22, drift.x - drift.y + 0.5 * (lie.x - 0.5));
  eaten += mix(0.42, 0.95, lastRough) * (1.0 - 0.6 * sheet) * (1.0 - eaten) * (1.0 - min(lastDetail + (skyFinePhase ? 0.0 : 0.2), 1.0)) * POUCH_CALM;
  // Weak echo is the thin part of a storm: a sheet of cloud, not a tower of it.
  // Told by the echo as it is there, not as the outline reads it: that one
  // is weak at the edge of every cloud, the strongest tower's too.
  float thick = mix(mix(0.3, 0.8, steady), 1.0, smoothstep(uLow - 4.0, uLow + 14.0, max(pushed.x, core)));
  // Thin, and flat on top, where the air above will not let it higher.
  // An anvil is thin at its edge and as good as solid where it leaves the storm.
  thick = mix(thick, mix(0.3, 0.75, max(anvil * anvil, smoothstep(uLow + 2.0, uLow + 16.0, max(pushed.x, core)))), sheet);
  // With an edge, as hard as the step lets it be drawn: at the shortest it
  // is a surface, the billows standing out of it, where over a long step
  // one that hard would be grain. And thick behind it, where the cloud is
  // thick at all: a tower is solid a few hundred metres in, a veil stays one.
  float edge = clamp(0.7 * skyStepKm, 0.03, 0.4);
  lastInside = (body - eaten) / (1.0 - eaten);
  // Its base is a surface as its sides are, and faces down: told by the echo alone, which goes on below it, a
  // cloud seen from under it was lit as the walls inside it are, in folds.
  if (low) lastInside = min(lastInside, 0.8 * (above - 0.1));
  lastFirm = smoothstep(0.35, 0.8, thick);
  float cloud = smoothstep(0.0, edge, lastInside) * thick * mix(0.5, 2.5, smoothstep(0.3, 1.0, thick)) * above;
  // Where what hangs under the base is more of a cloud than the cloud is there, the surface is its own.
  if (hung > 0.0 && rain > cloud) {
    lastInside = hungInside;
    lastFirm = hungFirm;
  } else {
    lastHung *= 1.0 - above;
  }
  if (cloud > 0.002) lastRain = false;
  return max(cloud, rain);
}

/**
 * Which way the cloud's surface faces where a ray has just met it, and how
 * much of a surface it is there: asked once as the ray goes in (the march
 * clears \`skyFaced\` whenever it has been through clear air), and kept for
 * the few hundred metres it is seen into. Told by the cloud itself, puffs
 * and billows and all, a couple of hundred metres on each way.
 */
bool skyFaced = false;
vec3 skyFacing = vec3(0.0, 0.0, 1.0);
#ifdef SKY_PUFF_SHADE
/** How many kilometres of this cloud's own puffs stand between that surface and the sun, within two kilometres of it. */
float skyShadeKm = 0.0;
#endif
void faceSky(vec3 p) {
  float puff = lastPuff, detail = lastDetail, rough = lastRough, shaft = lastShaft, here = lastInside, firm = lastFirm, hang = lastHung;
  float reach = max(${FACE_KM}, 1.5 * pixelRad * rayKm);
  vec3 up;
  for (int axis = 0; axis < 3; axis += 1) {
    vec3 aside = p;
    aside[axis] += reach / uExtentKm[axis];
    skyDensity(aside, sampleField(aside));
    up[axis] = here - lastInside;
  }
  skyFacing = length(up) > 0.001 ? normalize(up) : vec3(0.0, 0.0, 1.0);
  skyFaced = true;
#ifdef SKY_PUFF_SHADE
  // And what of the cloud stands towards the sun from just outside it: the puff next to this one, which the cloud's
  // kept light is too coarse to know of. Three looks, further apart as they go, each for the stretch up to it; asked as
  // a long step asks, blurred, which is what a shadow is. Once for a surface, as its facing is.
  {
    bool phase = skyFinePhase;
    float lod = skyLod;
    skyFinePhase = false;
    skyLod = lod + 1.0;
    vec3 outside = p + skyFacing * (0.12 / uExtentKm);
    vec3 sunward = normalize(SUN) / uExtentKm;
    float shade = 0.0, last = 0.0;
    for (int k = 1; k <= 3; k += 1) {
      float at = 0.22 * float(k * k);
      vec3 q = outside + sunward * at;
      skyDensity(q, sampleField(q));
      shade += smoothstep(0.0, 0.35, lastInside) * lastFirm * (at - last);
      last = at;
    }
    skyShadeKm = shade;
    skyFinePhase = phase;
    skyLod = lod;
  }
#endif
  lastPuff = puff; lastDetail = detail; lastRough = rough; lastShaft = shaft; lastInside = here; lastFirm = firm; lastHung = hang;
}

/** A band of colour so many degrees off its middle, and as wide. */
float bowBand(float off, float wide) { return exp(-off * off / (wide * wide)); }

/**
 * How far the ray looks from the point opposite the sun, degrees, as it is
 * drawn: the map draws the world taller than it is, and places the sun as
 * it stands, so a bow measured so is round in the picture.
 */
float fromAntisun() {
  vec3 drawn = normalize(rayWay * vec3(1.0, 1.0, ${VERTICAL_SCALE.toFixed(2)}));
  return degrees(acos(clamp(-dot(drawn, normalize(SUN)), -1.0, 1.0)));
}

/**
 * What sunlit rain sends back so far from the point opposite the sun: the
 * light of the bows, as much of the sun's red, green and blue, and how much
 * brighter or darker the rain itself is there. The first bow 40.6 to 42.4
 * degrees out, red outside; the second, fainter and wider, 50.4 to 53.5,
 * red inside. Brighter inside the first, darker between the two.
 */
vec4 rainbow(float deg) {
  vec3 first = vec3(bowBand(deg - 42.0, 0.6) + 0.25 * bowBand(deg - 40.7, 0.45), bowBand(deg - 41.45, 0.55), bowBand(deg - 40.85, 0.55));
  vec3 second = vec3(bowBand(deg - 50.9, 0.8), bowBand(deg - 51.9, 0.8), bowBand(deg - 52.9, 0.85));
  float inside = 0.14 * smoothstep(25.0, 41.5, deg) * (1.0 - smoothstep(41.5, 42.5, deg));
  float between = 0.1 * smoothstep(42.0, 43.0, deg) * (1.0 - smoothstep(49.8, 50.8, deg));
  // A little white in each: the sun is a disc and not a point, and the drops are of every size.
  return vec4(mix(first, vec3(0.45), 0.2) + 0.4 * mix(second, vec3(0.45), 0.25), inside - between);
}

/**
 * The glory a cloud of water drops shows round the point opposite the sun,
 * seen from above: a brighter middle and two faint rings, each blue inside
 * and red outside, the first red 2.8 degrees out and the second 5.
 */
vec3 glory(float deg) {
  vec3 rings = vec3(bowBand(deg - 2.8, 0.45), bowBand(deg - 2.3, 0.4), bowBand(deg - 1.85, 0.4))
    + 0.55 * vec3(bowBand(deg - 5.0, 0.55), bowBand(deg - 4.45, 0.5), bowBand(deg - 3.95, 0.5));
  return rings + vec3(0.75, 0.75, 0.7) * bowBand(deg, 1.1);
}

vec3 skyLight(vec3 p, float heightKm, float towardSun) {
  vec3 sun = normalize(SUN);
  // How much cloud towards the sun, and how open the sky above: kept for each cloud, as far as it reaches.
  // It is kept a kilometre coarse, so a surface reads it from a little way out in front of itself, or it would stand in its own shadow.
  if (!skyFaced && lastFirm > 0.0) faceSky(p);
  vec2 lit = skyLit(p + skyFacing * (lastFirm * ${LIGHT_OUT_KM}) / uExtentKm);
  float depth = max(lit.x - ${LIGHT_SKIN_KM}, 0.0) * ${SHADOW_PER_KM};
#ifdef SKY_PUFF_SHADE
  if (skyFaced) depth += 0.85 * skyShadeKm * ${SHADOW_PER_KM};
#endif
  float direct = exp(-depth);
  // Light scattered many times goes deeper than the first bounce: a shadowed side is blue-grey, not black.
  float sunlit = 0.74 * direct + 0.26 * exp(-0.17 * depth);
  // The sky's light, from above: less under the cloud's own top, and less of it low down.
  float open = lit.y;
  float lift = clamp((heightKm - BASE_KM) / 5.0, 0.0, 1.0);
  vec3 ambient = uSkyTone * mix(vec3(0.33, 0.38, 0.47), SKYLIGHT, 0.3 + 0.7 * lift) * (0.28 + 0.72 * open);
  // Looking into the sun, the thin edge it shines through is the brightest thing in the sky.
  float rim = pow(max(towardSun, 0.0), 10.0) * direct;
#ifdef SKY_PUFF_SHADE
  // A lining: the last of an edge, and a veil, pass the sun's light on forwards, over a wider way round it than the rim.
  float thin = 1.0 - smoothstep(0.0, 0.45, lastInside) * lastFirm;
  rim = rim * (1.0 + 1.6 * thin) + 0.3 * pow(max(towardSun, 0.0), 4.0) * direct * thin;
#endif
  // The cloud's own relief. It is so thick that light leaves it within a
  // couple of hundred metres of where it went in: lit as a wall of snow is,
  // by how squarely each face of it meets the sun, and a little round the
  // corner, where light comes out that went in beside it.
  vec3 w = worldKm(p);
  float square = dot(skyFacing, sun);
  float faced = mix(max(square, 0.0), pow(0.5 + 0.5 * square, 2.0), 0.3);
  // A veil is lit through, whichever way it lies.
  faced = mix(0.6, faced, lastFirm);
  // And a crease is shaded by what stands round it, whichever way the sun is.
  float nook = smoothstep(0.15, 0.75, lastPuff);
  float crack = mix(1.0, smoothstep(0.1, 0.55, lastDetail), mix(0.3, 0.8, lastRough));
  float crease = mix(0.55, 1.0, nook) * mix(0.68, 1.0, crack);
  // In its own shadow a cloud still has a bright side and a dark one: the
  // sky is brighter the higher and the nearer the sun one looks, what is lit
  // of the cloud lights the rest, and from below comes what the ground gives back.
  vec3 sunshine = sunlightAt(heightKm);
  float over = 0.5 + 0.5 * skyFacing.z * lastFirm;
  float round = mix(0.5, 0.5 + 0.5 * square, lastFirm);
  // What lights shade is half the sun's colour and half the sky's: white by day, and blue against a red sunset.
  vec3 around = mix(sunshine, uSkyTone * vec3(0.86, 0.95, 1.1), 0.6);
  vec3 colour = sunshine * (sunlit * faced * mix(1.0, crease, 0.75) * 1.08 + 0.5 * rim)
    + around * 0.31 * round * round * (0.4 + 0.6 * open) * crease
    + ambient * mix(0.2, 0.95, over) * crease * 0.58
    + sunshine * vec3(0.05, 0.055, 0.035) * (1.0 - over) * (1.0 - 0.6 * lift) * min(1.6 * max(sun.z, 0.0), 1.0);
  // A sheet of rain cloud lets daylight through all over, grey and not the sky's blue: its underside is brighter than
  // a storm's of the same depth, whose light goes out at its sides.
  vec3 passed = mix(sunshine, vec3(dot(sunshine, vec3(0.3, 0.5, 0.2))), 0.5) * (0.6 * lastSteady * (1.0 - sunlit) * max(sun.z, 0.0));
  colour += passed * (1.0 - over);
  // Rain is grey, the heavier the darker, and brighter where the sun is on it.
  float under = 1.0 - smoothstep(BASE_KM - 0.3, BASE_KM + 0.4, heightKm);
  vec3 wet = mix(vec3(0.27, 0.31, 0.37), vec3(0.1, 0.12, 0.16), lastShaft);
  vec3 rain = uSkyTone * wet * (0.5 + 0.5 * sunlit) + rainShine(sunshine, direct, towardSun);
  rain += passed;
  // Where the sun reaches it, rain makes its bows, and a cloud of water seen from above its glory: where the sun is in the sky, not on the screen's.
  float bows = uSunBows.x * direct;
  if (bows > 0.01) {
    float deg = fromAntisun();
    if (under > 0.0 && deg < 56.0) {
      vec4 bow = rainbow(deg);
      rain = rain * (1.0 + bow.a * bows) + sunshine * bow.rgb * (0.22 * bows);
    }
    // A quarter of the sun at its brightest: at less it was lost in the shading of the white cloud under it. Ice, up in an anvil, makes none.
    if (under < 1.0 && deg < 7.0) {
      colour += sunshine * glory(deg) * (0.25 * bows * (1.0 - under) * (1.0 - smoothstep(6.5, 7.5, heightKm)));
    }
  }
  // But what hangs under the base is cloud: in the shade of all that is over it, and grey for that, not for being rain.
  colour = mix(colour, rain, under * 0.9 * (1.0 - 0.75 * lastHung));
  // Lightning: a light inside the cloud, where it is, for as long as it flickers.
  if (uGlow.w > 0.0) {
    vec3 from = vec3(w.xy, heightKm) - uGlow.xyz;
    colour += vec3(0.78, 0.84, 1.0) * uGlow.w * 2.6 * exp(-dot(from, from) / 26.0);
  }
  // The air between: far clouds go the colour of the horizon.
  return airedSky(colour, towardSun, heightKm);
}
#endif
`;
