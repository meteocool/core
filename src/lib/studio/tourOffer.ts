/**
 * Whether a storm is offered its tour (lib/studio/tour), as far as its
 * listing says before any of the tour's code is loaded: the button on an
 * opened storm's panel asks this, and the tour's own look at the storm
 * (tour/anatomy.ts) holds to the same echo.
 */

/** A storm whose strongest echo is weaker than this has nothing to tour, dBZ. */
export const TOUR_DBZ = 45;
/** The volume tier that cannot be cut open: seen by too few beams to say what is inside it. */
const TIER_UNOPENABLE = 1;

/**
 * A storm with a volume that opens, and echo strong enough for a core or a
 * downburst to be in it. One whose listing gives no peak is offered: the
 * tour looks, and says so if it finds nothing.
 */
export function tourOffered(volume: { tier?: number | null; peak_dbz?: number | null } | null | undefined): boolean {
  if (!volume || volume.tier === TIER_UNOPENABLE) return false;
  return volume.peak_dbz === null || volume.peak_dbz === undefined || volume.peak_dbz >= TOUR_DBZ;
}
