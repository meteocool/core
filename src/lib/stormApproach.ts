/**
 * Whether a thunderstorm on the map is about to reach a point, and when.
 *
 * A storm is a patch of heavy echo with a track behind it, which the backend
 * serves for the last hour: where it was in each frame, and its outline. Its
 * motion is a straight line through the last of those positions, not its
 * listed speed, which is one frame's step and jumps about. The point is then
 * read against the strip of ground the outline sweeps along that line: how
 * long until its front edge is level with the point, and how far to the side
 * of the strip the point lies.
 *
 * Most storms do not live long enough to arrive. Replayed against what then
 * happened (rain and lightning at points ahead of past storms), what told the
 * ones that did from the ones that did not was, in this order: how soon, how
 * much lightning, and how squarely. So the line is kept for storms that are
 * near, flashing now, and heading at the point; the limits below were set
 * from that replay, and anything past one is silence.
 *
 * Pure, and without words: the component picks the sentence
 * (src/components/RainHeadline.svelte).
 */
import type { Storm, StormDetail } from "../api";
import { ACTIVE_MINUTES, KM_PER_DEGREE_LAT } from "./cellGeometry";
import { primaryTrackerTrack } from "./stormSelection";

type LonLat = readonly [number, number];

/** A storm as this reads it: its latest frames, and the lightning around it. */
export interface TrackedStorm {
  id: string;
  /** Where its centre was in each frame, oldest first, unix seconds. */
  steps: readonly { t: number; at: LonLat }[];
  /** Its outline in the newest of them, [lon, lat]; null for a storm without one. */
  outline: readonly LonLat[] | null;
  /** Strikes in and around it in the half hour before now, and in the last ten minutes of it. */
  strikes: { halfHour: number; tenMinutes: number };
}

/** A storm that will reach the point. */
export interface StormApproach {
  storm: string;
  /** From the point to the storm's near edge, where the map shows it: the newest frame. */
  distanceKm: number;
  /** Which way that edge is from the point, degrees clockwise from north. */
  bearingDeg: number;
  /**
   * When it gets to the point, unix seconds on the five minutes: the same
   * time twice when it is near enough to name one, else the first and last
   * it is likely to be.
   */
  from: number;
  to: number;
}

/** How the point lies in a storm's way: what the limits below are applied to. */
export interface Course {
  /** Minutes from `now` until its front edge is level with the point; negative once it has been. */
  leadMin: number;
  /** How far to the side of the ground it sweeps the point is, km; 0 inside. */
  missKm: number;
  speedKmh: number;
  /** How far its positions stray from the straight line through them, km. */
  strayKm: number;
  /** How long it has been followed, minutes. */
  trackedMin: number;
  /** How old its newest frame is, minutes. */
  ageMin: number;
  distanceKm: number;
  bearingDeg: number;
}

/** How far back a storm's motion is read from: older positions are another motion's. */
const MOTION_SPAN_S = 40 * 60;

/** A storm without an outline is taken to be this wide around its centre, km. */
const PLAIN_RADIUS_KM = 2.5;

/** Corners this much further to the side than the nearest are still of the same side of a storm, km. */
const FLANK_KM = 0.5;

const DEG = Math.PI / 180;

/** The straight line through `values` over `times`: its value at 0, its slope. */
function lineThrough(times: readonly number[], values: readonly number[]): [number, number] {
  const n = times.length;
  const meanT = times.reduce((sum, t) => sum + t, 0) / n;
  const meanV = values.reduce((sum, v) => sum + v, 0) / n;
  let over = 0;
  let under = 0;
  times.forEach((t, i) => {
    over += (t - meanT) * (values[i] - meanV);
    under += (t - meanT) ** 2;
  });
  const slope = under > 0 ? over / under : 0;
  return [meanV - slope * meanT, slope];
}

/** Where the segment between two points is nearest the origin. */
function nearestOn([ax, ay]: LonLat, [bx, by]: LonLat): LonLat {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const along = length > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length)) : 0;
  return [ax + along * dx, ay + along * dy];
}

