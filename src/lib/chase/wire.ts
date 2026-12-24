/**
 * What the chase API sends and takes on its two sockets, under
 * `<API origin>/v3/chase`: text frames of JSON.
 *
 * - A team's socket, `/teams/<id>/live`: the web map says hello with the
 *   team's watch key (or its join key, which watches as well) and from then
 *   on only listens: the team, each member's position as it comes, who has
 *   stopped sharing and who is gone, each member's status, the team's pin.
 *   A member removed from the team is heard as gone, then the roster without them.
 * - The public map's socket, `/field`, which anyone may listen to: the teams
 *   that chose to be on it, each with its members' positions and headings,
 *   some of them only roughly. A team's sightings come on its own socket.
 *
 * A frame is read a field at a time: one that is not what it should be is
 * dropped whole, and a type this page does not know is ignored, so a newer
 * API does not break an older page.
 */

/** The frames are at most this long; a longer one is not the API's. */
export const FRAME_MOST_BYTES = 16_384;

export type MemberStatus = "chasing" | "stopped" | "sheltering" | "home";
const STATUSES: readonly string[] = ["chasing", "stopped", "sheltering", "home"];

export interface TeamMember {
  id: string;
  name: string;
  /** An index into the palette (lib/chase/palette.ts). */
  colour: number;
}

export interface TeamPin {
  lat: number;
  lon: number;
  label: string | null;
  /** The member who set it. */
  by: string | null;
  t: number | null;
}

/** A team as a watcher is sent it: no links. */
export interface Team {
  id: string;
  name: string;
  colour: number;
  /** Whether the team is on the shared map; null when the API does not say, as it does not to a watcher. */
  shared: boolean | null;
  members: TeamMember[];
  pin: TeamPin | null;
}

/** Where a member is, which way it points and how fast it goes. */
export interface MemberState {
  member: string;
  lat: number;
  lon: number;
  /** Degrees clockwise from north; null when the phone does not know. */
  heading: number | null;
  /** Metres a second. */
  speed: number | null;
  /** When, ms since the epoch, by the sender's clock. */
  t: number;
  /** Whether the member had already stopped sharing: the answer to hello lists those with when they stopped. */
  stopped: boolean;
}

export interface Limits {
  stateEveryMs: number;
  stillEveryMs: number;
  /** How long after a member stopped its last position is kept. */
  goneAfterMs: number;
  /** How long a sighting is shown; null when the API does not say. */
  sightingForMs: number | null;
}

/** What a member saw falling where they stood. */
export type Falling = "nothing" | "drizzle" | "rain" | "hail" | "snow";
const FALLING: readonly string[] = ["nothing", "drizzle", "rain", "hail", "snow"];

export interface Sighting {
  id: string;
  member: string;
  lat: number;
  lon: number;
  falling: Falling;
  /** The hailstones' size, mm; null unless hail fell. */
  hailMm: number | null;
  /** When, ms since the epoch, by the API's clock. */
  t: number;
}

export type TeamFrame =
  /** The answer to hello, with everything; and later, the team alone whenever it changes. */
  | {
    type: "team";
    team: Team;
    /** Present in the answer to hello only. */
    limits: Limits | null;
    states: MemberState[] | null;
    statuses: Record<string, MemberStatus> | null;
    sightings: Sighting[] | null;
  }
  | { type: "state"; state: MemberState }
  | { type: "stopped"; member: string; t: number | null }
  | { type: "gone"; member: string }
  | { type: "status"; member: string; status: MemberStatus }
  | { type: "pin"; pin: TeamPin | null }
  /** A sighting filed, or one taken back. */
  | { type: "sighting"; sighting: Sighting }
  | { type: "sighting-gone"; id: string };

/** A member of a team on the public map. */
export interface FieldMember {
  lat: number;
  lon: number;
  heading: number | null;
  /**
   * Whether that is where they are. False for one shown only roughly: the
   * position is the middle of an area about two kilometres across, and the
   * heading the nearest of eight compass points.
   */
  exact: boolean;
}

