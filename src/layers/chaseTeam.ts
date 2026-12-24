import Feature from "ol/Feature";
import Point from "ol/geom/Point";
import Polygon from "ol/geom/Polygon";
import CircleStyle from "ol/style/Circle";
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
import { ROUGH_RADIUS_M } from "../lib/chase/wire";
import type { Falling, FieldTeam, Sighting } from "../lib/chase/wire";
import { ringAround } from "../lib/greatCircle";
import { groundResolution } from "../lib/rangeRings";

/**
 * A chase team on the radar map (lib/chase/watch.ts says which): each member
 * an arrow in their colour, pointing the way they are headed, with their
 * name; the team's pin with its label; what its members saw falling, each
 * where it was seen; and the public map of chasers, the members of the teams
 * on it as smaller arrows in their team's colour under the team's name.
 *
 * A member who has stopped sharing stays where they were last, faded and
 * without an edge, until the API says they are gone. One whose phone knows
 * no heading is a dot.
 *
 * A chaser on the public map who is shown only roughly is an area and never
 * a point: a soft circle of the area's real size, about two kilometres
 * across, with the way they are headed at its middle. Zoomed out, where that
 * circle would be a speck that reads as a position, it is a soft disc of a
 * least size instead.
 *
 * The names are on a plate of the map's own casing, under their marks and
 * never on them, and are decluttered with the place names (layers/vector.ts,
 * `declutter: true`), above which these layers stand: where a name here and
 * a town's would cross, the town's gives way, and two names here give way to
 * each other, the earlier drawn staying. The marks themselves are always
 * drawn, and a place name keeps off them.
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
/** The least a rough chaser's area is drawn at, as a radius in pixels. */
const ROUGH_LEAST_PX = 13;

/** `#RRGGBB` at an opacity. */
const faded = (hex: string, alpha: number): string => (
  `rgba(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)}, ${alpha})`
);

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

/** Which way a roughly shown chaser is headed: a chevron with no edge, so it does not read as their mark. */
const chevron = (colour: string): string => svg(
  26,
  `<path d="M5.5 16.5 L12 6.5 L18.5 16.5" fill="none" stroke="${CHASE_EDGE}" stroke-width="5.4" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>`
  + `<path d="M5.5 16.5 L12 6.5 L18.5 16.5" fill="none" stroke="${colour}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
);

const DROP = "M0 -4 C0 -4 -2.6 -0.6 -2.6 1.2 A2.6 2.6 0 0 0 2.6 1.2 C2.6 -0.6 0 -4 0 -4 Z";
const INK = "#1b1f27";

/** What fell, as a small picture in the map's dark ink. */
const GLYPHS: Record<Falling, string> = {
  // A sky with nothing in it.
  nothing: `<circle cx="12" cy="12" r="3.4" fill="none" stroke="${INK}" stroke-width="1.8"/>`,
  drizzle: [[9, 10], [15, 10], [12, 15]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.5" fill="${INK}"/>`).join(""),
  rain: [[8.5, 11], [15.5, 11], [12, 15.5]].map(([x, y]) => `<path transform="translate(${x} ${y}) scale(0.95)" d="${DROP}" fill="${INK}"/>`).join(""),
  hail: `<circle cx="9.5" cy="10" r="2.6" fill="${INK}"/><circle cx="15" cy="12.5" r="2.1" fill="${INK}"/><circle cx="10.5" cy="15.5" r="1.7" fill="${INK}"/>`,
  snow: [0, 60, 120].map((turn) => `<path transform="rotate(${turn} 12 12)" d="M12 6.5 L12 17.5" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/>`).join(""),
};

/** A sighting: what fell on a white tile, ringed in the colour of the member who saw it. */
const sightingMark = (falling: Falling, colour: string): string => svg(
  26,
  `<rect x="2.2" y="2.2" width="19.6" height="19.6" rx="5.5" fill="none" stroke="${KEYLINE}" stroke-width="3.4"/>`
  + `<rect x="2.2" y="2.2" width="19.6" height="19.6" rx="5.5" fill="${CHASE_EDGE}" stroke="${colour}" stroke-width="2.4"/>${GLYPHS[falling]}`,
);

