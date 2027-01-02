/**
 * The shape of the satellite's cloud near a flight: what a deck measured in
 * kilometres looks like, and is like to fly through, a few hundred metres off.
 *
 * The satellite says how high the cloud reaches over each place, some three
 * kilometres across (lib/cloudDeck.ts). Drawn as it says, that is a smooth
 * slab: seen near, a plane, which an aircraft went through with nothing to
 * see of it. Within `DECK_NEAR_M` the slab is cut here into the cloud that
 * would look so from a satellite, by what sort it is (`deckKinds`, and how
 * high its top is):
 *
 * - **stratus**: an even sheet, its top a slow swell, ragged where it ends;
 *   no seeing through it, and nothing in it to see.
 * - **stratocumulus**: a sheet of heaps grown together, domes with creases
 *   between them, thin in the creases.
 * - **cumulus**: heaps apart with clear air between them, flat underneath and
 *   all at one height, as high as their own top, billowed; dense, with an
 *   edge.
 * - **altostratus**: a pale even sheet, thin enough to see some way in.
 * - **altocumulus**: small thin pads, close together, rounded under and over.
 * - **cirrus** and **cirrostratus**: ice, in fibres or an even veil. Drawn by
 *   the deck's own shader (layers/scenicPass.ts); here only what is met of it.
 *
 * All of it is made up but where the cloud is, how high, and which sort.
 *
 * The shape is written twice, for the shader (`DECK_SHAPE_GLSL`) and for the
 * flight (`deckAirAt`), from the same numbers and the same noise, so the cloud
 * the aircraft goes blind in is the one on the screen. A change to one is a
 * change to both.
 *
 * It moves: the heaps drift with the wind and their billows climb. The cover
 * they are cut out of stays where the satellite saw it.
 */
import {
  cirrusShare, DECK_CEILING_M, DECK_CIRRUS, DECK_THINNEST_M, deckBaseM, deckDepthM, type CloudDeck,
} from "../../cloudDeck";
import { bakeCloudNoise, NOISE_SIZE } from "./cloudNoise";

/** As far off as the deck is cut into its shapes, metres; from a share of it on, the shapes give way to the slab. */
export const DECK_NEAR_M = 42_000;
export const DECK_NEAR_EASE = 0.4;

/**
 * How far across the noise repeats, metres, in each size it is read in: the
 * widest, and the others whole parts of it, so a place is kept as where it
 * is in one repeat and stays exact however far the flight.
 */
export const DECK_REPEAT_M = 22_400;
/** Heaps 1,400 m across low down; pads 700 m across higher up; billows of 700 m and less; and of 140 m and less.
 *  On a heap, domes 560 m across, and 230 m ones on those. */
const REPEAT = {
  heaps: DECK_REPEAT_M / 2, pads: DECK_REPEAT_M / 4, billows: DECK_REPEAT_M / 8, fine: DECK_REPEAT_M / 40, knobs: DECK_REPEAT_M / 5, buds: DECK_REPEAT_M / 12,
  wisps: DECK_REPEAT_M / 14,
} as const;
/**
 * A cloud's edge is no surface. Where a wisp is, thin cloud is drawn out of
 * the body, as far as `out` of `Form.fringe`, thickening slowly on the way
 * in (over `wide` of the fringe more than elsewhere); where none is, the
 * body is eaten into a little (`bite`) and its edge is as crisp as ever.
 * Both along one outline is what a cloud's edge looks like. The wisps are
 * some two and a half times as long downwind as they are across, and wider
 * than they are deep (`WISPS`); `power` is how slowly cloud thickens from its outside in.
 */
const FEATHER = { out: 0.9, bite: 0.5, wide: 0.6, power: 1.6 } as const;
/**
 * Where the wisps are looked up, along the wind (as the shapes drift,
 * `DECK_DRIFT`), across it, and up: so many times `DECK_REPEAT_M`'s own
 * repeats, `of` them to it, east and south. Whole numbers: a place is kept as
 * where it is in one repeat, and by others the wisps all jumped as the next began.
 */
