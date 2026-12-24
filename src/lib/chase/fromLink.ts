/**
 * Watching the team of the link the page was opened with (lib/chase/link.ts).
 *
 * The key is read from the fragment, kept for the tab and taken out of the
 * address bar; the team's id stays there. A fragment that changes under an
 * open page, a link pasted into the tab, is read the same way.
 */
import { get } from "svelte/store";
import { CHASE_LINK_KEY, linkToWatch, parseChaseLink, withoutKeys, withoutTeam } from "./link";
import type { ChaseLink } from "./link";
import { chaseWatched, watchTeam } from "./watch";

function kept(): string | null {
  try {
    return sessionStorage.getItem(CHASE_LINK_KEY);
  } catch {
    return null;
  }
}

/** Keep the link for the tab. False where there is no keeping it: the key then stays in the address. */
function keep(link: ChaseLink): boolean {
  try {
    sessionStorage.setItem(CHASE_LINK_KEY, JSON.stringify(link));
    return sessionStorage.getItem(CHASE_LINK_KEY) !== null;
  } catch {
    return false;
  }
}

function setHash(hash: string): void {
  const { pathname, search } = window.location;
  try {
    window.history.replaceState(window.history.state, "", `${pathname}${search}${hash}`);
  } catch {
    // A sandboxed frame: the address stays as it was.
  }
}

function read(api: string): void {
  const hash = window.location.hash;
  const link = linkToWatch(hash, kept());
  const watched = get(chaseWatched);
  if (!link) {
    // The fragment names no team any more: a link's team is let go, an app's is not the fragment's to end.
    if (watched?.source === "link") watchTeam(null);
    return;
  }
  // Out of the address bar only once it is safe somewhere a reload finds it.
  if (parseChaseLink(hash) && keep(link)) setHash(withoutKeys(hash));
  if (watched?.source === "link" && watched.team === link.team && watched.key === link.key) return;
  watchTeam({ api, team: link.team, key: link.key, auth: null, shared: null, source: "link", kind: link.kind });
}

/** Watch the link's team now, and whenever the fragment changes. `api` is the page's own API origin. */
export function watchFromLink(api: string): void {
  read(api);
  window.addEventListener("hashchange", () => read(api));
}

/** Stop watching the link's team: forgotten for the tab, and out of the address. */
export function stopWatchingLink(): void {
  try {
    sessionStorage.removeItem(CHASE_LINK_KEY);
  } catch {
    // Nothing was kept there.
  }
  setHash(withoutTeam(window.location.hash));
  watchTeam(null);
}
