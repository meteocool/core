/**
 * Lightning, as a flight sees it: where a strike is, a bolt drawn from the
 * cloud to the ground, and how bright both are from one moment to the next.
 *
 * The strikes are real where the map has them (it draws the same ones as
 * dots). A real flash begins with a faint leader that feels its way down in
 * steps, then the return stroke, then a few more strokes down the same
 * channel within half a second, which is why lightning flickers. A bolt here
 * is that channel: jagged at every scale (a line broken in half again and
 * again, each half pushed a little sideways), with branches that fork and
 * end in the air, thinning to nothing at their tips. A flash that never
 * reaches the ground is a channel through the cloud, level and wide. What of
 * a bolt is inside the cloud is not seen as a line, only as the cloud lit
 * round it (`buriedOf`). One that strikes the aircraft itself comes in at
 * the nose and leaves at the wing tip or the tail.
 *
 * Everything is worked out from a strike's own number, so the same strike
 * is the same bolt on every frame and in every test.
 */
import type { Vec3 } from "./view";

/** How long the leader takes to feel its way down before the first stroke, seconds. */
export const LEADER_S = 0.14;
/** How many steps the leader comes down in. */
export const LEADER_STEPS = 7;
/** How long a flash lasts from the first stroke, seconds. */
const STROKES_S = 0.62;
/** How long a flash lasts, seconds: the leader and then the strokes. */
export const FLASH_S = LEADER_S + STROKES_S;

/** When each stroke of a flash comes, seconds after the leader, and how bright it is against the first. */
const STROKES: ReadonlyArray<[number, number]> = [[0, 1], [0.07, 0.55], [0.15, 0.8], [0.29, 0.4], [0.41, 0.25]];
/** How fast a stroke dies away, seconds. */
const STROKE_S = 0.045;
/** How bright the leader is at its faintest and when it reaches the ground, against the first stroke. */
const LEADER_GLOW = [0.04, 0.16] as const;

/**
 * How bright a flash is `age` seconds after it began, 0 to 1: a faint glow
 * while the leader comes down, then each stroke at once and dying away.
 */
export function flicker(age: number): number {
  if (age < 0 || age > FLASH_S) return 0;
  if (age < LEADER_S) return LEADER_GLOW[0] + (LEADER_GLOW[1] - LEADER_GLOW[0]) * (age / LEADER_S);
  const since = age - LEADER_S;
  let brightness = 0;
  for (const [at, strength] of STROKES) {
    if (since >= at) brightness = Math.max(brightness, strength * Math.exp(-(since - at) / STROKE_S));
  }
  return brightness;
}

/**
 * How much of a bolt the leader has reached `age` seconds in, 0 to 1 of the
 * way from the cloud down: it comes in steps, a pause and a jump at a time,
 * and from the first stroke on it is all there.
 */
export function leaderReach(age: number): number {
  if (age >= LEADER_S) return 1;
  if (age < 0) return 0;
  return (Math.floor((age / LEADER_S) * LEADER_STEPS) + 1) / (LEADER_STEPS + 1);
}

/** A number from 0 to 1 made from two others, the same every time. */
function chance(seed: number, n: number): number {
  const x = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** The shapes a bolt takes: down to the ground, along inside the cloud, or through the aircraft. */
export type BoltForm = "ground" | "cloud" | "through";

/** One line of a bolt: its points, how far along the channel each is (0 at the cloud end, 1 at the strike), and how many forks deep it is. */
export interface BoltPath {
  /** Metres east, north and up of where the bolt strikes. */
  points: Vec3[];
  /** How far down the whole bolt each point is, 0 to 1: what the leader's reach is compared with. */
  along: number[];
  /** 0 for the channel, 1 for a branch of it, 2 for a fork of a branch. */
  generation: number;
  /** How wide the line is at each point against the channel, 0 to 1: a branch thins to its tip. */
  taper: number[];
}

/** Where a bolt that strikes the aircraft goes in and comes out, metres east, north and up of the strike. */
export interface Through {
  nose: Vec3;
  exit: Vec3;
}

/** How much less each level of breaking pushes than the one before: a little more than a half, so the small kinks are as sharp as the large. */
const ROUGHNESS = 0.58;

/**
 * A line from one point to another broken in half `levels` times, each new
 * middle pushed off the line by up to `spread` metres (`ROUGHNESS` as much at
 * each level), the push in height scaled by `vertical`. Always the same for
 * a seed and a `salt`.
 */
function fractal(from: Vec3, to: Vec3, seed: number, salt: number, levels: number, spread: number, vertical: number): Vec3[] {
  let points: Vec3[] = [from, to];
  let reach = spread;
  for (let level = 0; level < levels; level += 1) {
    const next: Vec3[] = [points[0]];
    for (let i = 1; i < points.length; i += 1) {
      const [a, b] = [points[i - 1], points[i]];
      const n = salt * 977 + level * 131 + i * 3;
      next.push([
        (a[0] + b[0]) / 2 + (chance(seed, n) - 0.5) * 2 * reach,
        (a[1] + b[1]) / 2 + (chance(seed, n + 1) - 0.5) * 2 * reach,
        (a[2] + b[2]) / 2 + (chance(seed, n + 2) - 0.5) * 2 * reach * vertical,
      ], b);
    }
    points = next;
    reach *= ROUGHNESS;
  }
  return points;
}

/** The metres a line of points is long, point by point from its start. */
function lengths(points: Vec3[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i += 1) {
    out.push(out[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1], points[i][2] - points[i - 1][2]));
  }
  return out;
}

