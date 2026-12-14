/**
 * The sky of a flight: the storms as clouds to fly among, where the map
 * draws them as storms to read.
 *
 * The map's white cloud is the radar's field with a lumpy edge, and from the
 * ground up it is the rain: walls down to the sea, flat on top, which from
 * a cockpit is a curtain and not a cloud. This takes the same field for
 * where the weather is and how tall, and makes the rest up as a painter
 * would: a level, dark base with the rain falling out of it in shafts, hard
 * towers that boil up into puffs with smaller puffs on them, creases
 * between, a sunlit side nearly white against a blue-grey shadowed one, a
 * bright rim against the sun, an anvil drawn out into fibres, and haze
 * taking the far ones. Not a claim about what the cloud over a given echo
 * looked like.
 *
 * GLSL, handed to the storm layer in place of its own description of the
 * white cloud (`CloudsLayer.setScenic`, which says what the functions are
 * and what they may use). Here and not there because it is the flight's,
 * and comes with it.
 *
 * ## Cloud or rain
 *
 * A radar does not see cloud. It sees what is falling, or large enough to
 * fall: rain, hail, and the snow and graupel held up inside a storm. So what
 * of its echo is drawn white and what as rain is assumed, as follows.
 *
 * - Above the cloud base, echo is inside cloud: precipitation is made
 *   there, so there is cloud round it. Drawn as cloud, and a little wider
 *   than the echo, since a cloud is wider than what falls from it.
 * - Below the base, strong echo is rain on its way down, with clear air
 *   round it: drawn as grey shafts, a kilometre or two across, leaning a
 *   little with the wind and streaked. Weak echo below the base is drawn as
 *   nothing in standard fidelity: it was a grey column hanging in clear air,
 *   which no one has seen under a shower. In high fidelity it is virga,
 *   rain that dries up on the way down, hanging under the base and fading
 *   out within a kilometre or so of it.
 * - Echo that reaches very high belongs to a storm tall enough to have an
 *   anvil: up there the cloud is drawn as a flat sheet, spreading a few
 *   kilometres past the echo, with a level top and fibres at its edge.
 * - Weak echo aloft is the thin, spread-out part of a storm, or snow that
 *   will not reach the ground: cloud still, but less of it, so it reads as a
 *   sheet beside the towers.
 *
 * The base is one height for every storm in view: where the weather
 * stations round the flight put it (cloudBase.ts), lower on a damp day, and
 * a usual one where there are none.
 *
 * ## The shape: coverage, eaten by billows
 *
 * The echo, smoothed, says how much of the air is cloud (its coverage, 0 to
 * 1). Billows (the noise cube's puffs, cloudNoise.ts) are then eaten out of
 * it from the outside in: where the coverage is less than the billow there
 * asks for, there is no cloud, and past that the cloud thickens quickly.
 * So the edge of a cloud is where the noise says, not where the radar's
 * voxels do, and it is crisp: a cloud is opaque a few hundred metres in,
 * about twenty times what the map's cloud is, and its edge is a cauliflower
 * and not a fog.
 *
 * ## Its own march
 *
 * The map's march takes its steps in the radar's voxels, a kilometre and
 * more along these tiles; against billows two or three kilometres across
 * that is a step and a half to each, and what came out was the radar's
 * columns, drawn out up and down and smeared by the dither. This sky brings
 * a march of its own (`skyMarch`), with steps in kilometres: a few hundred
 * metres beside the eye, longer far off (cloudBudget.ts says how), and
 * twice as long through clear air until cloud is found, when it steps back
 * and goes on at the fine length.
 *
 * ## Two skies
 *
 * Every flight gets the march, the shape and the cheap light: noise read
 * from a small cube made once in place of noise worked out at every step,
 * light that scatters forwards a good deal and backwards a little (two lobes
 * of the Henyey-Greenstein curve), thin edges that are darker than the body
 * behind them unless the sun is behind them (the powder effect), a base
 * that is dark and level and a top that is bright, and a filmic curve.
 *
 * The high fidelity sky (`high`) is a different shader with more of the
 * light worked out and finer steps: up to six looks towards the sun, spread
 * in a cone, with light scattered more than once, a look up and down for the
 * sky's light and the dark ground's, fine billows eating the cloud's edge,
 * ragged scud under a storm's base, virga, and a lightning stroke that is a
 * channel through the cloud and not a point. How many of those looks there
 * are comes each frame from cloudBudget.ts, so a machine that is struggling
 * gets fewer.
 */
