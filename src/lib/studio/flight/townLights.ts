/**
 * The lights of the towns and the roads under a flight by night (night.ts):
 * street lamps strewn over the towns, along the main roads, and the traffic
 * on the motorways, white coming and red going. They come on as the sun goes
 * down, and are nothing at all by day.
 *
 * Each is a point of light in the world, drawn by a layer of its own GL as
 * the airports' lights are (airportLayer.ts): sized by how far it is from
 * the eye, not by the map's zoom. A flight's zoom swings by several steps
 * with the camera's pitch, and anything the map sizes by it, a pattern or a
 * line's width, swelled into blots or went out with it.
 *
 * Where the lamps are is made up, once a tile, from what the basemap's own
 * tiles hold (the ones the map has loaded to draw the ground): its towns'
 * outlines, its roads, and where it has no outlines yet, far off in its
 * coarse tiles, its places and how many live there. Made up the same way
 * every time, from the tile's own number, so a town looks the same each
 * time it is flown over.
 *
 * Where the ground is wet (layers/wetGround.ts), each is mirrored in it: a
 * wider glow, and its light drawn out below it on the wet street.
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as GlMap, OverscaledTileID } from "maplibre-gl";
import { invert, multiply } from "../../../layers/cellVolumeLayer";
import { BASEMAP_SOURCE } from "../../../layers/maplibreStyle";
import { VERTICAL_SCALE } from "../../../layers/terrain";
import { bindWet, WET_GLSL } from "../../../layers/wetGround";
import { cameraOf } from "../../drawOrder";
import { drawnGround, type CoverageIndex } from "./water";
import type { TilePoint, WaterFeature } from "./waterMesh";

export const FLIGHT_TOWN_LIGHTS = "flight-town-lights";

/** The Earth round the equator, metres. */
const EARTH_M = 40075016.686;

/** What a lamp is, as floats: where (tile units east and south), its colour (`LAMPS`), how bright, and how it moves (way, run, start, speed). */
export const LAMP_FLOATS = 8;

/** The lamps' colours: old sodium ones, warm, white, and the cool LEDs taking their place; a car (head or tail by which way it goes). */
const SODIUM = 0;
const WARM = 1;
const WHITE = 2;
const COOL = 3;
const CAR = 4;

/** The cells a tile's towns are laid out on, each way. */
const GRID = 256;
/** What a cell of it is: nothing, a town (coarse outline), houses, works; or water, where no lamp stands. */
const URBAN = 1;
const HOMES = 2;
const WORKS = 3;
const WATER = 9;

/** Lamps a square kilometre, by what a cell is. Houses vary by district between the two. */
const HOMES_PER_KM2: readonly [number, number] = [110, 220];
const WORKS_PER_KM2 = 280;
const URBAN_PER_KM2 = 100;

/** The streets lit along their length (`minor_road`, by `kind_detail`). */
const STREET_DETAILS = new Set(["residential", "living_street", "pedestrian"]);

/** The coarsest tiles made with all their lamps; and the least population a city's middle is lit for besides its outlines. */
const FULL_ZOOM = 10;
const CORE_POPULATION = 30_000;

/** The most lamps one tile makes: a city in one coarse tile stays within what a frame can draw. */
const MOST_PER_TILE = 60_000;

/** How the streets of a district lie: the district's size and the distance between parallel streets, metres. */
const DISTRICT_M = 450;
const STREETS_APART_M = 85;

/** How long a frame may spend making new tiles' lamps, and measuring the ground under them, ms. */
const BUILD_MS = 4;
const MEASURE_MS = 2;
/** How often the tiles the map holds are looked through, ms; and how often the ground under the lamps is measured again, at most. */
const SCAN_MS = 250;
const REMEASURE_MS = 1000;
/** How many tiles' lamps are kept, the least lately seen let go first. */
const KEEP_TILES = 160;
/** The most lamps drawn in a frame. */
const MOST_DRAWN = 150_000;
/** The heights under a tile, measured on a grid this many points each way. */
const HEIGHTS = 33;

/** How far over the ground a lamp is, metres as drawn, and how much nearer the eye than that, as a share of the way: a lamp on a rise is not hidden by it. */
const LIFT_M = 4 * VERTICAL_SCALE;
/** How much larger a lamp's point is drawn on wet ground, for its mirror image, as a share of its size. */
const WET_GROW = 1.2;
const NEARER = 0.012;

/** A deterministic hash of whole numbers. */
export function hash(...values: number[]): number {
  let h = 2166136261;
  for (const value of values) {
    h = Math.imul(h ^ (value | 0), 16777619);
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  return h >>> 0;
}

/** Numbers from 0 to 1, the same ones for the same seed. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One of the basemap tile's layers, as its feature index offers it. */
export interface VectorLayer {
  length: number;
  extent: number;
  feature(index: number): WaterFeature;
}

/** What a tile's lamps are made from. */
export interface TileInput {
  z: number;
  x: number;
  y: number;
  layers: Partial<Record<"landuse" | "landcover" | "roads" | "places" | "water", VectorLayer>>;
}

/** A tile's lamps, shuffled so that any first so many of them are spread over all of it. */
export interface TileLamps {
  lamps: Float32Array;
  count: number;
  extent: number;
  /** How much brighter each is drawn, for those a coarse tile left out. */
  gain: number;
}

/** How many metres a tile is across, at its middle. */
export function tileMetres(z: number, y: number): number {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z)));
  return (EARTH_M * Math.cos(lat)) / 2 ** z;
}