/** Branches that fork off a channel: where along it, and how long they are against its height, from a seed. */
function branchesOf(
  seed: number, channel: BoltPath, total: number, size: number, count: number, salt: number, vertical: number, floor: number,
): BoltPath[] {
  const out: BoltPath[] = [];
  const along = channel.along;
  for (let b = 0; b < count; b += 1) {
    const from = 2 + Math.floor(chance(seed, salt + b) * (channel.points.length - 5));
    const start = channel.points[from];
    const heading = chance(seed, salt + 20 + b) * Math.PI * 2;
    const length = size * (0.6 + chance(seed, salt + 40 + b) * 0.8);
    const end: Vec3 = [
      start[0] + Math.cos(heading) * length,
      start[1] + Math.sin(heading) * length,
      Math.max(start[2] - length * (0.3 + chance(seed, salt + 60 + b) * 0.5) * vertical, floor),
    ];
    const points = fractal(start, end, seed, salt + 80 + b, 4, length * 0.14, 0.3);
    const lengthAlong = lengths(points);
    const last = lengthAlong[lengthAlong.length - 1] || 1;
    out.push({
      points: points.map((p) => [p[0], p[1], Math.max(p[2], floor)]),
      along: lengthAlong.map((l) => along[from] + l / total),
      generation: 1,
      taper: lengthAlong.map((l) => 0.7 - 0.6 * (l / last)),
    });
    // Some branches fork again, a little way along.
    if (chance(seed, salt + 100 + b) > 0.45) {
      const mid = 2 + Math.floor(chance(seed, salt + 110 + b) * (points.length - 4));
      const [forkStart, side] = [points[mid], (chance(seed, salt + 120 + b) - 0.5) * 2];
      const forkEnd: Vec3 = [forkStart[0] - side * length * 0.4, forkStart[1] + side * length * 0.3, Math.max(forkStart[2] - length * 0.15, floor)];
      const fork = fractal(forkStart, forkEnd, seed, salt + 130 + b, 3, length * 0.08, 0.3);
      const forkLength = lengths(fork);
      const forkLast = forkLength[forkLength.length - 1] || 1;
      out.push({
        points: fork.map((p) => [p[0], p[1], Math.max(p[2], floor)]),
        along: forkLength.map((l) => out[out.length - 1].along[mid] + l / total),
        generation: 2,
        taper: forkLength.map((l) => 0.4 - 0.32 * (l / forkLast)),
      });
    }
  }
  return out;
}

/**
 * A bolt: its channel and its branches, as lines of points in metres east,
 * north and up of where it strikes.
 *
 * - "ground": from `top` metres up, down to the strike. The channel wanders
 *   sideways, is drawn in as it nears the ground and ends on the spot; the
 *   branches leave it part of the way down and stop short of the ground.
 * - "cloud": a flash inside the cloud, along at a height of `top` metres: a
 *   long level channel, a few kilometres across, with branches hanging from it.
 *   It never reaches the ground, and its middle is over the strike.
 * - "through": as "ground", but the channel comes down to `through.nose`
 *   and goes on from `through.exit` to the ground: the aircraft is in it.
 *
 * `along` of every point is its share of the way down the whole bolt, which
 * is how the leader reaches it step by step (`leaderReach`).
 */
