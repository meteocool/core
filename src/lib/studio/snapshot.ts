/**
 * A moment of a flight, as a link shared in flight carries it
 * (lib/studio/flightLink.ts): whatever the flight put in, packed
 * (packedSnapshot.ts), in base64url under `s`; links from before 2026-12-27
 * have it as JSON, and are read too. Read back as it is, unchecked past being an object;
 * the flight takes from it what it knows (lib/studio/flight/pilot.ts,
 * `resume`), and the page whose weather it was flown in (src/weatherSource.ts,
 * `weather`: `"live"` or absent).
 *
 * On its own and importing nothing but the packing, so the page can read it before it has
 * settled anything else.
 */
import { isPacked, packSnapshot, unpackSnapshot } from "./packedSnapshot";

export type FlightSnapshot = Record<string, unknown>;

/** The query's key for a snapshot. */
export const SNAPSHOT_KEY = "s";

/** A snapshot packed, in base64url without padding; numbers to what can be told apart in flight. */
export function writeSnapshot(snapshot: FlightSnapshot): string {
  const bytes = packSnapshot(snapshot);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A snapshot back from its base64url; null for nothing, or for anything that is not one. */
export function readSnapshot(text: string | null | undefined): FlightSnapshot | null {
  if (!text) return null;
  try {
    const binary = atob(text.trim().replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const value: unknown = isPacked(bytes) ? unpackSnapshot(bytes) : JSON.parse(new TextDecoder().decode(bytes));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as FlightSnapshot) : null;
  } catch {
    return null;
  }
}