import { USUAL_BASE_KM } from "./cloudBase";
import { SKY_STEP_GROWS_KM, SKY_STEP_LONGEST_KM } from "./cloudBudget";

/** How opaque the cloud is to its own shadows, per kilometre: less than to the eye, or every shadowed side is black. */
const SHADOW_PER_KM = "1.9";

/** How opaque the thickest cloud is to the eye, per kilometre: two hundred metres in, five sixths of what is behind it is gone. */
const CLOUD_PER_KM = "9.0";

/** The most steps a ray takes through one tile: a bound for the shader's loop, which far more than any ray needs in practice. */
const STEPS_STANDARD = 120;
const STEPS_HIGH = 176;

/**
 * The sun's light as it reaches a point, worked out as the flight always has:
 * three looks towards the sun, out to four kilometres, and the multiple
 * scattering stood in for by a second, shallower exponential. Leaves `direct`
 * (what gets through once) and `shine` (how much sun there is to see, with its
 * phase).
 */
const SUN_STANDARD = `
  float depth = 0.0;
  float last = 0.0;
  for (int k = 0; k < 3; k += 1) {
    float at = 0.3 + 0.6 * float(k * k + k);
    depth += skyBody(p + lastShift + sun * at / uExtentKm) * (at - last);
    last = at;
  }
  depth *= ${SHADOW_PER_KM};
  float direct = exp(-depth);
  // Light scattered many times goes deeper than the first bounce: a shadowed side is blue-grey, not black.
  float sunlit = 0.78 * direct + 0.22 * exp(-0.2 * depth);
  float shine = sunlit * (0.4 + 0.8 * phase(towardSun, 1.0) * (0.35 + 0.65 * direct));`;

/**
 * The same with more of it worked out: up to six looks towards the sun, laid
 * in a cone so that the shadow of a puff that is beside the line to the sun
 * counts too, spaced out to about five kilometres; and the light taken as
 * having scattered up to three times, each time reaching deeper (a lower
 * extinction), at less of a peak (a flatter phase) and with less of it, which
 * is what a thick cloud's glow from within is made of.
 */
const SUN_HIGH = `
  float depth = 0.0;
  float last = 0.0;
  float taps = max(uBudget.x, 1.0);
  for (int k = 0; k < 6; k += 1) {
    if (float(k) >= taps) break;
    float along = (float(k) + 0.5) / taps;
    float at = 0.2 + 5.0 * along * along;
    // A cone that widens with the distance: a hundred and fifty metres off the line for each kilometre along it.
    depth += skyBody(p + lastShift + (sun * at + CONE[k] * at * 0.15) / uExtentKm) * (at - last);
    last = at;
  }
  depth *= ${SHADOW_PER_KM};
  float direct = exp(-depth);
  float shine = 0.0;
  float total = 0.0;
  float a = 1.0;
  float b = 1.0;
  float c = 1.0;
  for (int i = 0; i < 3; i += 1) {
    if (float(i) >= uBudget.z) break;
    float through = exp(-depth * b);
    shine += a * through * (0.4 + 0.8 * phase(towardSun, c) * (0.35 + 0.65 * through));
    total += a;
    a *= 0.5;
    b *= 0.4;
    c *= 0.5;
  }
  shine /= total;`;

/** The sky's light as the standard sky has it: one look up. Leaves `open`, how much of the sky above can be seen from here, 0 to 1. */
const SKY_STANDARD = `
  float over = skyBody(p + lastShift + vec3(0.0, 0.0, 1.3 / uExtentKm.z)) * 2.2;
  float open = exp(-0.6 * over);
  float ground = 0.0;`;

/** And with up to three looks up, at 1.3, 3 and 5.5 kilometres, and the share of the light a dark ground sends back up under the cloud. Leaves `ground` too. */
const SKY_HIGH = `
  float over = 0.0;
  for (int k = 0; k < 3; k += 1) {
    if (float(k) >= uBudget.y) break;
    float at = 1.3 + 0.9 * float(k * k + k) * 0.8;
    over += skyBody(p + lastShift + vec3(0.0, 0.0, at / uExtentKm.z)) * 1.1 / (1.0 + 0.35 * float(k));
  }
  float open = exp(-0.6 * over * 2.0 / max(uBudget.y * 0.8, 1.0));
  // What the ground sends back: little, and lost to the cloud above; its colour is that of dark fields and sea.
  float ground = (1.0 - open) * (1.0 - smoothstep(BASE_KM, BASE_KM + 3.0, heightKm));`;

