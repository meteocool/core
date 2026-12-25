/**
 * Fetching and unpacking the radar volume behind the cutaway view.
 *
 * Everything else the cell popup draws is inferred from KONRAD3D's seven or so
 * numbers of vertical structure: `cellVolume.ts` reuses one measured outline at
 * every height and fits a profile to it, which is honest about what it knows
 * and cannot, by construction, lean. This is the other kind of picture. The
 * bytes here are a real 3D field (the polar sweeps, resampled onto one map
 * tile of sky, about 26 by 26 by 16 km), so a core hanging downshear out over
 * its own inflow is in the data rather than in the renderer's imagination.
 *
 * ## Two Channels, and Why the Second One Matters
 *
 * Each voxel is two bytes: reflectivity and confidence. Confidence is how well
 * the radar network illuminated that voxel: one minus the product of
 * the misses over every sweep of every site that could reach it. It is zero
 * where no beam went: past the last range bin, and in the cone of silence
 * directly above each radar, where the antenna cannot tilt steeply enough.
 *
 * The renderer multiplies opacity by it, which keeps this view honest:
 * unsampled air fades out instead of ending in a crisp
 * surface, and the column over a radar dissolves rather than appearing as a
 * hole punched through the storm. A caption saying "coverage is worse at range"
 * under a confident-looking cloud would not do the same job, because nobody
 * reads the caption over the render.
 *
 * ## Velocity, Apart
 *
 * One radar's radial velocity through the same box, which the panels and
 * the 3D map colour the storm by when a reader asks for the wind
 * (`volumeVelocity.ts`), is an object of its own beside the volume, fetched
 * only then (`loadVelocity`). How both are laid out, and read, is
 * `volumeDecode.ts`.
 */
import type { CellVolume } from "../api";
import { tileBaseUrl } from "../urls";
import { tracked } from "./progress";
import { isAbort, timedFetch } from "./timedFetch";
import { STORM_DBZ } from "./stormFrame";
import { parentOf, parentVelocity, tileCode } from "./volumeBox";
import { cutawayOf, decodeCutaway, decodeVelocity, editionOf, isReplaced, velocityPath } from "./volumeDecode";
import type { Cutaway, CutawayHeader, CutawayVelocity } from "./volumeDecode";

// The volume and its header are defined beside their decoder, where the tests
// can reach them; every renderer has always imported them from here.
export { decodeCutaway, editionOf, fileKey, isReplaced } from "./volumeDecode";
export type { Cutaway, CutawayHeader, CutawayVelocity, VelocityHeader } from "./volumeDecode";

/**
 * A volume that is not there any more: past its retention, or never built.
 *
 * Told apart from a download that failed, which a link to the storm should
 * wait out rather than report as the storm being gone. The bucket answers
 * 403 rather than 404 for a key it does not have when listing is not
 * allowed, so both mean this.
 */
export class VolumeGone extends Error {
  /** Carried for the reports, which group by it (lib/shownFailure.ts). */
  readonly status: number;

  constructor(path: string, status: number) {
    super(`volume ${path}: ${status}`);
    this.name = "VolumeGone";
    this.status = status;
  }
}

/** Any other answer that was not the volume. */
class VolumeRefused extends Error {
  readonly status: number;

  constructor(path: string, status: number) {
    super(`volume ${path}: ${status}`);
    this.name = "VolumeRefused";
    this.status = status;
  }
}

/**
 * Pull one cell's volume down.
 *
 * The path comes from the API, bucket included, and the base is the one the
 * rendered tiles already use, so nothing here guesses a URL. A cell whose
 * volume was never built carries no path, and the caller never gets this far.
 */
