import Feature from "ol/Feature";
import Point from "ol/geom/Point";
import VectorSource from "ol/source/Vector";
import VectorLayer from "ol/layer/Vector";
import Style from "ol/style/Style";
import Stroke from "ol/style/Stroke";
import Text from "ol/style/Text";
import Fill from "ol/style/Fill";
import Icon from "ol/style/Icon";
import { fromLonLat } from "ol/proj";
import type { FeatureLike } from "ol/Feature";
import { DARK_CASING, DARK_INK, LIGHT_CASING, LIGHT_INK, isDarkBasemap, watchBasemap } from "./casing";
import { CHASE_EDGE, chaseColour } from "../lib/chase/palette";
import type { TeamView } from "../lib/chase/team";
import type { FieldTeam } from "../lib/chase/wire";

/**
 * A chase team on the radar map (lib/chase/watch.ts says which): each member
 * an arrow in their colour, pointing the way they are headed, with their
 * name; the team's pin with its label; and, for a member's own app on the
 * shared map, the other teams' members as smaller arrows in their team's
 * colour under the team's name.
 *
 * A member who has stopped sharing stays where they were last, faded and
 * without an edge, until the API says they are gone. One whose phone knows
 * no heading is a dot.
 *
 * Above the storms' marks: where the people are is what the reader came for.
 */

interface Ink {
  ink: string;
  casing: string;
}

const LIGHT: Ink = { ink: DARK_INK, casing: LIGHT_CASING };
const DARK: Ink = { ink: LIGHT_INK, casing: DARK_CASING };

const FONT = "600 12px -apple-system, system-ui, sans-serif";
const SMALL_FONT = "600 10px -apple-system, system-ui, sans-serif";
/** A stale mark's opacity. */
const STALE = 0.45;

const svg = (size: number, body: string): string => (
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">${body}</svg>`)}`
);

/** A hairline round the edge, so a light colour with its white edge still stands on a light map. */
const KEYLINE = "rgba(0,0,0,0.45)";

/** A shape in a colour: with its edge and the hairline round that, or bare when `edged` is false. */
const shape = (tag: string, colour: string, edged: boolean): string => (edged
  ? `<${tag} fill="none" stroke="${KEYLINE}" stroke-width="3.2" stroke-linejoin="round"/>`
    + `<${tag} fill="${colour}" stroke="${CHASE_EDGE}" stroke-width="2" stroke-linejoin="round"/>`
  : `<${tag} fill="${colour}"/>`);

/** An arrow pointing north: turned to the heading by the style. */
const arrow = (size: number, colour: string, edged: boolean): string => svg(size, shape("path d=\"M12 3 L19.5 20.5 L12 16.5 L4.5 20.5 Z\"", colour, edged));

const dot = (size: number, colour: string, edged: boolean): string => svg(size, shape("circle cx=\"12\" cy=\"12\" r=\"6.5\"", colour, edged));

/** A map pin standing on its point. */
const pinMark = (colour: string): string => svg(
  30,
  `${shape("path d=\"M12 22 C12 22 5 14.5 5 9.5 A7 7 0 0 1 19 9.5 C19 14.5 12 22 12 22 Z\"", colour, true)}<circle cx="12" cy="9.5" r="2.6" fill="${CHASE_EDGE}"/>`,
);

export interface ChaseTeamLayer {
  layers: VectorLayer<VectorSource>[];
  /** The team, replacing the one drawn; null for none. */
  setTeam(view: TeamView | null): void;
  /** The other teams on the shared map, replacing those drawn. */
  setField(teams: readonly FieldTeam[]): void;
}

export default function makeChaseTeamLayer(): ChaseTeamLayer {
  let palette = LIGHT;
  const styles = new Map<string, Style>();

  const style = (feature: FeatureLike): Style => {
    const kind = String(feature.get("kind"));
    const colour = String(feature.get("colour"));
    const heading = feature.get("heading") as number | null;
    const stale = feature.get("stale") === true;
    const label = String(feature.get("label") ?? "");
    const small = kind === "other";
    const key = `${kind}:${colour}:${heading === null ? "-" : Math.round(heading)}:${stale}:${label}`;
    let found = styles.get(key);
    if (found) return found;
    const text = label ? new Text({
      text: label,
      font: small ? SMALL_FONT : FONT,
      fill: new Fill({ color: palette.ink }),
      stroke: new Stroke({ color: palette.casing, width: 3 }),
      offsetY: kind === "pin" ? 9 : small ? 16 : 20,
      textBaseline: "top",
      overflow: true,
    }) : undefined;
    if (kind === "pin") {
      found = new Style({ image: new Icon({ src: pinMark(colour), anchor: [0.5, 22 / 24] }), text });
    } else {
      const size = small ? 20 : 28;
      // A stale mark has no edge: it reads as a mark left behind.
      found = new Style({
        image: new Icon({
          src: heading === null ? dot(size, colour, !stale) : arrow(size, colour, !stale),
          rotation: heading === null ? 0 : (Math.round(heading) * Math.PI) / 180,
          // The heading is from north, wherever the map's top points.
          rotateWithView: true,
          opacity: stale ? STALE : 1,
        }),
        text,
      });
    }
    styles.set(key, found);
    return found;
  };

  const teamSource = new VectorSource();
  const fieldSource = new VectorSource();
  const options = { style, updateWhileAnimating: true, updateWhileInteracting: true };
  const field = new VectorLayer({ source: fieldSource, zIndex: 380, ...options });
  const team = new VectorLayer({ source: teamSource, zIndex: 381, ...options });
  field.set("kind", "chaseField");
  team.set("kind", "chaseTeam");

  watchBasemap((basemap) => (isDarkBasemap(basemap) ? DARK : LIGHT), (next) => {
    palette = next;
    styles.clear();
    field.changed();
    team.changed();
  });

  return {
    layers: [field, team],
    setTeam(view) {
      teamSource.clear(true);
      // Few enough marks that none of their styles is worth keeping past a redraw.
      if (styles.size > 400) styles.clear();
      const features: Feature[] = [];
      if (view?.pin) {
        features.push(new Feature({
          kind: "pin",
          colour: chaseColour(view.team.colour),
          heading: null,
          label: view.pin.label ?? "",
          geometry: new Point(fromLonLat([view.pin.lon, view.pin.lat])),
        }));
      }
      for (const member of view?.members ?? []) {
        if (!member.at) continue;
        features.push(new Feature({
          kind: "member",
          member: member.id,
          colour: chaseColour(member.colour),
          heading: member.at.heading,
          stale: member.stale,
          label: member.name,
          geometry: new Point(fromLonLat([member.at.lon, member.at.lat])),
        }));
      }
      teamSource.addFeatures(features);
      teamSource.changed();
    },
    setField(teams) {
      if (!teams.length && !fieldSource.getFeatures().length) return;
      fieldSource.clear(true);
      const features: Feature[] = [];
      for (const other of teams) {
        for (const member of other.members) {
          features.push(new Feature({
            kind: "other",
            team: other.tag,
            colour: chaseColour(other.colour),
            heading: member.heading,
            label: other.name,
            geometry: new Point(fromLonLat([member.lon, member.lat])),
          }));
        }
      }
      fieldSource.addFeatures(features);
      fieldSource.changed();
    },
  };
}
