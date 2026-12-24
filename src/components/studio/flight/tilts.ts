/**
 * The tour of a radar's tilts, drawn over the view from that radar
 * (lib/studio/flight/tiltTour.ts places it): the lit tilt's beam where the
 * storm is, a band across the view between its lower and upper edge, and
 * beside the storm a ladder of every tilt of the scan at the height it has
 * there.
 *
 * The ladder says what the storm's own colours say (lib/tiltLight.ts), as a
 * scale: the lit tilt's beam as a bright bar, the other tilts' as grey
 * ones, and what no beam passes through, from the ground under the storm to
 * its top, in the colour the storm has there; over the highest tilt of a
 * scan that may go on higher, the colour of what is not known. Each rung
 * carries its angle.
 */
import { TILT_UNKNOWN, TILT_UNSEEN } from "../../../lib/tiltLight";
import type { TourSeen } from "../../../lib/studio/flight/tiltTour";
import { fit } from "./rays";

/** The beam's colour, as the radars' beams have it (rays.ts). */
const BEAM = "120, 226, 255";
const CORE = "226, 250, 255";
const UNSEEN = TILT_UNSEEN.map((part) => Math.round(part * 255)).join(", ");
const UNKNOWN = TILT_UNKNOWN.map((part) => Math.round(part * 255)).join(", ");
/** Where the ladder stands across the view, 0 to 1: beside the storm, and clear of the readouts in the view's corners. And how wide its bars are, CSS pixels. */
const LADDER_AT = 0.7;
const BAR = 7;
/** Two rungs' angles nearer than this, CSS pixels, and only the first is written. */
const LABEL_ROOM = 13;

type Point = { x: number; y: number };

/** Draw the tour; or, for none, clear what was drawn of the last. `said` writes a rung's angle. */
export function drawTilts(canvas: HTMLCanvasElement, tour: TourSeen | null, said: (deg: number) => string): void {
  const context = fit(canvas);
  if (!context) return;
  const [width, height] = [canvas.clientWidth, canvas.clientHeight];
  context.clearRect(0, 0, width, height);
  if (!tour) return;
  const onScreen = (point: Point): Point => ({ x: point.x * width, y: point.y * height });

  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  // The beam where the storm is: a wash of light between its two edges, which run across the view as the dish sweeps.
  const [low, high] = [tour.beam.low[0], tour.beam.high[0]];
  const trace = (points: Point[], start: boolean) => points.forEach(({ x, y }, index) => (index || !start ? context.lineTo(x, y) : context.moveTo(x, y)));
  if (low && high && tour.beam.low.length === 1 && tour.beam.high.length === 1) {
    context.fillStyle = `rgba(${BEAM}, 0.1)`;
    context.beginPath();
    trace(low.map(onScreen), true);
    trace(high.map(onScreen).reverse(), false);
    context.closePath();
    context.fill();
  }
  context.lineWidth = 1.2;
  context.strokeStyle = `rgba(${BEAM}, 0.7)`;
  for (const run of [...tour.beam.low, ...tour.beam.high]) {
    context.beginPath();
    trace(run.map(onScreen), true);
    context.stroke();
  }

  // The ladder: what no beam passes through from the storm's foot to its top, then every tilt's beam over that.
  const x = Math.round(width * LADDER_AT);
  const within = (y: number) => Math.min(Math.max(y * height, 0), height);
  if (tour.foot !== null && tour.top !== null) {
    const [top, foot] = [within(tour.top), within(tour.foot)];
    context.fillStyle = `rgba(${UNSEEN}, 0.9)`;
    context.fillRect(x - BAR / 2, top, BAR, Math.max(foot - top, 0));
    // Over the highest tilt of a scan that may go on higher, the storm is not known to be missed.
    const highest = tour.partial ? tour.rungs[tour.rungs.length - 1]?.high ?? null : null;
    if (highest !== null && within(highest) > top) {
      context.clearRect(x - BAR / 2, top, BAR, within(highest) - top);
      context.fillStyle = `rgba(${UNKNOWN}, 0.9)`;
      context.fillRect(x - BAR / 2, top, BAR, within(highest) - top);
    }
    context.fillStyle = "rgba(255, 255, 255, 0.85)";
    for (const y of [top, foot]) context.fillRect(x - BAR, y - 0.5, BAR * 2, 1);
  }
  context.font = "600 11px system-ui, sans-serif";
  context.textBaseline = "middle";
  // Dark round every letter: the sky behind is as often white cloud as not.
  context.lineWidth = 3;
  context.strokeStyle = "rgba(10, 14, 20, 0.75)";
  let written = -Infinity;
  // Lowest first, so that of rungs too close to tell apart the lowest is the one written; the lit one always is.
  const rungs = tour.rungs.filter((rung) => rung.y !== null && rung.low !== null && rung.high !== null);
  for (const lit of [false, true]) {
    for (const rung of rungs) {
      if (rung.lit !== lit) continue;
      const [top, foot, middle] = [within(rung.high!), within(rung.low!), rung.y! * height];
      if (foot <= 0 || top >= height) continue;
      context.fillStyle = lit ? `rgba(${CORE}, 0.98)` : "rgba(176, 186, 198, 0.95)";
      context.fillRect(x - (lit ? BAR : BAR / 2), top, lit ? BAR * 2 : BAR, Math.max(foot - top, 1));
      if (middle < 8 || middle > height - 8) continue;
      if (!lit && Math.abs(middle - written) < LABEL_ROOM) continue;
      const litAt = rungs.find((other) => other.lit);
      if (!lit && litAt && Math.abs(middle - litAt.y! * height) < LABEL_ROOM) continue;
      if (!lit) written = middle;
      context.strokeText(said(rung.deg), x + BAR + 6, middle);
      context.fillStyle = lit ? `rgb(${CORE})` : "rgba(226, 232, 240, 0.9)";
      context.fillText(said(rung.deg), x + BAR + 6, middle);
    }
  }
  context.restore();
}
