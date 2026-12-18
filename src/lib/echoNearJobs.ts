/**
 * The echo near each block of a storm's volume (echoNear.ts), worked out
 * once a volume and off the page's thread: a pass over every voxel, several
 * times, for each of the dozens of volumes a scan brings at once.
 *
 * Asked for by whoever draws the volume, which goes on drawing it without
 * until it is there: nothing waits for it.
 */
import { echoNear, echoOf, reachKey } from "./echoNear";
import type { EchoNear, EchoReach } from "./echoNear";
import type { NearJob, NearReply } from "./echoNear.worker";

/** A volume as far as this needs it. */
interface Volume {
  header: { nx: number; ny: number; nz: number };
  voxels: Uint8Array;
  extentM: readonly [number, number, number] | readonly number[];
}

interface Kept {
  key: string;
  near: EchoNear | null;
  /** Who is to be told once it is there. */
  told: Set<() => void>;
}

/** One a volume, for the reach it was last asked with: a sky has one reach for every volume at a time. */
const kept = new WeakMap<Volume, Kept>();
const waiting = new Map<number, { entry: Kept; volume: Volume }>();
let jobs = 0;
/** The worker, once there is one; null where there can be none, and it is worked out here. */
let worker: Worker | null | undefined;

function working(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  if (typeof Worker === "undefined") return null;
  try {
    const made = new Worker(new URL("./echoNear.worker.ts", import.meta.url), { type: "module" });
    made.onmessage = ({ data }: MessageEvent<NearReply>) => {
      const entry = waiting.get(data.id)?.entry;
      waiting.delete(data.id);
      if (!entry) return;
      entry.near = data.near;
      for (const tell of entry.told) tell();
      entry.told.clear();
    };
    // One that will not start, or has died: what was asked of it is asked again, and worked out here.
    made.onerror = () => {
      made.terminate();
      worker = null;
      for (const { entry, volume } of waiting.values()) {
        kept.delete(volume);
        for (const tell of entry.told) tell();
      }
      waiting.clear();
    };
    worker = made;
  } catch {
    worker = null;
  }
  return worker;
}

/**
 * The echo near each block of `volume`, as far as a sky of `reach` looks:
 * null while it is being worked out, and `ready` is called when it is there.
 */
export function echoNearOf(volume: Volume, reach: EchoReach, ready: () => void): EchoNear | null {
  const key = reachKey(reach);
  let entry = kept.get(volume);
  if (entry?.key === key) {
    if (!entry.near) entry.told.add(ready);
    return entry.near;
  }
  entry = { key, near: null, told: new Set() };
  kept.set(volume, entry);
  const { nx, ny, nz } = volume.header;
  const extentKm: [number, number, number] = [volume.extentM[0] / 1000, volume.extentM[1] / 1000, volume.extentM[2] / 1000];
  const echo = echoOf(volume.voxels);
  const off = working();
  if (!off) {
    entry.near = echoNear(echo, [nx, ny, nz], extentKm, reach);
    return entry.near;
  }
  entry.told.add(ready);
  jobs += 1;
  waiting.set(jobs, { entry, volume });
  const job: NearJob = { id: jobs, echo, dims: [nx, ny, nz], extentKm, reach };
  off.postMessage(job, [echo.buffer]);
  return null;
}
