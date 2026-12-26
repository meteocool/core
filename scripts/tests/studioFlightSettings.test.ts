import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { get } from "svelte/store";
import {
  DEFAULT_SETTINGS, flightSettings, fovOf, framesMost, keptSettings, nightShown, readSettings, setRealNight,
} from "../../src/lib/studio/flight/settings.ts";
import { AURORA_OFFERED } from "../../src/lib/studio/flight/aurora.ts";
import { REAL_WIND_OFFERED } from "../../src/lib/studio/flight/wind.ts";

test("a first flight has the radar beams, and one kept before they were for everyone gets them once", () => {
  assert.equal(DEFAULT_SETTINGS.radarBeams, true);
  assert.equal(DEFAULT_SETTINGS.stormScale, true);
  assert.deepEqual(readSettings(null), DEFAULT_SETTINGS);
  assert.equal(readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, radarBeams: false, version: 5 })).radarBeams, true);
  // Switched off since, they stay off.
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, radarBeams: false })).radarBeams, false);
});

test("a first flight flies in still air, and one switched to the real wind keeps it", () => {
  assert.equal(DEFAULT_SETTINGS.realWind, false);
  assert.equal(readSettings(JSON.stringify({ radarBeams: true })).realWind, false);
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, realWind: true })).realWind, true);
});

test("a first flight has sundogs, and one kept before they were for everyone gets them once", () => {
  assert.equal(DEFAULT_SETTINGS.sundogs, true);
  assert.equal(readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, sundogs: false, version: 5 })).sundogs, true);
  // Switched off since, they stay off.
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, sundogs: false })).sundogs, false);
});

test("a first flight has no aircraft lights, and one switched to them keeps them", () => {
  assert.equal(DEFAULT_SETTINGS.aircraftLights, false);
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, aircraftLights: true })).aircraftLights, true);
});

test("a first flight has storms that act on it, and one kept before they were for everyone gets them once", () => {
  assert.equal(DEFAULT_SETTINGS.stormHazards, true);
  assert.equal(readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, stormHazards: false, version: 5 })).stormHazards, true);
  // Switched off since, they stay off.
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, stormHazards: false })).stormHazards, false);
});

test("a first flight has dry ground, and one switched to wet ground keeps it", () => {
  assert.equal(DEFAULT_SETTINGS.wetGround, false);
  assert.equal(readSettings(JSON.stringify({ radarBeams: true })).wetGround, false);
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, wetGround: true })).wetGround, true);
});

test("a first flight has no aurora, and one switched to it keeps it", () => {
  assert.equal(DEFAULT_SETTINGS.aurora, false);
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, aurora: true })).aurora, true);
});

test("a first flight has the sun's rays, and one kept before they were for everyone gets them once", () => {
  assert.equal(DEFAULT_SETTINGS.sunRays, true);
  // Kept off only because every setting is kept with the one that was changed: not a choice, before version 6.
  assert.equal(readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, sunRays: false, version: 5 })).sunRays, true);
  // Switched off since, they stay off.
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, sunRays: false })).sunRays, false);
});

test("a first flight has no pouches under the anvils, and one switched to them keeps them", () => {
  assert.equal(DEFAULT_SETTINGS.anvilPouches, false);
  assert.equal(DEFAULT_SETTINGS.puffShadows, false);
  assert.equal(readSettings(JSON.stringify({ radarBeams: true })).anvilPouches, false);
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, anvilPouches: true })).anvilPouches, true);
});

test("a first flight has wispy cloud edges and what a strong storm has under its base, and one kept before they were for everyone gets them once", () => {
  for (const name of ["cloudWisps", "stormAnatomy"] as const) {
    assert.equal(DEFAULT_SETTINGS[name], true);
    assert.equal(readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, [name]: false, version: 5 }))[name], true);
    // Switched off since, they stay off.
    assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, [name]: false }))[name], false);
  }
});

test("a first flight has the finer clouds, and one kept before they were for everyone gets them once", () => {
  assert.equal(DEFAULT_SETTINGS.fineClouds, true);
  // Kept off only because every setting is kept with the one that was changed: not a choice, before version 4.
  assert.equal(readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, fineClouds: false, version: 3 })).fineClouds, true);
  assert.equal(readSettings(JSON.stringify({ fineClouds: false })).fineClouds, true);
  // Switched off since, it stays off.
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, fineClouds: false })).fineClouds, false);
});

test("the clouds are reused between frames on every flight: a switch kept off from when there was one is forgotten", () => {
  assert.equal("reuseClouds" in DEFAULT_SETTINGS, false);
  assert.equal("reuseClouds" in readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, reuseClouds: false, version: 5 })), false);
  // The finer clouds switched off at version 4 were a choice, and stay off.
  assert.equal(readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, fineClouds: false, version: 4 })).fineClouds, false);
});

test("a first flight has the aircraft at half volume, and one kept at full before that comes down once", () => {
  assert.equal(DEFAULT_SETTINGS.soundVolume, 0.5);
  // Kept at full only because every setting is kept with the one that was changed: not a choice, before version 6.
  assert.equal(readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, soundVolume: 1, version: 5 })).soundVolume, 0.5);
  // Any other volume was chosen, off included.
  for (const chosen of [0, 0.3, 0.8]) {
    assert.equal(readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, soundVolume: chosen, version: 5 })).soundVolume, chosen);
  }
  // Turned up to full since, it stays there.
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, soundVolume: 1 })).soundVolume, 1);
});

test("a setting kept is read back as it was kept", () => {
  assert.equal(readSettings(JSON.stringify({ wetGround: true })).wetGround, true);
  assert.equal(readSettings(JSON.stringify({ stormScale: false })).stormScale, false);
});

