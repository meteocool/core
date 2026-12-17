/**
 * Everything a flight needs before it can start, loaded once for the page,
 * with how far along it is: the flight's code (Studio's chunk) and the
 * aircraft's model and textures, decoded. Once it is done the flight starts
 * with all of it there: the aircraft drawn, the deck's buttons and the
 * cockpit's controls answering. The soundtrack is not part of it: the
 * flight's music starts streaming as the loading begins (soundtrack.ts) and
 * plays from whatever has come, and the sounds the flight makes up for
 * itself need nothing fetched.
 *
 * It starts when the reader takes off, not before: it is large, and a
 * phone's data may be counted, so neither the meteoair page nor the flight's
 * plan loads it ahead. A flight asked for from the map or by a link starts
 * it as it boards. Until it is done the flight shows how far it is
 * (components/studio/flight/FlightLoading.svelte). Whatever is fetched is
 * kept (assets.ts, and the modules' own), so asking again costs nothing and
 * a second flight never waits.
 *
 * Progress is counted in bytes where they are known: the files' own, and an
 * estimate for the code, whose chunks say nothing of their size. What fails
 * says so; asking again tries again from where it failed, but for the
 * code, which the browser never fetches again once an import of it has
 * failed: that failure says the page has to be loaded afresh (`stuck`).
 *
 * Small, and free of the flight's code, which it loads: the meteoair page
 * loads it at once.
 */
import { writable } from "svelte/store";
import { AIRCRAFT_FILES, fetchAsset } from "./assets";
import type { AircraftId } from "./assets";
import { SOUNDTRACK, streamFlightMusic } from "./soundtrack";

/** How the loading stands: not begun, under way, done, or failed; and how much has come, bytes, of how much. */
export interface FlightLoad {
  state: "idle" | "loading" | "ready" | "failed";
  loaded: number;
  total: number;
  /** Failed for its code: a module the browser will not fetch again (it keeps a failed import's failure), so only loading the page afresh helps. */
  stuck?: boolean;
}

export const flightLoad = writable<FlightLoad>({ state: "idle", loaded: 0, total: 0 });

/** What the flight's code counts as, bytes, against the files: about what its chunks weigh on the wire. */
const CODE_BYTES = 450_000;
/** The longest the code may take to come, ms, before the loading is said to have failed. */
const CODE_MOST_MS = 60_000;

/**
 * About what a flight in the airliner, the heaviest of the aircraft, fetches,
 * bytes, the menus' music aside and its own streamed as it plays: what the
 * meteoair page warns a phone of.
 */
export const FLIGHT_BYTES = CODE_BYTES + AIRCRAFT_FILES.a320.bytes + AIRCRAFT_FILES.a320.textureBytes + SOUNDTRACK.theme.bytes + SOUNDTRACK.tension.bytes;

/** The aircraft loaded or loading, each with how; and the one `flightLoad` speaks of, the last asked for. */
const loads = new Map<AircraftId, { done: Promise<void>; ready: boolean; tell: () => void }>();
let current: AircraftId | null = null;

/** The share of a load that has come, 0 to 1. */
export function shareOf(load: FlightLoad): number {
  return load.state === "ready" ? 1 : load.total > 0 ? Math.min(1, load.loaded / load.total) : 0;
}

/** Whether everything a flight in this aircraft needs is there. */
export const flightReady = (aircraft: AircraftId): boolean => loads.get(aircraft)?.ready ?? false;

/** Load everything a flight in this aircraft needs, or have it already; again after a failure. */
export function preloadFlight(aircraft: AircraftId = "a320"): Promise<void> {
  current = aircraft;
  const held = loads.get(aircraft);
  if (held) {
    held.tell();
    return held.done;
  }
  const files = AIRCRAFT_FILES[aircraft];
  const parts: Record<string, [number, number]> = {
    code: [0, CODE_BYTES], model: [0, files.bytes], textures: [0, files.textureBytes],
  };
  let state: FlightLoad["state"] = "loading";
  // Once this try has failed, what of it still comes in says nothing more: the failure stands until the next.
  let over = false;
  let stuck = false;
  const report = (next: FlightLoad["state"] = state) => {
    state = next;
    // Another aircraft was asked for since: how far that one is, is what is shown.
    if (over || current !== aircraft) return;
    let [loaded, total] = [0, 0];
    for (const [got, of] of Object.values(parts)) {
      loaded += Math.min(got, of);
      total += of;
    }
    flightLoad.set({ state, loaded, total, stuck: state === "failed" && stuck });
  };
  const counted = (part: string) => (got: number, of: number) => {
    parts[part] = [got, Math.max(of, got)];
    report();
  };
  const load = { done: Promise.resolve(), ready: false, tell: () => report() };
  loads.set(aircraft, load);
  report();
  // Its music, buffering meanwhile: not waited for.
  streamFlightMusic();

  const within = <T>(promise: Promise<T>, ms: number) => Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("the flight's code did not come")), ms)),
  ]);
  const failedCode = (error: unknown) => {
    stuck = true;
    throw error;
  };
  const code = within(import("../../../components/studio/Studio.svelte").catch(failedCode), CODE_MOST_MS).then(() => {
    parts.code = [CODE_BYTES, CODE_BYTES];
    report();
  });
  const model = fetchAsset(`${files.base}${files.model}`, files.bytes, counted("model"));
  const drawn = within(import("./warm").catch(failedCode), CODE_MOST_MS).then(({ warmFlight }) => warmFlight(aircraft, (got, of, known) => {
    parts.textures = [got, known ? of : Math.max(of, files.textureBytes)];
    report();
  }));
  load.done = Promise.all([code, model, drawn]).then(() => {
    load.ready = true;
    report("ready");
  }, (error: unknown) => {
    console.warn("The flight did not load", error);
    loads.delete(aircraft);
    report("failed");
    over = true;
    throw error;
  });
  return load.done;
}
