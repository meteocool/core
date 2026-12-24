/**
 * A chase team as the web map holds it while it watches: the team, where
 * each member was last and whether they still share, each one's status, and
 * the pin. Changed only by the frames of the team's socket (lib/chase/wire.ts).
 *
 * A member is somewhere only while they chase. `stopped` leaves their last
 * position on the map as a stale one; `gone` takes it away. A member the
 * roster no longer has is forgotten with everything about them.
 *
 * Pure: `applyFrame` returns a new view and leaves the old one as it was.
 */
import type { Limits, MemberState, MemberStatus, Sighting, Team, TeamFrame, TeamMember, TeamPin } from "./wire";

/** A team's newest sightings are kept, this many; older ones are dropped. */
export const SIGHTINGS_MOST = 100;

export interface MemberView extends TeamMember {
  /** The status the member set; null for none said. */
  status: MemberStatus | null;
  /** Where they were last; null while they share nothing, and once they are gone. */
  at: MemberState | null;
  /** Whether that position is from before they stopped sharing. */
  stale: boolean;
}

export interface TeamView {
  team: Team;
  limits: Limits | null;
  /** The roster's members, in its order. */
  members: MemberView[];
  pin: TeamPin | null;
  /** What members saw falling, newest first; a member no longer in the team keeps theirs until the API takes it back. */
  sightings: Sighting[];
}

/** The newest hundred, newest first, each id once. */
function kept(sightings: readonly Sighting[]): Sighting[] {
  const seen = new Set<string>();
  return [...sightings].sort((a, b) => b.t - a.t).filter((sighting) => !seen.has(sighting.id) && seen.add(sighting.id)).slice(0, SIGHTINGS_MOST);
}

/**
 * The view without the sightings whose time is over: the API says nothing
 * when one ends, so it is dropped by its own time and the limit the API gave.
 * The same view back when none has ended.
 */
export function withoutOldSightings(view: TeamView | null, now: number): TeamView | null {
  const lasts = view?.limits?.sightingForMs;
  if (!view || lasts === null || lasts === undefined) return view;
  const fresh = view.sightings.filter((sighting) => sighting.t + lasts > now);
  return fresh.length === view.sightings.length ? view : { ...view, sightings: fresh };
}

const blank = (member: TeamMember): MemberView => ({ ...member, status: null, at: null, stale: false });

/** The roster's members, each with what was known of them before. */
function withRoster(team: Team, known: readonly MemberView[]): MemberView[] {
  const before = new Map(known.map((member) => [member.id, member]));
  return team.members.map((member) => ({ ...(before.get(member.id) ?? blank(member)), ...member }));
}

const change = (view: TeamView, id: string, edit: (member: MemberView) => MemberView): TeamView => (
  view.members.some((member) => member.id === id)
    ? { ...view, members: view.members.map((member) => (member.id === id ? edit(member) : member)) }
    : view
);

/**
 * The view after a frame. Null before the first `team` frame: nothing else
 * means anything until the team is known. A frame about a member the roster
 * does not have changes nothing.
 */
export function applyFrame(view: TeamView | null, frame: TeamFrame): TeamView | null {
  if (frame.type === "team") {
    // The answer to hello is the whole truth: positions and statuses from before it are dropped.
    const whole = frame.states !== null;
    let members = withRoster(frame.team, whole ? [] : view?.members ?? []);
    if (frame.statuses) {
      const statuses = frame.statuses;
      members = members.map((member) => ({ ...member, status: statuses[member.id] ?? (whole ? null : member.status) }));
    }
    if (frame.states) {
      const states = new Map(frame.states.map((state) => [state.member, state]));
      members = members.map((member) => {
        const at = states.get(member.id) ?? null;
        return { ...member, at, stale: at?.stopped ?? false };
      });
    }
    return {
      team: frame.team,
      limits: frame.limits ?? view?.limits ?? null,
      members,
      pin: frame.team.pin,
      sightings: frame.sightings ? kept(frame.sightings) : view?.sightings ?? [],
    };
  }
  if (!view) return null;
  switch (frame.type) {
    case "state":
      // An older position than the one held, arriving late, is not a step back.
      return change(view, frame.state.member, (member) => (
        member.at && !member.stale && member.at.t > frame.state.t ? member : { ...member, at: frame.state, stale: false }
      ));
    case "stopped":
      return change(view, frame.member, (member) => ({ ...member, stale: member.at !== null }));
    case "gone":
      return change(view, frame.member, (member) => ({ ...member, at: null, stale: false }));
    case "status":
      return change(view, frame.member, (member) => ({ ...member, status: frame.status }));
    case "pin":
      return { ...view, pin: frame.pin, team: { ...view.team, pin: frame.pin } };
    case "sighting":
      return { ...view, sightings: kept([frame.sighting, ...view.sightings.filter((one) => one.id !== frame.sighting.id)]) };
    case "sighting-gone":
      return view.sightings.some((one) => one.id === frame.id) ? { ...view, sightings: view.sightings.filter((one) => one.id !== frame.id) } : view;
    default:
      return view;
  }
}

/** Every place a team has on the map, as [lon, lat]: its members' and its pin's. */
export function placesOf(view: TeamView | null): Array<[number, number]> {
  if (!view) return [];
  const places = view.members.flatMap((member): Array<[number, number]> => (member.at ? [[member.at.lon, member.at.lat]] : []));
  if (view.pin) places.push([view.pin.lon, view.pin.lat]);
  return places;
}

/**
 * What a member's row says of them: the status they set, unless they have
 * stopped sharing or share nothing, which a watcher needs to know first.
 */
export type MemberSaid = MemberStatus | "stale" | "quiet";

export function saidOf(member: MemberView): MemberSaid {
  if (!member.at) return member.status && member.status !== "chasing" ? member.status : "quiet";
  if (member.stale) return member.status && member.status !== "chasing" ? member.status : "stale";
  return member.status ?? "chasing";
}