/** Fill a feature's rings into the grid as `value`, inside by the even-odd rule, over what is there if it is more. `rows` is scratch, one list a row. */
function fill(grid: Uint8Array, rings: TilePoint[][], cell: number, value: number, rows: number[][], over = false): void {
  let low = GRID;
  let high = -1;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      if (a.y === b.y) continue;
      const [top, bottom] = a.y < b.y ? [a, b] : [b, a];
      const first = Math.max(0, Math.ceil(top.y / cell - 0.5));
      const last = Math.min(GRID - 1, Math.ceil(bottom.y / cell - 0.5) - 1);
      for (let row = first; row <= last; row += 1) {
        const middle = (row + 0.5) * cell;
        rows[row].push(top.x + ((middle - top.y) * (bottom.x - top.x)) / (bottom.y - top.y));
      }
      if (first <= last) {
        low = Math.min(low, first);
        high = Math.max(high, last);
      }
    }
  }
  for (let row = low; row <= high; row += 1) {
    const crossings = rows[row].sort((p, q) => p - q);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const from = Math.max(0, Math.ceil(crossings[i] / cell - 0.5));
      const to = Math.min(GRID - 1, Math.ceil(crossings[i + 1] / cell - 0.5) - 1);
      for (let col = from; col <= to; col += 1) {
        const at = row * GRID + col;
        if (over || grid[at] < value) grid[at] = value;
      }
    }
    crossings.length = 0;
  }
}

/** A colour for a run of lamps: mostly warm in homes, mostly white in works. */
function colourOf(kind: number, random: () => number): number {
  const pick = random();
  if (kind === WORKS) return pick < 0.2 ? SODIUM : pick < 0.3 ? WARM : pick < 0.72 ? WHITE : COOL;
  return pick < 0.45 ? SODIUM : pick < 0.75 ? WARM : pick < 0.9 ? WHITE : COOL;
}

/** How bright a lamp is: few bright, many faint. */
function brightness(random: () => number): number {
  const base = 0.2 + 0.8 * random() ** 3;
  return random() < 0.03 ? base * 2.5 : base;
}

/**
 * A tile's lamps, made a piece at a time: each `yield` is a place to stop
 * and go on in the next frame. The same tile makes the same lamps.
 */
