/**
 * The sky of a flight: the storms as clouds to fly among, where the map
 * draws them as storms to read.
 *
 * The map's white cloud is the radar's field with a lumpy edge, and from the
 * ground up it is the rain: walls down to the sea, flat on top, which from
 * a cockpit is a curtain and not a cloud. This takes the same field for
 * where the weather is and how tall, and makes the rest up as a painter
 * would: a level base the rain falls out of as a grey veil, sides and tops
 * that swell into puffs with smaller puffs on them, creases between, a
 * sunlit side nearly white against a blue-grey shadowed one, a base darker
 * than its top, a bright rim against the sun, and haze taking the far ones.
 * Not a claim about what the cloud over a given echo looked like.
 *
 * GLSL, handed to the storm layer in place of its own description of the
 * white cloud (`CloudsLayer.setScenic`, which says what the three functions
 * are and what they may use). Here and not there because it is the flight's,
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
 * - Below the base, echo is rain on its way down, with clear air round it.
 *   Drawn as a grey shaft, streaked, as thin as a veil under weak echo and
 *   as dark as a wall under a core. And under echo inside the base, rain
 *   too, whatever the radar saw below it: its beam often passes over the
 *   bottom of a shower, which goes on falling all the same.
 * - Echo that reaches very high belongs to a storm tall enough to have an
 *   anvil: up there the cloud is drawn as a flat sheet, spreading a few
 *   kilometres past the echo, with a level top.
 * - Weak echo aloft is the thin, spread-out part of a storm, or snow that
 *   will not reach the ground: cloud still, but less of it, so it reads as a
 *   sheet beside the towers.
 *
 * The base is one height for every storm in view: where the weather
 * stations round the flight put it (cloudBase.ts), lower on a damp day, and
 * a usual one where there are none.
 *
 * ## Two skies
 *
 * Every flight gets the cheap improvements: noise read from a small cube made
 * once (cloudNoise.ts) in place of noise worked out at every step, light
 * that scatters forwards a good deal and backwards a little (two lobes of
 * the Henyey-Greenstein curve), thin edges that are darker against the sun
 * than the body behind them (the powder effect), a heavy storm's base dark
 * and a filmic curve in place of a plain exponential one.
 *
 * The high fidelity sky (`high`) is a different shader with more of the
 * light worked out: up to six looks towards the sun, spread in a cone, with
 * light scattered more than once, a look up and down for the sky's light and
 * the dark ground's, fine billows eating the cloud's edge, ragged scud under
 * a storm's base, and a lightning stroke that is a channel through the cloud
 * and not a point. How many of those looks there are comes each frame from
 * cloudBudget.ts, so a machine that is struggling gets fewer.
 */
import { USUAL_BASE_KM } from "./cloudBase";



/** How opaque the cloud is to its own shadows, per kilometre: less than to the eye, or every shadowed side is black. */
const SHADOW_PER_KM = "1.15";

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
    float at = 0.4 + 0.6 * float(k * k + k);
    depth += skyBody(p + sun * at / uExtentKm) * (at - last);
    last = at;
  }
  depth *= ${SHADOW_PER_KM};
  float direct = exp(-depth);
  // Light scattered many times goes deeper than the first bounce: a shadowed side is blue-grey, not black.
  float sunlit = 0.74 * direct + 0.26 * exp(-0.17 * depth);
  float shine = sunlit * (0.45 + 0.75 * phase(towardSun, 1.0) * (0.35 + 0.65 * direct));`;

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
    float at = 0.3 + 5.0 * along * along;
    // A cone that widens with the distance: a hundred and fifty metres off the line for each kilometre along it.
    depth += skyBody(p + (sun * at + CONE[k] * at * 0.15) / uExtentKm) * (at - last);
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
    shine += a * through * (0.45 + 0.75 * phase(towardSun, c) * (0.35 + 0.65 * through));
    total += a;
    a *= 0.5;
    b *= 0.45;
    c *= 0.5;
  }
  shine /= total;`;