const WISPS = { of: 14, along: [5, -2], across: [5, 13], up: 20 } as const;
/** How far out of the body the fringe reaches at the most, of `Form.fringe`: the deck's shader steps short of it. */
export const DECK_FRINGE_OUT = FEATHER.out;
/** And how far into the body its thinning goes at the most, of `Form.fringe`: only further in may the steps grow long. */
export const DECK_FRINGE_IN = FEATHER.bite + FEATHER.wide;
/** How deep the smaller domes on a heap cut into it, against the whole of it, and what they come to on average: a heap with them is no smaller. */
const KNOBBLY = 1.7, KNOB_MEAN = 0.42;
/** From how much cover on heaps apart are as high as they get: with less, at the edge of their cloud, they are lower. */
const EDGE_COVER = 0.7;
/** Heaps are columns: up and down, the noise they stand on is read this much slower. */
const COLUMN = 0.35;

/** The wind the shapes drift with, m/s east and south, and how fast their billows climb. */
export const DECK_DRIFT = { east: 8, south: -3, up: 1.2 } as const;
/** How fast cirrus's fibres stream along themselves, m/s. */
export const CIRRUS_STREAM_M_S = 25;

/** How far cloud lets one see, metres (two thirds hidden over it): each sort's. */
const SEEN_M = { stratus: 90, cumulus: 55, altostratus: 320, altocumulus: 120 } as const;
/** How many times over low cloud hides what is behind it, from top to base, at the least: e to the minus that shows through. */
const LOW_HIDES = 4;
/** How deep altocumulus's pads are, metres. */
const PAD_M = 420;
/**
 * Where the satellite saw no sky between the heaps (`closed`), they stand
 * on a sheet: how high it is in the creases, of a heap's own height, low down
 * and higher up, where the pads are round under as well and close later; and
 * how many times over a pad hides what is behind it there, at the least.
 */
const CLOSED = { low: 0.45, pads: 0.95, hides: 8 } as const;
/** How far the fringe of thin cloud reaches out from each sort's body, metres, at the most. */
const FRINGE_M = { stratus: 90, cumulus: 240, altostratus: 150, altocumulus: 80 } as const;
/** How far up the low cloud goes, metres of its top: from all low to all middle. */
const LOW_M = [2200, 3400] as const;

/** How far up from the lower storey's top to the upper's the upper one begins, where one is over the other. */
const STOREY_CLEAR = 0.45;
/** From how much cover of the lower storey on it is all there to end over. */
export const STOREY_COVER = [0.1, 0.6] as const;

/** Where the aircraft's frame of the noise is at a moment, `seconds` into the flight: how far it has drifted, metres east and south, and up. */
export const deckDrift = (seconds: number): [number, number, number] => [
  DECK_DRIFT.east * seconds, DECK_DRIFT.south * seconds, DECK_DRIFT.up * seconds,
];

const f = (value: number): string => (Number.isInteger(value) ? value.toFixed(1) : String(value));

/**
 * In GLSL, over a sampler `uNoise` (cloudNoise.ts) and after DECK_BASE_GLSL:
 *
 * - `deckForm`: a place of the deck made ready, from its top, what the mean
 *   top round it is, where the stations' base is, its cover and its sort;
 * - `deckInside`: how far inside the cloud a point is, metres, negative
 *   outside it. `at` is where in the noise it is (metres, drifted), `h`
 *   how high over the sea, and `span` how many metres a sample stands for:
 *   what is finer than that is left out.
 */