export function loadCutaway(
  volume: CellVolume & { seed_dbz?: number | null },
  signal?: AbortSignal,
): Promise<Cutaway> {
  return tracked(volume.path, async () => {
    const response = await timedFetch(`${tileBaseUrl}/${volume.path}`, { signal });
    if (response.status === 403 || response.status === 404) throw new VolumeGone(volume.path, response.status);
    if (!response.ok) throw new VolumeRefused(volume.path, response.status);
    // The threshold the list measured the storm at, so the framing finds the
    // same storm; a cell's volume does not carry one.
    const cutaway = decodeCutaway(await response.arrayBuffer(), volume.seed_dbz ?? STORM_DBZ);
    cutaway.edition = editionOf(volume);
    return cutaway;
  });
}

/** The zoom a storm's cores are boxed at, finer than the rest of it; see the worker's `CORE_ZOOM`. */
const CORE_ZOOM = 11;

/**
 * A volume for the panels to show: the volume itself, or for a core's tile,
 * its parent made of it and its three siblings (`parentOf`).
 *
 * The map draws each tile on its own; this is only for the panel's window on
 * the storm, where 13 km is too narrow to see a core in. The siblings are
 * named from the opened tile's own path, as the worker files them: same scan,
 * same network. One that is not there is empty air, and one that fails to
 * load leaves the opened tile to show alone.
 */
export async function loadOpenedCutaway(
  volume: CellVolume & { seed_dbz?: number | null },
  signal?: AbortSignal,
): Promise<Cutaway> {
  const own = await loadCutaway(volume, signal);
  const tile = own.header.tile;
  if (!tile || tile[0] < CORE_ZOOM || !volume.path.includes(own.header.code)) return own;
  const [z, x, y] = tile;
  const quad = [[x & ~1, y & ~1], [x | 1, y & ~1], [x & ~1, y | 1], [x | 1, y | 1]];
  const paths = quad.map(([cx, cy]) => (
    cx === x && cy === y ? volume.path : volume.path.replace(own.header.code, tileCode(z, cx, cy))
  ));
  try {
    const children = await Promise.all(quad.map(async ([cx, cy], i) => {
      if (cx === x && cy === y) return own;
      try {
        return await loadCutaway({ ...volume, path: paths[i] }, signal);
      } catch (error) {
        if (error instanceof VolumeGone) return null;
        throw error;
      }
    }));
    const stormDbz = volume.seed_dbz ?? STORM_DBZ;
    const parent = parentOf(own, children, (header, voxels) => cutawayOf(header, voxels, stormDbz));
    // shortcut: a sibling replaced alone is not noticed until the panel opens again; compare all four if that shows.
    parent.edition = own.edition;
    // What it is made of, for its velocity to be made of theirs (`loadOpenedVelocity`).
    const { nx, ny, nz, apron } = own.header;
    parent.quad = {
      paths: paths.map((path, i) => (children[i] ? path : null)),
      opened: quad.findIndex(([cx, cy]) => cx === x && cy === y),
      child: { nx, ny, nz, apron },
    };
    return parent;
  } catch (error) {
    if (signal?.aborted) throw error;
    return own;
  }
}

/** An answer for a velocity object that was neither the object nor "none": a failure, which a later ask may get past. */
class VelocityRefused extends Error {
  readonly status: number;

  constructor(path: string, status: number) {
    super(`velocity ${path}: ${status}`);
    this.name = "VelocityRefused";
    this.status = status;
  }
}

/**
 * Pull one volume's velocity down, for a volume of size `size`: its plane,
 * or null where it has none.
 *
 * None without asking where the list says so (`velocity_site` null).
 * Otherwise asked for at `velocityPath`, where 403 and 404 mean none: a
 * volume without velocity has no object there. That covers a volume whose
 * list did not say, an older list or a path built here, such as an earlier
 * scan's or a core tile's siblings. An object that does not fit the volume
 * is none too (`decodeVelocity`). Any other answer, and a network that is
 * not there, is a failure, thrown.
 */
