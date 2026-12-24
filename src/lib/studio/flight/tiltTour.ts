/**
 * A storm seen as one of its radars saw it: the eye stands at the radar and
 * looks down its beam at the storm, and the beam is stepped up tilt by tilt.
 *
 * ## What Is Shown
 *
 * For the tilt the tour stands at, its beam from the antenna out past the
 * storm, as high and as wide as it is on the way (the earth curving away
 * under it and the standard atmosphere bending it back,
 * lib/sweepGeometry.ts), and the slice of the storm it passes through lit
 * (lib/tiltLight.ts). The rest of the storm stays, greyed where another
 * tilt sees it and in one flat colour where none does: under the lowest
 * beam, in the gaps between the upper tilts, and in the cone overhead a
 * radar's highest tilt leaves. `scanGaps` says those in metres, for the
 * flight deck to write.
 *
 * ## Which Radars
 *
 * The ones the storm's volume was built from (radarRays.ts), the nearest
 * first: those did see it. Where a volume names none, every radar of the
 * table with the storm within its reach and its lowest beam under the
 * storm's top.
 *
 * ## Which Tilts
 *
 * The radar's own, as its sweeps are listed (lib/siteSweeps.ts), where it
 * has any listed: `listedScan`. Where it has none, `typicalScan`: a volume
 * scan of the usual ten tilts with the radar's own lowest one, which is in
 * the table. The flight deck says which of the two it shows.
 *
 * ## Where the Eye Stands
 *
 * A little over the antenna, looking along the beam's bearing, through a
 * lens just wide enough for the storm from the ground to its top
 * (`tourStand`). From there every tilt is a level band across the picture,
 * and the band's height in the picture is its height at the storm.
 *
 * Pure: plain values in and out, so the tests can say.
 */
import { distanceKm, RADAR_SITES } from "../../radarSites";
import type { RadarSite } from "../../radarSites";
import { SAME_TILT_DEG } from "../../siteSweeps";
import { alongBeam } from "../../sweepGeometry";
import { BEAM_WIDTH_DEG, TILTS_MOST } from "../../tiltLight";
import type { StormTileInfo } from "../director";
import { radarsOf, RAYS_MOST } from "./radarRays";
import type { RayRadar } from "./radarRays";

/**
 * A typical volume scan, degrees: the ten tilts a European C-band radar
 * commonly turns through every five minutes. Not any one radar's: used
 * only where a radar's own tilts are not listed (`typicalScan`).
 */
export const TYPICAL_SCAN_DEG: readonly number[] = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 8, 12, 17, 25];

/** How far over the antenna the eye stands, true metres: clear of the tower and the ground it stands on. */
export const TOUR_EYE_ABOVE_M = 40;
/** The lens the tour looks through, degrees up and down: from one that fills the view with a storm 250 km off to the flight's widest. */
export const TOUR_FOV: readonly [number, number] = [5, 60];
/** How far the eye looks up at a storm overhead, degrees. */
export const TOUR_PITCH_MOST = 70;
/** How far a storm reaches from its mark towards the radar, metres: its near side stands higher in the view than its middle. */
const STORM_HALF_M = 8000;
/** A storm's top where nothing says, true metres. */
export const TOUR_TOP_M = 10_000;
/** How far past the storm the beam is drawn, metres. */
export const TOUR_BEYOND_M = 30_000;

type Tile = Pick<StormTileInfo, "lon" | "lat" | "coarse" | "sites">;

/** Whether a radar this far from a storm, km, sees any of it: within its reach, the bottom of its lowest beam under the storm's top. */
export function seesStorm(site: Pick<RadarSite, "heightM" | "lowestDeg" | "rangeKm">, km: number, topM: number): boolean {
  if (km > site.rangeKm) return false;
  return site.heightM + alongBeam(km * 1000, site.lowestDeg - BEAM_WIDTH_DEG / 2).heightM < topM;
}

/**
 * The radars a tour of the storm at a place goes round, the nearest first:
 * those its volume was built from; or, where that names none the table
 * knows, every radar that sees a storm that tall there (`seesStorm`).
 */
export function tourRadars(at: { lon: number; lat: number }, tiles: readonly Tile[], topM: number): RayRadar[] {
  const built = radarsOf(at, tiles);
  if (built.length) return built;
  const seen: RayRadar[] = [];
  for (const [code, site] of Object.entries(RADAR_SITES)) {
    const km = distanceKm(site.lat, site.lon, at.lat, at.lon);
    if (!seesStorm(site, km, topM)) continue;
    const beamKm = (site.heightM + alongBeam(km * 1000, site.lowestDeg).heightM) / 1000;
    seen.push({ code, name: site.name, lon: site.lon, lat: site.lat, heightM: site.heightM, distanceKm: km, beamKm, strength: 1 });
  }
  return seen.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, RAYS_MOST);
}

