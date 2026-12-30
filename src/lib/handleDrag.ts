import DragPan from "ol/interaction/DragPan";
import { toLonLat } from "ol/proj";
import type { Map as OlMap } from "ol";

/**
 * Dragging the two ends of a line the reader drew on the flat map: a
 * cross-section's (SectionManager.ts), a measured one's (MeasureManager.ts).
 * A press on an end takes hold of it instead of panning the map.
 */

export type LineEnd = "from" | "to";

export interface EndDrag {
  /** Which end is under a pixel of the map, if either is there to be taken. */
  endAt(pixel: [number, number]): LineEnd | null;
  /** An end was taken hold of. */
  take(): void;
  /** The end held is now here. */
  move(end: LineEnd, to: [number, number]): void;
  /** It was let go. */
  drop?(): void;
}

/** Let `drag`'s ends be dragged on `map`, until the returned function is called. */
export function dragEnds(map: OlMap, drag: EndDrag): () => void {
  const viewport = map.getViewport();
  const pan = map.getInteractions().getArray().find((candidate) => candidate instanceof DragPan) as DragPan | undefined;
  let held: LineEnd | null = null;

  const onDown = (event: PointerEvent) => {
    if (event.button > 0 || !event.isPrimary) return;
    const end = drag.endAt(map.getEventPixel(event) as [number, number]);
    if (!end) return;
    held = end;
    pan?.setActive(false);
    viewport.setPointerCapture?.(event.pointerId);
    drag.take();
    event.preventDefault();
    event.stopPropagation();
  };
  const onMove = (event: PointerEvent) => {
    if (!held) return;
    drag.move(held, toLonLat(map.getEventCoordinate(event)) as [number, number]);
    event.preventDefault();
    event.stopPropagation();
  };
  const onUp = (event: PointerEvent) => {
    if (!held) return;
    held = null;
    drag.drop?.();
    pan?.setActive(true);
    viewport.releasePointerCapture?.(event.pointerId);
    event.stopPropagation();
  };

  viewport.addEventListener("pointerdown", onDown, true);
  viewport.addEventListener("pointermove", onMove, true);
  viewport.addEventListener("pointerup", onUp, true);
  viewport.addEventListener("pointercancel", onUp, true);
  return () => {
    viewport.removeEventListener("pointerdown", onDown, true);
    viewport.removeEventListener("pointermove", onMove, true);
    viewport.removeEventListener("pointerup", onUp, true);
    viewport.removeEventListener("pointercancel", onUp, true);
  };
}
