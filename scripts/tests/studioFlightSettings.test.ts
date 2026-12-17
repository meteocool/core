import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, keptSettings, readSettings } from "../../src/lib/studio/flight/settings.ts";

test("a first flight has the radar beams off", () => {
  assert.equal(DEFAULT_SETTINGS.radarBeams, false);
  assert.deepEqual(readSettings(null), DEFAULT_SETTINGS);
});

test("a setting kept is read back as it was kept", () => {
  assert.equal(readSettings(JSON.stringify({ radarBeams: true })).radarBeams, true);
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

test("a first flight has the satellite's clouds off, and they are kept once switched on", () => {
  assert.equal(DEFAULT_SETTINGS.satelliteClouds, false);
  assert.equal(readSettings(JSON.stringify({ radarBeams: true })).satelliteClouds, false);
  assert.equal(readSettings(JSON.stringify({ satelliteClouds: true })).satelliteClouds, true);
  assert.equal(readSettings(JSON.stringify({ satelliteClouds: 1 })).satelliteClouds, false);
});

test("a first flight has the painted sun, kept once switched on", () => {
  assert.equal(DEFAULT_SETTINGS.realSun, false);
  assert.equal(readSettings(JSON.stringify({ satelliteClouds: true })).realSun, false);
  assert.equal(readSettings(JSON.stringify({ realSun: true })).realSun, true);
});

test("a first flight has cloud shadows on, kept once switched off", () => {
  assert.equal(DEFAULT_SETTINGS.cloudShadows, true);
  assert.equal(readSettings(JSON.stringify({ satelliteClouds: true })).cloudShadows, true);
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, cloudShadows: false })).cloudShadows, false);
});

test("cloud shadows kept off before they were on for everyone come back on, the rest as kept", () => {
  const before = readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, cloudShadows: false, radarBeams: true }));
  assert.equal(before.cloudShadows, true);
  assert.equal(before.radarBeams, true);
  assert.equal(readSettings(JSON.stringify({ cloudShadows: false, version: "2" })).cloudShadows, true);
});

test("settings are kept with their version, and read back as they were", () => {
  const settings = { ...DEFAULT_SETTINGS, realSun: true, cloudShadows: false, soundVolume: 0.5 };
  assert.deepEqual(readSettings(keptSettings(settings)), settings);
});
