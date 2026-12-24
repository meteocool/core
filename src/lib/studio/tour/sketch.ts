/**
 * What the storm tour draws over a storm, as lines in the storm's own space:
 * the updraft's ribbons, the downburst's arrows, the gust front's line. The
 * tour's component (components/studio/tour/StormTour.svelte) puts them on
 * the screen each frame.
 *
 * Two manners, kept apart on purpose. `estimated` lines are the outflow
 * model's: an arrow stands on a column the model brings air down in, and the
 * front where its outflow ends. `illustrated` lines are a diagram and say
 * nothing was measured: the updraft's ribbons are the textbook's, rising in
 * a gentle turn from the side the inflow is taken to come from, and
 * spreading out under the storm's top. Only where they stand is the
 * storm's (anatomy.ts).
 *
 * Pure.
 */
import { bearingDeg, destination, distanceM } from "../flight/geo";
import type { Downburst, GustFront, Place, Updraft } from "./anatomy";

export interface Sketch {
  manner: "estimated" | "illustrated";
  /** The line, point by point. */
  points: Place[];
  /** Whether it ends in an arrowhead, and whether it joins back to its start. */
  arrow: boolean;
  closed?: boolean;
}

const smooth = (low: number, high: number, value: number) => {
  const t = Math.min(Math.max((value - low) / (high - low), 0), 1);
  return t * t * (3 - 2 * t);
};

/** How many ribbons the updraft is drawn as, and the points along each. */
const RIBBONS = 5;
const RIBBON_POINTS = 28;

/** The updraft: ribbons gathered in from the inflow's side, risen in a column, and spread out under the top. */
export function updraftSketch(updraft: Updraft): Sketch[] {
  const tall = updraft.topM - updraft.baseM;
  return Array.from({ length: RIBBONS }, (_, ribbon) => {
    const fan = (ribbon - (RIBBONS - 1) / 2) * 34;
    const points: Place[] = [];
    for (let i = 0; i < RIBBON_POINTS; i++) {
      const s = i / (RIBBON_POINTS - 1);
      // Far out along the ground, close in up the column, out again under the top.
      const out = 5200 * (1 - smooth(0, 0.3, s)) + 1000 + 0.32 * tall * smooth(0.78, 1, s);
      const rise = updraft.baseM + tall * (0.04 + 0.9 * smooth(0.08, 0.92, s) ** 0.85);
      const [lon, lat] = destination(updraft.lon, updraft.lat, updraft.inflowDeg + fan * (0.45 + 0.55 * smooth(0.6, 1, s)) + 70 * s, out);
      points.push({ lon, lat, altitude: rise });
    }
    return { manner: "illustrated" as const, points, arrow: true };
  });
}

/** How many of the downburst's columns get an arrow, and how far apart at least, metres. */
const SHAFTS = 6;
const SHAFT_APART_M = 1400;

/** The downburst: an arrow down each of the fastest columns, turning out along the ground. */
export function downburstSketch(downburst: Downburst): Sketch[] {
  const taken: Downburst["columns"] = [];
  for (const column of downburst.columns) {
    if (taken.length >= SHAFTS) break;
    if (taken.some((other) => distanceM(other.lon, other.lat, column.lon, column.lat) < SHAFT_APART_M)) continue;
    taken.push(column);
  }
  return taken.map((column, index) => {
    const off = distanceM(downburst.centre.lon, downburst.centre.lat, column.lon, column.lat);
    const outward = off > 200 ? bearingDeg(downburst.centre.lon, downburst.centre.lat, column.lon, column.lat) : index * 60;
    const points: Place[] = [];
    for (let i = 0; i <= 14; i++) {
      const s = i / 14;
      // Straight down, then round the corner near the ground and out along it.
      const [lon, lat] = destination(column.lon, column.lat, outward, 2400 * smooth(0.55, 1, s));
      points.push({ lon, lat, altitude: column.ground + 150 + 3000 * (1 - smooth(0, 0.7, s)) });
    }
    return { manner: "estimated" as const, points, arrow: true };
  });
}

/** The gust front: its line on the ground, and the outflow running out to it. */
export function frontSketch(front: GustFront, downburst: Downburst): Sketch[] {
  const ring: Sketch = {
    manner: "estimated", arrow: false, closed: true,
    points: front.ring.map((point) => ({ lon: point.lon, lat: point.lat, altitude: point.ground + 60 })),
  };
  const spokes = front.ring.filter((_, index) => index % 4 === 0).map((point): Sketch => {
    const bearing = bearingDeg(downburst.centre.lon, downburst.centre.lat, point.lon, point.lat);
    const far = distanceM(downburst.centre.lon, downburst.centre.lat, point.lon, point.lat);
    return {
      manner: "estimated", arrow: true,
      points: [0.45, 0.6, 0.75, 0.9].map((share) => {
        const [lon, lat] = destination(downburst.centre.lon, downburst.centre.lat, bearing, far * share);
        return { lon, lat, altitude: point.ground + 120 };
      }),
    };
  });
  return [ring, ...spokes];
}
