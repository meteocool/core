/**
 * The ground each network's radar is drawn on, as the map divides Europe
 * now: `spec/coverage.json`'s, or, on a backend that serves fewer networks
 * than this app knows, that backend's own (`/v3/radar/coverage`).
 *
 * The app can be newer than the backend it talks to. A network the backend
 * does not know has no composite, and its name in a request is refused; and
 * the ground it takes from its neighbours here is ground they still draw
 * there. So such a network is asked about by name only once it is known to
 * be served, and where it is not, its neighbours keep what they had.
 *
 * What draws, cuts or tests a network's ground asks here each time, and
 * follows `networkGround` for the moment the answer changes.
 */
import { get, writable } from "svelte/store";
import type { Readable } from "svelte/store";
import type { CountryNetwork } from "../api/events";
import coverage from "../../spec/coverage.json" with { type: "json" };

export type Rings = number[][][];

/** A network's ground, and what of it is cut out of DWD's tiles; see `extents.ts`. */
export interface Ground {
  exclusive: Rings;
  dwd_hole: Rings;
}

/** What the backend publishes of it, as far as it is read here. */
export interface CoverageDocument {
  domains: Partial<Record<string, Ground>>;
}

export interface NetworkGround {
  grounds: Record<CountryNetwork, Ground>;
  /** The networks the backend does not have. */
  absent: readonly CountryNetwork[];
  /** Those of `RECENT_NETWORKS` it is known to have. */
  served: readonly CountryNetwork[];
}

const SHIPPED: Record<CountryNetwork, Ground> = coverage.domains;

/** Every network the app draws. */
export const NETWORK_CODES = Object.keys(SHIPPED) as CountryNetwork[];

/** The networks a backend may not have yet. A code leaves this list once every backend serves it. */
export const RECENT_NETWORKS: readonly CountryNetwork[] = ["hu", "is", "mt", "at", "ro", "es"];

const NOTHING: Ground = { exclusive: [], dwd_hole: [] };

const store = writable<NetworkGround>({ grounds: SHIPPED, absent: [], served: [] });

export const networkGround: Readable<NetworkGround> = { subscribe: store.subscribe };

let now: NetworkGround = get(store);
store.subscribe((value) => { now = value; });

/** The ground a network draws on, in EPSG:3857. Empty for one the backend does not have. */
export const groundOf = (network: CountryNetwork): Rings => now.grounds[network].exclusive;

export const isAbsent = (network: string): boolean => (now.absent as readonly string[]).includes(network);

/** Whether a network may be asked about by name: a recent one, only once it is known to be served. */
export const isServed = (network: CountryNetwork): boolean => (
  !isAbsent(network) && (!RECENT_NETWORKS.includes(network) || now.served.includes(network))
);

/** A network has answered with a frame, so the backend has it: and, where it did not a moment ago, the ground is the app's own again. */
export function networkAnswered(network: string): void {
  const code = NETWORK_CODES.find((known) => known === network);
  if (!code || isServed(code)) return;
  store.set(isAbsent(code)
    ? { grounds: SHIPPED, absent: [], served: [code] }
    : { ...now, served: [...now.served, code] });
}

/**
 * Take the backend's word for which networks it has, and, if it lacks any,
 * for the ground the others draw on. One that has them all draws the app's
 * own ground, and no recent network waits for its first frame to be named.
 */
export function adoptGround({ domains }: CoverageDocument): void {
  const absent = NETWORK_CODES.filter((code) => !domains[code]);
  const served = RECENT_NETWORKS.filter((code) => domains[code]);
  const grounds = absent.length
    ? Object.fromEntries(NETWORK_CODES.map((code) => [code, domains[code] ?? NOTHING])) as Record<CountryNetwork, Ground>
    : SHIPPED;
  store.set({ grounds, absent, served });
}
