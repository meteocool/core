/**
 * A chase team's link, as the web map reads it.
 *
 *   https://<site>/chase#team=<team id>&watch=<watch key>
 *   https://<site>/chase#team=<team id>&join=<join key>
 *
 * The key is in the fragment, which no server is sent. The web map watches
 * with either: it never joins, which is the app's to do, and says so for a
 * join link. Once read, the key is taken out of the address bar, so it is
 * not in a screenshot or a copied address, and kept for the tab
 * (`CHASE_LINK_KEY` in sessionStorage), so a reload still watches. The team's
 * id stays in the fragment: it is what says the tab is still about the team.
 */

export interface ChaseLink {
  team: string;
  /** The watch key, or a join key, which watches as well. */
  key: string;
  kind: "watch" | "join";
}

export const CHASE_LINK_KEY = "chaseLink.v1";

/** The path the links name. The fragment is read on the map's own page too. */
export const CHASE_PATH = "/chase";

const TEAM_ID = /^[0-9a-f]{16}$/;
const KEY = /^[0-9a-f]{32}$/;

export const isTeamId = (value: unknown): value is string => typeof value === "string" && TEAM_ID.test(value);
export const isChaseKey = (value: unknown): value is string => typeof value === "string" && KEY.test(value);

/** The fragment's parts, without its `#`. */
const partsOf = (hash: string): URLSearchParams => new URLSearchParams(hash.replace(/^#/, ""));

/** The team a fragment names, key or no key; null when it names none. */
export function teamOfHash(hash: string): string | null {
  const team = partsOf(hash).get("team");
  return isTeamId(team) ? team : null;
}

/** The link in a fragment, or null when it is not one: a watch key wins over a join key. */
export function parseChaseLink(hash: string): ChaseLink | null {
  const parts = partsOf(hash);
  const team = parts.get("team");
  if (!isTeamId(team)) return null;
  const watch = parts.get("watch");
  if (isChaseKey(watch)) return { team, key: watch, kind: "watch" };
  const join = parts.get("join");
  if (isChaseKey(join)) return { team, key: join, kind: "join" };
  return null;
}

/** The fragment with the keys taken out and everything else as it was. */
export function withoutKeys(hash: string): string {
  const parts = partsOf(hash);
  parts.delete("watch");
  parts.delete("join");
  const rest = parts.toString();
  return rest ? `#${rest}` : "";
}

/** The fragment with nothing of a team in it. */
export function withoutTeam(hash: string): string {
  const parts = partsOf(hash);
  for (const name of ["team", "watch", "join"]) parts.delete(name);
  const rest = parts.toString();
  return rest ? `#${rest}` : "";
}

/** A kept link back, or null for anything that is not one. */
export function readKeptLink(text: string | null): ChaseLink | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Partial<ChaseLink> | null;
    if (!value || !isTeamId(value.team) || !isChaseKey(value.key)) return null;
    return { team: value.team, key: value.key, kind: value.kind === "join" ? "join" : "watch" };
  } catch {
    return null;
  }
}

/**
 * The link a page opened on `hash` watches: the fragment's own, or the one
 * kept for the tab while the fragment still names its team. A fragment that
 * names no team, or another, watches nothing kept.
 */
export function linkToWatch(hash: string, kept: string | null): ChaseLink | null {
  const fresh = parseChaseLink(hash);
  if (fresh) return fresh;
  const held = readKeptLink(kept);
  return held && held.team === teamOfHash(hash) ? held : null;
}