export function* tileLamps(input: TileInput): Generator<void, TileLamps> {
  const { z, x, y, layers } = input;
  const extent = layers.landuse?.extent ?? layers.roads?.extent ?? layers.places?.extent ?? layers.landcover?.extent ?? 4096;
  const metresPerUnit = tileMetres(z, y) / extent;
  const unitsPerMetre = 1 / metresPerUnit;
  const cell = extent / GRID;
  const cellM = cell * metresPerUnit;
  const cellKm2 = (cellM / 1000) ** 2;
  const random = seeded(hash(z, x, y, 7));
  // A coarse tile is only ever far off, where few of its lamps are drawn: it makes fewer, each the brighter.
  const share = Math.min(1, 0.5 ** (FULL_ZOOM - z));
  let out = new Float32Array(1024 * LAMP_FLOATS);
  let count = 0;
  const full = () => count >= MOST_PER_TILE;
  const push = (lx: number, ly: number, colour: number, bright: number, way = 0, run = 0, start = 0, speed = 0) => {
    if ((count + 1) * LAMP_FLOATS > out.length) {
      const larger = new Float32Array(out.length * 2);
      larger.set(out);
      out = larger;
    }
    const at = count * LAMP_FLOATS;
    out[at] = lx;
    out[at + 1] = ly;
    out[at + 2] = colour;
    out[at + 3] = bright;
    out[at + 4] = way;
    out[at + 5] = run;
    out[at + 6] = start;
    out[at + 7] = speed;
    count += 1;
  };

  // Where the towns are, and the water.
  const grid = new Uint8Array(GRID * GRID);
  const rows: number[][] = Array.from({ length: GRID }, () => []);
  const kindOf = (value: unknown): number => {
    if (value === "residential" || value === "hospital" || value === "school" || value === "university" || value === "college") return HOMES;
    if (value === "industrial" || value === "commercial" || value === "railway" || value === "retail") return WORKS;
    return 0;
  };
  let towns = 0;
  for (const [name, layer] of [["landuse", layers.landuse], ["landcover", layers.landcover]] as const) {
    for (let index = 0; layer && index < layer.length; index += 1) {
      const feature = layer.feature(index);
      if (feature.type !== 3) continue;
      const kind = name === "landcover" ? (feature.properties.kind === "urban_area" ? URBAN : 0) : kindOf(feature.properties.kind);
      if (!kind) continue;
      fill(grid, feature.loadGeometry(), cell, kind, rows);
      towns += 1;
      if (towns % 4 === 0) yield;
    }
  }
  for (let index = 0; layers.water && index < layers.water.length; index += 1) {
    const feature = layers.water.feature(index);
    if (feature.type === 3) fill(grid, feature.loadGeometry(), cell, WATER, rows, true);
    if (index % 4 === 3) yield;
  }
  const at = (lx: number, ly: number) => {
    const col = Math.floor(lx / cell);
    const row = Math.floor(ly / cell);
    return col < 0 || row < 0 || col >= GRID || row >= GRID ? -1 : grid[row * GRID + col];
  };
  /** Off the tile, nothing is known: taken as land, a town where the run began in one. */
  const ground = (lx: number, ly: number, otherwise: number) => {
    const found = at(lx, ly);
    return found < 0 ? otherwise : found;
  };

  /**
   * A street: a short run of lamps from about (sx, sy), along or across the
   * way its district's streets go, and onto one of them, so that runs side
   * by side line up into a grid. Only on land, and where `inTown` only in town.
   */
  const street = (sx: number, sy: number, kind: number, inTown: boolean) => {
    const gx = (x * extent + sx) * metresPerUnit;
    const gy = (y * extent + sy) * metresPerUnit;
    const district = hash(Math.floor(gx / DISTRICT_M), Math.floor(gy / DISTRICT_M), z);
    let way = ((district % 1000) / 1000) * Math.PI;
    if (random() < 0.5) way += Math.PI / 2;
    const [ux, uy] = [Math.cos(way), Math.sin(way)];
    // Onto the nearest of the district's streets that go this way.
    const across = -uy * gx + ux * gy;
    const onto = Math.round(across / STREETS_APART_M) * STREETS_APART_M + (random() - 0.5) * 8 - across;
    let px = sx - uy * onto * unitsPerMetre;
    let py = sy + ux * onto * unitsPerMetre;
    const lamps = 3 + Math.floor(random() * 7);
    const apart = (35 + random() * 25) * unitsPerMetre;
    const colour = colourOf(kind, random);
    const strength = kind === WORKS ? 1.25 : 1;
    for (let i = 0; i < lamps; i += 1) {
      const where = ground(px, py, inTown ? kind : HOMES);
      if (where !== WATER && (!inTown || where > 0)) {
        push(px + (random() - 0.5) * 3 * unitsPerMetre, py + (random() - 0.5) * 3 * unitsPerMetre, colour, brightness(random) * strength);
      }
      px += ux * apart;
      py += uy * apart;
    }
  };

  // The towns, cell by cell.
  for (let row = 0; row < GRID && !full(); row += 1) {
    for (let col = 0; col < GRID; col += 1) {
      const kind = grid[row * GRID + col];
      if (!kind || kind === WATER) continue;
      let perKm2 = kind === WORKS ? WORKS_PER_KM2 : kind === URBAN ? URBAN_PER_KM2 : 0;
      if (kind === HOMES) {
        const gx = (x * GRID + col) * cellM;
        const gy = (y * GRID + row) * cellM;
        const share = hash(Math.floor(gx / DISTRICT_M), Math.floor(gy / DISTRICT_M), z, 3) / 2 ** 32;
        perKm2 = HOMES_PER_KM2[0] + (HOMES_PER_KM2[1] - HOMES_PER_KM2[0]) * share;
      }
      // Runs of six lamps on the average.
      for (let runs = Math.floor((share * perKm2 * cellKm2) / 6 + random()); runs > 0; runs -= 1) {
        street((col + random()) * cell, (row + random()) * cell, kind, true);
      }
    }
    if (row % 2 === 1) yield;
  }

  // Where the tile has no towns drawn, far off in its coarse tiles: towns round its places, as large as as many live there.
  for (let index = 0; layers.places && index < layers.places.length && !full(); index += 1) {
    const feature = layers.places.feature(index);
    if (feature.type !== 1 || feature.properties.kind !== "locality") continue;
    const population = populationOf(feature.properties);
    if (population < 300) continue;
    const reach = townReach(population) * unitsPerMetre;
    for (const point of feature.loadGeometry().flat()) {
      let found = 0;
      for (let probe = 0; probe < 9; probe += 1) {
        const angle = (probe / 8) * 2 * Math.PI;
        const off = probe === 8 ? 0 : reach * 0.4;
        const kind = at(point.x + Math.cos(angle) * off, point.y + Math.sin(angle) * off);
        if (kind > 0 && kind !== WATER) found += 1;
      }
      // Where its outline is drawn, only a city's middle, which the outlines of its houses leave out and which is brightest of all.
      const drawnOutline = found >= 2;
      if (drawnOutline && population < CORE_POPULATION) continue;
      const lamps = townLampsFor(population) * share * (drawnOutline ? 0.6 : 1);
      const spread = drawnOutline ? 0.22 : 0.6;
      for (let made = 0; made < lamps && !full(); made += 6) {
        // Gaussian round the place, `spread` of its reach to a side.
        const radius = Math.sqrt(-2 * Math.log(1 - random())) * reach * spread;
        const angle = random() * 2 * Math.PI;
        street(point.x + Math.cos(angle) * radius, point.y + Math.sin(angle) * radius, random() < (drawnOutline ? 0.5 : 0.15) ? WORKS : HOMES, false);
      }
    }
    yield;
  }

  // The roads.
  const roads = layers.roads;
  for (let index = 0; roads && index < roads.length && !full(); index += 1) {
    const feature = roads.feature(index);
    const kind = feature.properties.kind;
    const houses = kind === "minor_road" && STREET_DETAILS.has(String(feature.properties.kind_detail));
    if (feature.type !== 2 || (kind !== "highway" && kind !== "major_road" && !houses)) continue;
    const streetColour = colourOf(HOMES, random);
    const oneway = feature.properties.oneway === "yes" || feature.properties.oneway === true;
    for (const line of feature.loadGeometry()) {
      let gap = 0;
      for (let i = 1; i < line.length; i += 1) {
        const [a, b] = [line[i - 1], line[i]];
        const length = Math.hypot(b.x - a.x, b.y - a.y) * metresPerUnit;
        if (length < 1) continue;
        const [ux, uy] = [(b.x - a.x) / length, (b.y - a.y) / length];
        if (houses) {
          // A street of houses, where no outline says there are houses: the finest tiles have streets and no outlines.
          for (; gap < length; gap += 28 + random() * 18) {
            const [lx, ly] = [a.x + ux * gap, a.y + uy * gap];
            if (at(lx, ly) === 0 && random() < share) push(lx, ly, streetColour, brightness(random));
          }
          gap -= length;
          continue;
        }
        if (kind === "major_road") {
          // A lamp every so often: in town all of them, in the open a few, fainter.
          for (; gap < length; gap += 60 + random() * 60) {
            const [lx, ly] = [a.x + ux * gap, a.y + uy * gap];
            const where = at(lx, ly);
            if (where === WATER) continue;
            const town = where > 0;
            if (random() > share || (!town && random() > 0.18)) continue;
            push(lx, ly, random() < 0.6 ? SODIUM : WHITE, brightness(random) * (town ? 1.1 : 0.45));
          }
          gap -= length;
          continue;
        }
        // The traffic: in pieces of a few hundred metres, each car going round its piece.
        const pieces = Math.ceil(length / 400);
        const piece = length / pieces;
        const way = Math.atan2(uy, ux);
        for (let p = 0; p < pieces; p += 1) {
          for (const direction of oneway ? [1] : [1, -1]) {
            const cars = Math.floor((share * piece) / (80 + 320 * random() ** 2) + random());
            const lane = oneway ? 2 + random() * 4 : 5 + random() * 4;
            const from = direction > 0 ? p * piece : (p + 1) * piece;
            // To the right of the way it goes.
            const [rx, ry] = [-uy * direction, ux * direction];
            for (let car = 0; car < cars; car += 1) {
              push(
                a.x + ux * from + rx * lane, a.y + uy * from + ry * lane, CAR, 0.5 + 0.6 * random(),
                direction > 0 ? way : way + Math.PI, piece, random() * piece, 27 + random() * 8,
              );
            }
          }
        }
      }
    }
    if (index % 2 === 1) yield;
  }

  // Shuffled: the first so many of them, all that a far tile draws, are spread over all of it.
  const lamps = out.slice(0, count * LAMP_FLOATS);
  const swap = new Float32Array(LAMP_FLOATS);
  for (let i = count - 1; i > 0; i -= 1) {
    if (i % 8192 === 0) yield;
    const j = Math.floor(random() * (i + 1));
    swap.set(lamps.subarray(i * LAMP_FLOATS, (i + 1) * LAMP_FLOATS));
    lamps.copyWithin(i * LAMP_FLOATS, j * LAMP_FLOATS, (j + 1) * LAMP_FLOATS);
    lamps.set(swap, j * LAMP_FLOATS);
  }
  return { lamps, count, extent, gain: 1 / share };
}

