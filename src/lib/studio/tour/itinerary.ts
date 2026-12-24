/**
 * The storm tour: a storm taken apart (anatomy.ts) made into stops, each
 * with where the camera stands, where the storm is cut open, what is
 * labelled and what is drawn over it.
 *
 * First the storm whole; then its hail core, its updraft, its downburst and
 * its gust front, each only where the storm has one to show; then back out
 * with all of them named at once. Every label and every stop carries its
 * manner: measured by the radar, estimated from what it measured, or an
 * illustration (the updraft, always).
 *
 * The cuts of the stops inside the storm are one plane moved, not three: it
 * runs along the line from the updraft to the core or the rain, where the
 * storm has both, so one face shows air going up beside what comes down.
 * The camera stands square to it, on the side nearer where the reader was
 * looking from.
 *
 * Pure: the words are the component's, by the names given here.
 */
import { VERTICAL_SCALE } from "../../../layers/terrain";
import { bearingDeg, distanceM, wrap180 } from "../flight/geo";
import type { Anatomy, Place } from "./anatomy";
import { downburstSketch, frontSketch, updraftSketch } from "./sketch";
import type { Sketch } from "./sketch";
import { distanceFor } from "./view";
import type { TourView, Viewport } from "./view";

export type StopId = "storm" | "hail" | "updraft" | "downburst" | "front" | "whole";
/** How a part of the storm is known: the radar's own echo, a model of it, or a drawing. */
export type Manner = "measured" | "estimated" | "illustrated";

/** A name standing at its place in the storm. */
export interface TourLabel {
  id: "hail" | "updraft" | "downburst" | "front";
  at: Place;
  manner: Manner;
}

/**
 * Where a stop cuts the storm open: an upright plane through a point, the
 * side `facingDeg` points to taken away. With `levelM`, a level one at that
 * height above the sea instead, everything over it taken away: the storm's
 * foot, for what is drawn on the ground under it.
 */
export interface TourCut {
  lon: number;
  lat: number;
  facingDeg: number;
  levelM?: number;
}

export interface TourStop {
  id: StopId;
  /** How what it shows is known; null for the stops that show the storm whole. */
  manner: Manner | null;
  view: TourView;
  cut: TourCut | null;
  /** How far the storm is peeled towards its core, 0 to 1 (the map's own peel). */
  peel: number;
  labels: TourLabel[];
  sketches: Sketch[];
}

export interface TourRoom {
  viewport: Viewport;
  /** The lens, degrees. */
  fov: number;
  /** How far above the middle of the screen a stop's subject is shown; see `TourView.raise`. */
  raise: number;
  /** The way the reader was looking, degrees: the tour turns no further from it than it must. */
  bearing: number;
}

/** A features' pair nearer than this says nothing of which way the storm lies, metres. */
const AXIS_LEAST_M = 1500;
/** As near as the camera comes to anything, metres. */
const NEAREST_M = 9000;
/** A storm's parts are taken to reach at least this far from their middle, metres. */
const SPAN_LEAST_M = 6000;

/**
 * How far the storm is peeled towards its core at a stop (lib/peel.ts): its
 * moderate rain and up where it is shown whole or cut, so the rain round it
 * does not stand between it and the camera.
 */
const PEEL = { whole: 0.55, cut: 0.5 } as const;
/** How much of the storm's foot is left standing over the gust front, metres above the ground. */
const FOOT_M = 1200;

const fold = (degrees: number) => ((degrees % 360) + 360) % 360;

/** The direction the storm's cut runs along; see the note at the top. */
export function axisOf(anatomy: Anatomy): number {
  const from = anatomy.updraft;
  const to = anatomy.hail?.at ?? anatomy.downburst?.centre ?? null;
  if (from && to && distanceM(from.lon, from.lat, to.lon, to.lat) >= AXIS_LEAST_M) return bearingDeg(from.lon, from.lat, to.lon, to.lat);
  // Along its motion where that is known, so the cut looks down the storm's length; east to west where nothing says.
  return anatomy.heading ?? 90;
}

