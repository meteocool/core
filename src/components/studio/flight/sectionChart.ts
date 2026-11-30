/**
 * Drawing the section along the aircraft's track
 * (lib/studio/flight/routeSection.ts), laid flat: distance ahead across and
 * height up, in the radar's colours, with the aircraft at its own height
 * near the left edge, its level drawn across and the way it is climbing or
 * descending drawn ahead of it.
 *
 * Drawn twice over, each at its own size: large on the flight deck
 * (FlightProfile.svelte), and small along the top of the cockpit's
 * navigation display (instruments.ts).
 */
import { dbzColour } from "../../../lib/cellVolume";
import type { RouteSection } from "../../../lib/studio/flight/routeSection";
import { FEET, FONT, INK } from "./instruments";

const NM = 1852;
/** The weakest echo drawn, and where it is as solid as it gets, dBZ. */
const ECHO_DBZ: [number, number] = [5, 16];
/** How far apart the distances are marked, nautical miles, and the flight levels, hundreds of feet. */
const EVERY_NM = 20;
const EVERY_FL = 100;
/** Room for the flight levels down the right edge, px. */
const SCALE_PX = 34;
/** The climb or descent too shallow to be drawn, degrees. */
const LEVEL_DEG = 0.3;

/** The echo last painted, in its own pixels: both pictures are of the one section. */
let echo: HTMLCanvasElement | null = null;
let painted: { section: RouteSection; colormap: string } | null = null;

/** The section's echo as a picture, a pixel a sample, the ground's row at the bottom. */
function echoPicture(section: RouteSection, colormap: string): HTMLCanvasElement | null {
  if (painted?.section === section && painted.colormap === colormap) return echo;
  if (typeof document === "undefined") return null;
  echo ??= document.createElement("canvas");
  echo.width = section.columns;
  echo.height = section.rows;
  const context = echo.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(section.columns, section.rows);
  for (let row = 0; row < section.rows; row += 1) {
    for (let column = 0; column < section.columns; column += 1) {
      const byte = section.echo[row * section.columns + column];
      if (byte === 0) continue;
      const dbz = -32 + (byte / 255) * 96;
      const solid = Math.min(Math.max((dbz - ECHO_DBZ[0]) / (ECHO_DBZ[1] - ECHO_DBZ[0]), 0), 1);
      if (solid <= 0) continue;
      const [r, g, b] = dbzColour(dbz, colormap);
      image.data.set([r, g, b, Math.round(solid * 255)], ((section.rows - 1 - row) * section.columns + column) * 4);
    }
  }
  context.putImageData(image, 0, 0);
  painted = { section, colormap };
  return echo;
}

/** How the section is drawn: the palette, where the aircraft is and goes, and whether small, for a screen on the panel. */
export interface SectionLook {
  colormap: string;
  altitude: number;
  flightPath: number;
  small?: boolean;
}

/** Draw the section into a box `width` by `height` from the context's origin. */
export function drawSection(
  context: CanvasRenderingContext2D, width: number, height: number, section: RouteSection,
  { colormap, altitude, flightPath, small = false }: SectionLook,
): void {
  const picture = echoPicture(section, colormap);
  const scale = small ? 22 : SCALE_PX;
  const across = width - scale;
  const x = (alongM: number) => (alongM / section.lengthM) * across;
  const y = (metres: number) => height * (1 - metres / section.topM);
  const from = section.mark?.alongM ?? 0;

  context.save();
  context.beginPath();
  context.rect(0, 0, across, height);
  context.clip();
  if (picture) {
    context.imageSmoothingEnabled = true;
    context.drawImage(picture, 0, 0, across, height);
  }
  // Ruled every so many miles ahead of the aircraft, and at every hundredth flight level.
  context.strokeStyle = "rgba(242, 244, 247, 0.16)";
  context.lineWidth = 1;
  context.beginPath();
  for (let miles = EVERY_NM; from + miles * NM < section.lengthM; miles += EVERY_NM) {
    const at = Math.round(x(from + miles * NM)) + 0.5;
    context.moveTo(at, 0);
    context.lineTo(at, height);
  }
  for (let level = EVERY_FL; (level * 100) / FEET < section.topM; level += EVERY_FL) {
    const at = Math.round(y((level * 100) / FEET)) + 0.5;
    context.moveTo(0, at);
    context.lineTo(across, at);
  }
  context.stroke();

  // The aircraft's level, the length of the strip, and where its path takes it from here.
  const [ax, ay] = [x(from), y(altitude)];
  context.strokeStyle = INK;
  context.lineWidth = 1.25;
  context.setLineDash(small ? [4, 3] : [6, 5]);
  context.beginPath();
  context.moveTo(ax, Math.round(ay) + 0.5);
  context.lineTo(across, Math.round(ay) + 0.5);
  context.stroke();
  context.setLineDash([]);
  if (Math.abs(flightPath) > LEVEL_DEG) {
    const ahead = section.lengthM - from;
    context.strokeStyle = "#3ddc84";
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(ax, ay);
    context.lineTo(across, y(altitude + Math.tan((flightPath * Math.PI) / 180) * ahead));
    context.stroke();
  }
  context.fillStyle = INK;
  context.beginPath();
  context.moveTo(ax - 9, ay - 5);
  context.lineTo(ax + 5, ay);
  context.lineTo(ax - 9, ay + 5);
  context.closePath();
  context.fill();
  context.restore();

  // What the rules stand for: miles along the bottom, flight levels down the right.
  context.font = `600 ${small ? 9 : 10}px ${FONT}`;
  context.fillStyle = "rgba(242, 244, 247, 0.78)";
  context.textBaseline = "bottom";
  context.textAlign = "right";
  for (let miles = EVERY_NM; from + miles * NM < section.lengthM; miles += EVERY_NM) {
    context.fillText(`${miles}`, x(from + miles * NM) - (small ? 2 : 3), height - (small ? 1 : 2));
  }
  context.textBaseline = "middle";
  context.textAlign = "left";
  for (let level = EVERY_FL; (level * 100) / FEET < section.topM; level += EVERY_FL) {
    context.fillText(`${level}`, across + (small ? 3 : 5), y((level * 100) / FEET));
  }
  context.textBaseline = "bottom";
  context.fillText("NM", across + (small ? 3 : 5), height - (small ? 1 : 2));
}
