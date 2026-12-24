/**
 * The storms that may be on their way to the player's point, kept current:
 * what lib/stormApproach.ts decides from.
 *
 * The list of storms says where each one is and has been; only a storm's own
 * answer has its frames' times and its outline, and its lightning is counted
 * apart. So the few that seem to come this way (`mayReach`) are asked for,
 * once per frame of theirs. On most days there are none, and all this asks
 * for is the list, where the map does not hold it for the whole area.
 *
 * Where the reader is stays here: storms are asked for by an area half a
 * degree coarse, lightning by the storm's own surroundings, and which storm
 * reaches the point is worked out on the device.
 */
import { get, writable } from "svelte/store";
import type { Readable } from "svelte/store";
import { fetchLightningStats, fetchStorm, fetchStorms, quietly } from "../api";
import type { Storm } from "../api";
import { archiveWindow, inspectLatLon, latLon, sharedActiveCap, toolbarVisible } from "../stores";
import { ACTIVE_MINUTES, ellipseRing4326 } from "./cellGeometry";
import type { Extent } from "./cellGeometry";
import { heldStormsIn } from "./stormResolver";
import { mayReach, STRIKES_WITHIN_KM, trackedStorm } from "./stormApproach";
import type { TrackedStorm } from "./stormApproach";

const storms = writable<TrackedStorm[]>([]);

/** The storms that may be coming, as last seen. Read them against the clock: nothing here ages them. */
export const comingStorms: Readable<TrackedStorm[]> = { subscribe: storms.subscribe };

/** The grid the area asked for is snapped to, in degrees: no finer than a county. */
const AREA_GRID_DEG = 0.5;
/** How far round that square: a storm further off than this is not said to be coming. */
const AREA_MARGIN_DEG = { lat: 0.5, lon: 1 };
/** At most this many are looked at closely, those that seem to pass nearest first. */
const MOST = 4;
const TEN_MINUTES = 10;

/** The square of the grid `point` ([lat, lon]) is in, and what is round it, as west, south, east, north. */
export function areaAround([lat, lon]: readonly [number, number]): Extent {
  const west = Math.floor(lon / AREA_GRID_DEG) * AREA_GRID_DEG;
  const south = Math.floor(lat / AREA_GRID_DEG) * AREA_GRID_DEG;
  return [
    west - AREA_MARGIN_DEG.lon, south - AREA_MARGIN_DEG.lat,
    west + AREA_GRID_DEG + AREA_MARGIN_DEG.lon, south + AREA_GRID_DEG + AREA_MARGIN_DEG.lat,
  ];
}

/** The strikes round a storm in the last half hour, and in the end of it. */
async function strikesRound([lon, lat]: readonly [number, number]): Promise<TrackedStorm["strikes"]> {
  const ring = ellipseRing4326(lon, lat, STRIKES_WITHIN_KM, STRIKES_WITHIN_KM, 0)
    .map((corner) => corner.map((degrees) => Number(degrees.toFixed(3))));
  const { bins, bin_size_min: size } = await fetchLightningStats(ring, quietly);
  const total = (counts: readonly number[]) => counts.reduce((sum, count) => sum + count, 0);
  return { halfHour: total(bins), tenMinutes: total(bins.slice(-Math.ceil(TEN_MINUTES / size))) };
}

/** What was read of a storm, and of which frame of it. */
type Reading = { seen: string; storm: TrackedStorm | null };

/**
 * Start keeping them, wherever the player is on screen. Returns `refresh`,
 * for when there are new storms to ask for (the `storms` event); `look`, for
 * when only the map holds new ones, which asks for no list; and the teardown.
 */
export function startApproachFeed(): { refresh: () => Promise<void>; look: () => Promise<void>; stop: () => void } {
  /** What was last read of each storm, by id. */
  let frames = new Map<string, Reading>();
  /** What is being read, by id and frame: a look that overtakes another waits for the same answers. */
  const underWay = new Map<string, Promise<Reading>>();
  /** The list last asked for, and of which area: another point in it is no reason to ask again. */
  let listing: { area: string; storms: Promise<Storm[]> } | null = null;
  let turn = 0;

  const subject = () => (get(toolbarVisible) === "yes" && get(sharedActiveCap) === "radar" && !get(archiveWindow)
    ? get(inspectLatLon) ?? get(latLon)
    : null);

  function listed(area: Extent, again: boolean): Promise<Storm[]> {
    const held = heldStormsIn(area);
    if (!held && !again && listing?.area === area.join()) return listing.storms;
    const answer = held ? Promise.resolve(held)
      : fetchStorms(area, ACTIVE_MINUTES, quietly).then(({ features }) => features ?? []);
    const mine = { area: area.join(), storms: answer };
    listing = mine;
    answer.catch(() => { if (listing === mine) listing = null; });
    return answer;
  }

  async function closely(storm: Storm): Promise<[string, Reading]> {
    const { id, last_seen: seen } = storm.properties;
    const known = frames.get(id);
    if (known?.seen === seen) return [id, known];
    const key = `${id} ${seen}`;
    let reading = underWay.get(key);
    if (!reading) {
      const [lon, lat] = storm.geometry.coordinates;
      reading = Promise.all([fetchStorm(id, quietly), strikesRound([lon, lat])])
        .then(([detail, strikes]) => ({ seen, storm: trackedStorm(detail, strikes) }))
        .finally(() => underWay.delete(key));
      underWay.set(key, reading);
    }
    return [id, await reading];
  }

  async function read(again: boolean): Promise<void> {
    const mine = ++turn;
    const at = subject();
    if (!at) {
      frames = new Map();
      listing = null;
      if (get(storms).length) storms.set([]);
      return;
    }
    const point: [number, number] = [at[1], at[0]];
    let list: Storm[];
    try {
      list = await listed(areaAround(at), again);
    } catch {
      // What is held grows old by itself, and is then not said any more.
      return;
    }
    if (mine !== turn) return;
    const near = list.flatMap((storm) => {
      const way = mayReach(storm, point, Date.now() / 1000);
      return way ? [{ storm, way }] : [];
    }).sort((a, b) => a.way.missKm - b.way.missKm || a.way.leadMin - b.way.leadMin)
      .slice(0, MOST).map(({ storm }) => storm);
    const answers = await Promise.allSettled(near.map(closely));
    if (mine !== turn) return;
    // One that could not be asked keeps what was last read of it.
    frames = new Map(answers.flatMap((answer, i) => {
      if (answer.status === "fulfilled") return [answer.value];
      const { id } = near[i].properties;
      const known = frames.get(id);
      return known ? [[id, known] as const] : [];
    }));
    const found = [...frames.values()].flatMap(({ storm }) => storm ?? []);
    if (found.length || get(storms).length) storms.set(found);
  }

  const refresh = () => read(true);
  const look = () => read(false);

  // The reader moving on a little is in the same place still; a tapped point, or another map, is looked at at once.
  let askedFor: string | null = null;
  const moved = () => {
    const at = subject();
    const key = at ? (get(inspectLatLon) ? at.join() : at.map((degrees) => degrees.toFixed(1)).join()) : null;
    if (key === askedFor) return;
    askedFor = key;
    void look();
  };
  const stops = [inspectLatLon, latLon, sharedActiveCap, archiveWindow, toolbarVisible].map((store) => store.subscribe(moved));

  return { refresh, look, stop: () => { turn += 1; stops.forEach((stop) => stop()); } };
}
