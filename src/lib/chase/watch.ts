/**
 * The chase team the web map is watching, end to end: which team, the
 * socket it is heard on, what it has said, and, for a member's own app, the
 * other teams on the shared map.
 *
 * Two ways in. A link opened in a browser (lib/chase/link.ts), for someone
 * at home; and the app the page runs in naming its member's team
 * (lib/chase/bridge.ts), so the map in its web view draws it. Either way the
 * page is a watcher: it says hello with a key and from then on listens. It
 * never joins, and never sends a position, a status or a pin.
 *
 * The shared map is asked for only with a member's `auth`, which only the
 * app can hand over: a browser on a link has none and never opens it.
 */
import { get, writable } from "svelte/store";
import { applyFrame } from "./team";
import type { TeamView } from "./team";
import { browserDeps, openLive } from "./live";
import type { Live, LiveDeps, LiveStatus } from "./live";
import {
  fieldHello, fieldSocketUrl, parseFieldFrame, parseTeamFrame, socketBase, teamSocketUrl, watchHello,
} from "./wire";
import type { FieldTeam } from "./wire";

export interface Watched {
  /** The API's origin, or empty for the page's own. */
  api: string;
  team: string;
  /** The watch key, or a join key. */
  key: string;
  /** A member's `<member id>.<credential>`, from the app alone: for the shared map, and nothing else. */
  auth: string | null;
  /** Whether the team is on the shared map, where whoever named the team says; null when they do not. */
  shared: boolean | null;
  /** A link someone opened, or the app the page runs in. */
  source: "link" | "app";
  /** What kind of link it was: a join link is told that joining is the app's. */
  kind: "watch" | "join";
}

/** The team being watched; null for none. */
export const chaseWatched = writable<Watched | null>(null);
/** What it has said so far; null before its first answer. */
export const chaseTeam = writable<TeamView | null>(null);
/** How its socket stands; null while none is watched. */
export const chaseStatus = writable<LiveStatus | null>(null);
/** The other teams on the shared map; empty unless a member's app is on it. */
export const chaseField = writable<FieldTeam[]>([]);

let deps: LiveDeps = browserDeps();
let page = (): { protocol: string; host: string } => window.location;
let team: Live | null = null;
let field: Live | null = null;
/** Whether the shared map turned the member away: not asked again until the team changes. */
let fieldRefused = false;

/** For the tests: a socket and a clock of their own. */
export function useChaseDeps(next: LiveDeps, at: () => { protocol: string; host: string }): void {
  deps = next;
  page = at;
}

function closeField(): void {
  field?.close();
  field = null;
  if (get(chaseField).length) chaseField.set([]);
}

/**
 * Whether the shared map is asked for: a member's auth in hand, and the team
 * on it as far as anyone has said. A watcher is not told whether the team is
 * shared; the app hands over an auth only while it is, so with no word
 * against it the API is asked, and refuses a member whose team is not on it.
 */
export function wantsField(watched: Watched | null, view: TeamView | null): boolean {
  if (!watched?.auth || !view) return false;
  return (view.team.shared ?? watched.shared) !== false;
}

function followField(): void {
  const watched = get(chaseWatched);
  if (!wantsField(watched, get(chaseTeam))) {
    closeField();
    return;
  }
  if (field || fieldRefused || !watched?.auth) return;
  field = openLive({
    url: fieldSocketUrl(socketBase(watched.api, page())),
    hello: fieldHello(watched.team, watched.auth),
    deps,
    onFrame: (frame) => {
      const teams = parseFieldFrame(frame);
      if (teams) chaseField.set(teams);
      return teams !== null;
    },
    onStatus: (status) => {
      // What was last heard is not where anyone is now.
      if (status.state !== "live" && get(chaseField).length) chaseField.set([]);
      if (status.state === "ended") {
        field = null;
        fieldRefused = true;
      }
    },
  });
}

/** Watch a team, or none: whatever was watched before is let go. */
export function watchTeam(next: Watched | null): void {
  team?.close();
  team = null;
  fieldRefused = false;
  closeField();
  chaseTeam.set(null);
  chaseStatus.set(null);
  chaseWatched.set(next);
  if (!next) return;
  team = openLive({
    url: teamSocketUrl(socketBase(next.api, page()), next.team),
    hello: watchHello(next.key),
    deps,
    onFrame: (frame) => {
      const parsed = parseTeamFrame(frame);
      if (!parsed) return false;
      const view = applyFrame(get(chaseTeam), parsed);
      chaseTeam.set(view);
      if (parsed.type === "team") {
        // The team changed, and with it perhaps whether it is on the shared map.
        fieldRefused = false;
        followField();
      }
      return view !== null;
    },
    onStatus: (status) => {
      chaseStatus.set(status);
      if (status.state === "ended") {
        team = null;
        closeField();
      }
    },
  });
}
