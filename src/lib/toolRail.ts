/**
 * The tool rail (components/ToolRail.svelte): the radar map's tools, and its
 * products once they are offered there (features.ts), in a panel of their
 * own, on a screen with room for one. Each has another way in, which a reader
 * has to know of: a pill in the player, a long press, a radar's mark, a
 * switch in the settings.
 *
 * What it offers and where it fits is decided here, from plain values, so
 * the unit tests can hold it; the panel draws it and does what is pressed.
 */

/** The rail's tools, in its order, under the products. */
export type RailTool = "section" | "measure" | "inspect" | "beside" | "radar" | "lightning" | "motion";

/** The weakest echoes "Show from" offers to draw from, in dBZ, null for all: light rain, heavy rain, a storm's core. */
export const ECHO_FLOORS: readonly (number | null)[] = [null, 20, 35, 45];

/** As faint as the reader can make the radar: under this it would read as out of date, or as gone. */
export const WEAKEST_RADAR = 0.3;

/** The player's speeds, as multiples of its usual one, in the order its button goes through them. */
export const PLAYBACK_SPEEDS: readonly number[] = [0.5, 1, 2];

/** The speed after this one, round again after the last. */
export function nextSpeed(speed: number): number {
  return PLAYBACK_SPEEDS[(PLAYBACK_SPEEDS.indexOf(speed) + 1) % PLAYBACK_SPEEDS.length];
}

/** What the rail's tools depend on. */
export interface RailFacts {
  /** Whether a cross-section can be drawn at the time on screen (`windowHasSections`). */
  sectionsKept: boolean;
  /** Whether the map is over the United States, whose radars no section reads. */
  unitedStates: boolean;
  /** Whether the radar's values can be read off the map (`drawsFrames` in layers/radarFrames.ts). */
  readable: boolean;
  /** Whether there is room for a second map (`splitFits` in lib/sideBySide.ts). */
  twoFit: boolean;
}

/**
 * The tools to offer, in order. One that could not work here is left out, as
 * the point menu leaves out its entry; one with nothing to show just now, as
 * Lightning on a quiet day, stays and is greyed.
 */
export function railTools({ sectionsKept, unitedStates, readable, twoFit }: RailFacts): RailTool[] {
  const tools: RailTool[] = ["section", "measure", "inspect", "beside", "radar", "lightning", "motion"];
  // A second map is drawn by the frame layer alone, as the values are read from it.
  const works: Partial<Record<RailTool, boolean>> = {
    section: sectionsKept && !unitedStates, inspect: readable, beside: readable && twoFit,
  };
  return tools.filter((tool) => works[tool] ?? true);
}

/** The narrowest screen with a rail: a small tablet held upright. */
export const RAIL_MIN_WIDTH = 700;
/** The least height it takes: a small laptop's window, which a phone on its side is short of. */
export const RAIL_MIN_HEIGHT = 600;
/** In the apps, whose own buttons stand above it. */
export const RAIL_MIN_HEIGHT_APP = 700;

/** Whether a page of this size has room for the rail. */
export function railFits(width: number, height: number, inApp: boolean): boolean {
  return width >= RAIL_MIN_WIDTH && height >= (inApp ? RAIL_MIN_HEIGHT_APP : RAIL_MIN_HEIGHT);
}

/** Where the rail is on the page, for what is placed on the map to keep clear of; null with none shown. */
export function railBox(): DOMRect | null {
  const box = document.querySelector(".tool-rail")?.getBoundingClientRect();
  return box && box.width > 0 ? box : null;
}
