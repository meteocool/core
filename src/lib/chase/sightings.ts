/**
 * A team's sightings as the map and the card show them: what fell, who saw
 * it and when. The team's own; nothing of them is on the public map.
 */
import { tickLabel } from "../stormTrack";
import type { TeamView } from "./team";
import type { Sighting } from "./wire";

export interface ShownSighting {
  sighting: Sighting;
  /** The palette index of the member who saw it; the team's for one who has left. */
  colour: number;
  /** Their name; empty for one who has left the team. */
  name: string;
  /** The time of day it was seen, in the reader's own. */
  clock: string;
  /** Under its mark on the map: the hailstones' size where hail fell, who, and when. */
  label: string;
}

/** The view's sightings, newest first, each with who saw it. */
export function shownSightings(view: TeamView | null, locale: string, timeZone?: string): ShownSighting[] {
  if (!view) return [];
  const members = new Map(view.members.map((member) => [member.id, member]));
  return view.sightings.map((sighting) => {
    const member = members.get(sighting.member);
    const name = member?.name ?? "";
    const clock = tickLabel(sighting.t, locale, timeZone);
    const size = sighting.hailMm === null ? null : `${sighting.hailMm} mm`;
    return {
      sighting, colour: member?.colour ?? view.team.colour, name, clock, label: [size, name, clock].filter(Boolean).join(" · "),
    };
  });
}
