/**
 * A storm's radar volume and its velocity, from the bytes on the wire to the
 * fields the renderers march.
 *
 * Kept apart from `cellCutaway.ts`, which fetches, so the tests can reach it:
 * fetching needs the page's base URLs, which exist only under Vite.
 *
 * ## The Volume
 *
 * `MCVX`, a version, the length of a JSON header and the header, then the
 * voxels, all little-endian, gzipped whole and served with
 * `Content-Encoding: gzip`, so the browser has already unwrapped it by the
 * time this sees it and the page ships no decompressor of its own. Version 1
 * is the only one there is: two bytes a voxel, reflectivity and confidence
 * interleaved, x fastest, rows south to north, the ground first, an RG8
 * texture as it stands.
 *
 * ## Its Velocity
 *
 * One radar's radial velocity through the same box is an object of its own,
 * at the volume's path with `mcvv` in place of `mcvx` (`velocityPath`), so
 * a reader who looks at the rain never downloads the wind. It is laid out
 * as the volume is: `MCVV`, version 1, the length of a JSON header and the
 * header, then one byte a voxel in the volume's own order, an R8 texture as
 * it stands, gzipped the same way. The bytes are site mode's `vrad-u8`: 0
 * where that radar's beams did not reach or there is no echo near enough to
 * draw, 1 where they reached and saw no echo, 2 to 254 are
 * (byte - 128) * 0.5 m/s away from the radar, and 255 is a fold the
 * unfolding left behind.
 *
 * A volume no radar's velocity reaches has no such object, and asking for it
 * is answered 404, or 403, as the bucket answers for a key it does not have.
 * That means none, not a failure.
 */
import { locateStorm, STORM_DBZ } from "./stormFrame";

const MAGIC = 0x5856434d; // "MCVX", little-endian
const VELOCITY_MAGIC = 0x5656434d; // "MCVV", little-endian

/** The bytes before the JSON header: the magic, the version and the header's length. */
const PREAMBLE = 12;

/** The one way a velocity object's bytes are written that this reads. */
const VELOCITY_ENCODING = "vrad-u8";

/** What a volume's velocity object says of itself: the one radar whose radial velocity it holds, and how it was read. */
export interface VelocityHeader {
  /** The volume's code, as its own header has it. */
  code: string;
  /** Its size in voxels, which is the volume's. */
  nx: number;
  ny: number;
  nz: number;
  /** How the bytes are written; `vrad-u8` is the only one read. */
  encoding: string;
  /** The reflectivity floor, dBZ, the object was written for; not read here. */
  floor_dbz: number;
  /** Which radar, by EUMETNET node code (`deisn`). */
  site: string;
  /** Where it stands: the bearing from it to every voxel is measured from here, for storm-relative velocity. */
  site_lon: number;
  site_lat: number;
  site_height_m: number;
  /** The lowest Nyquist velocity among the tilts used, m/s: a fold is a jump of twice this. Null where a tilt did not say. */
  nyquist_m_s: number | null;
  /** False where a tilt went in as measured, without a Nyquist velocity to unfold it by, folds and all. */
  dealiased: boolean;
  /** How many of its tilts went into the box. */
  tilts: number;
  /** The newest and the oldest of those tilts, ISO. */
  scanned_at: string | null;
  oldest_scan_at: string | null;
}

/** A volume's velocity once its object has been read: what it says of itself, and one byte a voxel. */
export interface CutawayVelocity {
  header: VelocityHeader;
  /** The `vrad-u8` byte of every voxel, in the volume's order, ready for an R8 `texImage3D` unchanged. */
  plane: Uint8Array;
}

/**
 * Which contents of its path a listed volume is: its version, or from a
 * backend that gives none, its size. Null where the list says neither.
 *
 * A scan built again puts its volumes at the same paths, so a path alone
 * does not say what is there.
 */
export function editionOf(listed: { version?: string | null; bytes?: number | null }): string | null {
  return listed.version ?? listed.bytes?.toString() ?? null;
}

/** Whether what is held of a path is no longer what the list has there. A list that does not say replaces nothing. */
export function isReplaced(held: string | null | undefined, listed: { version?: string | null; bytes?: number | null }): boolean {
  const edition = editionOf(listed);
  return edition !== null && edition !== held;
}