export function loadVelocity(
  volume: { path: string; velocity_site?: string | null },
  size: Pick<CutawayHeader, "nx" | "ny" | "nz">,
  signal?: AbortSignal,
): Promise<CutawayVelocity | null> {
  const path = velocityPath(volume.path);
  if (volume.velocity_site === null || path === null) return Promise.resolve(null);
  return tracked(path, async () => {
    const response = await timedFetch(`${tileBaseUrl}/${path}`, { signal });
    if (response.status === 403 || response.status === 404) return null;
    if (!response.ok) throw new VelocityRefused(path, response.status);
    return decodeVelocity(await response.arrayBuffer(), size);
  });
}

/**
 * The velocity of a volume the panels show (`loadOpenedCutaway`): its own,
 * or for a core tile's parent, its four tiles' stitched as its voxels are
 * (`parentVelocity`). A sibling's that would not load leaves its quarter
 * grey; the opened tile's own failing fails it all, to be asked again.
 */
export async function loadOpenedVelocity(
  volume: CellVolume, cutaway: Cutaway, signal?: AbortSignal,
): Promise<CutawayVelocity | null> {
  const quad = cutaway.quad;
  if (!quad) return loadVelocity(volume, cutaway.header, signal);
  // The opened tile's radar is the picture's: without it, none of theirs is drawn.
  if (volume.velocity_site === null) return null;
  const velocities = await Promise.all(quad.paths.map(async (path, i) => {
    if (path === null) return null;
    if (i === quad.opened) return loadVelocity(volume, quad.child, signal);
    try {
      return await loadVelocity({ path }, quad.child, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      return null;
    }
  }));
  return parentVelocity(quad.child, velocities, quad.opened);
}

/**
 * The opened volume's velocity, for the panels that show it, the cutaway
 * and the CAPPI: fetched once and shared while either is open, by the
 * volume's path and edition and the size of the box drawn (a core tile's
 * parent, or the tile alone where a sibling would not load), which the plane
 * has to fit.
 * The download is called off, and what came down let go of, once the last
 * panel holding it lets go. One that failed is let go of at once, so the
 * next ask fetches again.
 */
const openedVelocities = new Map<string, {
  users: number; abort: AbortController; velocity: Promise<CutawayVelocity | null>;
}>();

/** A panel's share of its opened volume's velocity; see `openedVelocities`. */
export interface VelocityHold {
  velocity: Promise<CutawayVelocity | null>;
  /** Done with it: the last one to let go calls the download off. Safe to call more than once. */
  release(): void;
}

/** Take a share of the opened volume's velocity, fetching it if no panel has; see `openedVelocities`. */
export function holdOpenedVelocity(volume: CellVolume, cutaway: Cutaway): VelocityHold {
  const { nx, ny, nz } = cutaway.header;
  const key = `${volume.path} ${cutaway.edition} ${nx}x${ny}x${nz}`;
  let entry = openedVelocities.get(key);
  if (!entry) {
    const abort = new AbortController();
    const made = { users: 0, abort, velocity: loadOpenedVelocity(volume, cutaway, abort.signal) };
    made.velocity.catch(() => {
      if (openedVelocities.get(key) === made) openedVelocities.delete(key);
    });
    openedVelocities.set(key, made);
    entry = made;
  }
  const held = entry;
  held.users += 1;
  let released = false;
  return {
    velocity: held.velocity,
    release() {
      if (released) return;
      released = true;
      held.users -= 1;
      if (held.users > 0) return;
      held.abort.abort();
      if (openedVelocities.get(key) === held) openedVelocities.delete(key);
    },
  };
}

/**
 * The volume a panel shows, as it now is at its path: what replaces the one
 * on screen, which stays until this has come. With `wind`, its velocity has
 * come too and is held until `release`, so the panel asking for it right
 * after draws the two together and never the storm in grey.
 */
async function loadReplacement(
  volume: CellVolume, wind: () => boolean, signal: AbortSignal,
): Promise<{ cutaway: Cutaway; release(): void }> {
  const cutaway = await loadOpenedCutaway(volume, signal);
  signal.throwIfAborted();
  const hold = wind() ? holdOpenedVelocity(volume, cutaway) : null;
  // One that will not come leaves the storm grey, as on opening it.
  await hold?.velocity.catch(() => null);
  if (signal.aborted) hold?.release();
  signal.throwIfAborted();
  return { cutaway, release: () => hold?.release() };
}

/**
 * A panel's volume, replaced at its path while it is open (`isReplaced`):
 * what is there now is fetched and handed to `draw`. The picture on screen
 * stays until then, and stays if it will not come, until the next list or
 * wake asks again.
 */
export class PanelReplacement {
  private coming: { edition: string | null; abort: AbortController } | null = null;

  /** Draw it in place; `abort` is what called its download off, and is the panel's own from here. */
  private readonly draw: (loaded: Cutaway, abort: AbortController) => Promise<void>;

  private readonly failed: (error: Error, volume: CellVolume) => void;

  constructor(draw: PanelReplacement["draw"], failed: PanelReplacement["failed"]) {
    this.draw = draw;
    this.failed = failed;
  }

  /** The volume as it is listed now, against the one `shown`; its velocity comes with it if `wind` says so once it is in. */
  async follow(shown: Cutaway | null, listed: CellVolume, wind: () => boolean): Promise<void> {
    if (!shown || !isReplaced(shown.edition, listed)) return;
    const edition = editionOf(listed);
    if (this.coming?.edition === edition) return;
    this.stop();
    const abort = new AbortController();
    const coming = { edition, abort };
    this.coming = coming;
    try {
      const { cutaway, release } = await loadReplacement(listed, wind, abort.signal);
      // Its velocity is asked for again by the panel as it draws, in the same hold.
      await this.draw(cutaway, abort);
      release();
    } catch (error) {
      if (!isAbort(error)) this.failed(error as Error, listed);
    } finally {
      if (this.coming === coming) this.coming = null;
    }
  }

  /** The panel closed, or something newer is asked for. */
  stop(): void {
    this.coming?.abort.abort();
  }
}

/**
 * A panel's velocity for the volume it opened: asked for only while the
 * storm is coloured by the wind (`want`), shared with the other panel
 * (`holdOpenedVelocity`), and handed to the panel once it has come. One
 * that would not come down is not asked for again until `retry`, which the
 * panel calls on its next way into a velocity quantity and on a wake.
 */
export class PanelVelocity {
  /** What is known of it: the plane, none (null), or not yet (undefined). */
  known: CutawayVelocity | null | undefined = undefined;

  private hold: VelocityHold | null = null;

  private failed = false;

  /** Told the velocity once it has come: the plane, or null for none. */
  private readonly landed: (velocity: CutawayVelocity | null) => void;

  constructor(landed: (velocity: CutawayVelocity | null) => void) {
    this.landed = landed;
  }

  /** Ask for it, unless it is known, on its way, or failed since the last `retry`; the panel's own abort lets go of it. */
  want(volume: CellVolume, cutaway: Cutaway, signal?: AbortSignal): void {
    if (this.known !== undefined || this.hold || this.failed || signal?.aborted) return;
    const hold = holdOpenedVelocity(volume, cutaway);
    this.hold = hold;
    signal?.addEventListener("abort", () => {
      if (this.hold === hold) this.forget();
    }, { once: true });
    hold.velocity.then((velocity) => {
      if (this.hold !== hold) return;
      this.known = velocity;
      this.landed(velocity);
    }, () => {
      // Drawn grey meanwhile; nothing on screen claims a radar.
      if (this.hold !== hold) return;
      hold.release();
      this.hold = null;
      this.failed = true;
    });
  }

  /** Let one that failed be asked for again. */
  retry(): void {
    this.failed = false;
  }

  /** Let go of it, and of what was known: another volume, or the panel gone. */
  forget(): void {
    this.hold?.release();
    this.hold = null;
    this.known = undefined;
    this.failed = false;
  }
}