/** The sky's light as the standard sky has it: one look up. Leaves `open`, how much of the sky above can be seen from here, 0 to 1. */
const SKY_STANDARD = `
  float over = skyBody(p + vec3(0.0, 0.0, 1.3 / uExtentKm.z)) * 2.2;
  float open = exp(-0.6 * over);
  float ground = 0.0;`;

/** And with up to three looks up, at 1.3, 3 and 5.5 kilometres, and the share of the light a dark ground sends back up under the cloud. Leaves `ground` too. */
const SKY_HIGH = `
  float over = 0.0;
  for (int k = 0; k < 3; k += 1) {
    if (float(k) >= uBudget.y) break;
    float at = 1.3 + 0.9 * float(k * k + k) * 0.8;
    over += skyBody(p + vec3(0.0, 0.0, at / uExtentKm.z)) * 1.1 / (1.0 + 0.35 * float(k));
  }
  float open = exp(-0.6 * over * 2.0 / max(uBudget.y * 0.8, 1.0));
  // What the ground sends back: little, and lost to the cloud above; its colour is that of dark fields and sea.
  float ground = (1.0 - open) * (1.0 - smoothstep(BASE_KM, BASE_KM + 3.0, heightKm));`;

/** A lightning stroke as a point, as the flight has always had it. */
const LIGHTNING_STANDARD = `
    vec3 from = vec3(worldKm(p).xy, heightKm) - uGlow.xyz;
    colour += vec3(0.78, 0.84, 1.0) * uGlow.w * 2.6 * exp(-dot(from, from) / 26.0);`;

/**
 * A stroke as a channel: the vertical line from just under the base up to the
 * strike's height and a little above it, the nearest point of which lights
 * the cloud, less what cloud there is between that point and this one.
 */