export function boltPaths(seed: number, top: number, form: BoltForm = "ground", through?: Through): BoltPath[] {
  if (form === "cloud") {
    const heading = chance(seed, 4) * Math.PI;
    const half = 2600 + chance(seed, 5) * 1800;
    const [dx, dy] = [Math.cos(heading) * half, Math.sin(heading) * half];
    const points = fractal([-dx, -dy, top], [dx, dy, top], seed, 1, 6, half * 0.16, 0.5);
    const total = lengths(points);
    const channel: BoltPath = { points, along: total.map((l) => l / total[total.length - 1]), generation: 0, taper: points.map(() => 1) };
    const branches = branchesOf(seed, channel, total[total.length - 1], half * 0.5, 3 + Math.floor(chance(seed, 3) * 4), 200, 1, top - 2200);
    return [channel, ...branches];
  }
  const start: Vec3 = [(chance(seed, 1) - 0.5) * top * 0.5, (chance(seed, 2) - 0.5) * top * 0.5, top];
  const spread = top * 0.11;
  // How many more branches than two, from the seed: four to eight to the ground.
  const more = Math.floor(chance(seed, 3) * 5);
  if (form === "through" && through) {
    const upper = fractal(start, through.nose, seed, 1, 6, spread, 0);
    const lower = fractal(through.exit, [0, 0, 0], seed, 2, 5, spread * 0.5, 0);
    const [upperLength, lowerLength] = [lengths(upper), lengths(lower)];
    const gap = Math.hypot(through.exit[0] - through.nose[0], through.exit[1] - through.nose[1], through.exit[2] - through.nose[2]);
    const total = upperLength[upperLength.length - 1] + gap + lowerLength[lowerLength.length - 1];
    const upperPath: BoltPath = { points: upper, along: upperLength.map((l) => l / total), generation: 0, taper: upper.map(() => 1) };
    const lowerStart = (upperLength[upperLength.length - 1] + gap) / total;
    const lowerPath: BoltPath = { points: lower, along: lowerLength.map((l) => lowerStart + l / total), generation: 0, taper: lower.map(() => 1) };
    return [upperPath, lowerPath, ...branchesOf(seed, upperPath, total, top * 0.2, 3 + more, 200, 1, top * 0.08)];
  }
  const points = fractal(start, [0, 0, 0], seed, 1, 6, spread, 0);
  const total = lengths(points);
  const channel: BoltPath = { points, along: total.map((l) => l / total[total.length - 1]), generation: 0, taper: points.map(() => 1) };
  return [channel, ...branchesOf(seed, channel, total[total.length - 1], top * 0.2, 4 + more, 200, 1, top * 0.08)];
}

/** How long a stretch of a bolt may be against its distance from the eye before it is broken again: about a degree. */
export const EYE_ANGLE = 0.02;

/** How many more times a stretch is broken in half at most, near the eye: a 70 m one to some two metres. */
export const EYE_LEVELS = 5;

/** The metres from a point to the nearest point of a stretch. */
function awayFrom(eye: Vec3, a: Vec3, b: Vec3): number {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const length2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const s = length2 > 0 ? Math.min(Math.max(((eye[0] - a[0]) * ab[0] + (eye[1] - a[1]) * ab[1] + (eye[2] - a[2]) * ab[2]) / length2, 0), 1) : 0;
  return Math.hypot(a[0] + ab[0] * s - eye[0], a[1] + ab[1] * s - eye[1], a[2] + ab[2] * s - eye[2]);
}

/**
 * A bolt's line as seen from `eye` (metres east, north and up of the strike,
 * as its points are): each stretch that looks longer from there than
 * `EYE_ANGLE` is broken in half again, the middle pushed off the line by up
 * to a fifth of the stretch, up to `EYE_LEVELS` times. Seen from kilometres
 * off the fractal's own kinks are fine enough; one through the aircraft, seen
 * from the cockpit, was a straight stretch of 70 m beside the eye, a laser
 * and not lightning. Its ends stay where they were, `along` and `taper` go
 * between those of the ends, and it is the same every time for a seed.
 */
export function nearEye(path: BoltPath, eye: Vec3, seed: number): BoltPath {
  const points: Vec3[] = [path.points[0]];
  const along = [path.along[0]];
  const taper = [path.taper[0]];
  const split = (a: Vec3, b: Vec3, from: [number, number], to: [number, number], level: number, n: number): void => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (level < EYE_LEVELS && length > EYE_ANGLE * Math.max(awayFrom(eye, a, b), 1)) {
      const push = length * 0.2;
      const middle: Vec3 = [
        (a[0] + b[0]) / 2 + (chance(seed, n) - 0.5) * 2 * push,
        (a[1] + b[1]) / 2 + (chance(seed, n + 1) - 0.5) * 2 * push,
        (a[2] + b[2]) / 2 + (chance(seed, n + 2) - 0.5) * 2 * push,
      ];
      const half: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
      split(a, middle, from, half, level + 1, n * 2 + 7);
      split(middle, b, half, to, level + 1, n * 2 + 13);
      return;
    }
    points.push(b);
    along.push(to[0]);
    taper.push(to[1]);
  };
  for (let i = 1; i < path.points.length; i += 1) {
    split(path.points[i - 1], path.points[i], [path.along[i - 1], path.taper[i - 1]], [path.along[i], path.taper[i]], 0, 5000 + i * 61);
  }
  return { points, along, generation: path.generation, taper };
}