export const DECK_SHAPE_GLSL = `
struct Form { float base; float thick; float cover; float low; float heaped; float broken; float closed; float soft; float perM; float fringe; };
vec4 deckNoise(vec3 at, float repeats, float span) {
  return textureLod(uNoise, at / repeats, log2(max(span * ${f(NOISE_SIZE)} / repeats, 1.0)));
}
float deckLow(float top) { return 1.0 - smoothstep(${f(LOW_M[0])}, ${f(LOW_M[1])}, top); }
float deckHeaped(vec2 kind) { return smoothstep(0.15, 0.65, kind.x); }
// How far its heaps stand apart, with sky between them.
float deckBroken(vec2 kind) { return 1.0 - smoothstep(0.55, 0.92, kind.y); }
/* Where the cloud begins: as a sheet's does (deckBase), but for heaps low
   down all at the one height the mean top round them says. Each from its own
   top, a tall heap beside a low one was a ribbon of cloud slung between them. */
float deckFloor(float top, float around, float station, float heaped, float low) {
  // Heaps higher up are pads, as thin as they are wide.
  float own = mix(deckBase(top, station), max(deckBase(top, station), top - ${f(PAD_M)}), heaped * (1.0 - low));
  return mix(own, min(deckBase(around, station), top - 250.0), heaped * low);
}
// And where it ends: among heaps nearer the mean top round them, for the same reason; each has its own height from its dome.
float deckCrown(float top, float around, float heaped) {
  return mix(top, around, 0.6 * heaped);
}
/* under is how high the storey under it reaches (cloudStoreys.ts), and how
   much of one there is: the upper one ends well over it, or the two were
   one again. */
Form deckForm(float measured, float around, float station, float cover, vec2 kind, vec2 under) {
  float heaped = deckHeaped(kind);
  float top = deckCrown(measured, around, heaped);
  float low = deckLow(top);
  float broken = deckBroken(kind);
  float base = deckFloor(top, around, station, heaped, low);
  base = mix(base, max(base, min(mix(under.x, top, ${f(STOREY_CLEAR)}), top - ${f(DECK_THINNEST_M)})), under.y);
  float perM = mix(mix(${f(1 / SEEN_M.altostratus)}, ${f(1 / SEEN_M.altocumulus)}, heaped), mix(${f(1 / SEEN_M.stratus)}, ${f(1 / SEEN_M.cumulus)}, heaped), low);
  float thick = max(top - base, 1.0);
  // Closed: all of the sky round it covered, and no edge near.
  float closed = (1.0 - broken) * smoothstep(0.75, 1.0, cover);
  // However thin low cloud is, the ground does not show through it: the satellite would have seen it too. Nor the sky through pads that close.
  perM = max(perM, max(low * ${f(LOW_HIDES)}, (1.0 - low) * heaped * closed * ${f(CLOSED.hides)}) / thick);
  return Form(base, thick, cover, low, heaped, broken, closed, min(mix(mix(160.0, 60.0, heaped), mix(70.0, 45.0, heaped), low), 0.25 * thick), perM,
    min(mix(mix(${f(FRINGE_M.altostratus)}, ${f(FRINGE_M.altocumulus)}, heaped), mix(${f(FRINGE_M.stratus)}, ${f(FRINGE_M.cumulus)}, heaped), low), 0.3 * thick));
}
float deckInside(Form form, vec3 at, float h, float span) {
  float up = (h - form.base) / form.thick;
  vec4 broad = deckNoise(vec3(at.xy, at.z * ${f(COLUMN)}), ${f(DECK_REPEAT_M)}, span);
  // A sheet: all of its depth but at its edge, which is torn, and a slow swell on it.
  float torn = smoothstep(0.3, 0.75, form.cover + 0.5 * (broad.r - 0.5));
  float above = form.base + form.thick * torn - min(90.0, 0.25 * form.thick) * broad.a * torn - h;
  float under = h - form.base - min(60.0, 0.15 * form.thick) * broad.r;
  if (form.heaped > 0.0) {
    // Heaps: domes round scattered middles, wider the more of the sky they cover, until they meet.
    vec3 column = vec3(at.xy, at.z * ${f(COLUMN)});
    float apart = 0.0;
    if (form.low > 0.0) apart += form.low * deckNoise(column, ${f(REPEAT.heaps)}, span).g;
    if (form.low < 1.0) apart += (1.0 - form.low) * deckNoise(column, ${f(REPEAT.pads)}, span).g;
    // Those apart cover over half as much of the sky as the satellite saw covered there, whose places are cloudy with some cloud in them; taken as the others, a field of small ones was clear sky.
    float wide = mix(1.1 * smoothstep(0.1, 0.75, form.cover), 0.7 * pow(form.cover, 0.4), form.broken) * (0.8 + 0.4 * broad.a);
    // Each heap a cluster of smaller domes, its outline lobed and its top knobbly as cauliflower's: one dome alone is an egg.
    float knob = deckNoise(at, ${f(REPEAT.knobs)}, span).g;
    float bud = deckNoise(at, ${f(REPEAT.buds)}, span).g;
    float lumps = ${f(KNOBBLY)} * (knob * knob + 0.45 * bud * bud - ${f(KNOB_MEAN)});
    float dome = 1.0 - (apart * apart) / max(wide * wide, 1e-4) - lumps;
    // Lower where the cloud there ends: cut off by its cover alone, a tall heap was a stem there.
    float height = dome > 0.0 ? sqrt(dome) * mix(1.0, smoothstep(0.0, ${f(EDGE_COVER)}, form.cover), form.broken * form.low) : dome;
    // The creases of a closed deck are thin cloud and not sky.
    height = mix(height, max(height, mix(${f(CLOSED.pads)}, ${f(CLOSED.low)}, form.low)), form.closed);
    above = mix(above, form.base + form.thick * height - h, form.heaped);
    // Flat under, low down; higher up, a pad is as round under as over.
    under = mix(under, h - form.base - mix(form.thick * (0.75 - 0.45 * max(height, 0.0)), 20.0 * broad.r, form.low), form.heaped);
  }
  float inside = min(above, under);
  // Too far in or out for its billows to matter.
  if (abs(inside) > 320.0) return inside;
  float billowed = mix(30.0, mix(110.0, 210.0, form.broken) * mix(0.8, 1.0, form.low), form.heaped) * mix(0.35, 1.0, clamp(up * 2.0, 0.0, 1.0));
  inside += (deckNoise(at, ${f(REPEAT.billows)}, span).b - 0.5) * billowed * 1.6;
  if (span < 90.0) inside += (deckNoise(at, ${f(REPEAT.fine)}, span).b - 0.5) * billowed * 0.45 * (1.0 - smoothstep(30.0, 90.0, span));
  return inside;
}
/* How much of its thickness (Form.perM) the cloud has at a point so far
   inside it (metres, negative outside): all of it deep in, thinning towards
   its edge, and beyond that a fringe of thin cloud in wisps. */
float deckWisp(vec3 at, float span) {
  // Along the wind and across it, and how high: drawn out downwind, and flat.
  vec3 drawn = vec3(dot(at.xy, vec2(${WISPS.along.join(".0, ")}.0)), dot(at.xy, vec2(${WISPS.across.join(".0, ")}.0)), at.z * ${WISPS.up}.0) / ${WISPS.of}.0 + 311.0;
  // Nothing of them finer than a step and a half: a wisp a ray's steps go over unseen is a streak along the ray.
  return smoothstep(0.3, 0.8, deckNoise(drawn, ${f(REPEAT.wisps)}, 1.5 * span).b);
}
float deckThick(Form form, float inside, vec3 at, float span) {
  if (inside >= form.soft + form.fringe * ${f(FEATHER.bite + FEATHER.wide)}) return 1.0;
  if (inside <= -form.fringe * ${f(FEATHER.out)}) return 0.0;
  float wisp = deckWisp(at, span);
  float edge = form.fringe * mix(${f(FEATHER.bite)}, ${f(-FEATHER.out)}, wisp);
  return pow(clamp((inside - edge) / (form.soft + form.fringe * ${f(FEATHER.wide)} * wisp), 0.0, 1.0), ${f(FEATHER.power)});
}
`;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (low: number, high: number, value: number) => {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
};