/** The size of that area, as a radius on the ground, m. */
export const ROUGH_RADIUS_M = 1000;

/** A team on the public map: a name, a colour, and where its chasing members are. */
export interface FieldTeam {
  /** Eight hex digits that name the team for as long as it is on the map; not its id. */
  tag: string;
  name: string;
  colour: number;
  members: FieldMember[];
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const numberOrNull = (value: unknown): number | null => (finite(value) ? value : null);
const placed = (lat: unknown, lon: unknown): boolean => finite(lat) && finite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
const colourOf = (value: unknown): number => (finite(value) ? Math.trunc(value) : 0);
/** A heading as degrees 0 to 360, whatever turn it was sent as. */
const headingOf = (value: unknown): number | null => (finite(value) ? ((value % 360) + 360) % 360 : null);

function json(frame: string): Json | null {
  if (typeof frame !== "string" || frame.length > FRAME_MOST_BYTES) return null;
  try {
    const value: unknown = JSON.parse(frame);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

function pinOf(value: unknown): TeamPin | null {
  if (!isObject(value) || !placed(value.lat, value.lon)) return null;
  return {
    lat: value.lat as number,
    lon: value.lon as number,
    label: text(value.label) ? value.label : null,
    by: text(value.by) ? value.by : null,
    t: numberOrNull(value.t),
  };
}

function teamOf(value: unknown): Team | null {
  if (!isObject(value) || !text(value.id) || typeof value.name !== "string" || !Array.isArray(value.members)) return null;
  const seen = new Set<string>();
  const members = value.members.flatMap((member): TeamMember[] => {
    if (!isObject(member) || !text(member.id) || seen.has(member.id)) return [];
    seen.add(member.id);
    return [{ id: member.id, name: typeof member.name === "string" ? member.name : "", colour: colourOf(member.colour) }];
  });
  return {
    id: value.id,
    name: value.name,
    colour: colourOf(value.colour),
    shared: typeof value.shared === "boolean" ? value.shared : null,
    members,
    pin: pinOf(value.pin),
  };
}

function stateOf(value: unknown): MemberState | null {
  if (!isObject(value) || !text(value.member) || !placed(value.lat, value.lon) || !finite(value.t)) return null;
  return {
    member: value.member,
    lat: value.lat as number,
    lon: value.lon as number,
    heading: headingOf(value.heading),
    speed: finite(value.speed) && value.speed >= 0 ? value.speed : null,
    t: value.t,
    stopped: value.stopped === true || finite(value.stopped),
  };
}

function limitsOf(value: unknown): Limits | null {
  if (!isObject(value)) return null;
  const { state_every_ms: every, still_every_ms: still, gone_after_ms: gone } = value;
  if (!finite(every) || !finite(still) || !finite(gone)) return null;
  return { stateEveryMs: every, stillEveryMs: still, goneAfterMs: gone, sightingForMs: finite(value.sighting_for_ms) ? value.sighting_for_ms : null };
}

function sightingOf(value: unknown): Sighting | null {
  if (!isObject(value) || !text(value.id) || !text(value.member) || !placed(value.lat, value.lon) || !finite(value.t)) return null;
  if (typeof value.falling !== "string" || !FALLING.includes(value.falling)) return null;
  const falling = value.falling as Falling;
  return {
    id: value.id,
    member: value.member,
    lat: value.lat as number,
    lon: value.lon as number,
    falling,
    hailMm: falling === "hail" && finite(value.hail_mm) && value.hail_mm > 0 ? value.hail_mm : null,
    t: value.t,
  };
}

function statusesOf(value: unknown): Record<string, MemberStatus> {
  const out: Record<string, MemberStatus> = {};
  if (!isObject(value)) return out;
  for (const [member, status] of Object.entries(value)) {
    if (typeof status === "string" && STATUSES.includes(status)) out[member] = status as MemberStatus;
  }
  return out;
}

/** A frame of a team's socket, or null for one that is malformed or of a type not known here. */
export function parseTeamFrame(frame: string): TeamFrame | null {
  const value = json(frame);
  if (!value) return null;
  switch (value.type) {
    case "team": {
      const team = teamOf(value.team);
      if (!team) return null;
      // The answer to hello carries the states; a later change of the team does not.
      const whole = Array.isArray(value.states);
      return {
        type: "team",
        team,
        limits: limitsOf(value.limits),
        states: whole ? (value.states as unknown[]).flatMap((state) => stateOf(state) ?? []) : null,
        statuses: whole || isObject(value.statuses) ? statusesOf(value.statuses) : null,
        sightings: Array.isArray(value.sightings) ? value.sightings.flatMap((sighting) => sightingOf(sighting) ?? [])
          : whole ? [] : null,
      };
    }
    case "state": {
      const state = stateOf(value);
      return state ? { type: "state", state: { ...state, stopped: false } } : null;
    }
    case "stopped":
      return text(value.member) ? { type: "stopped", member: value.member, t: numberOrNull(value.t) } : null;
    case "gone":
      return text(value.member) ? { type: "gone", member: value.member } : null;
    case "status":
      return text(value.member) && typeof value.status === "string" && STATUSES.includes(value.status)
        ? { type: "status", member: value.member, status: value.status as MemberStatus }
        : null;
    case "pin": {
      // Always under `pin`: the pin, or null for none.
      if (value.pin === null) return { type: "pin", pin: null };
      const pin = pinOf(value.pin);
      return pin ? { type: "pin", pin } : null;
    }
    case "sighting": {
      if (text(value.gone)) return { type: "sighting-gone", id: value.gone };
      const sighting = sightingOf(value.sighting);
      return sighting ? { type: "sighting", sighting } : null;
    }
    default:
      return null;
  }
}

/** The teams of a public map's frame, or null for anything else. */
export function parseFieldFrame(frame: string): FieldTeam[] | null {
  const value = json(frame);
  if (!value || value.type !== "field" || !Array.isArray(value.teams)) return null;
  return value.teams.flatMap((team): FieldTeam[] => {
    if (!isObject(team) || !text(team.tag) || !Array.isArray(team.members)) return [];
    const members = team.members.flatMap((member) => (
      isObject(member) && placed(member.lat, member.lon)
        // Only one said to be exact is drawn as a point: anything else is an area.
        ? [{ lat: member.lat as number, lon: member.lon as number, heading: headingOf(member.heading), exact: member.exact === true }]
        : []
    ));
    return [{ tag: team.tag, name: typeof team.name === "string" ? team.name : "", colour: colourOf(team.colour), members }];
  });
}

/** The first frame on a team's socket: watching, with the watch key or the join key. */
export const watchHello = (key: string): string => JSON.stringify({ type: "hello", watch: key });

/** The first frame on the public map's socket; with a team, that team is left out of what is sent. */
export const fieldHello = (team: string | null): string => JSON.stringify(team ? { type: "hello", team } : { type: "hello" });

/**
 * A socket's address under an API origin. `api` is an origin
 * (`https://api.example`), a bare host, or empty for the page's own origin,
 * which a development server forwards.
 */
export function socketBase(api: string, page: { protocol: string; host: string }): string {
  const trimmed = api.trim().replace(/\/+$/, "");
  if (!trimmed) return `${page.protocol === "http:" ? "ws" : "wss"}://${page.host}`;
  if (/^wss?:\/\//i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/^http/i, "ws");
  return `wss://${trimmed}`;
}

export const teamSocketUrl = (base: string, team: string): string => `${base}/v3/chase/teams/${encodeURIComponent(team)}/live`;
export const fieldSocketUrl = (base: string): string => `${base}/v3/chase/field`;