/** A listed file by what is at its path now, so what is held of it goes when it is replaced. */
export const fileKey = (listed: { path: string; version?: string | null; bytes?: number | null }): string => `${listed.path} ${editionOf(listed)}`;

/** What the header says about the box, once it has been read off the wire. */
export interface CutawayHeader {
  code: string;
  reference_time: string;
  /** Where the box is centred: its tile's middle in Mercator, or before tiles the storm's peak. */
  lon: number;
  lat: number;
  nx: number;
  ny: number;
  nz: number;
  /** Voxel size in metres, x then y then z. */
  step_m: [number, number, number];
  /** The box's corner relative to its centre, in metres. */
  origin_m: [number, number, number];
  /** Reflectivity is `byte / dbz_scale + dbz_floor`. */
  dbz_floor: number;
  dbz_scale: number;
  /** Which radars contributed, by EUMETNET node code (older volumes: DWD's bare short name). */
  sites: string[];
  /** Mean confidence through the 3-to-8 km layer, 0 to 1. */
  coverage: number;
  /** The network whose composite the core was found in; absent on older volumes. */
  network?: string | null;
  /** 1: drawn but not openable; 2: the cutaway opens. Absent on older volumes, which were all openable. */
  tier?: number | null;
  /** The newest and the oldest sweep in the box, ISO; absent on older volumes. */
  scanned_at?: string | null;
  oldest_scan_at?: string | null;
  /** The Web Mercator tile the box fills, z, x, y; absent on volumes from before tiles. */
  tile?: [number, number, number] | null;
  /**
   * Voxels at each end of each axis that are the neighbouring tiles' ground:
   * sampled, so the field interpolates across a seam, but never drawn as
   * this box. Absent on volumes from before tiles, which have none.
   */
  apron?: [number, number, number] | null;
}

export interface Cutaway {
  header: CutawayHeader;
  /** Which contents of its path this is, as the list named them when it was fetched; see `editionOf`. */
  edition?: string | null;
  /** Interleaved RG bytes, x fastest, ready for `texImage3D` unchanged. */
  voxels: Uint8Array;
  /**
   * Its velocity, which comes apart from it and only when asked for
   * (`loadVelocity` in cellCutaway.ts): undefined until it has been, and
   * while it is on its way; null for a volume with none; else the plane,
   * which fits the volume (`decodeVelocity`).
   */
  velocity?: CutawayVelocity | null;
  /**
   * For a core tile's parent made for the panels (`parentOf` in
   * volumeBox.ts), what it was made of, so its velocity is made the same
   * way: the four tiles' paths in `parentOf`'s order, null where one was not
   * there, which of them is the one opened, and their size, which the four
   * share. Absent on every other volume.
   */
  quad?: {
    paths: ReadonlyArray<string | null>;
    opened: number;
    child: Pick<CutawayHeader, "nx" | "ny" | "nz" | "apron">;
  };
  /** The box's size in metres, which is what the ray marches through. */
  extentM: [number, number, number];
  /**
   * Where the storm is inside the box, in kilometres from its centre.
   *
   * The box is a fixed 40 by 40 by 16 km around the cell's centroid, and a
   * storm rarely fills it: a camera framed on the box draws most cells as a
   * speck in a lot of empty air. These two put the camera on the weather
   * instead, which is the same problem `CellModel3D` solves with its frame.
   * See `locateStorm`.
   */
  centreKm: [number, number, number];
  halfKm: [number, number, number];
}

/** How big the box is on each axis, in metres, apron included: the texture's extent. */
function extentOf(header: CutawayHeader): [number, number, number] {
  return [
    header.nx * header.step_m[0],
    header.ny * header.step_m[1],
    header.nz * header.step_m[2],
  ];
}

/**
 * Read a volume off the wire: version 1, the only one there is. `stormDbz`
 * is what the storm's footprint is measured above; see `locateStorm`.
 */
