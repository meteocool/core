/**
 * Airports on the deck's two charts, the map from outside (minimap.ts) and
 * the captain's tablet (efbChart.ts): a ring at each with its code, or its
 * runways as they lie, where the chart is near enough to show them.
 *
 * Arithmetic and drawing for both; each says where a place is on it, what
 * its map covers, and how large to write.
 */
import type { ChartAirport } from "../../../lib/studio/flight/airports";

/** As a navigation display draws airports: apart from the traffic's cyan and the storm's magenta. */
export const AIRPORT = "#c4b5fd";
/** The airport the deck has the aircraft land at. */
export const AIRPORT_NEAREST = "#3ddc84";
const HALO = "rgba(5, 7, 10, 0.85)";
const FONT = "system-ui, -apple-system, sans-serif";
/** Its runways are drawn once the longest is this long on the chart, px; until then a ring stands for it. */
const RUNWAY_PX = 9;

export interface AirportsOnChart {
  airports: readonly ChartAirport[];
  /** Where a place is on the chart, px. */
  place: (lon: number, lat: number) => readonly [number, number];
  /** Whether a point this near the chart's edge is on it. */
  within: (x: number, y: number, margin: number) => boolean;
  /** Where the nearest airport's to land at middle is; null with none. */
  nearest: { lon: number; lat: number } | null;
  /** The ring's radius and the code's size, px, and how many codes are written at most. */
  ring: number;
  size: number;
  named: number;
}

/** An airport on the chart: where, how it is drawn, and whether its code is written. */
export interface AirportMark {
  x: number;
  y: number;
  code: string | null;
  nearest: boolean;
  runways: Array<[x0: number, y0: number, x1: number, y1: number]>;
}

/**
 * The airports on the chart, the one to land at first and then the nearest
 * to the chart's `middle`; the codes written for as many as have room, none
 * over another's.
 */
export function airportMarks({ airports, place, within, nearest, ring, size, named }: AirportsOnChart, middle: readonly [number, number]): AirportMark[] {
  const marks: AirportMark[] = [];
  for (const airport of airports) {
    const [x, y] = place(airport.lon, airport.lat);
    if (!within(x, y, ring)) continue;
    const runways = airport.runways.map(({ from, to }): AirportMark["runways"][number] => [...place(from[0], from[1]), ...place(to[0], to[1])] as never);
    const longest = Math.max(0, ...runways.map(([x0, y0, x1, y1]) => Math.hypot(x1 - x0, y1 - y0)));
    marks.push({
      x, y, code: airport.code, nearest: nearest !== null && nearest.lon === airport.lon && nearest.lat === airport.lat,
      runways: longest >= RUNWAY_PX ? runways : [],
    });
  }
  const off = (mark: AirportMark) => (mark.nearest ? -1 : Math.hypot(mark.x - middle[0], mark.y - middle[1]));
  marks.sort((a, b) => off(a) - off(b));
  const written: AirportMark[] = [];
  for (const mark of marks) {
    if (mark.code === null) continue;
    const clear = written.length < named && within(mark.x, mark.y, size * 1.6)
      && written.every((other) => Math.abs(other.x - mark.x) > size * 2.6 || Math.abs(other.y - mark.y) > size * 1.4);
    if (clear) written.push(mark);
    else mark.code = null;
  }
  return marks;
}

/** Draw the airports' marks, the one to land at over the rest. */
export function drawAirports(context: CanvasRenderingContext2D, chart: AirportsOnChart, middle: readonly [number, number]): void {
  const { ring, size } = chart;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const mark of airportMarks(chart, middle).reverse()) {
    const colour = mark.nearest ? AIRPORT_NEAREST : AIRPORT;
    for (const [stroke, width] of [[HALO, 3.5], [colour, 1.5]] as const) {
      context.strokeStyle = stroke;
      context.lineWidth = width;
      context.beginPath();
      if (mark.runways.length) {
        for (const [x0, y0, x1, y1] of mark.runways) {
          context.moveTo(x0, y0);
          context.lineTo(x1, y1);
        }
      } else {
        // A ring with a runway across it, as charts mark one.
        context.moveTo(mark.x + ring, mark.y);
        context.arc(mark.x, mark.y, ring, 0, 2 * Math.PI);
        context.moveTo(mark.x, mark.y - ring);
        context.lineTo(mark.x, mark.y + ring);
      }
      context.stroke();
    }
    if (mark.code === null) continue;
    const below = Math.max(ring, ...mark.runways.flatMap(([, y0, , y1]) => [y0 - mark.y, y1 - mark.y]));
    context.font = `700 ${size}px ${FONT}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineWidth = 3;
    context.strokeStyle = HALO;
    context.strokeText(mark.code, mark.x, mark.y + below + size * 0.8);
    context.fillStyle = colour;
    context.fillText(mark.code, mark.x, mark.y + below + size * 0.8);
  }
}
