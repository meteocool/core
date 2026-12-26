/**
 * The skies a flight goes on to with N besides its own: past moments of the
 * radar's history with a storm in them (stormOfHistory.ts), each some hours
 * from the others.
 *
 * A flight stays for two storms in every sky, its own and the others turn
 * about: every second press is a change of time, which takes the map a few
 * seconds to load, and the other goes on in a sky that is in already.
 *
 * What is needed to aim at a storm of the next one, its lists, is fetched
 * ahead, while the flight is still in this one; the 3D map only loads it once
 * its window is open (`Pilot.next`).
 */
import type { ArchiveWindow } from "../../archive";
import { distanceM } from "./geo";
import type { StormTile, Strike } from "./spawn";
import type { HistoryStorm } from "./stormOfHistory";

/** How many storms are flown at before the time is changed. */
export const STORMS_A_SKY = 2;

/** A past sky to fly in: the storm it is for, its window on the archive, and the lists its storms are ranked from. */
export interface PastSky extends HistoryStorm {
  window: ArchiveWindow;
  tiles: StormTile[];
  strikes: Strike[];
}

/** Whether the next storm is in another sky: with `flown` of this one's flown at, and `offered` in it. */
export const leavesSky = (flown: number, offered: number): boolean => flown >= Math.min(STORMS_A_SKY, Math.max(offered, 1));

/** How far off two moments are for their weather to be another's, seconds. */
const APART_S = 6 * 3600;
/** How many of the history's best are gone round. */
const SKIES_MOST = 12;

/**
 * The history's storms to go to, of those listed best first: the best of
 * each quarter of a day, none from about the flight's own moment `own` (unix
 * seconds), and in an order of chance, so that it is not the same storm
 * after the first two every time.
 */
export function skiesOf(storms: readonly HistoryStorm[], own: number, random: () => number = Math.random): HistoryStorm[] {
  const kept: HistoryStorm[] = [];
  for (const storm of storms) {
    if (kept.length >= SKIES_MOST) break;
    if ([own, ...kept.map(({ at }) => at)].every((at) => Math.abs(storm.at - at) >= APART_S)) kept.push(storm);
  }
  for (let i = kept.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [kept[i], kept[j]] = [kept[j], kept[i]];
  }
  return kept;
}

/** A storm this near the one flown at says that the map has its sky, km. */
const IN_KM = 150;
/** The map's scan this near the moment is of that sky, seconds. */
const SCAN_S = 20 * 60;

/** Whether the 3D map has the sky of `at` in: its newest scan is of then, `slack` seconds more or less, and it has storms where the flight goes. */
export function skyIn(
  newest: number | null, at: number, tiles: readonly Pick<StormTile, "lon" | "lat">[], target: { lon: number; lat: number } | null, slack = 0,
): boolean {
  if (newest === null || Math.abs(newest - at) > SCAN_S + slack) return false;
  return !target || tiles.some((tile) => distanceM(tile.lon, tile.lat, target.lon, target.lat) / 1000 <= IN_KM);
}

/** Where a flight's past skies come from. */
export interface SkySource {
  /** The history's storms, best first; empty where there are none. */
  list: () => Promise<HistoryStorm[]>;
  /** One's sky; null where it has no storm after all, or did not come. */
  fetch: (storm: HistoryStorm) => Promise<PastSky | null>;
  /** The flight's own moment, unix seconds. */
  own: number;
  random?: () => number;
}

/** The past skies of one flight, the next always being fetched while there are any. */
export class PastSkies {
  private queue: HistoryStorm[] | null = null;
  private ready: PastSky | null = null;
  private fetching = false;
  private stopped = false;

  private readonly source: SkySource;

  constructor(source: SkySource) {
    this.source = source;
  }

  /** Have the next one fetched, unless it is, or is being. */
  async prepare(): Promise<void> {
    if (this.fetching || this.ready || this.stopped) return;
    this.fetching = true;
    try {
      this.queue ??= skiesOf(await this.source.list(), this.source.own, this.source.random);
      // Each looked at once at most: one that will not do is out, one flown in goes to the back.
      for (let left = this.queue.length; left > 0 && !this.ready && !this.stopped; left -= 1) {
        const storm = this.queue.shift()!;
        this.ready = await this.source.fetch(storm);
        if (this.ready) this.queue.push(storm);
      }
    } catch {
      // Asked again with the next storm: the flight goes on in its own sky until then.
    } finally {
      // Nothing listed may be the backend's moment.
      if (!this.queue?.length) this.queue = null;
      this.fetching = false;
    }
  }

  /** The next one, and the one after it fetched; null while there is none. */
  take(): PastSky | null {
    const sky = this.ready;
    this.ready = null;
    void this.prepare();
    return sky;
  }

  stop(): void {
    this.stopped = true;
  }
}
