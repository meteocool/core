/**
 * A day's lightning as a long exposure: the region's land, faint, and every
 * 0.25° cell's strikes as a glow added onto it, so where many cells glow
 * together the picture burns hot, as a photograph left open through a
 * storm. The glows are drawn with "lighter", which adds light rather than
 * covering it.
 *
 * Drawn onto a 2D canvas for the page's map and for its small ones. The view
 * is a part of the region's outline frame (lib/archiveOutlines.ts); the
 * canvas shows exactly it.
 */
import { OUTLINES, type OutlineRegion } from "../../lib/archiveOutlines";
import { cellHeat, rampRgb, type View } from "../../lib/archiveDays";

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

/** How many steps of heat the glows come in. */
const LEVELS = 32;
/** The glows, one per step of heat: a soft round light, hotter and whiter in its middle. */
let sprites: HTMLCanvasElement[] | null = null;

function spritesOf(): HTMLCanvasElement[] {
  if (sprites) return sprites;
  sprites = Array.from({ length: LEVELS }, (_, level) => {
    const t = level / (LEVELS - 1);
    const size = 64;
    const sprite = document.createElement("canvas");
    sprite.width = size;
    sprite.height = size;
    const ctx = sprite.getContext("2d")!;
    const [r, g, b] = rampRgb(t);
    // The middle a step hotter than the rim: a glow, not a disc.
    const [cr, cg, cb] = rampRgb(Math.min(1, t + 0.15));
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    // Close to a Gaussian, so neighbouring cells melt into one light rather than show their grid.
    gradient.addColorStop(0, `rgba(${cr},${cg},${cb},0.9)`);
    gradient.addColorStop(0.18, `rgba(${r},${g},${b},0.72)`);
    gradient.addColorStop(0.42, `rgba(${r},${g},${b},0.32)`);
    gradient.addColorStop(0.7, `rgba(${r},${g},${b},0.08)`);
    gradient.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    return sprite;
  });
  return sprites;
}

/** One day's glow to draw: its cells in the frame (`projectCells`), and how strongly to draw it, 0..1. */
export interface Exposure {
  cells: Float64Array;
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

/** Draws the land and the days' glows onto `canvas`, sizing it to match. */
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

  // The land: barely lighter than the sea, its coasts a cold line, its borders fainter still.
  const outline = shapesOf(region);
  ctx.setTransform(k, 0, 0, k, -view.x * k, -view.y * k);
  ctx.fillStyle = "#121922";
  ctx.fill(outline.land);
  ctx.lineJoin = "round";
  ctx.lineWidth = ((small ? 0.6 : 0.9) * ratio) / k;
  ctx.strokeStyle = "rgba(150, 190, 220, 0.34)";
  ctx.stroke(outline.coast);
  if (!small) {
    ctx.lineWidth = (0.7 * ratio) / k;
    ctx.strokeStyle = "rgba(190, 205, 225, 0.13)";
    ctx.stroke(outline.borders);
  }

  // The strikes: a glow per cell, its size and heat by its count on the scale every day shares.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "lighter";
  const glows = spritesOf();
  const frame = OUTLINES[region];
  const cellUnits = (frame.width / (frame.bounds[2] - frame.bounds[0])) * 0.25;
  const cellPixels = cellUnits * k;
  const least = (small ? 1.1 : 1.4) * ratio;
  for (const { cells, opacity } of exposures) {
    if (opacity <= 0) continue;
    for (let i = 0; i < cells.length; i += 3) {
      const x = (cells[i] - view.x) * k;
      const y = (cells[i + 1] - view.y) * k;
      const heat = cellHeat(cells[i + 2]);
      const radius = Math.max(least, cellPixels * (2.1 + 1.8 * heat));
      if (x < -radius || y < -radius || x > pixelWidth + radius || y > pixelHeight + radius) continue;
      ctx.globalAlpha = opacity * (0.16 + 0.84 * heat ** 0.9);
      ctx.drawImage(glows[Math.round(heat * (LEVELS - 1))], x - radius, y - radius, radius * 2, radius * 2);
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}