/** Whether the origin is inside a ring. */
function insideRing(ring: readonly LonLat[]): boolean {
  let inside = false;
  ring.forEach(([x1, y1], i) => {
    const [x2, y2] = ring[(i + 1) % ring.length];
    if ((y1 > 0) !== (y2 > 0) && 0 < x1 - (y1 * (x2 - x1)) / (y2 - y1)) inside = !inside;
  });
  return inside;
}

/** A storm's outline on a plane in km, east and north, with a point at its origin; a small circle for one without. */
function ringRound({ outline, steps }: TrackedStorm, flat: (at: LonLat) => LonLat): readonly LonLat[] {
  if (outline && outline.length > 2) return outline.map(flat);
  const centre = flat(steps[steps.length - 1].at);
  return Array.from({ length: 16 }, (_, i): LonLat => [
    centre[0] + PLAIN_RADIUS_KM * Math.cos((i * Math.PI) / 8),
    centre[1] + PLAIN_RADIUS_KM * Math.sin((i * Math.PI) / 8),
  ]);
}

/** That plane for a point. */
const planeAt = ([lon, lat]: LonLat) => ([x, y]: LonLat): LonLat => [
  (x - lon) * KM_PER_DEGREE_LAT * Math.cos(lat * DEG), (y - lat) * KM_PER_DEGREE_LAT,
];

/** Where a ring is nearest the origin. */
const edgeOf = (ring: readonly LonLat[]): LonLat => ring.map((corner, i) => nearestOn(corner, ring[(i + 1) % ring.length]))
  .reduce((best, place) => (Math.hypot(...place) < Math.hypot(...best) ? place : best));

/** How far a point is from a storm's edge in its newest frame, km; 0 inside it. */
export function kmFromStorm(storm: TrackedStorm, point: LonLat): number {
  if (!storm.steps.length) return Infinity;
  const ring = ringRound(storm, planeAt(point));
  return insideRing(ring) ? 0 : Math.hypot(...edgeOf(ring));
}

/** The storm's way past a point; null for one with too little track to have a direction. */
export function courseOf(storm: TrackedStorm, point: LonLat, now: number): Course | null {
  const newest = storm.steps[storm.steps.length - 1];
  if (!newest) return null;
  const recent = storm.steps.filter((step) => step.t >= newest.t - MOTION_SPAN_S);
  if (recent.length < 3) return null;

  const flat = planeAt(point);
  const hours = recent.map((step) => (step.t - newest.t) / 3600);
  const places = recent.map((step) => flat(step.at));
  const [x0, vx] = lineThrough(hours, places.map((p) => p[0]));
  const [y0, vy] = lineThrough(hours, places.map((p) => p[1]));
  const speedKmh = Math.hypot(vx, vy);
  if (speedKmh === 0) return null;
  const strayKm = Math.sqrt(places.reduce((sum, [x, y], i) => (
    sum + (x - x0 - vx * hours[i]) ** 2 + (y - y0 - vy * hours[i]) ** 2
  ), 0) / (recent.length - 2));

  // Its outline seen along its motion: how far each corner still has to go
  // to be level with the point, and how far to the side it passes.
  const ring = ringRound(storm, flat);
  const seen = ring.map(([x, y]) => ({ ahead: -(x * vx + y * vy) / speedKmh, aside: (x * vy - y * vx) / speedKmh }));
  const left = Math.min(...seen.map((corner) => corner.aside));
  const right = Math.max(...seen.map((corner) => corner.aside));
  const missKm = Math.max(0, left, -right);
  // Its leading edge where it crosses the point's own line; beside it, the foremost
  // of the corners on the side that passes the point.
  const crossings = seen.flatMap((a, i) => {
    const b = seen[(i + 1) % seen.length];
    if ((a.aside > 0) === (b.aside > 0)) return [];
    return [a.ahead + ((b.ahead - a.ahead) * a.aside) / (a.aside - b.aside)];
  });
  const flank = seen.filter((corner) => Math.abs(corner.aside) <= missKm + FLANK_KM);
  const toGo = Math.min(...(crossings.length ? crossings : flank.map((corner) => corner.ahead)));
  const edge = edgeOf(ring);

  return {
    leadMin: (toGo / speedKmh) * 60 - (now - newest.t) / 60,
    missKm,
    speedKmh,
    strayKm,
    trackedMin: (newest.t - storm.steps[0].t) / 60,
    ageMin: (now - newest.t) / 60,
    distanceKm: insideRing(ring) ? 0 : Math.hypot(...edge),
    bearingDeg: (Math.atan2(edge[0], edge[1]) / DEG + 360) % 360,
  };
}

