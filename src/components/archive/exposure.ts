/**
 * A day on the map, in three layers that do not read as one another: the
 * region's land, faint; on it the day's radar, every place in the colour of
 * the strongest echo it had, as a radar product draws a storm's passage;
 * and over that a honeycomb of the day's lightning, a hexagon wherever it
 * struck, larger and paler the more strikes it holds. The radar is smooth
 * and has every hue; the hexagons are flat, hard-edged, dark-rimmed and
 * have none, so they stand clear of it and of the storms' paths drawn over
 * both in their severity's colours. Lightning far beyond radar's reach has
 * no radar to stand against: its hexagons fade out with the distance.
 *
 * Drawn onto a 2D canvas for the page's map and for its small ones. The view
 * is a part of the region's outline frame (lib/archiveOutlines.ts); the
 * canvas shows exactly it.
 */
import { OUTLINES, type OutlineRegion } from "../../lib/archiveOutlines";
import { cellHeat, DBZ_STEPS, dbzStep, HEX_NUMBERS, hexRgb, type Field, type View } from "../../lib/archiveDays";

interface Shapes {
  land: Path2D;
  coast: Path2D;
  borders: Path2D;
}

const shapes = new Map<OutlineRegion, Shapes>();

/** A region's outlines as paths to draw, made once. */
function shapesOf(region: OutlineRegion): Shapes {
  let made = shapes.get(region);
  if (!made) {
    const outline = OUTLINES[region];
    made = { land: new Path2D(outline.land), coast: new Path2D(outline.coast), borders: new Path2D(outline.borders) };
    shapes.set(region, made);
  }
  return made;
}

/** A hexagon's size against its place in the honeycomb, at the fewest strikes and at the most: a gap always shows between two. */
const SIZE_LEAST = 0.36;
const SIZE_MOST = 0.8;
/** On a small map the fewest strikes' hexagon is larger: smaller, its corners would not show. */
const SIZE_LEAST_SMALL = 0.6;
/** The heat under which a hexagon is left out: a stray strike or two spread thin over a large hexagon. */
const HEAT_LEAST = 0.04;
/** How many steps of colour the hexagons come in. */
const LEVELS = 16;
/** How many steps a hexagon fades out in, beyond radar's reach. */
const FADES = 8;
/** The hexagons' colours, one per step. */
const colours = Array.from({ length: LEVELS }, (_, level) => {
  const [r, g, b] = hexRgb(level / (LEVELS - 1));
  return `rgb(${r},${g},${b})`;
});
/** A pointy hexagon's corners about its middle, at a corner radius of 1. */
const CORNERS: [number, number][] = [0, 1, 2, 3, 4, 5].map((i) => {
  const angle = (Math.PI / 3) * i - Math.PI / 2;
  return [Math.cos(angle), Math.sin(angle)];
});

/** A day's radar as a picture to draw, and where it lies in the frame. */
export interface FieldImage {
  image: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How solid each step of reflectivity is drawn, 0..255, weakest first: light rain stays a tint. */
const STEP_ALPHA = [120, 170, 215, 235];

/** A field (`reflectivityField`) coloured step by step, as a picture to draw onto the map. */
export function fieldImage(field: Field): FieldImage {
  const image = document.createElement("canvas");
  image.width = field.width;
  image.height = field.height;
  const ctx = image.getContext("2d");
  if (ctx) {
    const pixels = ctx.createImageData(field.width, field.height);
    for (let i = 0; i < field.values.length; i += 1) {
      const step = dbzStep(field.values[i]);
      if (step < 0) continue;
      const [r, g, b] = DBZ_STEPS[step][1];
      pixels.data[i * 4] = r;
      pixels.data[i * 4 + 1] = g;
      pixels.data[i * 4 + 2] = b;
      pixels.data[i * 4 + 3] = STEP_ALPHA[Math.min(step, STEP_ALPHA.length - 1)];
    }
    ctx.putImageData(pixels, 0, 0);
  }
  return { image, x: field.x, y: field.y, w: field.w, h: field.h };
}

/**
 * One day to draw: its radar as a picture, where it has one; its lightning's
 * hexagons in the frame, as `hexBins` gives them, and their corner radius
 * there; and how strongly to draw the day, 0..1.
 */
export interface Exposure {
  field: FieldImage | null;
  hexes: Float64Array;
  radius: number;
  opacity: number;
}

export interface DrawOptions {
  region: OutlineRegion;
  view: View;
  /** The canvas's size in CSS pixels. */
  width: number;
  height: number;
  /** Device pixels per CSS pixel. */
  ratio: number;
  /** The days to draw, the one fading out first. */
  exposures: Exposure[];
  /** A small map: thinner lines, no borders. */
  small?: boolean;
}

/** Draws the land and the days' hexagons onto `canvas`, sizing it to match. */
export function drawExposure(canvas: HTMLCanvasElement, options: DrawOptions): void {
  const { region, view, width, height, ratio, exposures, small } = options;
  const pixelWidth = Math.max(1, Math.round(width * ratio));
  const pixelHeight = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  // Device pixels per frame unit.
  const k = pixelWidth / view.w;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, pixelWidth, pixelHeight);

