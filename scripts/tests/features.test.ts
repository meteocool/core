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
  "VITE_FEATURE_STORM_STYLES", "VITE_FEATURE_STUDIO", "VITE_FEATURE_METEOAIR", "VITE_FEATURE_PLACE_SEARCH",
  "VITE_FEATURE_STORM_TOUR", "VITE_FEATURE_SKYWATCH", "VITE_FEATURE_STORM_APPROACH",
  "VITE_FEATURE_SATELLITE_LIGHTNING", "VITE_FEATURE_CHASE_MODE",
];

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

test("production offers none of them", () => {
  const env = loadEnv("production", root, "VITE_FEATURE_");
  for (const flag of FLAGS) assert.equal(env[flag], "0", flag);
});

for (const mode of ["next", "development"]) {
  test(`${mode} offers all of them`, () => {
    const env = loadEnv(mode, root, "VITE_FEATURE_");
    for (const flag of FLAGS) assert.equal(env[flag], "1", flag);
  });
}
