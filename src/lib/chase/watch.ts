/**
 * The chase team the web map is watching, end to end: which team, the
 * socket it is heard on and what it has said; and the public map of chasers,
 * the teams that chose to be on it.
 *
 * Two ways in to a team. A link opened in a browser (lib/chase/link.ts), for
 * someone at home; and the app the page runs in naming its member's team
 * (lib/chase/bridge.ts), so the map in its web view draws it. Either way the
 * page is a watcher: it says hello with a key and from then on listens. It
 * never joins, and never sends a position, a status, a pin or a sighting.
 *
 * The public map needs no key. It is listened to while the page has a
 * reason to (storm chasing mode on, or a team drawn) and the reader has not
 * switched the other chasers off; with a team drawn, the hello names it, so
 * that it is left out of what is sent and not drawn twice.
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
/** The teams on the public map; empty while it is not listened to. */
export const chaseField = writable<FieldTeam[]>([]);

/** What the page itself wants of the public map: the reader's switch, and whether their chasing mode is on. */
export interface FieldWish {
  /** The API's origin for a page that watches no team; empty for the page's own. */
  api: string;
  /** The reader's "other chasers" switch. */
  others: boolean;
  /** Whether storm chasing mode is on. */
  mode: boolean;
}

let deps: LiveDeps = browserDeps();
let page = (): { protocol: string; host: string } => window.location;
let team: Live | null = null;
let field: Live | null = null;
/** What the open public map's socket was opened as: its address and hello. */
let fieldKey: string | null = null;
/** A key the API ended for good: not opened again until something about it changes. */
let fieldEnded: string | null = null;
let wish: FieldWish = { api: "", others: false, mode: false };

/** For the tests: a socket and a clock of their own. */
export function useChaseDeps(next: LiveDeps, at: () => { protocol: string; host: string }): void {
  deps = next;
  page = at;
}

function closeField(): void {
  field?.close();
  field = null;
  fieldKey = null;
  if (get(chaseField).length) chaseField.set([]);
}

/** Whether the public map is listened to: the switch on, and chasing mode on or a team drawn. */
export function wantsField(wanted: FieldWish, watched: Watched | null): boolean {
  return wanted.others && (wanted.mode || watched !== null);
}

function followField(): void {
  const watched = get(chaseWatched);
  if (!wantsField(wish, watched)) {
    fieldEnded = null;
    closeField();
    return;
  }
  const url = fieldSocketUrl(socketBase(watched?.api ?? wish.api, page()));
  const hello = fieldHello(watched?.team ?? null);
  const key = `${url} ${hello}`;
  if (key === fieldKey || key === fieldEnded) return;
  closeField();
  fieldKey = key;
  field = openLive({
    url,
    hello,
    deps,
    onFrame: (frame) => {
      const teams = parseFieldFrame(frame);
      if (teams) chaseField.set(teams);
      return teams !== null;
    },
    onStatus: (status) => {
      if (fieldKey !== key) return;
      // What was last heard is not where anyone is now.
      if (status.state !== "live" && get(chaseField).length) chaseField.set([]);
      if (status.state === "ended") {
        field = null;
        fieldKey = null;
        fieldEnded = key;
      }
    },
  });
}

/** Say what the page wants of the public map; it is opened, kept or closed to match. */
export function wishField(next: FieldWish): void {
  wish = next;
  followField();
}

/** Watch a team, or none: whatever was watched before is let go. */
export function watchTeam(next: Watched | null): void {
  team?.close();
  team = null;
  chaseTeam.set(null);
  chaseStatus.set(null);
  chaseWatched.set(next);
  // With a team, or without the one before: the public map's hello says which to leave out.
  followField();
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
      return view !== null;
    },
    onStatus: (status) => {
      chaseStatus.set(status);
      if (status.state === "ended") team = null;
    },
  });
}
