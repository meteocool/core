import { get } from "svelte/store";
import { NETWORK_CODES, isAbsent, networkGround } from "./ground";
import type { NetworkGround } from "./ground";
import { maskPath } from "./tileMask";
import type { MaskPath } from "./tileMask";
import type { NetworkEvent } from "../api/events";

/**
 * A network, by the code the backend files it under. Not `dmax`, which is
 * DWD's and shares only the socket event.
 */
export type NetworkCode = Exclude<NetworkEvent["network"], "dmax">;

/**
 * DWD tiles with the other networks' ground cut out of them: their
 * countries, for the most part, and beyond every border the ground one of
 * their radars is the nearest to (`extents.ts`).
 *
 * There their own layers should be on screen.
 * Stacking them on top of DWD is not enough: every palette here is partly
 * transparent, so DWD underneath would blend through into colours neither
 * radar measured. Clipping the DWD layer is not possible either: it is an
 * `ol/layer/WebGLTile`, whose render events carry a `WebGLRenderingContext`
 * and no 2D context to call `clip()` on.
 *
 * So the holes are punched into the tile images themselves, before OpenLayers
 * sees them (`valueTiles.ts`, through `tileMask.ts`, which the 3D map cuts
 * with too). That works with either renderer.
 *
 * Only tiles that meet a hole are touched; the rest are returned exactly as
 * loaded, so most of the grid costs nothing.
 */

/** One network's hole: its rings, and their bounding box for a cheap first test. */
export type NetworkHole = MaskPath & { code: NetworkCode };

let cut: NetworkHole[] = [];
let cutFrom: NetworkGround["grounds"] | null = null;

/**
 * Every network's hole, the same objects until the ground itself changes.
 * Shared with the 3D map. Empty for a network no DWD radar reaches.
 */
export function networkHoles(): NetworkHole[] {
  const { grounds } = get(networkGround);
  if (grounds !== cutFrom) {
    cutFrom = grounds;
    cut = NETWORK_CODES.map((code) => ({ code, ...maskPath(grounds[code].dwd_hole) }));
  }
  return cut;
}

/** Every network the app knows. */
export const ALL_NETWORKS: NetworkCode[] = [...NETWORK_CODES];

/** What the live frame is holed for: every network the backend has. */
export const liveNetworks = (): NetworkCode[] => ALL_NETWORKS.filter((code) => !isAbsent(code));

/** A frame-to-holes map as one string, so an unchanged one is noticed as unchanged. */
export function holesSignature(holes: Map<string, NetworkCode[]>): string {
  return [...holes].map(([url, codes]) => `${url}=${codes.join(",")}`).join("|");
}
