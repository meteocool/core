import { get } from "svelte/store";
import { pointMenuAt } from "../stores";
import { selectedFlightTrack } from "./studio/flightTracks";
import { hasOpenModal } from "./modalDialog";

/**
 * What the last press on the page began as, for the map to know which taps
 * ask about the place under them.
 *
 * A tap on plain map opens that point's precipitation. A tap is also how a
 * menu, a note or a card is put away, and how a gliding map is stopped, and
 * neither of those is a question. By the time OpenLayers reports the tap (it
 * waits out a second one, for the double-tap zoom) the menu is long gone, so
 * what was open is read as the press begins, before anything closes on it.
 */
export interface MapPress {
  /** It put nothing away and stopped nothing, so its tap may ask about the place. */
  plain: boolean;
  /** It was held, or right-clicked, and the point menu answered it: its release is not a tap. */
  held: boolean;
}

/**
 * What a tap elsewhere puts away: a popup its control says it has open, the
 * stations' note (`data-closes-on-escape`), a bar pulled aside
 * (`data-closes-on-tap`). The point menu and the flight's card are stores.
 */
const PUT_AWAY = "[aria-haspopup][aria-expanded='true'], [data-closes-on-escape], [data-closes-on-tap]";

let press: MapPress = { plain: true, held: false };

/** The press under way, or the last one: its own object, so a tap can keep it past the next press. */
export const currentPress = (): MapPress => press;

/** The press under way has had its answer in the point menu. */
export function pressAnswered(): void {
  press.held = true;
}

const putsSomethingAway = (): boolean => get(pointMenuAt) !== null
  || get(selectedFlightTrack) !== null
  || hasOpenModal()
  || document.querySelector(PUT_AWAY) !== null;

/**
 * Follow the page's presses; `gliding` says whether the map on screen is
 * moving by itself. Called before any component mounts: what closes on an
 * outside press listens in the same phase, and has to come after this.
 */
export function watchPresses(gliding: () => boolean): () => void {
  const onDown = (event: PointerEvent) => {
    // A second finger makes a pinch, which OpenLayers reports no tap for.
    if (!event.isPrimary) return;
    press = { plain: !gliding() && !putsSomethingAway(), held: false };
  };
  window.addEventListener("pointerdown", onDown, true);
  return () => window.removeEventListener("pointerdown", onDown, true);
}