const LIGHTNING_HIGH = `
    vec3 here = vec3(worldKm(p).xy, heightKm);
    vec3 channel = vec3(uGlow.xy, clamp(heightKm, BASE_KM - 0.2, uGlow.z + 1.5));
    vec3 from = here - channel;
    float far2 = dot(from, from);
    if (far2 < 120.0) {
      float blocked = 0.0;
      for (int k = 0; k < 3; k += 1) {
        vec3 km = mix(here, channel, (float(k) + 0.5) / 3.0);
        blocked += skyBody(vec3((km.xy - uWorld.xy) / uWorld.zw, km.z / uExtentKm.z));
      }
      blocked *= sqrt(far2) / 3.0 * ${SHADOW_PER_KM};
      colour += vec3(0.78, 0.84, 1.0) * uGlow.w * 3.2 * exp(-far2 / 34.0) * exp(-blocked);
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
/** Where cloud begins, kilometres above the sea: below it is rain. */
const float BASE_KM = ${(Number.isFinite(baseKm) ? baseKm : USUAL_BASE_KM).toFixed(2)};
/** How far a puff pushes the cloud's top up, and a crease lets it down, km. */
const float SWELL_KM = 1.7;
/** Where a tall storm's top stops rising and spreads, km, how far out it spreads, and where the sky puts a lid on it. */
const float ANVIL_KM = 8.5;
const float ANVIL_SPREAD_KM = 4.5;
const float LID_KM = 12.6;
const float FIDELITY_HIGH = ${high ? "1.0" : "0.0"};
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
  return 0.64 * large + 0.36 * small;
}

/**
 * How much light a direction gets scattered into, two lobes of the
 * Henyey-Greenstein curve: a narrow one forwards (the glow of a cloud with the
 * sun behind it) and a broad one a little backwards. A thick cloud's light has
 * been scattered more than once and loses its peaks, which \`flatten\` says: 1
 * for the first, less for the later. About 1 sideways on.
 */
float phase(float cosine, float flatten) {
  float f = 0.62 * flatten;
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

/** How much of the way up from rain to cloud a height is: the base, level and a little uneven. */
float aboveBase(vec3 w) {
  float base = BASE_KM + 0.3 * (lump(vec3(w.xy * 0.2, 1.7)) - 0.5);
  return smoothstep(base - 0.1, base + 0.45, w.z);
}

/** The cloud a point is before its puffs: wider than its rain, and none below the base. For shadows, which need no more. */
float skyBody(vec3 p) {
  vec2 field = sampleField(p);
  return smoothstep(uLow - 6.0, uHigh - 3.0, field.x) * field.y * smoothstep(BASE_KM - 0.2, BASE_KM + 0.5, p.z * uExtentKm.z);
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
 * Rain under the base: a shaft as heavy as its echo is strong, in streaks
 * that run down it. Under weak echo a veil, which is rain that is seen
 * through; under a core, a wall. With high fidelity, ragged scud as well:
 * torn scraps of cloud hanging in the air just under the base of a heavy one.
 */
float rainShaft(vec3 w, vec2 field, float above) {
  float heavy = smoothstep(uLow - 4.0, uHigh + 12.0, field.x) * field.y;
  lastShaft = heavy;
  // Streaks: fine across, long down.
  float streak = 0.5 + 0.5 * lump(vec3(w.xy * 1.7, w.z * 0.12));
  float rain = heavy * sqrt(heavy) * streak * (1.0 - above) * 0.3;
  if (FIDELITY_HIGH > 0.5) {
    float ragged = texture(uNoise, (w * vec3(0.9, 0.9, 1.8) + 5.0) * 0.125).b;
    float band = smoothstep(BASE_KM - 1.1, BASE_KM - 0.4, w.z) * (1.0 - smoothstep(BASE_KM - 0.1, BASE_KM + 0.3, w.z));
    rain += smoothstep(0.55, 0.85, ragged) * band * heavy * 0.4;
  }
  return rain;
}

float skyDensity(vec3 p, vec2 field) {
  vec3 w = worldKm(p);
  // Where the cloud stands, pushed a kilometre or two this way and that by
  // slow noise, differently at each height: a wall of echo becomes bulges.
  vec3 slow = w * vec3(0.17, 0.17, 0.3);
  vec2 drift = vec2(lump(slow + 3.1), lump(slow + 17.7)) - 0.5;
  vec3 from = p - vec3(drift * 3.4, 0.0) / uExtentKm;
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
    vec2 far = vec2(ANVIL_SPREAD_KM * sheet) / uExtentKm.xy;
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
  float body = smoothstep(uLow - 10.0, uHigh - 2.0, max(pushed.x, spread)) * max(pushed.y, sheet);
  if (body <= 0.0) return rain;
  lastHeavy = smoothstep(uLow, uHigh + 14.0, max(pushed.x, spread));
  // Its edge eaten by the creases, and a little by finer ones; its inside left whole.
  float eaten = 0.6 * (1.0 - puff) + 0.1 * (1.0 - lump(w * 1.7));
  // An anvil is drawn out, not heaped up: long fibres in place of puffs, and an edge that thins away.
  eaten = mix(eaten, 0.34 * (1.0 - lump(vec3(w.x * 0.22, w.y * 0.9, 4.0))) + 0.16 * (1.0 - puff), sheet);
  if (FIDELITY_HIGH > 0.5) {
    // Finer billows still, a few hundred metres across, on the tops and sides; and on an anvil, the fine fibres that streak its edge.
    vec3 fineScale = mix(vec3(1.2, 1.2, 1.5), vec3(0.3, 1.6, 0.4), sheet);
    float fine = texture(uNoise, (w * fineScale + 0.37) * 0.0625).a;
    eaten += uBudget.w * mix(0.3, 0.2, sheet) * (1.0 - fine) * (1.0 - 0.5 * puff);
    eaten = min(eaten, 0.94);
  }
  // Weak echo is the thin part of a storm: a sheet of cloud, not a tower of it.
  float thick = mix(0.3, 1.0, smoothstep(uLow - 4.0, uLow + 14.0, pushed.x));
  // Thin, and flat on top, where the air above will not let it higher.
  thick = mix(thick, 0.42, sheet) * (1.0 - smoothstep(LID_KM - 0.9, LID_KM, w.z));
  // Half as thick as the map's cloud, and soft at its edge: a ray's steps
  // are a few hundred metres, and an edge that is cloud or not within one
  // of them comes out as grain.
  float density = max(smoothstep(0.0, 0.55, (body - eaten) / (1.0 - eaten)) * 0.5 * thick * above, rain);
  lastDensity = density;
  return density;
}

vec3 skyLight(vec3 p, float heightKm, float towardSun) {
  vec3 sun = normalize(SUN);
  // The sun's light, through what cloud stands towards it.
  ${high ? SUN_HIGH : SUN_STANDARD}
  // The sky's light, from above: less under the cloud's own top, and less of it low down.
  ${high ? SKY_HIGH : SKY_STANDARD}
  float lift = clamp((heightKm - BASE_KM) / 5.0, 0.0, 1.0);
  vec3 ambient = mix(vec3(0.33, 0.38, 0.47), SKYLIGHT, 0.3 + 0.7 * lift) * (0.28 + 0.72 * open) + vec3(0.1, 0.11, 0.09) * ground;
  // A thin edge is darker than the body behind it, which is what the sun has gone deeper into (the powder effect); against the sun it is bright instead.
  float powder = 1.0 - exp(-lastDensity * 7.0);
  shine *= mix(1.0, 0.55 + 0.45 * powder, 1.0 - max(towardSun, 0.0));
  // A crease between two puffs is shaded by both, whichever way the sun
  // stands; and a puff has a side towards the sun and one away from it, told
  // by whether there is more of it that way: the relief of a cumulus.
  // (Told by a plain noise the size of the puffs, which is near enough and a quarter of the work of asking them again.)
  vec3 here = worldKm(p) * vec3(0.32, 0.32, 0.42);
  float away = lump(here + sun * 0.22) - lump(here);
  float crease = mix(0.18, 1.0, smoothstep(0.25, 0.78, lastPuff)) * clamp(1.0 - away * 3.4, 0.3, 1.15);
  vec3 colour = SUNLIGHT * shine * crease + ambient * (0.3 + 0.28 * crease);
  // A heavy storm's base is dark and its anvil bright: the first has all the cloud above it to shade it, the second is the top.
  float baseDark = lastHeavy * (1.0 - smoothstep(BASE_KM, BASE_KM + 2.4, heightKm));
  colour *= (1.0 - 0.5 * baseDark) * (1.0 + 0.14 * lastSheet);
  // Rain is grey whatever the sun does, and the heavier the darker.
  float under = 1.0 - smoothstep(BASE_KM - 0.3, BASE_KM + 0.4, heightKm);
  vec3 wet = mix(vec3(0.27, 0.31, 0.37), vec3(0.1, 0.12, 0.16), lastShaft);
  colour = mix(colour, wet * (0.5 + 0.5 * direct), under * 0.9);
  // Lightning: a light inside the cloud, where it is, for as long as it flickers.
  if (uGlow.w > 0.0) {
    ${high ? LIGHTNING_HIGH : LIGHTNING_STANDARD}
  }
  // The air between: far clouds go the colour of the horizon, warmed towards the sun's side.
  vec3 haze = mix(vec3(0.66, 0.8, 1.05), SUNLIGHT * 0.85, 0.5 * pow(max(towardSun, 0.0), 4.0));
  return filmic(mix(colour, haze, 0.82 * (1.0 - exp(-rayKm / 150.0))));
}
`;