/** A radar's own tilts from those its sweeps are listed at, degrees, lowest first: two a hair apart are one; null where none is listed. */
export function listedScan(listed: readonly number[]): number[] | null {
  const tilts: number[] = [];
  for (const tilt of [...listed].filter(Number.isFinite).sort((a, b) => a - b)) {
    if (!tilts.length || tilt - tilts[tilts.length - 1] > SAME_TILT_DEG) tilts.push(tilt);
  }
  return tilts.length ? tilts.slice(0, TILTS_MOST) : null;
}

/** The typical scan for a radar whose lowest tilt is this: that one, and the typical ones half a degree and more over it. */
export function typicalScan(lowestDeg: number): number[] {
  return [lowestDeg, ...TYPICAL_SCAN_DEG.filter((tilt) => tilt >= lowestDeg + 0.5)];
}

/** One tilt's beam where the storm is: its middle, its lower and upper edge, true metres above the sea, and how far along it that is. */
export interface TiltAt {
  centreM: number;
  lowM: number;
  highM: number;
  /** Along the beam from the antenna, metres. */
  slantM: number;
}

/**
 * A tilt's beam a ground distance out from a radar whose antenna is
 * `heightM` up. Its edges are the beams half its width under and over it,
 * so it widens with the way out as a real one does: `widthDeg` of arc
 * along the beam, 1.7 km of height a hundred kilometres out for one degree.
 */
export function tiltAt(heightM: number, tiltDeg: number, groundM: number, widthDeg = BEAM_WIDTH_DEG): TiltAt {
  const centre = alongBeam(groundM, tiltDeg);
  return {
    centreM: heightM + centre.heightM,
    lowM: heightM + alongBeam(groundM, tiltDeg - widthDeg / 2).heightM,
    highM: heightM + alongBeam(groundM, tiltDeg + widthDeg / 2).heightM,
    slantM: centre.slantM,
  };
}

/** A stretch of height a scan does not see where the storm is, true metres above the sea, and why. */
export interface ScanGap {
  kind: "under" | "between" | "over";
  lowM: number;
  highM: number;
}

/** A gap thinner than this, metres, is none: two beams that all but touch. */
const GAP_LEAST_M = 50;

/**
 * What a scan misses of a storm a ground distance out, from the ground at
 * `floorM` to the storm's top: what is under its lowest beam, between two
 * tilts whose beams do not meet, and over its highest (the cone overhead).
 */
export function scanGaps(
  heightM: number, tilts: readonly number[], groundM: number, topM: number, floorM = 0, widthDeg = BEAM_WIDTH_DEG,
): ScanGap[] {
  const gaps: ScanGap[] = [];
  let reached = floorM;
  tilts.forEach((tilt, index) => {
    const { lowM, highM } = tiltAt(heightM, tilt, groundM, widthDeg);
    const [from, to] = [reached, Math.min(lowM, topM)];
    if (to - from > GAP_LEAST_M) gaps.push({ kind: index === 0 ? "under" : "between", lowM: from, highM: to });
    reached = Math.max(reached, highM);
  });
  if (topM - reached > GAP_LEAST_M) gaps.push({ kind: tilts.length ? "over" : "under", lowM: reached, highM: topM });
  return gaps;
}

/** The tilt a step up or down from one, by its place among `count`: no lower than the lowest, no higher than the highest. */
export function tiltStepped(index: number, by: number, count: number): number {
  return Math.min(Math.max(index + by, 0), Math.max(count - 1, 0));
}

/** The radar a step on or back from one, by its place among `count`: round again past the last. */
export function radarStepped(index: number, by: number, count: number): number {
  return count > 0 ? (((index + by) % count) + count) % count : 0;
}

/** Where the tour's eye stands and how it looks: true metres above the sea, degrees up from level, and its lens. */
export interface TourStand {
  altitude: number;
  pitch: number;
  fov: number;
}

/**
 * The eye of a tour at a radar whose antenna is `heightM` up, for a storm a
 * ground distance out that tops out at `topM`. It looks at the storm from
 * the ground under it to a little over its top, in a world drawn `scale`
 * times as tall as it is and flat: so the angles are the drawn ones, which
 * is what a camera has to be turned by, not the beam's.
 */
export function tourStand(heightM: number, groundM: number, topM: number, scale: number): TourStand {
  const altitude = heightM + TOUR_EYE_ABOVE_M;
  const angle = (height: number, away: number) => (Math.atan2((height - altitude) * scale, Math.max(away, 1000)) * 180) / Math.PI;
  const low = Math.min(angle(0, groundM + STORM_HALF_M), -0.3);
  const high = angle(topM * 1.1, groundM - STORM_HALF_M);
  const fov = Math.min(Math.max((high - low) * 1.3, TOUR_FOV[0]), TOUR_FOV[1]);
  // A little over the middle: the bar the tour is stepped with is at the top of the view.
  return { altitude, fov, pitch: Math.min((low + high) / 2 + fov * 0.04, TOUR_PITCH_MOST) };
}

