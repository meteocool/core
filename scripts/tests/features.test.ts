import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadEnv } from "vite";

/**
 * Which features each deployment's build offers (src/features.ts), as Vite
 * reads them for its mode: production's build is `vite build` with no mode,
 * next's names its own, and the dev server and the UI tests run in
 * development.
 */

const root = new URL("../../", import.meta.url).pathname;
const FLAGS = [
  "VITE_FEATURE_STORM_STYLES", "VITE_FEATURE_STUDIO", "VITE_FEATURE_KONRAD_CELLS", "VITE_FEATURE_METEOAIR", "VITE_FEATURE_PLACE_SEARCH",
  "VITE_FEATURE_STORM_TOUR", "VITE_FEATURE_SKYWATCH", "VITE_FEATURE_STORM_APPROACH",
  "VITE_FEATURE_SATELLITE_LIGHTNING", "VITE_FEATURE_CHASE_MODE", "VITE_FEATURE_TILT_TOUR", "VITE_FEATURE_STORM_SCALE",
  "VITE_FEATURE_OUTFLOW_VIEW", "VITE_FEATURE_STORM_WIND", "VITE_FEATURE_RADAR_TOOLS",
  "VITE_FEATURE_RAIN_TOTALS",
  "VITE_FEATURE_RAIL_PRODUCTS", "VITE_FEATURE_SIDE_BY_SIDE", "VITE_FEATURE_SATELLITE_INFO",
];
/** Built, and offered nowhere until they are reworked. */
const HELD = ["VITE_FEATURE_RAIL_PRODUCTS", "VITE_FEATURE_SIDE_BY_SIDE", "VITE_FEATURE_SATELLITE_INFO"];

