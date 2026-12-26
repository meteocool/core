/**
 * The scale of heights beside a storm that is cut open, drawn over the view
 * (lib/studio/flight/stormScale.ts stands it and says where it is on the
 * screen): the scale itself with a tick at every round height and a level
 * every 10 000, and a flag at each of the storm's echo tops with what echo
 * it is the top of and how high. Where the freezing level over the storm is
 * known, that too: a faint sheet lying level through the storm, a line
 * where it meets the cut's face, and a flag of its own on the scale; and
 * where the 50 dBZ top stands above it, the stretch of the scale between
 * the two in that top's colour, and how far it is beside their two flags.
 *
 * Laid over the picture, not drawn in it, so that it is the same size and
 * as sharp from any distance, turned to the reader wherever the eye is, and
 * not hidden by the cloud it measures. Light on a dark edge, and the flags'
 * words on dark plates: it has to read against cloud, sky and ground
 * alike. Its labels are on the side away from the storm, which leaves the
 * cut's face clear; a thin line runs level from each flag along the cut to
 * where that top stands.
 */
import type { ScaleSeen, TopLevel } from "../../../lib/studio/flight/stormScale";
import type { RayPoint } from "../../../lib/studio/flight/radarRays";
import { fit } from "./rays";

/** Each top's colour, about the radar's own for echo of that strength: a storm's cloud, its core, and its heaviest. */
const FLAG: Record<TopLevel, string> = { 18: "#6fdc8c", 45: "#ffb224", 50: "#ff5a4f" };
/** The freezing level's: ice. */
const ICE = "#8fd8ff";
const INK = "rgba(255, 255, 255, 0.96)";
const EDGE = "rgba(6, 10, 16, 0.62)";
const PLATE = "rgba(8, 12, 18, 0.78)";
/** How long a tick is, and one with its level beside it, CSS pixels; and how far from the scale that level is written. */
const TICK = 5;
const TICK_NAMED = 9;
const NAME_AT = 13;
/** Levels nearer each other than this along the scale are not all written, pixels; nor is one this near a flag, whose staff would run through it. */
const NAME_ROOM = 15;
const NAME_OFF_FLAG = 11;
/** How far from the scale a flag's plate begins, past the ticks' levels, and how tall it is and how far apart two are at least. */
const FLAG_AT = 62;
const FLAG_TALL = 18;
const FLAG_ROOM = 21;
/** How far past the two flags it joins the gap's bracket stands, how far its ends reach back, and where its figure is written. */
const GAP_AT = 7;
const GAP_ENDS = 4;
const GAP_NAME_AT = 6;
/** The room a flag's plate takes across the picture, about, and a gap's bracket and figure past it: what has to fit on the side they are written. */
const FLAG_WIDE = 150;
const GAP_WIDE = 65;
/** How much of the sheet's colour it is filled with: faint, the storm shows through it. */
const SHEET_FILL = 0.2;

/** The words on it: a height as it is written, and a top's own line. */
export interface ScaleWords {
  level: (metres: number) => string;
  top: (dbz: TopLevel, metres: number) => string;
  /** The freezing level's line, and how a gap of so many metres is written. */
  freezing: (metres: number) => string;
  gap: (metres: number) => string;
  /** The deck's own typeface. */
  font: string;
}

