/**
 * The chase, between the page and the app it runs in.
 *
 * App to page, `window.meteocoolChase`: `setMode(on)` turns the solo pieces
 * of storm chasing mode on or off for this page load, whatever the reader's
 * setting says; `setTeam(team)` has the map draw the member's team. The page
 * draws it as a watcher, with the team's watch key: the member's one socket
 * is the app's, which does the sharing. An `auth` or a `shared` beside them,
 * which older apps hand over, is taken and not used.
 *
 * Page to app: the reader's saved places, whole, once loaded and on every
 * change, so the app's safe areas start from them; and where the reader
 * wants the team's pin, which the app sends (the point menu's entry).
 *
 * An app from before chase teams has none of the handlers, and nothing is
 * handed to it.
 */
import { savedPlaces } from "../savedPlaces";
import { postSavedPlaces } from "../nativeBridge";
import type { ChaseBridge } from "../nativeBridge";
import { isChaseKey, isTeamId } from "./link";
import { watchTeam } from "./watch";
import type { Watched } from "./watch";

/**
 * What `setTeam` was handed, as a team to watch; null for none, and for
 * anything that does not name a team and its watch key. `fallbackApi` is the
 * page's own API origin, for an app that names none.
 */
export function teamFromApp(value: unknown, fallbackApi: string): Watched | null {
  if (value === null || typeof value !== "object") return null;
  const { api, team, watch } = value as Record<string, unknown>;
  if (!isTeamId(team) || !isChaseKey(watch)) return null;
  return {
    api: typeof api === "string" && api.trim() ? api.trim() : fallbackApi,
    team,
    key: watch,
    source: "app",
    kind: "watch",
  };
}

/**
 * Define `window.meteocoolChase` and start handing over the saved places.
 * `setMode` is the app's part: this module does not know the settings.
 */
export function installChaseBridge(options: { api: string; setMode: (on: boolean) => void }): void {
  const bridge: ChaseBridge = {
    setMode: (on) => options.setMode(Boolean(on)),
    setTeam: (team) => watchTeam(teamFromApp(team, options.api)),
  };
  window.meteocoolChase = bridge;
  // At once with what is loaded, and again on every change.
  savedPlaces.subscribe((places) => { postSavedPlaces(places); });
}
