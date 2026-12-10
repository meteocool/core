/**
 * Reading the radar's precipitation classes under a flight, without ever
 * waiting for them.
 *
 * `classAt` answers at once from what has been fetched, and asks for what has
 * not: the frame that names the tile set, then the one 512 px tile that holds
 * the place. Until that arrives the answer is "no class", which the weather
 * treats as today's inference from the echo, so a slow network costs a few
 * seconds of the older look and nothing else. A tile that is not there (the
 * service has none outside its coverage, which is normal) is remembered as
 * such and not asked for again.
 *
 * Nothing here touches the network itself: the fetching is handed in, which
 * keeps this module free of the browser and testable on its own. The wiring
 * to the real service is in precipitationNow.ts.
 */
import { CLASS_ZOOM, classAtPixel, tilePixelOf } from "./precipitation";

/** A decoded tile: one class byte per pixel. */
export interface ClassRaster {
  width: number;
  height: number;
  values: Uint8Array;
}

/** What the reader needs from the outside. */
export interface ClassSources {
  /** The tile address template of the newest set at a moment (unix seconds, null for now), or null where there is none. */
  frame(moment: number | null): Promise<string | null>;
  /** The decoded tile at an address, or null where there is none. */
  tile(url: string): Promise<ClassRaster | null>;
  /** The time now, milliseconds. */
  now(): number;
}

/** How long the live frame is trusted before the next is asked for, milliseconds: the classes are rebuilt every five minutes. */
export const ASK_AGAIN_MS = 5 * 60_000;
/** Past moments this close share one answer, seconds. */
export const SAME_MOMENT_S = 10 * 60;
/** How many tiles are kept: a flight crosses a few at most. */
const KEPT_TILES = 24;
/** How many frames are kept, the live one and past moments: a pinned time moves on ten minutes at a time. */
const KEPT_FRAMES = 12;

interface Frame {
  askedAt: number;
  /** The address template, or null while unknown or where the service has none. */
  template: string | null;
}

/** The moment a pinned time belongs to: floored to ten minutes, null for now. */
export const momentOf = (step: number | null): number | null => (step === null ? null : Math.floor(step / SAME_MOMENT_S) * SAME_MOMENT_S);

/** The address of the tile at `z`, `x` and the bottom-up row `y` in a template. */
export const tileUrl = (template: string, z: number, x: number, y: number): string => (
  template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{-y}", String(y))
);

/** A reader of the classes under a point; `classAt` never waits and never throws. */
export function makeClassReader(sources: ClassSources) {
  const frames = new Map<string, Frame>();
  const asking = new Set<string>();
  const tiles = new Map<string, ClassRaster | null>();
  const loading = new Set<string>();

  const askFrame = (moment: number | null): Frame => {
    const key = String(moment);
    const known = frames.get(key);
    // The live frame is rebuilt every five minutes; a past one that failed or was not there is tried again as late, one that came never.
    const stale = known !== undefined && (moment === null || known.template === null) && sources.now() - known.askedAt >= ASK_AGAIN_MS;
    if ((known === undefined || stale) && !asking.has(key)) {
      asking.add(key);
      const askedAt = sources.now();
      sources.frame(moment).then((template) => template, () => null).then((template) => {
        asking.delete(key);
        // Last in line, so that what is dropped for room is the moment asked for longest ago.
        frames.delete(key);
        frames.set(key, { askedAt, template });
        while (frames.size > KEPT_FRAMES) {
          const oldest = frames.keys().next();
          if (oldest.done) break;
          frames.delete(oldest.value);
        }
      });
    }
    return known ?? { askedAt: 0, template: null };
  };

  const keepRoom = () => {
    while (tiles.size >= KEPT_TILES) {
      const oldest = tiles.keys().next();
      if (oldest.done) return;
      tiles.delete(oldest.value);
    }
  };

  /** The class byte (2 drizzle to 7 hail) at a place and moment, or null where none is known yet or there is none. */
  function classAt(lon: number, lat: number, moment: number | null): number | null {
    const { template } = askFrame(moment);
    if (template === null) return null;
    const at = tilePixelOf(lon, lat, CLASS_ZOOM);
    const url = tileUrl(template, at.z, at.x, at.tmsY);
    const raster = tiles.get(url);
    if (raster === undefined) {
      if (!loading.has(url)) {
        loading.add(url);
        sources.tile(url).then((decoded) => decoded, () => null).then((decoded) => {
          loading.delete(url);
          keepRoom();
          tiles.set(url, decoded);
        });
      }
      return null;
    }
    return raster === null ? null : classAtPixel(raster, at.px, at.py);
  }

  return { classAt };
}