export function decodeCutaway(buffer: ArrayBuffer, stormDbz = STORM_DBZ): Cutaway {
  const view = new DataView(buffer);
  if (buffer.byteLength < PREAMBLE || view.getUint32(0, true) !== MAGIC) throw new Error("not a volume");
  const version = view.getUint32(4, true);
  if (version !== 1) throw new Error(`unknown volume version ${version}`);

  const headerLength = view.getUint32(8, true);
  if (PREAMBLE + headerLength > buffer.byteLength) {
    throw new Error(`volume header wants ${headerLength} bytes, ${buffer.byteLength - PREAMBLE} are there`);
  }
  const header = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, PREAMBLE, headerLength)),
  ) as CutawayHeader;

  return cutawayOf(header, new Uint8Array(buffer, PREAMBLE + headerLength), stormDbz);
}

// Tiles are 106 across, older boxes 160 and four tiles together 210, all 32 high.
// At most 65,536 columns to frame and 8 MiB of reflectivity and confidence.
export function checkVolumeSize(nx: number, ny: number, nz: number): void {
  if (![nx, ny, nz].every((n) => Number.isInteger(n) && n > 0) || nx > 256 || ny > 256 || nz > 64) {
    throw new Error("invalid volume dimensions");
  }
}

/** A volume from its header and voxels, with its extent and its storm's frame worked out. */
export function cutawayOf(header: CutawayHeader, voxels: Uint8Array, stormDbz = STORM_DBZ): Cutaway {
  const { nx, ny, nz, step_m, apron } = header;
  checkVolumeSize(nx, ny, nz);
  if (!Array.isArray(step_m) || step_m.length !== 3 || !step_m.every((m) => Number.isFinite(m) && m > 0)) {
    throw new Error("invalid volume step");
  }
  if (apron != null && (!Array.isArray(apron) || apron.length !== 3
    || !apron.every((n, i) => Number.isInteger(n) && n >= 0 && 2 * n < [nx, ny, nz][i]))) {
    throw new Error("invalid volume apron");
  }
  const wanted = nx * ny * nz * 2;
  if (voxels.length !== wanted) {
    throw new Error(`volume is ${voxels.length} bytes, header wants ${wanted}`);
  }
  return { header, voxels, extentM: extentOf(header), ...locateStorm(header, voxels, stormDbz) };
}

/** Where a volume's velocity object is: its path with `mcvv` in place of `mcvx`; null for a path that is not a volume's. */
export function velocityPath(path: string): string | null {
  return path.endsWith(".mcvx") ? `${path.slice(0, -".mcvx".length)}.mcvv` : null;
}

/**
 * Read a volume's velocity object, for the volume of size `volume`; null
 * where it cannot be laid over that volume: not a velocity object, a version
 * or an encoding this does not know, another size, a header that is not
 * whole, or a byte count that is not one a voxel.
 *
 * Never thrown: the volume is still good without its velocity, and a plane
 * read the wrong way, or laid over voxels it does not belong to, would
 * colour the storm with a wind nobody measured.
 */
export function decodeVelocity(buffer: ArrayBuffer, volume: Pick<CutawayHeader, "nx" | "ny" | "nz">): CutawayVelocity | null {
  if (buffer.byteLength < PREAMBLE) return null;
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== VELOCITY_MAGIC || view.getUint32(4, true) !== 1) return null;
  const headerLength = view.getUint32(8, true);
  if (PREAMBLE + headerLength > buffer.byteLength) return null;
  let header: VelocityHeader;
  try {
    header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, PREAMBLE, headerLength))) as VelocityHeader;
  } catch {
    return null;
  }
  if (typeof header !== "object" || header === null || header.encoding !== VELOCITY_ENCODING) return null;
  if (header.nx !== volume.nx || header.ny !== volume.ny || header.nz !== volume.nz) return null;
  // Without the radar's place, storm-relative velocity has no bearing to work along.
  if (typeof header.site !== "string" || !Number.isFinite(header.site_lon) || !Number.isFinite(header.site_lat)) return null;
  const count = volume.nx * volume.ny * volume.nz;
  if (buffer.byteLength - PREAMBLE - headerLength !== count) return null;
  return { header, plane: new Uint8Array(buffer, PREAMBLE + headerLength, count) };
}