/** All of a tile's lamps at once. */
export function lampsOf(input: TileInput): TileLamps {
  const making = tileLamps(input);
  for (;;) {
    const step = making.next();
    if (step.done) return step.value;
  }
}

/** How many live in a place: its population, or a guess from its rank where it has none. */
export function populationOf(properties: Record<string, unknown>): number {
  const population = Number(properties.population);
  if (Number.isFinite(population) && population > 0) return population;
  const rank = Number(properties.population_rank);
  return Number.isFinite(rank) && rank > 0 ? 10 ** (1 + rank * 0.4) : 0;
}

/** How far a town of so many reaches from its middle, metres: a town of ten thousand a kilometre, a city of a million and a half nine. */
export function townReach(population: number): number {
  return Math.min(Math.max(10 * Math.sqrt(population), 400), 9000);
}

/** How many lamps a town of so many has, where its outline is not known. */
export function townLampsFor(population: number): number {
  return Math.round(Math.min(Math.max(population / 20, 40), 3000));
}

const VERTEX = `#version 300 es
uniform mat4 uMatrix;
// The eye, in the tile's units east and south and metres up as drawn.
uniform vec3 uEye;
// The tile's units in a metre.
uniform float uUnits;
uniform float uTime;
// How many pixels a metre is, a metre from the eye; the least and the most a lamp is drawn, pixels.
uniform float uFocal;
uniform float uLeast;
uniform float uMost;
// How bright all of them are: the night's strength, and for a tile drawn thinned what makes up for the lamps left out.
uniform float uGain;
in vec2 aPlace;
// Its colour, and how bright it is.
in vec2 aLook;
// Which way it moves (an angle in the tile), over how many metres, from where along them, how fast.
in vec4 aMove;
// The ground's height where it starts and where it ends, metres as drawn.
in vec2 aHeight;
// The tile's corner from the eye, Mercator units, and Mercator units to one of the tile's: where the wet ground is read.
uniform vec2 uWetFrom;
uniform float uWetUnit;
out vec3 vColour;
out float vSharp;
out float vWet;
${WET_GLSL}
const vec3 SODIUM = vec3(1.0, 0.69, 0.345);
const vec3 WARM = vec3(1.0, 0.77, 0.47);
const vec3 WHITE = vec3(1.0, 0.87, 0.69);
const vec3 COOL = vec3(0.93, 0.94, 1.0);
const vec3 HEAD = vec3(1.0, 0.94, 0.84);
const vec3 TAIL = vec3(1.0, 0.13, 0.05);
void main() {
  float along = aMove.y > 0.0 ? mod(aMove.z + aMove.w * uTime, aMove.y) : 0.0;
  vec2 way = vec2(cos(aMove.x), sin(aMove.x));
  vec3 here = vec3(aPlace + way * along * uUnits, mix(aHeight.x, aHeight.y, aMove.y > 0.0 ? along / aMove.y : 0.0) + ${LIFT_M.toFixed(2)});
  vec3 toEye = vec3((uEye.xy - here.xy) / uUnits, uEye.z - here.z);
  float away = max(length(toEye), 1.0);
  int kind = int(aLook.x + 0.5);
  vec3 colour = kind == 0 ? SODIUM : kind == 1 ? WARM : kind == 2 ? WHITE : COOL;
  float bright = aLook.y;
  if (kind == ${CAR}) {
    // A car: its headlights seen as it comes, its tail lights as it goes.
    float coming = smoothstep(-0.2, 0.2, dot(normalize(toEye.xy + vec2(1e-3)), way));
    colour = mix(TAIL, HEAD, coming);
    bright *= mix(0.6, 1.4, coming);
    // Faded in and out at the ends of its piece, where it starts again.
    bright *= smoothstep(0.0, 25.0, along) * smoothstep(0.0, 25.0, aMove.y - along);
  }
  // A lamp and the light round it, some metres across; never under the least, and fainter for it beyond.
  float size = 9.0 * uFocal / away;
  float energy = pow(min(size / uLeast, 1.0), 1.1);
  float haze = 1.0 - smoothstep(110000.0, 190000.0, away);
  float shine = 6.0 * bright * uGain * energy * haze;
  vColour = colour * shine;
  // Near, a small bright core in a faint halo; far, all of it a speck.
  vSharp = mix(3.0, 40.0, smoothstep(uLeast, uLeast * 6.0, size));
  // On wet ground larger, for its mirror image below it.
  vWet = wetAt(uWetFrom + here.xy * uWetUnit);
  gl_PointSize = clamp(size, uLeast, uMost) * (1.0 + ${WET_GROW.toFixed(1)} * vWet);
  gl_Position = uMatrix * vec4(mix(here, uEye, ${NEARER}), 1.0);
  if (shine < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vColour;
in float vSharp;
in float vWet;
out vec4 colour;
void main() {
  vec2 point = gl_PointCoord * 2.0 - 1.0;
  // The lamp as it is on dry ground, in the middle of a point grown for its mirror image.
  vec2 from = point * (1.0 + ${WET_GROW.toFixed(1)} * vWet);
  float off = dot(from, from);
  if (off > 1.0 && vWet <= 0.0) discard;
  float light = off > 1.0 ? 0.0 : exp(-off * vSharp) + 0.1 * exp(-off * 5.0) * (1.0 - off) * smoothstep(3.0, 20.0, vSharp);
  if (vWet > 0.0) {
    // Its mirror image: drawn out down the picture, towards the eye, as a wet street does with a light.
    float below = smoothstep(-0.1, 0.2, point.y) * (1.0 - smoothstep(0.3, 1.0, point.y));
    float narrow = exp(-from.x * from.x * vSharp * 1.5);
    light += vWet * (0.5 * below * narrow + 0.12 * exp(-dot(point, point) * 4.0) * (1.0 - smoothstep(0.6, 1.0, length(point))));
  }
  // Added to the picture: light, not paint.
  colour = vec4(vColour * light, 0.0);
}`;