type Vec4 = [number, number, number, number];

let baked: Uint8Array | null = null;
/** The noise's bytes, worked out once for the shader's texture and for the flight. */
export const deckNoiseBytes = (): Uint8Array => (baked ??= bakeCloudNoise());

/** The noise at a place of its repeat, as the graphics card reads its finest copy: between texels' middles, repeating. */
function noiseAt(x: number, y: number, z: number, repeats: number): Vec4 {
  const bytes = deckNoiseBytes();
  const n = NOISE_SIZE;
  const [px, py, pz] = [x, y, z].map((m) => (m / repeats - Math.floor(m / repeats)) * n - 0.5);
  const [ix, iy, iz] = [Math.floor(px), Math.floor(py), Math.floor(pz)];
  const [fx, fy, fz] = [px - ix, py - iy, pz - iz];
  const out: Vec4 = [0, 0, 0, 0];
  for (let corner = 0; corner < 8; corner += 1) {
    const [dx, dy, dz] = [corner & 1, (corner >> 1) & 1, corner >> 2];
    const weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
    const at = ((((iz + dz + n) % n) * n + ((iy + dy + n) % n)) * n + ((ix + dx + n) % n)) * 4;
    for (let channel = 0; channel < 4; channel += 1) out[channel] += (weight * bytes[at + channel]) / 255;
  }
  return out;
}

/** A place of the deck made ready: `deckForm` in GLSL. */
export interface DeckForm {
  base: number; thick: number; cover: number; low: number; heaped: number; broken: number; closed: number; soft: number; perM: number; fringe: number;
}

