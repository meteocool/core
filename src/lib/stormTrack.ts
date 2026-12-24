/**
 * Where a storm is headed, as a line with a mark every quarter of an hour:
 * the storm's newest position carried along its own heading at its own speed.
 *
 * It is a straight line from one motion, not a forecast: a storm turns, slows
 * and dies, and the line knows none of that. So it stops at an hour, is drawn
 * only for a storm still being seen that moves at all, and never where a
 * forecast is already drawn for the storm (`forecastCell`), which knows more.
 *
 * Pure: the chase layer (layers/chase.ts) draws what this returns.
 */
import type { Storm } from "../api";
import type { StormMarkToggle } from "../stores";
import { ageMinutes } from "./cellGeometry";
import { isLive } from "./cellPulse";
import { destination } from "./greatCircle";
import type { LonLat } from "./greatCircle";
import { forecastCell, isDrawn, isHidden, stormLook } from "./stormMarks";
import type { StormSelection } from "./stormSelection";

/** The moments marked along a track, minutes ahead. */
export const TRACK_LEADS_MIN: readonly number[] = [15, 30, 45, 60];

/** Slower than this a storm has no track: its heading is as much noise as motion. */
export const TRACK_MIN_KMH = 5;

/** A position older than this is not carried forward at all. */
export const TRACK_MAX_AGE_MIN = 20;

export interface TrackTick {
  /** Minutes ahead of the moment the track was drawn from. */
  leadMinutes: number;
  /** The moment the mark is for, ms. */
  at: number;
  coordinates: LonLat;
}

export interface TrackProjection {
  /** From the storm's position through every mark. */
  line: LonLat[];
  ticks: TrackTick[];
  headingDeg: number;
  speedKmh: number;
}

export interface TrackInput {
  position: LonLat;
  headingDeg: number | null | undefined;
  speedKmh: number | null | undefined;
  /** When the storm was at `position`, ms. */
  seenAt: number;
  /** The moment the leads count from, ms: the newest scan, or now. */
  from: number;
}

/**
 * The track of one motion, or null for a storm that has none worth drawing:
 * no heading or speed, hardly moving, or last seen too long ago.
 *
 * Each mark is where the storm would be at its moment, counted from when it
 * was last seen, so a position a few minutes old is carried those minutes too.
 */
export function projectTrack({ position, headingDeg, speedKmh, seenAt, from }: TrackInput,
  leads: readonly number[] = TRACK_LEADS_MIN): TrackProjection | null {
  if (headingDeg == null || speedKmh == null || !Number.isFinite(headingDeg) || !Number.isFinite(speedKmh)) return null;
  if (speedKmh < TRACK_MIN_KMH) return null;
  if (!Number.isFinite(seenAt) || !Number.isFinite(from) || from - seenAt > TRACK_MAX_AGE_MIN * 60_000) return null;
  const ticks: TrackTick[] = [];
  for (const leadMinutes of leads) {
    const at = from + leadMinutes * 60_000;
    const hours = (at - seenAt) / 3_600_000;
    if (hours <= 0) continue;
    ticks.push({ leadMinutes, at, coordinates: destination(position[0], position[1], headingDeg, speedKmh * hours * 1000) });
  }
  if (!ticks.length) return null;
  return { line: [position, ...ticks.map((tick) => tick.coordinates)], ticks, headingDeg, speedKmh };
}

export interface StormTrack extends TrackProjection {
  storm: string;
  severity: number;
}

export interface TrackOptions {
  /** The newest scan, ms: what "still being seen" is asked of, and what the leads count from. */
  reference: number;
  selection: StormSelection | null;
  /** What the reader turned off in the map key. */
  hidden?: ReadonlySet<StormMarkToggle>;
}

/**
 * The tracks to draw for these storms: one for each that the map marks in
 * full, is still being seen and moves. A quiet dot has none, as it has no
 * path; nor has the selected storm while its forecast is drawn.
 */
export function stormTracks(storms: readonly Storm[], { reference, selection, hidden = new Set() }: TrackOptions): StormTrack[] {
  const selected = selection?.id ?? null;
  const forecast = !hidden.has("forecast") && forecastCell(selection) !== null;
  const tracks: StormTrack[] = [];
  for (const storm of storms) {
    const p = storm.properties;
    if (p.status !== "active" || !isLive(ageMinutes(p.last_seen, reference))) continue;
    if (!isDrawn(storm, reference, selected) || isHidden(storm, hidden, selected)) continue;
    if (stormLook(storm, selected) !== "full") continue;
    if (forecast && p.id === selected) continue;
    const [lon, lat] = storm.geometry.coordinates;
    const track = projectTrack({
      position: [lon, lat],
      headingDeg: p.heading_deg,
      speedKmh: p.speed_kmh,
      seenAt: new Date(p.last_seen).getTime(),
      from: reference,
    });
    if (track) tracks.push({ ...track, storm: p.id, severity: Math.min(Math.max(p.severity ?? 0, 0), 3) });
  }
  return tracks;
}

/** How much of a track fits the scale: which marks are drawn, and which of them say their time. */
export interface TrackDetail {
  /** Whether the quarter-hour marks are drawn at all. */
  ticks: boolean;
  /** The leads that are labelled, minutes. */
  labelled: number[];
}

/** A label needs this much track to itself, px. */
const LABEL_ROOM_PX = 44;
/** Marks closer than this are one smear. */
const TICK_ROOM_PX = 7;

/**
 * What to draw of a track whose marks are `pxPerTick` apart on screen.
 * Thinned by a fixed step, so the labels stay a sequence (every mark, every
 * half hour, the hour alone) instead of whichever survived a collision.
 */
export function trackDetail(pxPerTick: number, leads: readonly number[] = TRACK_LEADS_MIN): TrackDetail {
  if (!(pxPerTick >= TICK_ROOM_PX)) return { ticks: false, labelled: [] };
  const every = pxPerTick >= LABEL_ROOM_PX ? 1 : pxPerTick * 2 >= LABEL_ROOM_PX ? 2 : pxPerTick * 4 >= LABEL_ROOM_PX ? 4 : 0;
  // Counted from the far end, so the last mark is the one always labelled.
  const labelled = every ? leads.filter((_, index) => (leads.length - 1 - index) % every === 0) : [];
  return { ticks: true, labelled };
}

/** How far apart a track's marks are on a map of `groundResolutionM` metres a pixel, px. */
export function tickSpacingPx(speedKmh: number, groundResolutionM: number, stepMinutes = 15): number {
  return groundResolutionM > 0 ? (speedKmh * 1000 * (stepMinutes / 60)) / groundResolutionM : 0;
}

/** A mark's time as a clock reads it, in the reader's language and zone (`timeZone` for a test). */
export function tickLabel(at: number, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(at));
}