/** Draw the scale, or clear it away for null. `spread` keeps the flags' plates off each other (lib's `spread`). */
export function drawScale(
  canvas: HTMLCanvasElement, seen: ScaleSeen | null, words: ScaleWords, spread: (wanted: readonly number[], gap: number) => number[],
): void {
  const context = fit(canvas);
  if (!context) return;
  const [width, height] = [canvas.clientWidth, canvas.clientHeight];
  context.clearRect(0, 0, width, height);
  if (!seen) return;
  const at = (point: { x: number; y: number }) => ({ x: point.x * width, y: point.y * height });
  let { out } = seen;
  // Where its words would run off the picture they are written on the storm's side instead.
  const head = at(seen.pole[seen.pole.length - 1][seen.pole[seen.pole.length - 1].length - 1]);
  const room = FLAG_AT + FLAG_WIDE + (seen.gapM === null ? 0 : GAP_WIDE);
  if ((out.x > 0 && head.x + room > width) || (out.x < 0 && head.x - room < 0)) out = { x: -out.x, y: -out.y };
  const leftward = out.x < 0;

  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";

  // The freezing level's sheet, under everything else: one faint fill of all of it that is seen, and a line where it meets the cut's face.
  if (seen.freezing) {
    context.fillStyle = ICE;
    context.globalAlpha = SHEET_FILL;
    context.beginPath();
    for (const piece of seen.freezing.sheet) {
      piece.forEach((corner, index) => {
        const { x, y } = at(corner);
        if (index) context.lineTo(x, y);
        else context.moveTo(x, y);
      });
      context.closePath();
    }
    context.fill();
    context.globalAlpha = 0.4;
    stroke(context, seen.freezing.edge, at, EDGE, 3.4);
    context.globalAlpha = 0.95;
    stroke(context, seen.freezing.edge, at, ICE, 1.5);
  }

  // Each flag's level line along the cut: thin, and broken, so the echo shows through it.
  for (const flag of seen.flags) {
    for (const [colour, wide] of [[EDGE, 3], [FLAG[flag.dbz], 1.2]] as const) {
      context.setLineDash(wide > 2 ? [] : [5, 5]);
      context.globalAlpha = wide > 2 ? 0.35 : 0.85;
      stroke(context, flag.level, at, colour, wide);
    }
  }
  context.setLineDash([]);
  context.globalAlpha = 1;

  // Where the 50 dBZ top stands above the freezing level, the scale between the two is in that top's colour.
  const core = seen.gapM === null ? undefined : seen.flags.find((flag) => flag.dbz === 50);
  if (core && seen.freezing) {
    const [from, to] = [at(seen.freezing), at(core)];
    for (const [colour, wide] of [[EDGE, 9], [FLAG[50], 6]] as const) {
      context.strokeStyle = colour;
      context.lineWidth = wide;
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
      context.stroke();
    }
  }

  // The scale and its ticks: a dark edge under a light line.
  for (const [colour, wide] of [[EDGE, 4.5], [INK, 1.6]] as const) {
    stroke(context, seen.pole, at, colour, wide);
    context.strokeStyle = colour;
    context.lineWidth = wide;
    context.beginPath();
    for (const tick of seen.ticks) {
      const from = at(tick);
      const long = tick.named ? TICK_NAMED : TICK;
      context.moveTo(from.x, from.y);
      context.lineTo(from.x + out.x * long, from.y + out.y * long);
    }
    context.stroke();
  }

  // The flags, down the screen, the freezing level's among them: a staff from where the height is on the scale out to its plate, which is moved off its neighbours'.
  const flags = [
    ...seen.flags.map((flag) => ({ from: at(flag), colour: FLAG[flag.dbz], text: words.top(flag.dbz, flag.topM), core: flag.dbz === 50, freezing: false })),
    ...(seen.freezing ? [{ from: at(seen.freezing), colour: ICE, text: words.freezing(seen.freezing.heightM), core: false, freezing: true }] : []),
  ].sort((a, b) => a.from.y - b.from.y);
  const rows = spread(flags.map(({ from }) => from.y + out.y * FLAG_AT), FLAG_ROOM);

  // The levels, the highest first; one too near the last one written, or where a flag's staff runs, is left out.
  context.font = `600 11px ${words.font}`;
  context.textBaseline = "middle";
  context.textAlign = leftward ? "right" : "left";
  let last: { x: number; y: number } | null = null;
  for (const tick of [...seen.ticks].reverse()) {
    if (!tick.named) continue;
    const from = at(tick);
    if (last && Math.hypot(from.x - last.x, from.y - last.y) < NAME_ROOM) continue;
    const y = from.y + out.y * NAME_AT;
    if (flags.some(({ from: flag }, index) => y > Math.min(flag.y, rows[index]) - NAME_OFF_FLAG && y < Math.max(flag.y, rows[index]) + NAME_OFF_FLAG)) continue;
    last = from;
    edged(context, words.level(tick.heightM), from.x + out.x * NAME_AT, y);
  }
  context.font = `700 11px ${words.font}`;
  // How far each plate reaches from the scale, for the gap's bracket to stand past the two it joins.
  const ends: Array<{ x: number; y: number }> = [];
  flags.forEach(({ from, colour, text }, index) => {
    const wide = Math.ceil(context.measureText(text).width) + 20;
    const x = from.x + out.x * FLAG_AT;
    const y = rows[index];
    const left = leftward ? x - wide : x;
    ends.push({ x: leftward ? left : left + wide, y });
    for (const [ink, width] of [[EDGE, 4], [colour, 1.6]] as const) {
      context.strokeStyle = ink;
      context.lineWidth = width;
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(x - out.x * 8, y);
      context.lineTo(x, y);
      context.stroke();
    }
    // Where the height is on the scale: a dot of its colour.
    context.fillStyle = EDGE;
    context.beginPath();
    context.arc(from.x, from.y, 4.6, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = colour;
    context.beginPath();
    context.arc(from.x, from.y, 3.2, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = PLATE;
    context.beginPath();
    context.roundRect(left, y - FLAG_TALL / 2, wide, FLAG_TALL, 4);
    context.fill();
    context.fillStyle = colour;
    context.fillRect(leftward ? left + wide - 4 : left, y - FLAG_TALL / 2, 4, FLAG_TALL);
    context.fillStyle = INK;
    context.textAlign = "left";
    context.fillText(text, left + (leftward ? 8 : 12), y + 0.5);
  });

  // The gap between the 50 dBZ top and the freezing level: a bracket past their two plates, and how far it is.
  const [top, level] = [flags.findIndex((flag) => flag.core), flags.findIndex((flag) => flag.freezing)];
  if (seen.gapM !== null && top >= 0 && level >= 0) {
    const side = leftward ? -1 : 1;
    const x = (leftward ? Math.min(ends[top].x, ends[level].x) : Math.max(ends[top].x, ends[level].x)) + side * GAP_AT;
    for (const [ink, width] of [[EDGE, 4], [INK, 1.6]] as const) {
      context.strokeStyle = ink;
      context.lineWidth = width;
      context.beginPath();
      context.moveTo(x - side * GAP_ENDS, ends[top].y);
      context.lineTo(x, ends[top].y);
      context.lineTo(x, ends[level].y);
      context.lineTo(x - side * GAP_ENDS, ends[level].y);
      context.stroke();
    }
    context.textAlign = leftward ? "right" : "left";
    edged(context, words.gap(seen.gapM), x + side * GAP_NAME_AT, (ends[top].y + ends[level].y) / 2 + 0.5);
  }
  context.restore();
}

/** Runs of points as lines. */
function stroke(
  context: CanvasRenderingContext2D, runs: readonly RayPoint[][], at: (point: { x: number; y: number }) => { x: number; y: number }, colour: string, wide: number,
): void {
  context.strokeStyle = colour;
  context.lineWidth = wide;
  context.beginPath();
  for (const run of runs) {
    run.forEach((point, index) => {
      const { x, y } = at(point);
      if (index) context.lineTo(x, y);
      else context.moveTo(x, y);
    });
  }
  context.stroke();
}

/** Words with a dark edge round them, to read on anything. */
function edged(context: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  context.strokeStyle = EDGE;
  context.lineWidth = 3.5;
  context.strokeText(text, x, y);
  context.fillStyle = INK;
  context.fillText(text, x, y);
}