export function deckForm(
  measured: number, around: number, station: number, cover: number, kind: readonly [number, number], under: readonly [number, number] = [0, 0],
): DeckForm {
  const heaped = smoothstep(0.15, 0.65, kind[0]);
  const top = mix(measured, around, 0.6 * heaped);
  const low = 1 - smoothstep(LOW_M[0], LOW_M[1], top);
  const broken = 1 - smoothstep(0.55, 0.92, kind[1]);
  const own = mix(deckBaseM(top, station), Math.max(deckBaseM(top, station), top - PAD_M), heaped * (1 - low));
  const alone = mix(own, Math.min(deckBaseM(around, station), top - 250), heaped * low);
  const base = mix(alone, Math.max(alone, Math.min(mix(under[0], top, STOREY_CLEAR), top - DECK_THINNEST_M)), under[1]);
  const thick = Math.max(top - base, 1);
  const perM = mix(mix(1 / SEEN_M.altostratus, 1 / SEEN_M.altocumulus, heaped), mix(1 / SEEN_M.stratus, 1 / SEEN_M.cumulus, heaped), low);
  const closed = (1 - broken) * smoothstep(0.75, 1, cover);
  return {
    base, thick, cover, low, heaped, broken, closed,
    soft: Math.min(mix(mix(160, 60, heaped), mix(70, 45, heaped), low), 0.25 * thick),
    perM: Math.max(perM, Math.max(low * LOW_HIDES, (1 - low) * heaped * closed * CLOSED.hides) / thick),
    fringe: Math.min(mix(mix(FRINGE_M.altostratus, FRINGE_M.altocumulus, heaped), mix(FRINGE_M.stratus, FRINGE_M.cumulus, heaped), low), 0.3 * thick),
  };
}

/** How far inside the cloud a point is, metres, negative outside: `deckInside` in GLSL, at its finest. */
export function deckInside(form: DeckForm, at: readonly [number, number, number], h: number): number {
  const [x, y, z] = at;
  const up = (h - form.base) / form.thick;
  const broad = noiseAt(x, y, z * COLUMN, DECK_REPEAT_M);
  const torn = smoothstep(0.3, 0.75, form.cover + 0.5 * (broad[0] - 0.5));
  let above = form.base + form.thick * torn - Math.min(90, 0.25 * form.thick) * broad[3] * torn - h;
  let under = h - form.base - Math.min(60, 0.15 * form.thick) * broad[0];
  if (form.heaped > 0) {
    let apart = 0;
    if (form.low > 0) apart += form.low * noiseAt(x, y, z * COLUMN, REPEAT.heaps)[1];
    if (form.low < 1) apart += (1 - form.low) * noiseAt(x, y, z * COLUMN, REPEAT.pads)[1];
    const wide = mix(1.1 * smoothstep(0.1, 0.75, form.cover), 0.7 * form.cover ** 0.4, form.broken) * (0.8 + 0.4 * broad[3]);
    const [knob, bud] = [noiseAt(x, y, z, REPEAT.knobs)[1], noiseAt(x, y, z, REPEAT.buds)[1]];
    const lumps = KNOBBLY * (knob * knob + 0.45 * bud * bud - KNOB_MEAN);
    const dome = 1 - (apart * apart) / Math.max(wide * wide, 1e-4) - lumps;
    const own = dome > 0 ? Math.sqrt(dome) * mix(1, smoothstep(0, EDGE_COVER, form.cover), form.broken * form.low) : dome;
    const height = mix(own, Math.max(own, mix(CLOSED.pads, CLOSED.low, form.low)), form.closed);
    above = mix(above, form.base + form.thick * height - h, form.heaped);
    under = mix(under, h - form.base - mix(form.thick * (0.75 - 0.45 * Math.max(height, 0)), 20 * broad[0], form.low), form.heaped);
  }
  let inside = Math.min(above, under);
  if (Math.abs(inside) > 320) return inside;
  const billowed = mix(30, mix(110, 210, form.broken) * mix(0.8, 1, form.low), form.heaped) * mix(0.35, 1, clamp(up * 2, 0, 1));
  inside += (noiseAt(x, y, z, REPEAT.billows)[2] - 0.5) * billowed * 1.6;
  inside += (noiseAt(x, y, z, REPEAT.fine)[2] - 0.5) * billowed * 0.45;
  return inside;
}