/** The stops of a storm's tour, in order. */
export function itineraryOf(anatomy: Anatomy, room: TourRoom): TourStop[] {
  const { viewport, fov, raise } = room;
  const axis = axisOf(anatomy);
  // Square to the cut, from whichever side is the smaller turn.
  const square = Math.abs(wrap180(axis + 90 - room.bearing)) <= Math.abs(wrap180(axis - 90 - room.bearing)) ? axis + 90 : axis - 90;
  const tall = (anatomy.top.altitude - anatomy.ground) * VERTICAL_SCALE;
  const far = (tallM: number, wideM: number) => Math.max(distanceFor(tallM, wideM, viewport, fov, raise), NEAREST_M);
  const cutAt = (at: { lon: number; lat: number }): TourCut => ({ lon: at.lon, lat: at.lat, facingDeg: fold(square + 180) });
  const { hail, updraft, downburst, front } = anatomy;
  // What the storm is looked at round: the middle of its parts, which is its tower, not the middle of all its rain,
  // which in a line of storms is somewhere along the line. And how far its parts reach from there.
  const parts = [hail?.at, updraft, downburst?.centre].filter((part): part is NonNullable<typeof part> => Boolean(part));
  const focus = parts.length
    ? { lon: parts.reduce((sum, part) => sum + part.lon, 0) / parts.length, lat: parts.reduce((sum, part) => sum + part.lat, 0) / parts.length }
    : anatomy.centre;
  const span = Math.max(SPAN_LEAST_M, ...[...parts, ...(front?.ring ?? [])].map((part) => distanceM(focus.lon, focus.lat, part.lon, part.lat)));
  const whole = far(tall * 1.15, Math.min(anatomy.radiusM, span * 1.5) * 2.4);
  const middle = { ...focus, altitude: anatomy.ground + (anatomy.top.altitude - anatomy.ground) * 0.45 };

  const stops: TourStop[] = [{
    id: "storm", manner: null, cut: null, peel: PEEL.whole, labels: [], sketches: [],
    // From the side and well back: a storm is a tower, and reads as one against the sky.
    view: { ...middle, bearing: fold(square - 32), pitch: 74, distanceM: whole * 1.2, raise },
  }];
  // Its top has no label: the faint echo it is the top of is peeled away at every stop, and a label
  // up in clear air over the storm reads as a mistake. The caption of the first stop says how high it is.
  const named: TourLabel[] = [];
  const drawn: Sketch[] = [];

  if (hail) {
    const label: TourLabel = { id: "hail", at: hail.at, manner: "measured" };
    named.push(label);
    stops.push({
      id: "hail", manner: "measured", cut: cutAt(hail.at), peel: PEEL.cut, labels: [label], sketches: [],
      view: {
        ...hail.at, bearing: fold(square), pitch: 77, raise,
        distanceM: far(Math.max(hail.topM - hail.baseM, 4000) * VERTICAL_SCALE * 2.4, 14_000),
      },
    });
  }
  if (updraft) {
    const label: TourLabel = { id: "updraft", manner: "illustrated", at: { lon: updraft.lon, lat: updraft.lat, altitude: updraft.baseM + (updraft.topM - updraft.baseM) * 0.55 } };
    const sketches = updraftSketch(updraft);
    named.push(label);
    drawn.push(...sketches);
    stops.push({
      id: "updraft", manner: "illustrated", cut: cutAt(updraft), peel: PEEL.cut, labels: [label], sketches,
      view: {
        lon: updraft.lon, lat: updraft.lat, altitude: (updraft.baseM + updraft.topM) / 2, bearing: fold(square + 8), pitch: 80, raise,
        distanceM: far((updraft.topM - updraft.baseM) * VERTICAL_SCALE * 1.3, 16_000),
      },
    });
  }
  if (downburst) {
    const label: TourLabel = { id: "downburst", at: downburst.at, manner: "estimated" };
    const sketches = downburstSketch(downburst);
    named.push(label);
    drawn.push(...sketches);
    stops.push({
      id: "downburst", manner: "estimated", cut: cutAt(downburst.at), peel: PEEL.cut, labels: [label], sketches,
      view: {
        lon: downburst.at.lon, lat: downburst.at.lat, altitude: downburst.ground + 1500, bearing: fold(square - 8), pitch: 81, raise,
        distanceM: far(5000 * VERTICAL_SCALE, 13_000),
      },
    });
  }
  if (front && downburst) {
    const label: TourLabel = { id: "front", manner: "estimated", at: { lon: front.lead.lon, lat: front.lead.lat, altitude: front.lead.ground + 150 } };
    const sketches = frontSketch(front, downburst);
    const reach = Math.max(...front.ring.map((point) => distanceM(downburst.centre.lon, downburst.centre.lat, point.lon, point.lat)));
    named.push(label);
    drawn.push(...sketches);
    stops.push({
      // The storm's foot alone: whole, it would stand between the camera and the ground the front is drawn on.
      id: "front", manner: "estimated", peel: PEEL.cut, labels: [label], sketches,
      cut: { lon: downburst.centre.lon, lat: downburst.centre.lat, facingDeg: 0, levelM: downburst.ground + FOOT_M },
      view: {
        lon: downburst.centre.lon, lat: downburst.centre.lat, altitude: downburst.ground, bearing: fold(square + 38), pitch: 50,
        // Flat on the ground, it has no height to stand clear of the caption by: a little further up the screen.
        raise: Math.max(raise, 0.35),
        distanceM: far(0, reach * 2.8),
      },
    });
  }
  stops.push({
    id: "whole", manner: null, cut: null, peel: PEEL.whole, labels: named, sketches: drawn,
    view: { ...middle, bearing: fold(square + 30), pitch: 72, distanceM: far(tall * 1.15, span * 2.4) * 1.15, raise },
  });
  return stops;
}