/**
 * How much of each point of a bolt is inside the cloud, 0 in clear air to 1
 * deep in it, from its height and the cloud's base, metres: none below the
 * base, all of it from 600 m over it. A flash that stays in the cloud is
 * mostly hidden wherever it is, so never less than `CLOUD_BURIED` for that.
 * What is buried is drawn as a glow in the cloud, not as a line.
 */
export function buriedOf(heights: readonly number[], baseM: number, form: BoltForm = "ground"): number[] {
  return heights.map((height) => {
    const inside = Math.min(Math.max((height - baseM) / 600, 0), 1);
    return form === "cloud" ? Math.max(inside, CLOUD_BURIED) : inside;
  });
}

/** How many places the ground is asked at between the eye and a strike. */
const SKYLINE_STEPS = 64;

/**
 * How high at a strike the ground between the eye and it hides, metres above
 * the sea: a ridge half way hides twice as much there as it stands over the
 * eye. `groundAt` is the ground's height so much of the way there, 0 to 1.
 */
export function hiddenBelow(eyeM: number, groundAt: (share: number) => number): number {
  let hidden = groundAt(1);
  for (let step = 1; step < SKYLINE_STEPS; step += 1) {
    const share = step / SKYLINE_STEPS;
    hidden = Math.max(hidden, eyeM + (groundAt(share) - eyeM) / share);
  }
  return hidden;
}

/** What of a path is above a height, from its start down to where it first goes under it; null where it starts under it. */
export function cutBelow(path: BoltPath, height: number): BoltPath | null {
  const under = path.points.findIndex((point) => point[2] < height);
  if (under < 0) return path;
  if (under === 0) return null;
  const [above, below] = [path.points[under - 1], path.points[under]];
  const share = (above[2] - height) / (above[2] - below[2]);
  const between = (from: number, to: number) => from + (to - from) * share;
  return {
    points: [...path.points.slice(0, under), [between(above[0], below[0]), between(above[1], below[1]), height]],
    along: [...path.along.slice(0, under), between(path.along[under - 1], path.along[under])],
    generation: path.generation,
    taper: [...path.taper.slice(0, under), between(path.taper[under - 1], path.taper[under])],
  };
}

/** How hidden a flash that stays in the cloud always is, 0 to 1. */
export const CLOUD_BURIED = 0.85;

/** How far over the cloud's base a bolt to the ground starts, metres: up where the charge is, a few kilometres in. */
export const CHARGE_ABOVE_BASE_M = 3200;

/**
 * How bright a bolt is drawn, 0 to 1, from how far off it is, metres: a
 * strike overhead is as bright as it gets, one at the edge of sight a third
 * of that, and a flash inside the cloud is dimmer than one that reaches the
 * ground, since the cloud takes most of its light.
 */
export function boltBrightness(distance: number, form: BoltForm = "ground"): number {
  const near = 1 - Math.min(1, Math.max(0, distance) / 25_000);
  return (0.35 + 0.65 * near) * (form === "cloud" ? 0.55 : 1);
}

/**
 * How thick a bolt is drawn against the middle, from how far off it is,
 * metres: nearly six times as thick overhead as at the edge of sight, and a
 * flash in the cloud, lit all through, broader than a channel to the ground.
 */
export function boltThickness(distance: number, form: BoltForm = "ground"): number {
  const near = 1 - Math.min(1, Math.max(0, distance) / 20_000);
  return (0.5 + 2.4 * near * near) * (form === "cloud" ? 1.4 : 1);
}

/**
 * How bright a flash is on the glass, 0 to 1, from how far off it is,
 * metres: one overhead lights the whole cockpit, one a dozen kilometres away
 * the sky only.
 */
export function glare(distance: number): number {
  return Math.max(0, 1 - distance / 12_000) ** 2;
}

/**
 * How much of that a flash inside the cloud puts on the glass: the cloud
 * round it scatters the rest, which is the glow the clouds draw, so it lights
 * its own cloud and does not wash the whole sky.
 */
export const CLOUD_FLASH_GLASS = 0.35;

/** How long thunder takes to arrive from so far, seconds. */
export const thunderDelay = (distance: number): number => distance / 343;

/** From how far a strike's thunder is heard, metres; from farther, none. */
export const THUNDER_M = 30_000;

/** How close a strike is to the aircraft for the aircraft to be in it, metres across. */
export const THROUGH_M = 400;
