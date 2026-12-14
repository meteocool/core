/**
 * Whether the reader flies with others: on meteoair's board and in its
 * airspace, or alone. Asked in the flight's plan
 * (components/studio/flight/Preflight.svelte), on unless they turned it off.
 *
 * Off, a flight loads nothing of the board's: not its code, not Turnstile's
 * script, and asks nothing of its servers (config.ts, `boardFlight`). A
 * flight through a past moment is alone whatever is chosen here; the choice
 * is kept for the next live one.
 */
import { writable } from "svelte/store";

/** Set where the reader turned multiplayer off: kept for the next visit too. */
export const ALONE_KEY = "meteoair.alone";

function storedChoice(): boolean {
  try {
    return localStorage.getItem(ALONE_KEY) !== "1";
  } catch {
    return true;
  }
}

/** Whether the reader wants their live flights to be multiplayer. */
export const multiplayerChosen = writable(storedChoice());

/** Fly with others, or alone; remembered. */
export function chooseMultiplayer(on: boolean): void {
  multiplayerChosen.set(on);
  try {
    if (on) localStorage.removeItem(ALONE_KEY);
    else localStorage.setItem(ALONE_KEY, "1");
  } catch {
    // Storage blocked: for this visit only.
  }
}