/** How much of its thickness the cloud has at a point so far inside it, 0 to 1: `deckThick` in GLSL, at its finest. */
export function deckThick(form: DeckForm, inside: number, at: readonly [number, number, number]): number {
  if (inside >= form.soft + form.fringe * (FEATHER.bite + FEATHER.wide)) return 1;
  if (inside <= -form.fringe * FEATHER.out) return 0;
  const [x, y, z] = [
    (at[0] * WISPS.along[0] + at[1] * WISPS.along[1]) / WISPS.of + 311, (at[0] * WISPS.across[0] + at[1] * WISPS.across[1]) / WISPS.of + 311,
    (at[2] * WISPS.up) / WISPS.of + 311,
  ];
  const wisp = smoothstep(0.3, 0.8, noiseAt(x, y, z, REPEAT.wisps)[2]);
  const edge = form.fringe * mix(FEATHER.bite, -FEATHER.out, wisp);
  return clamp((inside - edge) / (form.soft + form.fringe * FEATHER.wide * wisp), 0, 1) ** FEATHER.power;
}

/** What the flight meets of the satellite's cloud at a place. */
export interface DeckAir {
  /** How thick the cloud round it is, 0 to 1: at 1 nothing is seen of the world. Never near it in ice cloud. */
  cloud: number;
  /** How many ice crystals go past, 0 to 1. */
  ice: number;
  /** How rough the air is, 0 to 1: a little in heaps, none in a sheet. */
  turbulence: number;
  /** How fast the air rises, m/s: in cumulus, which is air going up. */
  draft: number;
}

export const CLEAR_DECK: DeckAir = { cloud: 0, ice: 0, turbulence: 0, draft: 0 };

/** The deepest the flight goes blind in a deck, under what a storm's cloud does. */
const DECK_BLIND = 0.92;
/** What heaps do to the air in them: how rough, and how fast it rises, m/s. The worst of a fair day, not a storm. */
const HEAPS = { turbulence: 0.17, draft: 2.2 } as const;

/** Two bytes a texel, from `first` on of its `bytes`, smoothed as a cubic B-spline at a place in texels: `splineOf` in the deck's shader, at its own size. */
function splineAt(texels: Uint8Array, size: number, u: number, v: number, bytes = 2, first = 0): [number, number] {
  const weights = (at: number) => [(1 - at) ** 3 / 6, (4 - 6 * at * at + 3 * at ** 3) / 6, (1 + 3 * at + 3 * at * at - 3 * at ** 3) / 6, at ** 3 / 6];
  const [x, y] = [u * size - 0.5, v * size - 0.5];
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [wx, wy] = [weights(x - ix), weights(y - iy)];
  const out: [number, number] = [0, 0];
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 4; column += 1) {
      const at = (clamp(iy - 1 + row, 0, size - 1) * size + clamp(ix - 1 + column, 0, size - 1)) * bytes + first;
      const weight = wy[row] * wx[column];
      out[0] += (weight * texels[at]) / 255;
      out[1] += (weight * texels[at + 1]) / 255;
    }
  }
  return out;
}

/** Two bytes a texel between texels' middles, as the card reads them. */
function bilinearAt(texels: Uint8Array, size: number, u: number, v: number): [number, number] {
  const [x, y] = [u * size - 0.5, v * size - 0.5];
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const out: [number, number] = [0, 0];
  for (let corner = 0; corner < 4; corner += 1) {
    const [dx, dy] = [corner & 1, corner >> 1];
    const at = (clamp(iy + dy, 0, size - 1) * size + clamp(ix + dx, 0, size - 1)) * 2;
    const weight = (dx ? x - ix : 1 - x + ix) * (dy ? y - iy : 1 - y + iy);
    out[0] += (weight * texels[at]) / 255;
    out[1] += (weight * texels[at + 1]) / 255;
  }
  return out;
}

/** MapLibre's Earth, round which a Mercator unit is so many metres. */
export const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6371008.8;

/** How many metres a deck is across, as its shapes are laid on it: at the latitude of its middle. */
export function deckAcrossM({ bounds: [west, north, east, south] }: Pick<CloudDeck, "bounds">): number {
  return (east - west) * EARTH_CIRCUMFERENCE_M / Math.cosh(Math.PI * (1 - (north + south)));
}

/** The mean top round a place, from this level of the deck's mipmaps in the shader: over some 13 km. */
export const DECK_AROUND_LOD = 3;

/** A top, metres, from a deck's two smoothed bytes: `deckTop` in GLSL. */
const topOf = ([step, cover]: readonly [number, number]) => (cover > 0 ? Math.min(step / cover, 1) * DECK_CEILING_M : 0);

