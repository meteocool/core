/**
 * A storm looked into by its wind: peeled as a peeled storm is, and coloured
 * by what one radar measured along its beam instead of by its rain
 * (lib/volumeVelocity.ts), with the rotation the radars found in it marked.
 *
 * ## One Storm's Wind
 *
 * Only the storm looked into is coloured so, and only its wind is fetched:
 * the clouds within `WIND_REACH_KM` of its mark, as far as the map draws
 * clouds as the storm looked into. The rest of the sky stays as the flight
 * draws it, and costs what it cost.
 *
 * ## Whose Motion Is Taken Out
 *
 * The storm's own, where the radar network tracks it: what is left is the
 * wind as the storm meets it, in which a rotation is green beside red
 * whichever way the storm travels. A storm nothing tracks, or one standing
 * still, is coloured by the wind over the ground.
 *
 * ## Rotation
 *
 * The rotation signatures read off the radars' velocity
 * (lib/rotationSignatures.ts) that lie in the storm, the strongest first:
 * each a mark in the view, as high as the tilts it was found at.
 *
 * Pure: plain values in and out, so the tests can say.
 */
import { radarSite } from "../../radarSites";
import { toDegrees } from "../../rotationSignatures";
import type { RotationSignature } from "../../rotationSignatures";
import type { Motion } from "../../sweepGeometry";
import type { VolumePaint } from "../../volumeVelocity";
import type { StormTileInfo } from "../director";
import { distanceM } from "./geo";

/** How far from the storm's mark a cloud still gets its wind, km: as far as the map draws clouds as the storm looked into (layers/cellVolumeLayer.ts, `CUT_REACH_KM`). */
export const WIND_REACH_KM = 40;
/** Slower than this, m/s, a storm has no motion worth taking out of its wind. */
export const WIND_STILL_M_S = 1;
/** A volume this near the mark is the storm's own, km, and says which radar measured its wind; as for its beams (radarRays.ts, `RAY_NEAREST_KM`). */
export const WIND_TILE_KM = 40;
/** A rotation signature this near the mark is in the storm looked into, km. */
export const SPIN_NEAR_KM = 25;
/** The most rotations marked at once. */
export const SPINS_SHOWN = 3;

/** The motion taken out of a storm's wind: its own, where it is tracked and moving; null otherwise. */
export function motionOf(mark: { heading: number | null; speed: number | null }): Motion | null {
  if (mark.heading === null || mark.speed === null || !(mark.speed >= WIND_STILL_M_S)) return null;
  return { speedMs: mark.speed, headingDeg: mark.heading };
}

/** What a storm looked into by its wind is coloured by: the wind less its motion, or the wind over the ground where it has none. */
export function windPaint(motion: Motion | null): VolumePaint {
  return motion ? { quantity: "srv", motion } : { quantity: "velocity", motion: { speedMs: 0, headingDeg: 0 } };
}

/** How far a place is from a box of the map (west, south, east, north, degrees), km: nothing inside it. */
export function kmToBounds(bounds: readonly number[], lon: number, lat: number): number {
  const [west, south, east, north] = bounds;
  return distanceM(lon, lat, Math.min(Math.max(lon, west), east), Math.min(Math.max(lat, south), north)) / 1000;
}

/** Whether a cloud in that box gets its wind while the storm at a place is looked into by it. */
export function inWindReach(bounds: readonly number[], lon: number, lat: number): boolean {
  return kmToBounds(bounds, lon, lat) <= WIND_REACH_KM;
}

type Tile = Pick<StormTileInfo, "lon" | "lat" | "coarse" | "velocitySite">;

/**
 * The radar that measured the wind of the storm at a place, by its code:
 * that of the volume nearest it, a fine one where there are any, as its
 * beams are found. Null where no radar's wind reaches that volume, or no
 * volume is near; undefined where the list does not say.
 */
export function windSiteOf(at: { lon: number; lat: number }, tiles: readonly Tile[]): string | null | undefined {
  const fine = tiles.filter((tile) => !tile.coarse);
  let nearest: Tile | null = null;
  let nearestKm = WIND_TILE_KM;
  for (const tile of fine.length ? fine : tiles) {
    const km = distanceM(at.lon, at.lat, tile.lon, tile.lat) / 1000;
    if (km <= nearestKm) [nearest, nearestKm] = [tile, km];
  }
  return nearest ? nearest.velocitySite : null;
}

/** A radar's name by its code, as its beam is labelled; the code itself for one the table does not know. */
export function radarName(code: string): string {
  return radarSite(code)?.name ?? code.toUpperCase();
}

/** A rotation marked in a storm: where, between which heights, and how fast it turns. */
export interface Spin {
  lon: number;
  lat: number;
  /** The lowest and the highest tilt it was found at, metres above the sea. */
  lowM: number;
  highM: number;
  /** Its rotational velocity, m/s; null where none was measured. */
  vrot: number | null;
  /** Whether it was there the scan before too. */
  persistent: boolean;
}

/**
 * The rotation signatures in the storm at a place, as marks: those within
 * `SPIN_NEAR_KM` of it, the fastest first and the lasting ones before the
 * new at the same speed, `SPINS_SHOWN` at most.
 */
export function spinsNear(signatures: readonly RotationSignature[], at: { lon: number; lat: number }): Spin[] {
  const spins: Spin[] = [];
  for (const signature of signatures) {
    const [lon, lat] = toDegrees(signature.lon, signature.lat);
    if (!signature.heights_m.length || distanceM(at.lon, at.lat, lon, lat) > SPIN_NEAR_KM * 1000) continue;
    spins.push({
      lon, lat, lowM: Math.min(...signature.heights_m), highM: Math.max(...signature.heights_m),
      vrot: signature.vrot_m_s ?? null, persistent: signature.persistent,
    });
  }
  return spins
    .sort((a, b) => (b.vrot ?? 0) - (a.vrot ?? 0) || Number(b.persistent) - Number(a.persistent))
    .slice(0, SPINS_SHOWN);
}