/**
 * What it takes to say a storm is coming, and the little less it takes to go
 * on saying so: a line that came and went with every scan would be read as
 * the storm changing its mind.
 */
interface Limits {
  /** The furthest off, in minutes. */
  leadMin: number;
  missKm: number;
  halfHour: number;
  tenMinutes: number;
}
const TO_SAY: Limits = { leadMin: 30, missKm: 2, halfHour: 15, tenMinutes: 5 };
const TO_KEEP: Limits = { leadMin: 35, missKm: 4, halfHour: 10, tenMinutes: 3 };

/** Nearer than this it is not on its way any more: it is here, and the rain line has it. */
const MIN_LEAD_MIN = 3;
/** Followed for less than this, a storm has no motion to speak of: four frames. */
export const MIN_TRACKED_MIN = 15;
/** Positions straying further from their line than this are not on one. */
export const MAX_STRAY_KM = 4;
/** A storm slower than this grows and dies where it is, more than it arrives. */
const MIN_SPEED_KMH = 25;
const MAX_DISTANCE_KM = 40;
/** A storm not seen for this long may be gone. */
export const MAX_AGE_MIN = 15;

/**
 * Up to here one time says it: four in five storms brought their heavy rain
 * within eleven minutes of it. Further off it was sixteen, and sooner more
 * often than later: that is a span of time, and is said as one.
 */
const ONE_TIME_MIN = 20;
const SOONER_S = 15 * 60;
const LATER_S = 10 * 60;
const STEP_S = 5 * 60;

/** Whether a storm on this course gets to the point, by `limits`. */
function arrives(course: Course, storm: TrackedStorm, limits: Limits): boolean {
  return course.leadMin >= MIN_LEAD_MIN && course.leadMin <= limits.leadMin
    && course.missKm <= limits.missKm
    && course.distanceKm > 0 && course.distanceKm <= MAX_DISTANCE_KM
    && course.speedKmh >= MIN_SPEED_KMH && course.strayKm <= MAX_STRAY_KM
    && course.trackedMin >= MIN_TRACKED_MIN && course.ageMin <= MAX_AGE_MIN
    && storm.strikes.halfHour >= limits.halfHour && storm.strikes.tenMinutes >= limits.tenMinutes;
}

/**
 * The thunderstorm that reaches `point` ([lon, lat]) first, or null with none
 * that can be said to. `said` is the storm the line named until now, which
 * keeps it for as long as it nearly qualifies.
 */
export function stormApproach(
  storms: readonly TrackedStorm[], point: LonLat, now: number, said: string | null = null,
): StormApproach | null {
  const coming = storms.flatMap((storm) => {
    const course = courseOf(storm, point, now);
    return course && arrives(course, storm, storm.id === said ? TO_KEEP : TO_SAY) ? [{ storm, course }] : [];
  });
  if (!coming.length) return null;
  const { storm, course } = coming.find((one) => one.storm.id === said)
    ?? coming.reduce((first, one) => (one.course.leadMin < first.course.leadMin ? one : first));
  return {
    storm: storm.id, distanceKm: course.distanceKm, bearingDeg: course.bearingDeg, ...arrivalOf(course.leadMin, now),
  };
}

/**
 * How far from a storm's centre its lightning is counted, km: strikes reach
 * well outside the heavy echo.
 */
export const STRIKES_WITHIN_KM = 15;

