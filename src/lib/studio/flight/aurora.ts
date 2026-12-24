/**
 * The aurora over a flight's night (settings.ts `aurora`, with `realNight`):
 * drawn only where it could be seen from where the aircraft is, by how
 * disturbed the earth's field was in the hours flown.
 *
 * The aurora stands round the earth's geomagnetic pole in an oval, whose
 * edge nearest the equator lies the further south the more disturbed the
 * field is: by the usual rule of thumb at about 66.5° less 2° for each step
 * of the planetary K index, of geomagnetic latitude (`ovalEdge`). A quiet
 * night's, Kp 1, is over northern Norway; a storm's, Kp 5, over southern
 * Sweden; a great one's, Kp 8, over central Germany. Its lower edge is some
 * 110 km up, the green of oxygen over it for a hundred kilometres and a
 * faint red higher still. Seen from further south it is an arc low over the
 * horizon towards the geomagnetic pole (`auroraArc`), and from too far
 * south it is under the horizon, and nothing is drawn.
 *
 * Geomagnetic latitude is reckoned from the field's dipole, whose northern
 * pole is near 80.7° N 72.7° W. The K index is asked of the backend by its
 * three-hour step and nothing else: where the oval stands in the sky is
 * worked out here, and no position is sent at all.
 */
import { v3APIBaseUrl } from "../../../urls";
import { timedFetch } from "../../timedFetch";

/** The northern geomagnetic pole of the field's dipole, degrees. */
export const GEOMAGNETIC_POLE = { lat: 80.7, lon: -72.7 } as const;
/** The earth's radius, km; how high the aurora's lower edge is, and how high its green and its red reach, km. */
export const EARTH_KM = 6371;
export const AURORA_KM = { lower: 110, green: 210, red: 400 } as const;

const RADIANS = Math.PI / 180;

/** A place's geomagnetic latitude, degrees: its angle from the dipole's equator. */
export function geomagneticLatitude(lat: number, lon: number): number {
  const [p, l] = [GEOMAGNETIC_POLE.lat * RADIANS, (lon - GEOMAGNETIC_POLE.lon) * RADIANS];
  const sine = Math.sin(lat * RADIANS) * Math.sin(p) + Math.cos(lat * RADIANS) * Math.cos(p) * Math.cos(l);
  return Math.asin(Math.min(1, Math.max(-1, sine))) / RADIANS;
}

/** Which way the geomagnetic pole is from a place, degrees clockwise from north: where the arc stands highest. */
export function poleBearing(lat: number, lon: number): number {
  const [from, to, apart] = [lat * RADIANS, GEOMAGNETIC_POLE.lat * RADIANS, (GEOMAGNETIC_POLE.lon - lon) * RADIANS];
  const east = Math.sin(apart) * Math.cos(to);
  const north = Math.cos(from) * Math.sin(to) - Math.sin(from) * Math.cos(to) * Math.cos(apart);
  return ((Math.atan2(east, north) / RADIANS) + 360) % 360;
}

/**
 * The geomagnetic latitude of the oval's edge nearest the equator for a
 * planetary K index, degrees: 66.5° less 2° a step of the index. A rule of
 * thumb for how far south the aurora reaches at each step, good to a few
 * degrees: as well as one number for three hours and the whole earth can
 * say.
 */
export function ovalEdge(kp: number): number {
  return 66.5 - 2 * Math.min(Math.max(kp, 0), 9);
}

/**
 * How high over the horizontal something `heightKm` up stands, degrees, seen
 * from `altitudeKm` up and `distanceDeg` away round the earth: less than 0
 * is under it.
 */
export function elevationOf(distanceDeg: number, heightKm: number, altitudeKm: number): number {
  const angle = distanceDeg * RADIANS;
  const [there, here] = [EARTH_KM + heightKm, EARTH_KM + altitudeKm];
  return Math.atan2(there * Math.cos(angle) - here, there * Math.sin(angle)) / RADIANS;
}

/** How far under the horizontal the horizon is from `altitudeKm` up, degrees. */
export const horizonDip = (altitudeKm: number): number => Math.acos(EARTH_KM / (EARTH_KM + Math.max(altitudeKm, 0))) / RADIANS;

/**
 * How high a ray at `elevationDeg` is, km, where it has gone `distanceDeg`
 * round the earth, from `altitudeKm` up; Infinity where it never gets that
 * far down the curve. What the sky's shader works out for each pixel.
 */
