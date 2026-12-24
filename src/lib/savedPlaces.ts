/**
 * The places a reader has saved (home, work, tonight's destination), to ask
 * the radar about without panning there.
 *
 * Kept in this browser's localStorage, or the app's web view's, and nowhere
 * else: not sent to the backend, not logged, not part of a shared link. A
 * link to an inspected point says where the point is, as it does for any
 * other point, and never what the reader calls it.
 *
 * The key carries the shape's version. What is stored may be missing, cut
 * short or another version's, so it is read an entry at a time and whatever
 * is not a place is left out.
 */
import { get, readonly, writable } from "svelte/store";

export const SAVED_PLACES_KEY = "savedPlaces.v1";

/** Longer names are cut: they are a row in a list. */
export const NAME_MAX = 60;

export interface SavedPlace {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

export type NewPlace = Omit<SavedPlace, "id">;

const within = (value: unknown, limit: number): value is number => (
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit
);

const tidy = (name: string): string => name.trim().replace(/\s+/g, " ").slice(0, NAME_MAX).trim();

/** The list as stored, back; anything that is not a place, or repeats an id, left out. */
export function readPlaces(text: string | null): SavedPlace[] {
  if (!text) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((item): SavedPlace[] => {
    if (item === null || typeof item !== "object") return [];
    const { id, name, lat, lon } = item as Record<string, unknown>;
    if (typeof id !== "string" || !id || seen.has(id)) return [];
    if (typeof name !== "string" || !tidy(name) || !within(lat, 90) || !within(lon, 180)) return [];
    seen.add(id);
    return [{ id, name: tidy(name), lat, lon }];
  });
}

/** The same place for a reader: within about a hundred metres. */
export function samePlace(a: { lat: number; lon: number }, b: { lat: number; lon: number }): boolean {
  return Math.abs(a.lat - b.lat) < 0.001 && Math.abs(a.lon - b.lon) < 0.001;
}

/** The saved place at these coordinates, if there is one. */
export function placeAt(places: readonly SavedPlace[], at: { lat: number; lon: number }): SavedPlace | null {
  return places.find((place) => samePlace(place, at)) ?? null;
}

const places = writable<SavedPlace[]>([]);
const kept = writable(true);

/** The saved places, in the order they were saved. */
export const savedPlaces = readonly(places);

/** Whether the last change reached storage. False where it is blocked or full: the list then lasts for this page load. */
export const placesKept = readonly(kept);

/** What is in storage now; null where there is no reading it. */
function stored(): SavedPlace[] | null {
  try {
    return readPlaces(localStorage.getItem(SAVED_PLACES_KEY));
  } catch {
    return null;
  }
}

/** Read the list again: at startup, and when another tab has changed it. */
export function loadPlaces(): void {
  const found = stored();
  if (found) places.set(found);
}

/**
 * Change the list. From what is stored rather than what this page last read,
 * so a tab left open since yesterday does not put yesterday's list back.
 */
function change(edit: (list: SavedPlace[]) => SavedPlace[]): void {
  const next = edit((get(kept) ? stored() : null) ?? get(places));
  try {
    localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(next));
    kept.set(true);
  } catch {
    kept.set(false);
  }
  places.set(next);
}

/** An id free in `list`. Not `crypto.randomUUID`, which a page without HTTPS does not have. */
function freeId(list: readonly SavedPlace[]): string {
  let id: string;
  do id = Math.random().toString(36).slice(2, 10); while (!id || list.some((place) => place.id === id));
  return id;
}

/** Save a place. One already saved there stays as it is, under the reader's name for it. */
export function savePlace({ name, lat, lon }: NewPlace): void {
  const label = tidy(name);
  if (!label || !within(lat, 90) || !within(lon, 180)) return;
  change((list) => (placeAt(list, { lat, lon }) ? list : [...list, { id: freeId(list), name: label, lat, lon }]));
}

/** Rename a place. An empty name leaves the one it has. */
export function renamePlace(id: string, name: string): void {
  const label = tidy(name);
  if (!label) return;
  change((list) => list.map((place) => (place.id === id ? { ...place, name: label } : place)));
}

export function removePlace(id: string): void {
  change((list) => list.filter((place) => place.id !== id));
}

loadPlaces();
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event) => {
    // A null key is the whole storage cleared.
    if (event.key === SAVED_PLACES_KEY || event.key === null) loadPlaces();
  });
}