test("settings kept unreadably are read as a first flight has them", () => {
  assert.deepEqual(readSettings("{not json"), DEFAULT_SETTINGS);
  assert.deepEqual(readSettings("[true]"), DEFAULT_SETTINGS);
  assert.deepEqual(readSettings("true"), DEFAULT_SETTINGS);
});

test("a setting kept as something other than on or off is read as a first flight has it", () => {
  assert.equal(readSettings(JSON.stringify({ wetGround: "yes" })).wetGround, false);
  assert.equal(readSettings(JSON.stringify({ stormScale: "no" })).stormScale, true);
});

test("a setting no longer offered is forgotten", () => {
  assert.deepEqual(Object.keys(readSettings(JSON.stringify({ radarBeams: true, gone: true }))), Object.keys(DEFAULT_SETTINGS));
});

test("a first flight has the satellite's clouds, the real sun and cloud shadows on, each kept once switched off", () => {
  for (const key of ["satelliteClouds", "realSun", "cloudShadows"] as const) {
    assert.equal(DEFAULT_SETTINGS[key], true);
    assert.equal(readSettings(JSON.stringify({ radarBeams: true }))[key], true);
    assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, [key]: false }))[key], false);
    assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, [key]: 1 as unknown as boolean }))[key], true);
  }
});

test("cloud shadows kept off before they were on for everyone come back on, the rest as kept", () => {
  const before = readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, cloudShadows: false, wetGround: true }));
  assert.equal(before.cloudShadows, true);
  assert.equal(before.wetGround, true);
  assert.equal(readSettings(JSON.stringify({ cloudShadows: false, version: "2" })).cloudShadows, true);
});

test("the satellite's clouds and the real sun kept off before they were on for everyone come back on", () => {
  const atTwo = readSettings(JSON.stringify({ ...DEFAULT_SETTINGS, satelliteClouds: false, realSun: false, cloudShadows: false, version: 2 }));
  assert.equal(atTwo.satelliteClouds, true);
  assert.equal(atTwo.realSun, true);
  assert.equal(atTwo.cloudShadows, false);
});

test("settings are kept with their version, and read back as they were", () => {
  const settings = { ...DEFAULT_SETTINGS, realSun: true, cloudShadows: false, soundVolume: 0.3 };
  assert.deepEqual(readSettings(keptSettings(settings)), settings);
});

test("how a flight is drawn is set as it has always been drawn, and a choice kept wrong is dropped", () => {
  assert.equal(fovOf(DEFAULT_SETTINGS), 60);
  assert.equal(framesMost(DEFAULT_SETTINGS), 60);
  assert.equal(framesMost({ frameLimit: "screen" }), Infinity);
  assert.deepEqual([DEFAULT_SETTINGS.renderScale, DEFAULT_SETTINGS.cloudQuality, DEFAULT_SETTINGS.autoQuality], [1, 1, true]);
  assert.equal(readSettings(keptSettings({ ...DEFAULT_SETTINGS, frameLimit: "30" })).frameLimit, "30");
  assert.equal(readSettings(JSON.stringify({ frameLimit: "500", version: 3 })).frameLimit, "60");
  assert.equal(readSettings(JSON.stringify({ frameLimit: 30, renderScale: "half", version: 3 })).renderScale, 1);
});

test("every setting that is on or off has a switch on the card, with a name and a line saying what it shows", () => {
  const card = readFileSync(new URL("../../src/components/studio/flight/FlightSettings.svelte", import.meta.url), "utf8");
  const { settings } = JSON.parse(readFileSync(new URL("../../src/locale/en.json", import.meta.url), "utf8")).studio.flight;
  for (const [name, value] of Object.entries(DEFAULT_SETTINGS)) {
    // The aurora's comes back when it is on offer.
    if (typeof value !== "boolean" || (name === "aurora" && !AURORA_OFFERED)) continue;
    assert.ok(card.includes(`{ kind: "switch", name: "${name}"`), `${name} has no switch`);
    assert.ok(settings[name] && settings[`${name}_hint`], `${name} has no words`);
  }
});

test("while there is no wind by height it is not on offer: its switch is hidden, and the aircraft flies in still air whatever is kept", () => {
  assert.equal(REAL_WIND_OFFERED, false);
  const read = (path: string) => readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8");
  assert.match(read("components/studio/flight/FlightSettings.svelte"), /REAL_WIND_OFFERED \? \[\{ kind: "switch", name: "realWind" \} as Row\] : \[\]/);
  assert.match(read("lib/studio/flight/pilot.ts"), /this\.realWind = REAL_WIND_OFFERED && settings\.realWind;/);
});

test("while the aurora is not on offer it has no switch, and no picture asks for it whatever is kept", () => {
  assert.equal(AURORA_OFFERED, false);
  const read = (path: string) => readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8");
  assert.ok(!read("components/studio/flight/FlightSettings.svelte").includes("name: \"aurora\""));
  assert.match(read("layers/nightPass.ts"), /if \(AURORA_OFFERED && get\(flightSettings\)\.aurora\) drawAurora\(/);
});

test("the real night brings the real sun with it, and leaves it there", () => {
  flightSettings.set({ ...DEFAULT_SETTINGS, realSun: false, realNight: true });
  // Nothing without the real sun, so it does not count as on.
  assert.equal(nightShown(get(flightSettings)), false);
  setRealNight(true);
  assert.equal(nightShown(get(flightSettings)), true);
  setRealNight(false);
  assert.deepEqual([get(flightSettings).realSun, get(flightSettings).realNight], [true, false]);
  flightSettings.set({ ...DEFAULT_SETTINGS });
});
