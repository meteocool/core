import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, readSettings, SETTINGS_KEY, setFlightSetting } from "../../src/lib/studio/flight/settings.ts";

test("a first flight has the radar beams and high fidelity off", () => {
  assert.equal(DEFAULT_SETTINGS.radarBeams, false);
  assert.equal(DEFAULT_SETTINGS.highFidelity, false);
  assert.deepEqual(readSettings(null), DEFAULT_SETTINGS);
});

test("a setting kept is read back as it was kept", () => {
  assert.equal(readSettings(JSON.stringify({ radarBeams: true })).radarBeams, true);
});

test("high fidelity kept on is read back on, and kept off, or as something else, is off", () => {
  assert.equal(readSettings(JSON.stringify({ highFidelity: true })).highFidelity, true);
  assert.equal(readSettings(JSON.stringify({ highFidelity: false })).highFidelity, false);
  assert.equal(readSettings(JSON.stringify({ highFidelity: 1 })).highFidelity, false);
  assert.equal(readSettings(JSON.stringify({ radarBeams: true })).highFidelity, false);
});

test("settings kept unreadably are read as a first flight has them", () => {
  assert.deepEqual(readSettings("{not json"), DEFAULT_SETTINGS);
  assert.deepEqual(readSettings("[true]"), DEFAULT_SETTINGS);
  assert.deepEqual(readSettings("true"), DEFAULT_SETTINGS);
});

test("a setting kept as something other than on or off is read as a first flight has it", () => {
  assert.equal(readSettings(JSON.stringify({ radarBeams: "yes" })).radarBeams, false);
});

test("a setting no longer offered is forgotten", () => {
  assert.deepEqual(Object.keys(readSettings(JSON.stringify({ radarBeams: true, gone: true }))), Object.keys(DEFAULT_SETTINGS));
});

test("high fidelity chosen is kept for the next flight, with the settings beside it", () => {
  const kept = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  try {
    setFlightSetting("radarBeams", true);
    setFlightSetting("highFidelity", true);
    assert.deepEqual(readSettings(kept.get(SETTINGS_KEY) ?? null), { ...DEFAULT_SETTINGS, radarBeams: true, highFidelity: true });
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