const RAD = Math.PI / 180;
/** No further round from the storm than this is the beam drawn, degrees: past it the eye would be looking back over its shoulder. */
const SPAN_MOST = 85;

/**
 * How far to either side of the storm the lit tilt's beam is drawn across
 * the view, degrees of bearing from the radar: the view's own half width,
 * with what the eye has been turned from the storm and a little over. The
 * dish turns all the way round; this is the part of its sweep in sight.
 * `fov` is the view's from top to bottom, degrees.
 */
export function tourSpan(fov: number, aspect: number, yawDeg: number): number {
  const half = Math.atan(Math.tan((fov * RAD) / 2) * aspect) / RAD;
  return Math.min(half * 1.25 + Math.abs(yawDeg), SPAN_MOST);
}

/** What the flight deck writes of the tour: the radar, the tilt it stands at, where that is at the storm, and what the scan misses of it. */
export interface TourSaid {
  /** The radar's name, how far it is from the storm, km, and its place among the storm's radars. */
  radar: string;
  km: number;
  at: number;
  radars: number;
  /** The tilt lit, by its place among the radar's, and its angle, degrees. */
  tilt: number;
  count: number;
  deg: number;
  /** Its beam's lower and upper edge where the storm is, true metres above the sea, to the nearest ten. */
  lowM: number;
  highM: number;
  /** The storm's top there, and whether the beam passes over it without touching it. */
  topM: number;
  over: boolean;
  /** What the whole scan misses of the storm (`scanGaps`). */
  gaps: ScanGap[];
  /** Whether the tilts are the radar's own, as its sweeps are listed; a typical scan's otherwise. */
  listed: boolean;
  /** Whether its own are being asked for still: a typical scan's meanwhile, which is not yet to be called that radar's lot. */
  asking: boolean;
  /** Whether the scan may go on over its highest tilt (`scanPartial`): the gap over it is then not one known to be missed. */
  partial: boolean;
}

const tens = (metres: number) => Math.round(metres / 10) * 10;

/** A volume scan goes at least this high, degrees: a radar listed with nothing higher is listed with its lower tilts alone. */
export const SCAN_TOP_LEAST_DEG = 10;

/**
 * Whether a radar's scan may go on over the highest of these tilts: its
 * own, as listed, where they stop short of where a volume scan ends. What
 * is over them is then not said to be missed. The typical scan is a whole
 * one, and what is over it is the cone overhead.
 */
export function scanPartial(tilts: readonly number[], listed: boolean): boolean {
  return listed && tilts.length > 0 && tilts[tilts.length - 1] < SCAN_TOP_LEAST_DEG;
}

/** The tour as the flight deck writes it, for a radar `groundM` over the ground from a storm standing from `floorM` to `topM`. */
export function tourSaid(
  radar: Pick<RayRadar, "name" | "heightM">, place: { at: number; radars: number },
  scan: { tilts: readonly number[]; lit: number; listed: boolean; asking?: boolean }, groundM: number, topM: number, floorM = 0,
): TourSaid {
  const lit = tiltStepped(scan.lit, 0, scan.tilts.length);
  const beam = tiltAt(radar.heightM, scan.tilts[lit] ?? 0, groundM);
  return {
    radar: radar.name, km: Math.round(groundM / 1000), ...place,
    tilt: lit, count: scan.tilts.length, deg: scan.tilts[lit] ?? 0,
    lowM: tens(beam.lowM), highM: tens(beam.highM), topM: tens(topM), over: beam.lowM >= topM,
    gaps: scanGaps(radar.heightM, scan.tilts, groundM, topM, floorM).map((gap) => ({ kind: gap.kind, lowM: tens(gap.lowM), highM: tens(gap.highM) })),
    listed: scan.listed, asking: scan.asking ?? false, partial: scanPartial(scan.tilts, scan.listed),
  };
}

/**
 * The tour as it is drawn over the view: the lit tilt's beam where the
 * storm is, the part of its sweep in sight, as its lower and upper edge
 * across the screen (runs, as radarRays.ts makes them), and a ladder of
 * every tilt where the storm is, each rung how far down the view its beam's
 * middle and edges stand there, 0 to 1; null for one behind the eye. And
 * the storm's own foot and top on the same ladder.
 */
export interface TourSeen {
  beam: { low: RunPoint[][]; high: RunPoint[][] };
  rungs: Array<{ deg: number; lit: boolean; y: number | null; low: number | null; high: number | null }>;
  foot: number | null;
  top: number | null;
  /** Whether the scan may go on over the highest rung (`scanPartial`). */
  partial: boolean;
}

type RunPoint = { x: number; y: number; t: number };