/**
 * A lightning stroke as a point, as the flight has always had it; how far
 * from it is told in true kilometres (the frame's are stretched by the
 * latitude), and the light is `bloom`'s.
 */
const LIGHTNING_STANDARD = `
    vec3 from = vec3(worldKm(p).xy, heightKm) - uGlow.xyz;
    from.xy *= abs(uExtentKm.xy / uWorld.zw);
    glow = bloom(dot(from, from));`;

/**
 * A stroke as a channel: the vertical line from just under the base up to the
 * strike's height and a little above it, the nearest point of which lights
 * the cloud, less what cloud there is between that point and this one. What
 * gets through is lit from within: the billows nearest the channel glow, the
 * ones behind a thicker wall of cloud less, so a flash shows the storm's
 * insides for as long as it lasts.
 */
const LIGHTNING_HIGH = `
    vec3 here = vec3(worldKm(p).xy, heightKm);
    vec3 channel = vec3(uGlow.xy, clamp(heightKm, BASE_KM - 0.2, uGlow.z + 1.5));
    vec3 from = here - channel;
    from.xy *= abs(uExtentKm.xy / uWorld.zw);
    float far2 = dot(from, from);
    if (far2 < 144.0) {
      float blocked = 0.0;
      for (int k = 0; k < 3; k += 1) {
        vec3 km = mix(here, channel, (float(k) + 0.5) / 3.0);
        blocked += skyBody(vec3((km.xy - uWorld.xy) / uWorld.zw, km.z / uExtentKm.z));
      }
      blocked *= sqrt(far2) / 3.0 * ${SHADOW_PER_KM} * 0.6;
      glow = bloom(far2) * (0.25 + 0.75 * exp(-blocked));
    }`;

/**
 * The sky with its clouds beginning `baseKm` above the sea (cloudBase.ts
 * says where that is), and with `high` the dearer light described above.
 * Another base, or the other fidelity, is another shader: it changes with the
 * weather and the reader's choice, not with the frame.
 */