/** A sighting as the layer is handed it: with its member's colour and what its label says. */
export interface DrawnSighting {
  sighting: Sighting;
  /** The palette index of the member who saw it. */
  colour: number;
  /** Who and when, and for hail how large. */
  label: string;
}

export interface ChaseTeamLayer {
  layers: VectorLayer<VectorSource>[];
  /** The team, replacing the one drawn; null for none. */
  setTeam(view: TeamView | null): void;
  /** What the team's members saw, replacing what is drawn. */
  setSightings(sightings: readonly DrawnSighting[]): void;
  /** The teams on the public map, replacing those drawn. */
  setField(teams: readonly FieldTeam[]): void;
}

export default function makeChaseTeamLayer(): ChaseTeamLayer {
  let palette = LIGHT;
  const styles = new Map<string, Style | Style[]>();
  const cached = <T extends Style | Style[]>(key: string, make: () => T): T => {
    let found = styles.get(key) as T | undefined;
    if (!found) {
      // Few enough marks that none of their styles is worth more than this.
      if (styles.size > 600) styles.clear();
      found = make();
      styles.set(key, found);
    }
    return found;
  };

  /** A name on a plate, under its mark: it gives way to another name here, and a place name gives way to it. */
  const plate = (label: string, offsetY: number, small = false): Text | undefined => (label ? new Text({
    text: label,
    font: small ? SMALL_FONT : FONT,
    fill: new Fill({ color: palette.ink }),
    backgroundFill: new Fill({ color: palette.casing }),
    padding: [2, 5, 1, 5],
    offsetY,
    textBaseline: "top",
  }) : undefined);

  const style = (feature: FeatureLike, resolution: number): Style | Style[] | undefined => {
    const kind = String(feature.get("kind"));
    const colour = String(feature.get("colour"));
    const heading = feature.get("heading") as number | null;
    const turn = heading === null ? "-" : String(Math.round(heading));
    const label = String(feature.get("label") ?? "");

    if (kind === "area" || kind === "rough") {
      const radius = ROUGH_RADIUS_M / groundResolution(resolution, Number(feature.get("lat")));
      const real = radius >= ROUGH_LEAST_PX;
      if (kind === "area") {
        // The area itself, at its real size, once that is large enough to read as an area.
        return real ? cached(`area:${colour}`, () => new Style({
          fill: new Fill({ color: faded(colour, 0.2) }),
          stroke: new Stroke({ color: faded(colour, 0.75), width: 1.5, lineDash: [5, 4] }),
        })) : undefined;
      }
      return cached(`rough:${colour}:${turn}:${real}:${label}`, () => [
        ...(real ? [] : [new Style({
          image: new CircleStyle({
            radius: ROUGH_LEAST_PX,
            fill: new Fill({ color: faded(colour, 0.28) }),
            stroke: new Stroke({ color: faded(colour, 0.75), width: 1.5, lineDash: [4, 3] }),
            declutterMode: "none",
          }),
        })]),
        new Style({
          image: heading === null ? undefined : new Icon({
            src: chevron(colour), rotation: (Math.round(heading) * Math.PI) / 180, rotateWithView: true, declutterMode: "none",
          }),
          // Under the heading at its middle, and under the area where that is drawn small.
          text: plate(label, ROUGH_LEAST_PX + 4, true),
        }),
      ]);
    }

    if (kind === "sighting") {
      return cached(`sighting:${colour}:${feature.get("falling")}:${label}`, () => new Style({
        image: new Icon({ src: sightingMark(feature.get("falling") as Falling, colour), declutterMode: "obstacle" }),
        text: plate(label, 18, true),
      }));
    }

    if (kind === "pin") {
      return cached(`pin:${colour}:${label}`, () => new Style({
        image: new Icon({ src: pinMark(colour), anchor: [0.5, 22 / 24], declutterMode: "obstacle" }),
        text: plate(label, 5),
      }));
    }

    const stale = feature.get("stale") === true;
    const small = kind === "other";
    return cached(`${kind}:${colour}:${turn}:${stale}:${label}`, () => {
      const size = small ? 20 : 28;
      return new Style({
        image: new Icon({
          // A stale mark has no edge: it reads as a mark left behind.
          src: heading === null ? dot(size, colour, !stale) : arrow(size, colour, !stale),
          rotation: heading === null ? 0 : (Math.round(heading) * Math.PI) / 180,
          // The heading is from north, wherever the map's top points.
          rotateWithView: true,
          opacity: stale ? STALE : 1,
          declutterMode: "obstacle",
        }),
        // Clear of the arrow however it is turned.
        text: plate(label, size / 2 + 4, small),
      });
    });
  };

  const teamSource = new VectorSource();
  const sightingSource = new VectorSource();
  const fieldSource = new VectorSource();
  // With the place names' own declutter, and above them: see the top of the file.
  const options = { style, declutter: true, updateWhileAnimating: true, updateWhileInteracting: true };
  const field = new VectorLayer({ source: fieldSource, zIndex: 380, ...options });
  const sightings = new VectorLayer({ source: sightingSource, zIndex: 381, ...options });
  const team = new VectorLayer({ source: teamSource, zIndex: 382, ...options });
  field.set("kind", "chaseField");
  sightings.set("kind", "chaseSightings");
  team.set("kind", "chaseTeam");
  const layers = [field, sightings, team];

  watchBasemap((basemap) => (isDarkBasemap(basemap) ? DARK : LIGHT), (next) => {
    palette = next;
    styles.clear();
    layers.forEach((layer) => layer.changed());
  });

  return {
    layers,
    setTeam(view) {
      teamSource.clear(true);
      const features: Feature[] = [];
      // The members first: a member's name stays where it and the pin's would cross.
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
      if (view?.pin) {
        features.push(new Feature({
          kind: "pin",
          colour: chaseColour(view.team.colour),
          heading: null,
          label: view.pin.label ?? "",
          geometry: new Point(fromLonLat([view.pin.lon, view.pin.lat])),
        }));
      }
      teamSource.addFeatures(features);
      teamSource.changed();
    },
    setSightings(drawn) {
      if (!drawn.length && !sightingSource.getFeatures().length) return;
      sightingSource.clear(true);
      sightingSource.addFeatures(drawn.map(({ sighting, colour, label }) => new Feature({
        kind: "sighting",
        sighting: sighting.id,
        falling: sighting.falling,
        colour: chaseColour(colour),
        heading: null,
        label,
        geometry: new Point(fromLonLat([sighting.lon, sighting.lat])),
      })));
      sightingSource.changed();
    },
    setField(teams) {
      if (!teams.length && !fieldSource.getFeatures().length) return;
      fieldSource.clear(true);
      const features: Feature[] = [];
      for (const other of teams) {
        const colour = chaseColour(other.colour);
        for (const member of other.members) {
          const at = fromLonLat([member.lon, member.lat]);
          if (member.exact) {
            features.push(new Feature({
              kind: "other", team: other.tag, colour, heading: member.heading, label: other.name, geometry: new Point(at),
            }));
            continue;
          }
          const ring = ringAround(member.lon, member.lat, ROUGH_RADIUS_M, 48).map((point) => fromLonLat(point));
          features.push(new Feature({ kind: "area", team: other.tag, colour, lat: member.lat, geometry: new Polygon([ring]) }));
          features.push(new Feature({
            kind: "rough", team: other.tag, colour, heading: member.heading, lat: member.lat, label: other.name, geometry: new Point(at),
          }));
        }
      }
      fieldSource.addFeatures(features);
      fieldSource.changed();
    },
  };
}