/**
 * A storm as `/storms/{id}` answers it, for `stormApproach`: its newest
 * track, and the ones it carried on from while they were the same storm.
 * Null for one meteocool does not track itself: the limits were not set on
 * those.
 */
export function trackedStorm(detail: StormDetail, strikes: TrackedStorm["strikes"]): TrackedStorm | null {
  const tracks = new Map((detail.tracks ?? []).map((track) => [track.id, track]));
  const newest = primaryTrackerTrack(detail);
  if (!newest) return null;
  const steps: TrackedStorm["steps"][number][] = [];
  let outline: LonLat[] | null = null;
  const walked = new Set<string>();
  for (let track: typeof newest | undefined = newest; track && !walked.has(track.id);) {
    walked.add(track.id);
    const features = [...(track.features ?? [])].sort((a, b) => b.valid_at.localeCompare(a.valid_at));
    outline ??= features[0]?.outline.coordinates[0]?.map(([lon, lat]): LonLat => [lon, lat]) ?? null;
    for (const feature of features) {
      const t = Date.parse(feature.valid_at) / 1000;
      const [lon, lat] = feature.centroid.coordinates;
      if (!steps.length || t < steps[0].t) steps.unshift({ t, at: [lon, lat] });
    }
    // Of the tracks it merged from, the one followed longest.
    track = (track.parent_tracks ?? []).flatMap((id) => tracks.get(id) ?? [])
      .reduce<typeof newest | undefined>((best, one) => (best && best.n_features >= one.n_features ? best : one), undefined);
  }
  return steps.length ? { id: detail.storm.properties.id, steps, outline, strikes } : null;
}

/**
 * What a listed storm may look like and still be worth a closer look. The
 * list has its centre only, and the largest storms reach 30 km from theirs;
 * its path has no times either, may lack a frame, and leaps where the storm
 * merged with another.
 */
const LOOK = { missKm: 30, beyondKm: 30, minSpeedKmh: 20, strayKm: 12, leadMin: [-30, 60] } as const;

/**
 * How near to `point` a storm of the list, which has a path but neither times
 * nor an outline, seems to pass, km, and in how many minutes: what the storms
 * whose details are worth asking for are picked by. Null for one that cannot
 * be on its way. Wider than the limits, which decide.
 */
export function mayReach(storm: Storm, point: LonLat, now: number): { missKm: number; leadMin: number } | null {
  const { status, last_seen, path } = storm.properties;
  const seen = Date.parse(last_seen) / 1000;
  if (status !== "active" || now - seen > ACTIVE_MINUTES * 60 || path.type !== "LineString") return null;
  const steps = path.coordinates.map(([lon, lat], i, all) => ({
    t: seen - (all.length - 1 - i) * STEP_S, at: [lon, lat] as const,
  }));
  const course = courseOf({ id: storm.id, steps, outline: null, strikes: { halfHour: 0, tenMinutes: 0 } }, point, now);
  if (!course) return null;
  const { missKm, leadMin, distanceKm, speedKmh, strayKm } = course;
  return missKm <= LOOK.missKm && distanceKm <= MAX_DISTANCE_KM + LOOK.beyondKm
    && speedKmh >= LOOK.minSpeedKmh && strayKm <= LOOK.strayKm
    && leadMin >= LOOK.leadMin[0] && leadMin <= LOOK.leadMin[1] ? { missKm, leadMin } : null;
}

/**
 * The time to give for an arrival `leadMin` from `now`: never one already
 * gone. `spread` widens the span where it is further off than the replay went.
 */
export function arrivalOf(leadMin: number, now: number, spread = 1): { from: number; to: number } {
  const arrival = now + leadMin * 60;
  if (leadMin > ONE_TIME_MIN) {
    return {
      from: Math.floor((arrival - SOONER_S * spread) / STEP_S) * STEP_S,
      to: Math.ceil((arrival + LATER_S * spread) / STEP_S) * STEP_S,
    };
  }
  const at = Math.max(Math.round(arrival / STEP_S), Math.ceil(now / STEP_S)) * STEP_S;
  return { from: at, to: at };
}