/**
 * What an aircraft meets of a deck where it is, `seconds` into the flight;
 * the stations' base at `stationM`. Nothing outside the deck.
 */
export function deckAirAt(deck: CloudDeck, lon: number, lat: number, altitude: number, stationM: number, seconds: number): DeckAir {
  const [west, north, east, south] = deck.bounds;
  const phi = (clamp(lat, -85.05, 85.05) * Math.PI) / 180;
  const u = ((lon + 180) / 360 - west) / (east - west);
  const v = ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2 - north) / (south - north);
  if (u <= 0 || u >= 1 || v <= 0 || v >= 1 || altitude > deck.highestM + 300) return CLEAR_DECK;

  // Ice cloud: crystals and a whitish air, never blind.
  const iceCell = splineAt(deck.ice, deck.size, u, v);
  const iceTop = topOf(iceCell);
  const deep = deckDepthM(iceTop) / 2;
  const within = 1 - smoothstep(deep - 200, deep + 300, Math.abs(altitude - iceTop + deep));
  const veil = cirrusShare(iceTop) * smoothstep(0.05, 0.95, iceCell[1]) * within;

  // Cloud of water, in its shape.
  const { storeys } = deck;
  let [cloud, heaped] = [0, 0];
  let lower: [number, number] = [0, 0];
  for (let storey = 0; storey < (storeys ? 2 : 1); storey += 1) {
    const cell = storeys ? splineAt(storeys, deck.size, u, v, 4, storey * 2) : splineAt(deck.texels, deck.size, u, v);
    if (cell[1] <= 0.02) continue;
    const top = topOf(cell);
    const kind = bilinearAt(deck.kinds, deck.kindSize, u, v);
    const around = topOf(storeys ? averageAt(storeys, deck.size, u, v, 4, storey * 2) : averageAt(deck.texels, deck.size, u, v));
    const form = deckForm(top, around || top, stationM, cell[1], kind, lower);
    lower = [top, smoothstep(...STOREY_COVER, cell[1])];
    const across = deckAcrossM(deck);
    const drift = deckDrift(seconds);
    const at = [u * across - drift[0], v * across - drift[1], altitude - drift[2]] as const;
    const inside = deckInside(form, at, altitude);
    const thick = deckThick(form, inside, at);
    // Through thin middle cloud one sees a way yet: how much is hidden a few hundred metres off.
    cloud = Math.max(cloud, (1 - Math.exp(-form.perM * thick * 320)) * DECK_BLIND);
    // Rough just inside a heap and in the creases between, as well as in it.
    heaped = Math.max(heaped, form.heaped * (0.45 + 0.55 * form.broken) * smoothstep(-60, 60, inside) * (0.5 + 0.5 * form.low));
  }
  return {
    cloud: Math.max(cloud, veil * DECK_CIRRUS.opacity * 0.6),
    ice: veil * 0.55,
    turbulence: heaped * HEAPS.turbulence,
    draft: heaped * HEAPS.draft,
  };
}

/** Two bytes a texel, from `first` on of its `bytes`, averaged over the 2^`DECK_AROUND_LOD` texels each way a texel of that mipmap stands for, between their middles. */
function averageAt(texels: Uint8Array, size: number, u: number, v: number, bytes = 2, first = 0): [number, number] {
  const wide = 2 ** DECK_AROUND_LOD;
  const coarse = Math.max(1, size >> DECK_AROUND_LOD);
  const [x, y] = [u * coarse - 0.5, v * coarse - 0.5];
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const out: [number, number] = [0, 0];
  for (let corner = 0; corner < 4; corner += 1) {
    const [dx, dy] = [corner & 1, corner >> 1];
    const weight = ((dx ? x - ix : 1 - x + ix) * (dy ? y - iy : 1 - y + iy)) / (wide * wide * 255);
    const [left, up] = [clamp(ix + dx, 0, coarse - 1) * wide, clamp(iy + dy, 0, coarse - 1) * wide];
    for (let row = up; row < Math.min(up + wide, size); row += 1) {
      for (let column = left; column < Math.min(left + wide, size); column += 1) {
        out[0] += weight * texels[(row * size + column) * bytes + first];
        out[1] += weight * texels[(row * size + column) * bytes + first + 1];
      }
    }
  }
  return out;
}