  // The land: barely lighter than the sea.
  const outline = shapesOf(region);
  ctx.setTransform(k, 0, 0, k, -view.x * k, -view.y * k);
  ctx.fillStyle = "#121922";
  ctx.fill(outline.land);

  // The day's radar: its strongest echoes, in the colours of reflectivity.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  for (const { field, opacity } of exposures) {
    if (!field || opacity <= 0) continue;
    ctx.globalAlpha = opacity;
    ctx.drawImage(field.image, (field.x - view.x) * k, (field.y - view.y) * k, field.w * k, field.h * k);
  }
  ctx.globalAlpha = 1;

  // The strikes: a hexagon per part of the land struck, larger and paler the more strikes, on the scale every day shares.
  // One path for the hexagons of a colour and a step of fading: no two hexagons overlap, so each is drawn once.
  const paths: (Path2D | null)[] = new Array(LEVELS * FADES).fill(null);
  for (const { hexes, radius, opacity } of exposures) {
    if (opacity <= 0) continue;
    const full = radius * k;
    const least = small ? SIZE_LEAST_SMALL : SIZE_LEAST;
    paths.fill(null);
    for (let i = 0; i < hexes.length; i += HEX_NUMBERS) {
      const x = (hexes[i] - view.x) * k;
      const y = (hexes[i + 1] - view.y) * k;
      if (x < -full || y < -full || x > pixelWidth + full || y > pixelHeight + full) continue;
      const heat = cellHeat(hexes[i + 2]);
      if (heat < HEAT_LEAST) continue;
      const fade = Math.min(FADES, Math.ceil(hexes[i + 3] * FADES));
      if (fade < 1) continue;
      const level = Math.round(heat * (LEVELS - 1));
      const size = full * (least + (SIZE_MOST - least) * heat);
      const at = (fade - 1) * LEVELS + level;
      const path = paths[at] ?? (paths[at] = new Path2D());
      path.moveTo(x + CORNERS[0][0] * size, y + CORNERS[0][1] * size);
      for (let c = 1; c < 6; c += 1) path.lineTo(x + CORNERS[c][0] * size, y + CORNERS[c][1] * size);
      path.closePath();
    }
    // Mitred on a small map, so a hexagon a few pixels across keeps its corners.
    ctx.lineJoin = small ? "miter" : "round";
    ctx.lineWidth = (small ? 0.8 : 1.2) * ratio;
    ctx.strokeStyle = "rgba(7, 11, 17, 0.9)";
    paths.forEach((path, at) => {
      if (!path) return;
      ctx.globalAlpha = (opacity * (Math.floor(at / LEVELS) + 1)) / FADES;
      // A dark rim, so a hexagon stands clear of whatever colour the radar has under it.
      ctx.stroke(path);
      ctx.fillStyle = colours[at % LEVELS];
      ctx.fill(path);
    });
  }
  ctx.globalAlpha = 1;

  // The coasts a cold line and the borders fainter still, over the hexagons: the land reads through them.
  ctx.setTransform(k, 0, 0, k, -view.x * k, -view.y * k);
  ctx.lineJoin = "round";
  ctx.lineWidth = ((small ? 0.6 : 0.9) * ratio) / k;
  ctx.strokeStyle = "rgba(150, 190, 220, 0.34)";
  ctx.stroke(outline.coast);
  if (!small) {
    ctx.lineWidth = (0.7 * ratio) / k;
    ctx.strokeStyle = "rgba(190, 205, 225, 0.13)";
    ctx.stroke(outline.borders);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