export const cloudscape = (baseKm: number, high = false): string => `
// Tells the march that the light below is already toned: a filmic curve is applied here, not an exponential one there.
#define SKY_TONED
// And that this sky brings its own march, skyMarch, with steps in kilometres.
#define SKY_MARCH
/** Where cloud begins, kilometres above the sea: below it is rain. */
const float BASE_KM = ${(Number.isFinite(baseKm) ? baseKm : USUAL_BASE_KM).toFixed(2)};
/** How far a puff pushes the cloud's top up, and a crease lets it down, km. */
const float SWELL_KM = 1.9;
/** Where a tall storm's top stops rising and spreads, km, how far out it spreads, and where the sky puts a lid on it. */
const float ANVIL_KM = 8.5;
const float ANVIL_SPREAD_KM = 4.5;
const float LID_KM = 12.6;
const float FIDELITY_HIGH = ${high ? "1.0" : "0.0"};
/** The bound on a ray's steps through one tile, and how its step grows with the distance (cloudBudget.ts). */
const int SKY_STEPS = ${high ? STEPS_HIGH : STEPS_STANDARD};
const float STEP_GROWS_KM = ${SKY_STEP_GROWS_KM.toFixed(2)};
const float STEP_LONGEST_KM = ${SKY_STEP_LONGEST_KM.toFixed(2)};
/** Cloud this dense where a ray comes into it is a body, whose edge the march finds rather than dithers past; thinner is rain and haze. */
const float SKIN_DENSITY = 0.08;
/** Directions the sun's looks are spread in, a cone round the line to the sun, not on any particular unit. */
const vec3 CONE[6] = vec3[6](
  vec3(0.6, 0.3, -0.5), vec3(-0.5, 0.6, 0.4), vec3(0.2, -0.7, 0.5),
  vec3(-0.6, -0.4, -0.3), vec3(0.5, 0.5, 0.6), vec3(-0.2, -0.5, -0.7));

/**
 * Smooth noise, 0 to 1, a cell a unit across: noise3's look, read from the
 * cube (cloudNoise.ts) with one lookup where noise3 hashed eight corners.
 * The cube holds four hills to a side, so four units to a repeat.
 */
float lump(vec3 p) {
  return texture(uNoise, p * 0.25).r;
}

/** Puffs: 1 in the middle of one, 0 in the creases between. Three kilometres across, with ones of half that on them. */
float puffs(vec3 w) {
  float large = texture(uNoise, w * vec3(0.32, 0.32, 0.42) * 0.25).g;
  float small = texture(uNoise, (w * vec3(0.62, 0.62, 0.8) + 11.0) * 0.125).b;
  return 0.62 * large + 0.38 * small;
}

/**
 * How much light a direction gets scattered into, two lobes of the
 * Henyey-Greenstein curve: a narrow one forwards (the glow of a cloud with the
 * sun behind it) and a broad one a little backwards. A thick cloud's light has
 * been scattered more than once and loses its peaks, which \`flatten\` says: 1
 * for the first, less for the later. About 1 sideways on.
 */
float phase(float cosine, float flatten) {
  float f = 0.7 * flatten;
  float b = -0.15 * flatten;
  float kf = 1.0 + f * f - 2.0 * f * cosine;
  float kb = 1.0 + b * b - 2.0 * b * cosine;
  return 0.3 * (1.0 - f * f) / (kf * sqrt(kf)) + 0.7 * (1.0 - b * b) / (kb * sqrt(kb));
}

/** A filmic curve (Narkowicz's fit of the ACES one): light to a picture, with a shoulder and a little toe, not a plain exponential. */
vec3 filmic(vec3 x) {
  x *= 1.3;
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

/**
 * How much a flash lights cloud whose distance from it, squared, is \`far2\`
 * km²: a bright core some two and a half kilometres across, where the cloud
 * round the stroke takes its light, and a faint halo a few kilometres more.
 * Not further: a flash lights its own cloud, not the sky's every one.
 */
float bloom(float far2) {
  return uGlow.w * (2.4 * exp(-far2 / 6.0) + 0.4 * exp(-sqrt(far2) / 2.5));
}

/** The base's height here, km: level, and uneven by a hundred metres or so over a few kilometres. */
float baseAt(vec3 w) {
  return BASE_KM + 0.25 * (lump(vec3(w.xy * 0.2, 1.7)) - 0.5);
}

/** How far a point is from the nearest side of the part of the tile that is drawn, km: its neighbours' cloud is past it. */
float sideKm(vec3 p) {
  vec2 low = (p.xy - uBoxMin.xy) * uExtentKm.xy;
  vec2 high = (uBoxMax.xy - p.xy) * uExtentKm.xy;
  return min(min(low.x, low.y), min(high.x, high.y));
}

/**
 * The echo just past the nearest side of the drawn box, dBZ: in a tile's
 * apron, what its neighbour holds there; past a side the box was cut down to,
 * the weak echo it was cut at. Low where nothing carries the cloud on past
 * that side, and there it has to thin away before it, or be cut off flat.
 */
float pastSide(vec3 p) {
  vec2 low = (p.xy - uBoxMin.xy) * uExtentKm.xy;
  vec2 high = (uBoxMax.xy - p.xy) * uExtentKm.xy;
  vec2 voxel = 0.5 / vec2(textureSize(uVolume, 0).xy);
  float nearest = min(min(low.x, low.y), min(high.x, high.y));
  vec3 past = p;
  if (nearest == low.x) past.x = uBoxMin.x - voxel.x;
  else if (nearest == high.x) past.x = uBoxMax.x + voxel.x;
  else if (nearest == low.y) past.y = uBoxMin.y - voxel.y;
  else past.y = uBoxMax.y + voxel.y;
  vec2 field = sampleField(past);
  return field.y > 0.05 ? field.x : uLow - 40.0;
}

/** How much of the way up from rain to cloud a height is: 0 under the base, 1 a hundred and fifty metres above it. */
float aboveBase(vec3 w) {
  float base = baseAt(w);
  return smoothstep(base - 0.02, base + 0.15, w.z);
}

/**
 * The cloud a point is before its puffs: wider than its rain, none below the
 * base, and weak echo only up to about the deck's top (skyDensity). For
 * shadows, which need no more than that and its larger billows: the radar's
 * field is the same from top to bottom of a column, and a shadow cast by it
 * as it is would stripe the cloud it falls on in columns from top to bottom.
 */
float skyBody(vec3 p) {
  vec2 field = sampleField(p);
  vec3 w = worldKm(p);
  float deck = 1.0 - (1.0 - smoothstep(uHigh - 2.0, uHigh + 10.0, field.x)) * smoothstep(BASE_KM + 3.4, BASE_KM + 4.6, w.z);
  float billows = clamp(0.4 + 1.5 * (lump(w * vec3(0.3, 0.3, 0.45) + 1.7) - 0.5), 0.0, 1.0);
  return smoothstep(uLow - 6.0, uHigh - 3.0, field.x) * field.y * smoothstep(BASE_KM - 0.1, BASE_KM + 0.4, w.z) * deck * billows;
}

/** How deep in a puff the point last asked of skyDensity was, 0 in a crease to 1: its light is asked next, and a crease is in shadow. */
float lastPuff = 1.0;
/** And how heavy the rain there, 0 to 1, where it was under the base: a heavier shaft is darker. */
float lastShaft = 0.0;
/** How thick the cloud itself was there, and how strong the echo in it: a thin edge is lit differently from the heart of a core. */
float lastDensity = 0.0;
float lastHeavy = 0.0;
/** How much of an anvil, 0 to 1, the height was: it is drawn brighter, being the top. */
float lastSheet = 0.0;
/**
 * How far the field was pushed there, in the cube's units: its shadows are
 * looked for in the field pushed as far, or they fall where the cloud is not
 * and stripe it with the field's own ripples.
 */
vec3 lastShift = vec3(0.0);

/**
 * Rain under the base: shafts where the echo is strong, a kilometre or two
 * across, leaning a little downwind as they fall, with streaks down them and
 * the air between clear. With high fidelity, virga too, under weaker echo,
 * and ragged scud: torn scraps of cloud hanging in the air just under the
 * base of a heavy storm.
 */
float rainShaft(vec3 w, vec2 field, float above) {
  float heavy = smoothstep(uHigh - 8.0, uHigh + 12.0, field.x) * field.y;
  lastShaft = heavy;
  float below = w.z - baseAt(w);
  // Leaning: three hundred metres downwind for each kilometre fallen.
  vec2 fallen = w.xy + vec2(0.3, 0.12) * below;
  float curtain = smoothstep(0.38, 0.72, lump(vec3(fallen * 0.5, 2.3)));
  // Streaks: fine across, long down, and drifting down with the rain, so they are not columns hanging still.
  float streak = 0.55 + 0.45 * lump(vec3(fallen * 2.6, w.z * 0.35));
  float rain = heavy * sqrt(heavy) * curtain * streak * (1.0 - above) * 0.06;
  if (FIDELITY_HIGH > 0.5) {
    // Virga: weaker echo's rain, which dries up within a kilometre or so of the base.
    float light = smoothstep(uLow, uHigh - 6.0, field.x) * field.y * (1.0 - heavy);
    float hang = smoothstep(-1.4, -0.1, below);
    rain += light * hang * hang * curtain * streak * (1.0 - above) * 0.05;
    float ragged = texture(uNoise, (w * vec3(0.9, 0.9, 1.8) + 5.0) * 0.125).b;
    float band = smoothstep(-1.0, -0.4, below) * (1.0 - smoothstep(-0.1, 0.1, below));
    rain += smoothstep(0.6, 0.85, ragged) * band * heavy * 0.5;
  }
  return rain;
}

float skyDensity(vec3 p, vec2 field) {
  vec3 w = worldKm(p);
  // Where the cloud stands, pushed a kilometre or two this way and that by
  // slow noise, differently at each height: a wall of echo becomes bulges.
  // (One lookup for both ways: the hills and the large puffs of the cube are unrelated.)
  vec2 drift = texture(uNoise, w * vec3(0.17, 0.17, 0.55) * 0.25 + 0.31).rg - 0.5;
  // And by a kilometre or so, every two or three kilometres up as well as
  // across: the radar's field is smooth upwards and rippled across by its
  // voxels, so its edge is fluted from top to bottom, which this bends.
  vec2 bend = texture(uNoise, w * vec3(0.4, 0.4, 0.5) * 0.25 + 0.57).rb - 0.5;
  // Less of both near the sides of the tile: past them this tile's texture is
  // its edge held, which its neighbour's cloud is not, and a cloud pushed
  // about by what each reads there breaks at the seam into a cliff.
  float free = smoothstep(0.5, 4.5, sideKm(p));
  vec3 from = p - vec3((drift * 4.2 + bend * 2.4) * free, 0.0) / uExtentKm;
  lastShift = from - p;
  // High up a storm's top has nowhere to go but out: an anvil, a sheet
  // reaching past the echo that feeds it. How much of one this height is.
  float sheet = smoothstep(ANVIL_KM, ANVIL_KM + 1.5, w.z);
  lastSheet = sheet;
  // Nothing there, and nothing under it for a puff to lift up to here: no cloud, and no more worked out.
  vec3 swell = vec3(0.0, 0.0, SWELL_KM / uExtentKm.z) * (1.0 - 0.8 * sheet);
  float reach = max(max(field.x, sampleField(from).x), sampleField(from - 0.9 * swell).x);
  // The echo within the anvil's reach, the strongest of four ways out: what spreads to here.
  float spread = -100.0;
  if (sheet > 0.0) {
    vec2 far = vec2(ANVIL_SPREAD_KM * sheet * free) / uExtentKm.xy;
    spread = max(max(sampleField(from + vec3(far.x, 0.0, 0.0)).x, sampleField(from - vec3(far.x, 0.0, 0.0)).x),
      max(sampleField(from + vec3(0.0, far.y, 0.0)).x, sampleField(from - vec3(0.0, far.y, 0.0)).x)) - 6.0;
    reach = max(reach, spread);
  }
  float above = aboveBase(w);
  // Under the base, what falls out of the cloud above it: the echo just inside the base, a little weaker for the way down.
  vec2 falling = field;
  if (above < 1.0) {
    vec2 inside = sampleField(vec3(p.xy, (BASE_KM + 0.6) / uExtentKm.z));
    if (inside.x - 4.0 > falling.x) falling = vec2(inside.x - 4.0, inside.y);
    reach = max(reach, falling.x);
  }
  lastDensity = 0.0;
  if (reach <= uLow - 10.0) return 0.0;

  // Under the base it is rain, where it falls: the echo as it is, not pushed about as the cloud is.
  float rain = above < 1.0 ? rainShaft(w, falling, above) : 0.0;
  lastDensity = rain;
  if (above <= 0.0) return rain;

  float puff = puffs(w);
  lastPuff = puff;
  // Turrets: stretches a few kilometres across where the top stands higher, and lower between.
  float turret = (lump(vec3(w.xy * 0.13, 5.0)) - 0.5) * (1.0 - sheet);
  // The field read where the puff pushes it from: tops and sides stand out where a puff is, and sink in the creases.
  vec2 pushed = sampleField(from - (puff - 0.44 + 0.9 * turret) * swell);
  float echo = max(pushed.x, spread);
  // How much of the air here is cloud: none well short of the echo's edge, all of it in the echo.
  float coverage = smoothstep(uLow - 6.0, uHigh + 2.0, echo) * max(pushed.y, sheet);
  // Heaped and hollowed by billows a few kilometres across that are not the
  // same from top to bottom, the more near a side of the tile, where the
  // pushing above has to let it be: there, and only there, the radar's own
  // columns would show through, a band of stripes along every seam.
  float heaped = lump(w * vec3(0.3, 0.3, 0.45) + 3.1) - 0.5;
  coverage *= clamp(1.0 + heaped * mix(1.0, 2.4, 1.0 - free), 0.0, 1.0);
  if (coverage <= 0.0) return rain;
  lastHeavy = smoothstep(uLow, uHigh + 14.0, echo);
  // Billows eaten out of it from the outside in: deep in the creases, a little by finer ones.
  float eaten = 0.62 * (1.0 - puff) + 0.12 * (1.0 - lump(w * 1.7));
  // An anvil is drawn out, not heaped up: long fibres in place of puffs, and an edge that thins away.
  eaten = mix(eaten, 0.42 * (1.0 - lump(vec3(w.x * 0.22, w.y * 0.9, w.z * 0.6 + 4.0))) + 0.14 * (1.0 - puff), sheet);
  if (FIDELITY_HIGH > 0.5) {
    // Finer billows still, a few hundred metres across, on the tops and sides; and on an anvil, the fine fibres that streak its edge.
    vec3 fineScale = mix(vec3(1.3, 1.3, 1.6), vec3(0.3, 1.8, 0.5), sheet);
    float fine = texture(uNoise, (w * fineScale + 0.37) * 0.0625).a;
    eaten += uBudget.w * mix(0.22, 0.2, sheet) * (1.0 - fine) * (1.0 - 0.4 * puff);
  }
  eaten = min(eaten, 0.92);
  // Cloud thins away near a side of its box that nothing carries it on past:
  // cut there flat, it would stand as a wall showing the field's inside in
  // stripes from top to bottom. Where the next tile holds echo it draws the
  // cloud on, and this side is left whole.
  float side = sideKm(p);
  if (side < 2.5) {
    float edge = (1.0 - smoothstep(0.3, 2.5, side)) * (1.0 - smoothstep(uLow - 4.0, uLow + 8.0, pastSide(p)));
    eaten = mix(eaten, 1.0, edge);
  }
  float shape = clamp((coverage - eaten) / max(1.0 - eaten, 0.05), 0.0, 1.0);
  if (shape <= 0.0) return rain;
  // Weak echo is the thin part of a storm: a sheet of cloud, not a tower of it.
  float thick = mix(0.25, 1.0, smoothstep(uLow - 4.0, uLow + 12.0, pushed.x));
  // And it is a deck, not a wall: weak echo stops a few kilometres over the
  // base at a lumpy top, and only a storm's stronger echo rises through it as
  // towers. (The radar sees light rain from the base to the freezing level and
  // above as one column, which drawn as it is stands as a cliff.)
  float tower = smoothstep(uHigh - 2.0, uHigh + 10.0, echo);
  float deckTop = BASE_KM + 2.2 + 2.6 * lump(vec3(w.xy * 0.09, 7.3)) + 0.8 * (puff - 0.5);
  thick *= 1.0 - (1.0 - max(tower, sheet)) * smoothstep(deckTop - 0.5, deckTop, w.z);
  // Thin, and flat on top, where the air above will not let it higher.
  thick = mix(thick, 0.6, sheet) * (1.0 - smoothstep(LID_KM - 0.6, LID_KM, w.z));
  // Solid a little way in from where the billows leave off: a hard edge, not a fog.
  float density = max(smoothstep(0.0, 0.45, shape) * thick * above, rain);
  lastDensity = density;
  return density;
}

vec3 skyLight(vec3 p, float heightKm, float towardSun) {
  vec3 sun = normalize(SUN);
  // The sun's light, through what cloud stands towards it.
  ${high ? SUN_HIGH : SUN_STANDARD}
  // The sky's light, from above: less under the cloud's own top, and less of it low down.
  ${high ? SKY_HIGH : SKY_STANDARD}
  float lift = clamp((heightKm - BASE_KM) / 6.0, 0.0, 1.0);
  vec3 ambient = mix(vec3(0.26, 0.3, 0.38), SKYLIGHT, 0.2 + 0.8 * lift) * (0.25 + 0.75 * open) + vec3(0.08, 0.09, 0.08) * ground;
  // A thin edge is darker than the body behind it, which is what the sun has gone deeper into (the powder effect); against the sun it is bright instead.
  float powder = 1.0 - exp(-lastDensity * 6.0);
  shine *= mix(1.0, 0.5 + 0.5 * powder, 1.0 - max(towardSun, 0.0));
  // A crease between two puffs is shaded by both, whichever way the sun
  // stands; and a puff has a side towards the sun and one away from it, told
  // by whether there is more of it that way: the relief of a cumulus.
  // (Told by a plain noise the size of the puffs, which is near enough and a quarter of the work of asking them again.)
  vec3 here = worldKm(p) * vec3(0.32, 0.32, 0.42);
  float away = lump(here + sun * 0.22) - lump(here);
  float crease = mix(0.22, 1.0, smoothstep(0.2, 0.75, lastPuff)) * clamp(1.0 - away * 3.4, 0.35, 1.2);
  vec3 colour = SUNLIGHT * shine * crease * 1.35 + ambient * (0.28 + 0.3 * crease);
  // A base is dark and level and a top bright: the first has all the cloud above it to shade it, the second is the top.
  float low = 1.0 - smoothstep(BASE_KM, BASE_KM + 2.0, heightKm);
  colour *= (1.0 - (0.3 + 0.4 * lastHeavy) * low) * (1.0 + 0.16 * lastSheet);
  // Rain is grey whatever the sun does, and the heavier the darker.
  float under = 1.0 - smoothstep(BASE_KM - 0.2, BASE_KM + 0.15, heightKm);
  vec3 wet = mix(vec3(0.33, 0.37, 0.43), vec3(0.15, 0.17, 0.21), lastShaft);
  colour = mix(colour, wet * (0.55 + 0.45 * direct), under * 0.9);
  // Lightning: a light inside the cloud, where it is, for as long as it flickers.
  float glow = 0.0;
  if (uGlow.w > 0.0) {
    ${high ? LIGHTNING_HIGH : LIGHTNING_STANDARD}
  }
  // The air between: far clouds go the colour of the horizon, warmed towards the sun's side.
  vec3 haze = mix(vec3(0.66, 0.8, 1.05), SUNLIGHT * 0.85, 0.5 * pow(max(towardSun, 0.0), 4.0));
  float mist = 0.8 * (1.0 - exp(-rayKm / 120.0));
  vec3 toned = filmic(mix(colour, haze, mist));
  // The flash's light goes on after the curve, over what headroom the picture
  // has left: added before it, a flash in daylight was lost in the shoulder
  // of a sunlit cloud and whitened every grey one alike. So it shows on the
  // shaded sides by day and on everything at dusk, and comes from inside: the
  // thick of the cloud takes more of it than a thin edge does.
  float within = 0.3 + 0.7 * (1.0 - exp(-lastDensity * 5.0));
  return toned + (1.0 - toned) * vec3(0.8, 0.84, 1.0) * (1.0 - exp(-glow * within)) * (1.0 - mist);
}

/**
 * The march: from where the ray enters the tile to where it leaves, in steps
 * of a few hundred metres beside the eye that lengthen with the distance,
 * twice as long through clear air, and back half a stride when cloud turns
 * up after one, so its edge is found at the fine length and not jumped.
 *
 * Where it comes out of clear air into the body of a cloud, the edge is then
 * found, to a sixteenth of a step and then in proportion between, and the
 * steps go on from there. A cloud's
 * skin is a couple of hundred metres deep and a step far off is most of a
 * kilometre: left at the dither's offset, one pixel's first step fell just
 * short of the skin and its neighbour's just in it, and the base and the
 * edges came out stippled. From the edge, neighbours step alike. A thin
 * cloud, rain, keeps the dither: a light thing stepped alike everywhere
 * shows its steps as contours.
 */
void skyMarch(vec3 origin, vec3 direction, float near, float far, float dither) {
  float kmPerUnit = length(direction * uExtentKm);
  float towardSun = dot(direction * uExtentKm / kmPerUnit, normalize(SUN));
  float t = near + dither * min(uStepKm * (1.0 + near * kmPerUnit / STEP_GROWS_KM), STEP_LONGEST_KM) / kmPerUnit;
  float clear = 0.0;
  // The last place found clear (none yet), and whether the last step was in cloud.
  float open = -1.0;
  bool inside = false;
  for (int i = 0; i < SKY_STEPS; i += 1) {
    if (t >= far) break;
    float km = t * kmPerUnit;
    float stepKm = min(uStepKm * (1.0 + km / STEP_GROWS_KM), STEP_LONGEST_KM);
    float dt = stepKm / kmPerUnit;
    vec3 p = origin + direction * t;
    rayKm = km;
    float density = skyDensity(p, sampleField(p));
    if (density <= 0.002) {
      clear += 1.0;
      open = t;
      inside = false;
      t += clear > 2.0 ? 2.0 * dt : dt;
      continue;
    }
    if (clear > 2.0) {
      // Found after a long stride: go back half of it and find the edge again.
      clear = 0.0;
      t -= dt;
      continue;
    }
    if (!inside && open >= 0.0 && density > SKIN_DENSITY) {
      // Into a cloud's body from clear air: halve the way back to the clear until the edge is close, and step on from it.
      // Then, between the last clear and the first cloud of those, where the
      // density crosses the edge, in proportion: snapped to the halving's
      // sixteenths, neighbouring pixels found the edge in steps of those and
      // the faces came out ribbed like wood.
      float shy = open;
      float thin = 0.0;
      float thick = density;
      for (int k = 0; k < 4; k += 1) {
        float mid = 0.5 * (shy + t);
        vec3 q = origin + direction * mid;
        float there = skyDensity(q, sampleField(q));
        if (there > 0.002) {
          t = mid;
          thick = there;
        } else {
          shy = mid;
          thin = there;
        }
      }
      t = mix(shy, t, clamp((0.002 - thin) / max(thick - thin, 1e-4), 0.0, 1.0));
      p = origin + direction * t;
      km = t * kmPerUnit;
      rayKm = km;
      // Asked again here, for what skyDensity leaves behind for the light.
      density = skyDensity(p, sampleField(p));
    }
    inside = true;
    clear = 0.0;
    if (!wrote) {
      gl_FragDepth = depthOf(p);
      wrote = true;
    }
    vec3 colour = skyLight(p, p.z * uExtentKm.z, towardSun);
    lay(colour, 1.0 - exp(-density * uWeight * stepKm * ${CLOUD_PER_KM}));
    if (accumulated.a > uOpaque) break;
    t += dt;
  }
}
`;
