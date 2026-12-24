/**
 * The two ways the view from the ground is turned by hand (look.ts
 * `LookInput`): a drag over the picture, by a finger, a pen or a mouse, and
 * the arrow keys.
 */
import { dragged, keyed } from "./look";
import type { LookInput } from "./look";

/**
 * A drag over `surface`: the sky goes with the pointer. `lens` says how
 * much of it the picture's height holds, degrees, as it is when asked. One
 * pointer at a time: a second finger down is not a second drag.
 */
export const dragInput = (surface: HTMLElement, lens: () => number): LookInput => (change) => {
  let held: { id: number; x: number; y: number } | null = null;
  const down = (event: PointerEvent) => {
    if (held || (event.pointerType === "mouse" && event.button !== 0)) return;
    held = { id: event.pointerId, x: event.clientX, y: event.clientY };
    surface.setPointerCapture?.(event.pointerId);
  };
  const move = (event: PointerEvent) => {
    if (!held || event.pointerId !== held.id) return;
    const [dx, dy] = [event.clientX - held.x, event.clientY - held.y];
    held = { ...held, x: event.clientX, y: event.clientY };
    if (dx || dy) change(dragged(dx, dy, lens(), surface.clientHeight));
  };
  const up = (event: PointerEvent) => {
    if (held && event.pointerId === held.id) held = null;
  };
  surface.addEventListener("pointerdown", down);
  surface.addEventListener("pointermove", move);
  surface.addEventListener("pointerup", up);
  surface.addEventListener("pointercancel", up);
  return () => {
    surface.removeEventListener("pointerdown", down);
    surface.removeEventListener("pointermove", move);
    surface.removeEventListener("pointerup", up);
    surface.removeEventListener("pointercancel", up);
  };
};

/**
 * The arrow keys, wherever on the page they are pressed, and Home: but for
 * in a field that types, or with a key held that makes them something else.
 */
export const keyInput = (target: Window | HTMLElement = window): LookInput => (change) => {
  const pressed = (event: Event) => {
    const key = event as KeyboardEvent;
    if (key.defaultPrevented || key.altKey || key.ctrlKey || key.metaKey) return;
    if ((key.target as HTMLElement | null)?.closest?.("input, select, textarea, [contenteditable]")) return;
    const turn = keyed(key.key, key.shiftKey);
    if (!turn) return;
    key.preventDefault();
    change(turn);
  };
  target.addEventListener("keydown", pressed);
  return () => target.removeEventListener("keydown", pressed);
};