/** One tile's lamps, on the GPU. */
interface TileLights {
  id: OverscaledTileID;
  lamps: Float32Array;
  count: number;
  extent: number;
  gain: number;
  buffer: WebGLBuffer;
  heightBuffer: WebGLBuffer;
  vertexArray: WebGLVertexArrayObject;
  /** Whether the ground under it has been found, and on which of the map's grounds. */
  measured: boolean;
  measuredOn: unknown;
  /** Whether any of them moves: traffic. */
  moving: boolean;
  seen: number;
}

interface Making {
  key: string;
  id: OverscaledTileID;
  making: Generator<void, TileLamps>;
}

/** What the basemap tile's feature index offers. */
interface FeatureSource {
  loadVTLayers(): Record<string, VectorLayer | undefined>;
}

/** A tile's lamps from the map's own tile, its layers read only once it is its turn. */
function* fromSource(id: OverscaledTileID, source: FeatureSource): Generator<void, TileLamps> {
  const { landuse, landcover, roads, places, water } = source.loadVTLayers();
  yield;
  const { z, x, y } = id.canonical;
  return yield* tileLamps({ z, x, y, layers: { landuse, landcover, roads, places, water } });
}

function compile(gl: WebGL2RenderingContext): WebGLProgram {
  const shader = (type: number, source: string) => {
    const made = gl.createShader(type)!;
    gl.shaderSource(made, source);
    gl.compileShader(made);
    if (!gl.getShaderParameter(made, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(made) ?? "town lights' shader would not compile");
    return made;
  };
  const program = gl.createProgram()!;
  const shaders = [shader(gl.VERTEX_SHADER, VERTEX), shader(gl.FRAGMENT_SHADER, FRAGMENT)];
  for (const each of shaders) gl.attachShader(program, each);
  ["aPlace", "aLook", "aMove", "aHeight"].forEach((name, index) => gl.bindAttribLocation(program, index, name));
  gl.linkProgram(program);
  for (const each of shaders) gl.deleteShader(each);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "town lights' shader would not link");
  return program;
}

