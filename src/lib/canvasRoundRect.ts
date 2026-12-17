/**
 * Trace a rounded-rectangle path without `CanvasRenderingContext2D.prototype.roundRect`,
 * which older browsers (notably Safari / iOS 15.4) lack.
 */
export function roundRectPath(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  context.beginPath();
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return;
  }
  const safeRadius = typeof radius === "number" && Number.isFinite(radius) && radius > 0
    ? Math.min(radius, width / 2, height / 2)
    : 0;
  context.moveTo(x + safeRadius, y);
  context.arcTo(x + width, y, x + width, y + height, safeRadius);
  context.arcTo(x + width, y + height, x, y + height, safeRadius);
  context.arcTo(x, y + height, x, y, safeRadius);
  context.arcTo(x, y, x + width, y, safeRadius);
  context.closePath();
}
