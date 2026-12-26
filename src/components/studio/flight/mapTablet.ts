/**
 * The first officer's tablet with the map of the flight on it: the one the
 * view from outside has (flightMap.ts), larger, on a dark screen. A tap on
 * it steps its range, as a click does out there.
 */
import type { ScreenTouch } from "../../../lib/studio/flight/cockpit";
import type { Telemetry } from "../../../lib/studio/flight/pilot";
import { chosenMap, rangeAfter } from "./flightMap";
import type { FlightMap } from "./flightMap";
import { unitsNow } from "../../../lib/studio/flight/units";
import { rangesNm } from "./minimap";
import type { Chart, ChartOther } from "./minimap";

/** The map's radius as it is drawn, before it is made as large as the screen: about the outside map's, so its print is as large in it. */
const RADIUS = 98;
/** Left free round it, pixels of the screen. */
const MARGIN = 10;
const BACKGROUND = "#0b0e12";
const RIM = "rgba(242, 244, 247, 0.4)";

export class MapTablet implements ScreenTouch {
  /** Goes up when a hand has done something on it. */
  version = 0;

  tap(): void {
    chosenMap.range = rangeAfter(chosenMap.range);
    this.version += 1;
  }

  drag(): void { /* The aircraft stays in the middle. */ }

  release(): void { /* Nothing was held. */ }

  /** Draw the screen; `map` is null before the flight has one. */
  draw(
    context: CanvasRenderingContext2D, width: number, height: number, map: FlightMap | null, telemetry: Telemetry,
    others?: ReadonlyArray<ChartOther>,
  ): void {
    context.save();
    context.fillStyle = BACKGROUND;
    context.fillRect(0, 0, width, height);
    if (map) {
      const { state } = telemetry;
      const chart: Chart = {
        lon: state.lon, lat: state.lat, heading: state.heading, headingUp: chosenMap.headingUp,
        rangeNm: rangesNm(unitsNow())[chosenMap.range], units: unitsNow(), radius: RADIUS,
      };
      const scale = (Math.min(width, height) / 2 - MARGIN) / RADIUS;
      context.translate(width / 2 - RADIUS * scale, height / 2 - RADIUS * scale);
      context.scale(scale, scale);
      // The page's own clock, which the map outside asks by too.
      const now = performance.now();
      map.look(telemetry, now);
      map.draw(context, chart, telemetry, { ratio: scale, now, others });
      context.strokeStyle = RIM;
      context.lineWidth = 1;
      context.beginPath();
      context.arc(RADIUS, RADIUS, RADIUS - 0.5, 0, 2 * Math.PI);
      context.stroke();
    }
    context.restore();
  }
}