/** The night's strength the layer shines with: set by `shine`, read each frame. */
let strength = 0;

function makeTownLights(): CustomLayerInterface {
  let map: GlMap | null = null;
  let context: WebGL2RenderingContext | null = null;
  let program: WebGLProgram | null = null;
  const at = new Map<string, WebGLUniformLocation | null>();
  const tiles = new Map<string, TileLights>();
  let drawn: TileLights[] = [];
  let queue: Making[] = [];
  let making: Making | null = null;
  let scannedAt = -Infinity;
  let groundAt = -Infinity;
  let groundOf: unknown = null;
  const started = performance.now();
  const still = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function drop(gl: WebGL2RenderingContext, tile: TileLights) {
    gl.deleteBuffer(tile.buffer);
    gl.deleteBuffer(tile.heightBuffer);
    gl.deleteVertexArray(tile.vertexArray);
  }

  /** The basemap's tiles the map draws, of a tile and its finer ones only the coarser, nearest first; new ones queued to be made. */
  function scan(gl: GlMap, now: number, eyeX: number, eyeY: number) {
    const manager = gl.style?.tileManagers?.[BASEMAP_SOURCE];
    if (!manager) return;
    const found = new Map<string, { id: OverscaledTileID; source: FeatureSource }>();
    for (const key of manager.getRenderableIds()) {
      const tile = manager.getTileByID(key);
      const source = tile?.latestFeatureIndex as unknown as FeatureSource | null | undefined;
      if (!tile || !source) continue;
      const { z, x, y } = tile.tileID.canonical;
      const name = `${tile.tileID.wrap}/${z}/${x}/${y}`;
      if (!found.has(name)) found.set(name, { id: tile.tileID, source });
    }
    const covered = (id: OverscaledTileID) => {
      const { z, x, y } = id.canonical;
      for (let up = 1; up <= z; up += 1) if (found.has(`${id.wrap}/${z - up}/${x >> up}/${y >> up}`)) return true;
      return false;
    };
    const far = (id: OverscaledTileID) => {
      const { z, x, y } = id.canonical;
      const span = 1 / 2 ** z;
      return Math.hypot(id.wrap + (x + 0.5) * span - eyeX, (y + 0.5) * span - eyeY) / span;
    };
    const wanted = [...found].filter(([, { id }]) => !covered(id));
    queue = wanted
      .filter(([key]) => !tiles.has(key) && key !== making?.key)
      .sort(([, a], [, b]) => far(a.id) - far(b.id))
      .map(([key, { id, source }]) => ({ key, id, making: fromSource(id, source) }));
    // A tile not made yet is stood in for by what is made of the same ground: its coarser tile, as when flying on towards it, or its finer ones.
    const shown = new Set<TileLights>();
    const show = (key: string) => {
      const tile = tiles.get(key);
      if (tile) {
        tile.seen = now;
        shown.add(tile);
      }
      return Boolean(tile);
    };
    for (const [key, { id }] of wanted) {
      if (show(key)) continue;
      const { z, x, y } = id.canonical;
      let found = false;
      for (let up = 1; up <= Math.min(z, 4) && !found; up += 1) found = show(`${id.wrap}/${z - up}/${x >> up}/${y >> up}`);
      for (let i = 0; i < 4 && !found; i += 1) show(`${id.wrap}/${z + 1}/${x * 2 + (i & 1)}/${y * 2 + (i >> 1)}`);
    }
    drawn = [...shown];
    if (tiles.size > KEEP_TILES) {
      const oldest = [...tiles].filter(([, tile]) => tile.seen !== now).sort(([, a], [, b]) => a.seen - b.seen);
      for (const [key, tile] of oldest.slice(0, tiles.size - KEEP_TILES)) {
        drop(context!, tile);
        tiles.delete(key);
      }
    }
  }

  /** Make queued tiles' lamps, as long as the frame can spare. */
  function build(now: number) {
    const gl = context!;
    const until = performance.now() + BUILD_MS;
    while ((making || queue.length) && performance.now() < until) {
      making ??= queue.shift()!;
      const step = making.making.next();
      if (!step.done) continue;
      const { key, id } = making;
      making = null;
      const { lamps, count, extent, gain } = step.value;
      const buffer = gl.createBuffer()!;
      const heightBuffer = gl.createBuffer()!;
      const vertexArray = gl.createVertexArray()!;
      gl.bindVertexArray(vertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, lamps, gl.STATIC_DRAW);
      const stride = LAMP_FLOATS * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16);
      gl.bindBuffer(gl.ARRAY_BUFFER, heightBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, count * 8, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 8, 0);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      const tile: TileLights = { id, lamps, count, extent, gain, buffer, heightBuffer, vertexArray, measured: false, measuredOn: null, moving: false, seen: now };
      for (let lamp = 0; lamp < count && !tile.moving; lamp += 1) tile.moving = lamps[lamp * LAMP_FLOATS + 5] > 0;
      tiles.set(key, tile);
      // Drawn from the next look at the tiles on, in place of what stood in for it.
      scannedAt = -Infinity;
    }
  }

  /**
   * Put a tile's lamps on the ground as the map draws it: its heights on a
   * coarse grid over the tile, each lamp's between them. A tile where none
   * is drawn yet waits; drawn at the sea's height its lamps would be under it.
   */
  function measure(gl: WebGL2RenderingContext, tile: TileLights, coverage: CoverageIndex | null, exaggeration: number) {
    tile.measuredOn = coverage;
    const { z, x, y } = tile.id.canonical;
    const span = 1 / 2 ** z;
    const grid = new Float32Array(HEIGHTS * HEIGHTS);
    const missing: number[] = [];
    let sum = 0;
    let found = 0;
    for (let row = 0; row < HEIGHTS; row += 1) {
      for (let col = 0; col < HEIGHTS; col += 1) {
        const mx = (x + col / (HEIGHTS - 1)) * span;
        const my = (y + row / (HEIGHTS - 1)) * span;
        const height = coverage ? drawnGround(coverage, exaggeration, tile.id.wrap, mx, my) : 0;
        if (height === null) missing.push(row * HEIGHTS + col);
        else {
          grid[row * HEIGHTS + col] = height;
          sum += height;
          found += 1;
        }
      }
    }
    if (!found) return;
    for (const index of missing) grid[index] = sum / found;
    const scale = (HEIGHTS - 1) / tile.extent;
    const heightAt = (px: number, py: number) => {
      const gx = Math.min(Math.max(px * scale, 0), HEIGHTS - 1.001);
      const gy = Math.min(Math.max(py * scale, 0), HEIGHTS - 1.001);
      const [col, row] = [Math.floor(gx), Math.floor(gy)];
      const [fx, fy] = [gx - col, gy - row];
      const base = row * HEIGHTS + col;
      const top = grid[base] + (grid[base + 1] - grid[base]) * fx;
      const bottom = grid[base + HEIGHTS] + (grid[base + HEIGHTS + 1] - grid[base + HEIGHTS]) * fx;
      return top + (bottom - top) * fy;
    };
    const metresPerUnit = tileMetres(z, y) / tile.extent;
    const heights = new Float32Array(tile.count * 2);
    const { lamps } = tile;
    for (let lamp = 0; lamp < tile.count; lamp += 1) {
      const base = lamp * LAMP_FLOATS;
      const [px, py] = [lamps[base], lamps[base + 1]];
      heights[lamp * 2] = heightAt(px, py);
      const run = lamps[base + 5];
      if (run > 0) {
        const reach = run / metresPerUnit;
        heights[lamp * 2 + 1] = heightAt(px + Math.cos(lamps[base + 4]) * reach, py + Math.sin(lamps[base + 4]) * reach);
      } else heights[lamp * 2 + 1] = heights[lamp * 2];
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, tile.heightBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, heights);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    tile.measured = true;
  }

  return {
    id: FLIGHT_TOWN_LIGHTS,
    type: "custom",
    renderingMode: "3d",

    onAdd(added: GlMap, gl: WebGL2RenderingContext) {
      map = added;
      context = gl;
      program = compile(gl);
    },

    onRemove(_removed: GlMap, gl: WebGL2RenderingContext) {
      for (const tile of tiles.values()) drop(gl, tile);
      tiles.clear();
      drawn = [];
      queue = [];
      making = null;
      gl.deleteProgram(program);
      program = null;
      at.clear();
      map = null;
      context = null;
    },

    render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
      if (!map || !program || strength <= 0) return;
      const main = options.defaultProjectionData.mainMatrix;
      const back = invert(main);
      if (!back) return;
      const [eyeX, eyeY, eyeZ] = cameraOf(back);
      const now = performance.now();
      if (now - scannedAt > SCAN_MS) {
        scannedAt = now;
        scan(map, now, eyeX, eyeY);
      }
      build(now);
      // The ground under them, measured again once the map draws other ground; nearest first, as long as the frame can spare.
      const coverage = map.terrain?.getCoverageIndex() ?? null;
      const exaggeration = map.terrain?.exaggeration ?? 1;
      if (coverage !== groundOf && now - groundAt > REMEASURE_MS) {
        groundOf = coverage;
        groundAt = now;
      }
      const until = performance.now() + MEASURE_MS;
      for (const tile of drawn) {
        if (performance.now() > until) break;
        if (!tile.measured || tile.measuredOn !== groundOf) measure(gl, tile, groundOf as CoverageIndex | null, exaggeration);
      }
      if (making || queue.length || drawn.some((tile) => !tile.measured)) map.triggerRepaint();

      const fov = (map._camera.transform.fov * Math.PI) / 180;
      const focal = gl.drawingBufferHeight / (2 * Math.tan(fov / 2));
      const scale = Math.max(gl.drawingBufferHeight / 1400, 1);
      const eyeLat = Math.atan(Math.sinh(Math.PI * (1 - 2 * eyeY)));
      const eyeMetre = 1 / (EARTH_M * Math.cos(eyeLat));
      // How many of each tile's lamps are drawn: all near, fewer the further it is, and no more than so many in all.
      const plan: Array<{ tile: TileLights; shown: number }> = [];
      let total = 0;
      for (const tile of drawn) {
        if (!tile.measured || !tile.count) continue;
        const { z, x, y } = tile.id.canonical;
        const span = 1 / 2 ** z;
        const originX = tile.id.wrap + x * span;
        const nearX = Math.min(Math.max(eyeX, originX), originX + span);
        const nearY = Math.min(Math.max(eyeY, y * span), (y + 1) * span);
        const away = Math.hypot((nearX - eyeX) / eyeMetre, (nearY - eyeY) / eyeMetre, eyeZ / eyeMetre);
        if (away > 200_000) continue;
        const keep = Math.min(Math.max((20_000 / away) ** 1.3, 0.05), 1);
        const shown = Math.max(1, Math.ceil(tile.count * keep));
        plan.push({ tile, shown });
        total += shown;
      }
      const thin = Math.min(1, MOST_DRAWN / Math.max(total, 1));

      const uniform = (name: string) => {
        if (!at.has(name)) at.set(name, gl.getUniformLocation(program!, name));
        return at.get(name) ?? null;
      };
      gl.useProgram(program);
      bindWet(gl, uniform, 2, [eyeX, eyeY]);
      gl.uniform1f(uniform("uTime"), still ? 0 : ((now - started) / 1000) % 3600);
      gl.uniform1f(uniform("uFocal"), focal);
      gl.uniform1f(uniform("uLeast"), 2.2 * scale);
      gl.uniform1f(uniform("uMost"), 20 * scale);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      // Tested against the ground, not written: nothing drawn after is hidden by a lamp.
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.STENCIL_TEST);
      let cars = false;
      for (const { tile, shown: wanted } of plan) {
        const shown = Math.max(1, Math.floor(wanted * thin));
        const { z, x, y } = tile.id.canonical;
        const span = 1 / 2 ** z;
        const originX = tile.id.wrap + x * span;
        const originY = y * span;
        const unit = span / tile.extent;
        const tileLat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (originY + span / 2))));
        const upward = 1 / (EARTH_M * Math.cos(tileLat));
        const matrix = multiply(main, [unit, 0, 0, 0, 0, unit, 0, 0, 0, 0, upward, 0, originX, originY, 0, 1]);
        gl.uniformMatrix4fv(uniform("uMatrix"), false, new Float32Array(matrix));
        gl.uniform3f(uniform("uEye"), (eyeX - originX) / unit, (eyeY - originY) / unit, eyeZ / upward);
        gl.uniform1f(uniform("uUnits"), upward / unit);
        gl.uniform2f(uniform("uWetFrom"), originX - eyeX, originY - eyeY);
        gl.uniform1f(uniform("uWetUnit"), unit);
        gl.uniform1f(uniform("uGain"), strength * (tile.gain * tile.count / shown) ** 0.85);
        gl.bindVertexArray(tile.vertexArray);
        gl.drawArrays(gl.POINTS, 0, shown);
        if (tile.moving) cars = true;
      }
      gl.bindVertexArray(null);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.depthMask(true);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      // The traffic moves whether or not the camera does.
      if (cars && !still) map.triggerRepaint();
    },
  };
}

function remove(gl: GlMap): void {
  strength = 0;
  if (gl.getLayer(FLIGHT_TOWN_LIGHTS)) gl.removeLayer(FLIGHT_TOWN_LIGHTS);
}

/** Have them as bright as that, 0 to 1, under the layer `before`: put on the map where they were not; by day taken off it, and all they hold let go. */
function shine(gl: GlMap, bright: number, before?: string): void {
  if (bright <= 0) {
    remove(gl);
    return;
  }
  strength = bright;
  if (!gl.getLayer(FLIGHT_TOWN_LIGHTS) && gl.getSource(BASEMAP_SOURCE)) gl.addLayer(makeTownLights(), before);
  gl.triggerRepaint();
}

export const townLights = { shine, remove };