/** Each flag the module reads is one the env files set, and the other way about. */
test("src/features.ts reads every flag and no other", () => {
  const source = readFileSync(`${root}src/features.ts`, "utf8");
  const read = [...source.matchAll(/import\.meta\.env\.(VITE_FEATURE_\w+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(read, [...FLAGS].sort());
});

/** The one feature that asks the backend by itself: nothing starts it but the flag. */
test("storms on their way are only looked for where the build offers the line", () => {
  const app = readFileSync(`${root}src/App.svelte`, "utf8");
  const starts = [...app.matchAll(/^.*startApproachFeed\(.*$/gm)].map((m) => m[0]);
  assert.equal(starts.length, 1);
  assert.match(starts[0], /= FEATURES\.stormApproach && .*\? startApproachFeed\(\) : null;$/);
  const player = readFileSync(`${root}src/components/NowcastPlayback.svelte`, "utf8");
  assert.doesNotMatch(player, /startApproachFeed/);
});

/** Turned on before, or by a link, the cells would stay with no setting to turn them off again. */
test("KONRAD3D's cells are drawn on the 3D map only where the build offers their setting", () => {
  const app = readFileSync(`${root}src/App.svelte`, "utf8");
  assert.deepEqual([...app.matchAll(/cells3dVisible\.set\((.*)\);/g)].map((m) => m[1]), ["FEATURES.konradCells && Boolean(value)"]);
  const settings = readFileSync(`${root}src/components/SettingsDialog.svelte`, "utf8");
  assert.match(settings, /\{#if FEATURES\.konradCells\}\n(.*\n){1,3}.*settings\.konrad_cells"/);
});

test("the storms start as points on next, and as the cloud everywhere else", () => {
  const start = (mode: string) => loadEnv(mode, root, "VITE_DEFAULT_").VITE_DEFAULT_CLOUD_STYLE;
  assert.deepEqual(["next", "production", "development"].map(start), ["points", undefined, undefined]);
});

/** The one feature a flag keeps from starting at all: the flight is given the flag, and each way in asks it. */
test("a storm is seen from its radars tilt by tilt only where the build offers it", () => {
  const pilot = readFileSync(`${root}src/lib/studio/flight/pilot.ts`, "utf8");
  const start = pilot.slice(pilot.indexOf("  tiltTour(on: boolean): void {"));
  const leaves = start.indexOf("if (!on) {");
  const refuses = start.indexOf("if (!this.options.tiltTour) return;");
  const begins = start.indexOf("this.tour = {");
  // Leaving is never refused; starting is, before anything of the tour is set up.
  assert.ok(leaves > 0 && leaves < refuses && refuses < begins);
  const studio = readFileSync(`${root}src/components/studio/Studio.svelte`, "utf8");
  assert.match(studio, /new Pilot\(.*tiltTour: FEATURES\.tiltTour.*\)/);
  const flight = `${root}src/components/studio/flight/`;
  assert.match(readFileSync(`${flight}FlightKeys.svelte`, "utf8"), /FEATURES\.tiltTour \? \[\[\["Y"\], "tilts"\]/);
  assert.match(readFileSync(`${flight}TouchControls.svelte`, "utf8"), /\{#if FEATURES\.tiltTour\}\n(.*\n){1,3}.*on:click=\{act\("tilts"\)\}/);
  assert.match(readFileSync(`${flight}FlightDeck.svelte`, "utf8"), /\{#if FEATURES\.tiltTour && stormOffered\}\n(.*\n){1,2}.*pilot\.tiltTour\(true\)/);
});

/** The scale asks for the freezing level by itself, so the flight is given the flag and stands none without it. */
test("a storm cut open has a scale of heights beside it only where the build offers it", () => {
  const pilot = readFileSync(`${root}src/lib/studio/flight/pilot.ts`, "utf8");
  const stand = pilot.slice(pilot.indexOf("  private standScale(): void {"));
  const refuses = stand.indexOf("if (!cut || !looked || !this.stormScale || !this.options.stormScale) {");
  const [reads, asks] = [stand.indexOf("beginTops("), stand.indexOf("this.freezingAt(")];
  // Refused before the storm's echo is read or the freezing level asked for.
  assert.ok(refuses > 0 && refuses < reads && reads < asks);
  // And nothing else begins a reading, or asks for the freezing level.
  assert.equal([...pilot.matchAll(/beginTops\(/g)].length, 1);
  assert.equal([...pilot.matchAll(/this\.freezingAt\(/g)].length, 1);
  assert.equal([...pilot.matchAll(/freezingLevelAloft\(/g)].length, 1);
  const studio = readFileSync(`${root}src/components/studio/Studio.svelte`, "utf8");
  assert.match(studio, /new Pilot\(.*stormScale: FEATURES\.stormScale.*\)/);
  const settings = readFileSync(`${root}src/components/studio/flight/FlightSettings.svelte`, "utf8");
  assert.equal([...settings.matchAll(/name: "stormScale"/g)].length, 1);
  assert.match(settings, /\.\.\.\(FEATURES\.stormScale \? \[\{ kind: "switch", name: "stormScale" \} as Row\] : \[\]\),/);
});

/** The drawing is switched on in one place, so the flight is given the flag and refuses there. */
test("a storm's downburst and gust front are drawn only where the build offers it", () => {
  const pilot = readFileSync(`${root}src/lib/studio/flight/pilot.ts`, "utf8");
  const shows = pilot.slice(pilot.indexOf("  outflow(shown: boolean): void {"));
  const refuses = shows.indexOf("if (shown && !this.options.outflowView) return;");
  const sets = shows.indexOf("this.outflowSeen = shown;");
  // Hiding is never refused; showing is, before anything of the drawing is read.
  assert.ok(refuses > 0 && refuses < sets && sets < shows.indexOf("this.lookAtOutflow(true);"));
  // And nothing else switches it on.
  assert.equal([...pilot.matchAll(/this\.outflowSeen = /g)].length, 1);
  const studio = readFileSync(`${root}src/components/studio/Studio.svelte`, "utf8");
  assert.match(studio, /new Pilot\(.*outflowView: FEATURES\.outflowView.*\)/);
  const flight = `${root}src/components/studio/flight/`;
  assert.match(readFileSync(`${flight}FlightKeys.svelte`, "utf8"), /FEATURES\.outflowView \? \[\[\["Z"\], "outflow"\]/);
  assert.match(readFileSync(`${flight}TouchControls.svelte`, "utf8"), /\{#if FEATURES\.outflowView\}\n(.*\n){1,3}.*on:click=\{act\("outflow"\)\}/);
});

/** The key's turn and the bar's choice are the two ways in; a storm already looked at so, from a link, keeps its place in the bar. */
test("a storm is coloured by its wind only where the build offers it", () => {
  const pilot = readFileSync(`${root}src/lib/studio/flight/pilot.ts`, "utf8");
  assert.match(pilot, /this\.inspectAs\(next === "wind" && !this\.options\.stormWind \? null : next\);/);
  const studio = readFileSync(`${root}src/components/studio/Studio.svelte`, "utf8");
  assert.match(studio, /new Pilot\(.*stormWind: FEATURES\.stormWind.*\)/);
  const deck = readFileSync(`${root}src/components/studio/flight/FlightDeck.svelte`, "utf8");
  assert.match(deck, /INSPECT\.filter\(\(mode\) => mode !== "wind" \|\| FEATURES\.stormWind \|\| status\.inspecting === "wind"\)/);
});

/** Everything the panel alone turns on goes with it, so the panel and the player's speed are the only ways in. */
test("the radar tools and the playback speed are there only where the build offers them", () => {
  const app = readFileSync(`${root}src/App.svelte`, "utf8");
  assert.equal([...app.matchAll(/<ToolRail /g)].length, 1);
  assert.match(app, /\{#if FEATURES\.radarTools && .*\}\n.*<ToolRail /);
  assert.match(app, /function findStrikes\(\) \{\n {2}if \(!FEATURES\.radarTools \|\| /);
  const player = readFileSync(`${root}src/components/NowcastPlayback.svelte`, "utf8");
  assert.match(player, /\$: speedOffered = FEATURES\.radarTools && railFits\(/);
  assert.equal([...player.matchAll(/playbackSpeed\.update\(/g)].length, 1);
  assert.match(player, /\{#if speedOffered\}\n(.*\n){0,2}.*playbackSpeed\.update\(nextSpeed\)/);
});

test("the panel's products and its second map are there only where the build offers them", () => {
  const panel = readFileSync(`${root}src/components/ToolRail.svelte`, "utf8");
  assert.deepEqual([...panel.matchAll(/^.*<RailProducts .*$/gm)].map((m) => m[0].trim()), ["{#if FEATURES.railProducts}<RailProducts />{/if}"]);
  assert.match(panel, /\$: twoFit = FEATURES\.sideBySide && splitFits\(/);
  // Nothing else opens the second map.
  assert.equal([...panel.matchAll(/toggleBeside\b/g)].length, 2);
  assert.doesNotMatch(readFileSync(`${root}src/App.svelte`, "utf8"), /besideProduct\.|toggleBeside/);
});

test("production offers meteoair, the storm styles and the satellites' lightning, and none of the others", () => {
  const env = loadEnv("production", root, "VITE_FEATURE_");
  const offered = ["VITE_FEATURE_METEOAIR", "VITE_FEATURE_STORM_STYLES", "VITE_FEATURE_SATELLITE_LIGHTNING"];
  for (const flag of FLAGS) assert.equal(env[flag], offered.includes(flag) ? "1" : "0", flag);
});

for (const mode of ["next", "development"]) {
  test(`${mode} offers all of them but the ones held back everywhere`, () => {
    const env = loadEnv(mode, root, "VITE_FEATURE_");
    for (const flag of FLAGS) assert.equal(env[flag], HELD.includes(flag) ? "0" : "1", flag);
  });
}