export function heightAlong(elevationDeg: number, distanceDeg: number, altitudeKm: number): number {
  const [e, s] = [elevationDeg * RADIANS, distanceDeg * RADIANS];
  if (e + s >= Math.PI / 2) return Infinity;
  return ((EARTH_KM + altitudeKm) * Math.cos(e)) / Math.cos(e + s) - EARTH_KM;
}

/** How bright the aurora is drawn for a K index, 0 to 1: faint at the least that reaches a viewer, full in a great storm. */
export function auroraBrightness(kp: number): number {
  const share = Math.min(Math.max((kp - 2) / 6, 0), 1);
  return share ** 1.3;
}

/** The aurora as a viewer sees it: what the sky's shader is given. */
export interface AuroraArc {
  /** Which way the geomagnetic pole is: east and north, a unit along the ground. */
  pole: [number, number];
  /** How far from the pole the viewer is, and the oval's edge, degrees round the earth. */
  viewerDeg: number;
  edgeDeg: number;
  /** How far away the oval's edge is towards the pole, degrees round the earth; and how high its lower edge stands there, degrees. */
  distanceDeg: number;
  elevation: number;
  brightness: number;
}

/**
 * Where the aurora stands for a viewer at a place, `altitudeM` up, at a K
 * index: null where its lower edge towards the pole is under the horizon,
 * the aurora too far north to be seen. Over the viewer and beyond, it
 * stands towards the equator as well, and is drawn all the same.
 */
export function auroraArc(lat: number, lon: number, altitudeM: number, kp: number): AuroraArc | null {
  const altitudeKm = altitudeM / 1000;
  const edge = ovalEdge(kp);
  const distanceDeg = edge - geomagneticLatitude(lat, lon);
  const elevation = distanceDeg > 0 ? elevationOf(distanceDeg, AURORA_KM.lower, altitudeKm) : 90;
  const brightness = auroraBrightness(kp);
  if (elevation <= -horizonDip(altitudeKm) || brightness <= 0) return null;
  const bearing = poleBearing(lat, lon) * RADIANS;
  return {
    pole: [Math.sin(bearing), Math.cos(bearing)],
    viewerDeg: 90 - geomagneticLatitude(lat, lon),
    edgeDeg: 90 - edge,
    distanceDeg,
    elevation,
    brightness,
  };
}

/**
 * Whether the aurora is on offer. There is no K index to be had for now, so
 * it has no switch, and none is asked for: not even where somebody's kept
 * settings have the aurora on.
 */
export const AURORA_OFFERED: boolean = false;

/** The K index's step: three hours, from 00 UTC. */
const STEP_SECONDS = 3 * 3600;
/** How long a step that could not be had is left alone, ms. */
const AGAIN_MS = 10 * 60_000;
/** How many steps' answers are kept: a flight is in one or two. */
const KEPT = 8;

/** The start of the three hours a moment, unix seconds, is in. */
export const kpStep = (seconds: number): number => Math.floor(seconds / STEP_SECONDS) * STEP_SECONDS;

const kept = new Map<number, { kp: Promise<number | null>; known: number | null; againAt: number }>();

/** The planetary K index at a moment, unix seconds; null where there is none to be had. */
export function kpAt(seconds: number): Promise<number | null> {
  return asked(seconds).kp;
}

/** The K index at a moment as known now, null where it is not (yet): asked for if it has not been. */
export function knownKp(seconds: number): number | null {
  return asked(seconds).known;
}

function asked(seconds: number): { kp: Promise<number | null>; known: number | null } {
  const step = kpStep(seconds);
  const held = kept.get(step);
  if (held && Date.now() < held.againAt) return held;
  // One that was answered is never asked again; one that failed, later.
  const asking = { kp: Promise.resolve<number | null>(null), known: null as number | null, againAt: Infinity };
  asking.kp = timedFetch(`${v3APIBaseUrl}/aurora?at=${step}`)
    .then(async (response) => (response.ok ? ((await response.json()) as { kp?: unknown }).kp : null))
    .catch(() => null)
    .then((kp) => {
      if (typeof kp === "number" && Number.isFinite(kp)) {
        asking.known = kp;
        return kp;
      }
      asking.againAt = Date.now() + AGAIN_MS;
      return null;
    });
  kept.delete(step);
  kept.set(step, asking);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return asking;
}
