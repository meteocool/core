import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { get } from "svelte/store";

/** A localStorage that can be told to refuse, as a private window's or a full one does. */
const storage = {
  held: new Map<string, string>(),
  refusesReads: false,
  refusesWrites: false,
  getItem(key: string) {
    if (this.refusesReads) throw new Error("blocked");
    return this.held.get(key) ?? null;
  },
  setItem(key: string, value: string) {
    if (this.refusesWrites) throw new Error("blocked");
    this.held.set(key, value);
  },
};
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });

const {
  NAME_MAX, SAVED_PLACES_KEY, loadPlaces, placeAt, placesKept, readPlaces, removePlace, renamePlace, savedPlaces, savePlace,
} = await import("../../src/lib/savedPlaces.ts");

const HOME = { name: "Holzkirchen", lat: 47.8772, lon: 11.7016 };
const WORK = { name: "Munich", lat: 48.1371, lon: 11.5754 };
const names = () => get(savedPlaces).map((place) => place.name);

beforeEach(() => {
  storage.held.clear();
  storage.refusesReads = false;
  storage.refusesWrites = false;
  loadPlaces();
  // A write that works, so a refusal before does not carry over.
  removePlace("none");
});

test("nothing stored, or nothing readable, is no places", () => {
  for (const text of [null, "", "{", "null", "42", "{\"id\":\"a\"}", "[]", "[1, null, \"x\", []]"]) {
    assert.deepEqual(readPlaces(text), [], String(text));
  }
});

test("a broken entry goes and the ones beside it stay", () => {
  const good = { id: "a", ...HOME };
  const text = JSON.stringify([
    { id: "b", name: "No coordinates" },
    { id: "c", name: "Off the globe", lat: 91, lon: 0 },
    { id: "d", name: "Text for a number", lat: "47", lon: 11 },
    { id: "e", name: "  ", lat: 47, lon: 11 },
    { id: "", name: "No id", lat: 47, lon: 11 },
    { ...good, unknown: "from a later version" },
    { ...good, name: "Same id" },
  ]);
  assert.deepEqual(readPlaces(text), [good]);
});

test("a saved place is there after a reload", () => {
  savePlace(HOME);
  savePlace(WORK);
  loadPlaces();
  assert.deepEqual(names(), ["Holzkirchen", "Munich"]);
  assert.deepEqual(Object.keys(JSON.parse(storage.held.get(SAVED_PLACES_KEY)!)[0]).sort(), ["id", "lat", "lon", "name"]);
  assert.equal(get(placesKept), true);
});

test("saving the same place again keeps the reader's own name for it", () => {
  savePlace(HOME);
  renamePlace(get(savedPlaces)[0].id, "  Home  ");
  savePlace({ ...HOME, lat: HOME.lat + 0.0004 });
  assert.deepEqual(names(), ["Home"]);
  assert.equal(placeAt(get(savedPlaces), HOME)?.name, "Home");
  assert.equal(placeAt(get(savedPlaces), WORK), null);
});

test("an empty name is not a rename, and a long one is cut", () => {
  savePlace(HOME);
  const { id } = get(savedPlaces)[0];
  renamePlace(id, "   ");
  assert.deepEqual(names(), ["Holzkirchen"]);
  renamePlace(id, "x".repeat(200));
  assert.equal(names()[0].length, NAME_MAX);
});

test("a removed place is gone from storage too", () => {
  savePlace(HOME);
  savePlace(WORK);
  removePlace(get(savedPlaces)[0].id);
  loadPlaces();
  assert.deepEqual(names(), ["Munich"]);
});

test("a change builds on what another tab has stored since", () => {
  savePlace(HOME);
  storage.held.set(SAVED_PLACES_KEY, JSON.stringify([{ id: "other", ...WORK }]));
  savePlace(HOME);
  assert.deepEqual(names(), ["Munich", "Holzkirchen"]);
});

test("without storage the places last for the page load, and it says so", () => {
  storage.refusesReads = true;
  storage.refusesWrites = true;
  savePlace(HOME);
  savePlace(WORK);
  assert.deepEqual(names(), ["Holzkirchen", "Munich"]);
  assert.equal(get(placesKept), false);
  loadPlaces();
  assert.deepEqual(names(), ["Holzkirchen", "Munich"]);
});

test("storage that is full keeps the unsaved change through the next one", () => {
  savePlace(HOME);
  storage.refusesWrites = true;
  savePlace(WORK);
  renamePlace(get(savedPlaces)[0].id, "Home");
  assert.deepEqual(names(), ["Home", "Munich"]);
  assert.equal(get(placesKept), false);
});
