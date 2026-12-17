/**
 * Whether a flight goes on meteoair's board, and which board.
 *
 * The board is the meteoair board API under the environment's API origin
 * (src/urls.ts), each environment its own board with its own Turnstile
 * widget. A build of a mode with none configured has no board: its flights
 * keep the cockpit's score alone.
 *
 * Small and free of the board's own code: Studio asks it before it loads
 * that code at all (lib/studio/flight/board/session.ts, loaded on take-off).
 */

/**
 * The widgets' sitekeys, public: one per environment, allowed only on that
 * environment's own site. A dev server gets Turnstile's test key, which
 * always passes and which only a local board accepts.
 */
export const BOARD_SITEKEYS: Readonly<Record<string, string>> = {
  next: "0x4AAAAAAGUggVX593a_DbQd",
  production: "0x4AAAAAAGUgglgtUH4D7O31",
};
export const TEST_SITEKEY = "1x00000000000000000000AA";

/** What a build is: its Vite mode, and whether it is a dev server. */
export interface BoardBuild {
  mode: string;
  dev: boolean;
}

/** The sitekey of the board this build's flights go on; null where they go on none. */
export function boardSitekey({ mode, dev }: BoardBuild): string | null {
  if (dev) return TEST_SITEKEY;
  return BOARD_SITEKEYS[mode] ?? null;
}

/**
 * Whether a flight taking off now goes on the board: one in this build's
 * own weather as it is now, its pilot flying with others (multiplayer.ts),
 * in an aircraft that flies with others (plan.ts, `PlanAircraft.multiplayer`):
 * the board's tracks and the other pilots' skies know the airliner only.
 * A flight through a past moment (a shared link's time, the archive's
 * window, the history's storm) has no board.
 */
export function boardFlight({ sitekey, pastWindow, multiplayer, aircraft = true }: {
  sitekey: string | null;
  /** Whether a past window is open on the map. */
  pastWindow: boolean;
  /** Whether the reader flies with others. */
  multiplayer: boolean;
  /** Whether the aircraft is one that flies with others. */
  aircraft?: boolean;
}): boolean {
  return Boolean(sitekey) && !pastWindow && multiplayer && aircraft;
}
