import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import test from "node:test";

/**
 * The flight's code is loaded with the flight, not with the 3D map.
 *
 * Everyone who opens the 3D map loads it and the app round it; a flight is
 * flown by a few. So the map takes what it draws of a flight through
 * `FlightSupport`, handed over at take-off, and never imports it: one
 * static import from the map's side would pull the flight's whole code into
 * the map's bundle without a single error to say so. This follows every
 * static import from the map and the app, as the bundler does (type-only
 * imports and `import()` left out), and fails on reaching the flight's.
 */

const ROOT = resolve(import.meta.dirname, "../..");

/** The flight's own: its directory, and what it hands the map (its sky's passes, the deck under its clouds among them). */
const FLIGHT_ONLY = [/^src\/lib\/studio\/flight\//, /^src\/layers\/(scenicPass|cloudShadow|nightPass|rayWeave|sunRays|eyePass)\.ts$/];

/** A module's static imports and re-exports, by specifier: not `import type`, not `import()`. */
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/gm;

function resolved(from: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const base = resolve(dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Every module of ours reached from `entries` by static imports, relative to the repository. */
function reached(...entries: string[]): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    let text = readFileSync(file, "utf8");
    if (file.endsWith(".svelte")) text = [...text.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]).join("\n");
    for (const [, specifier] of text.matchAll(IMPORT)) {
      const next = resolved(file, specifier);
      if (next) visit(next);
    }
  };
  for (const entry of entries) visit(resolve(ROOT, entry));
  return new Set([...seen].map((file) => relative(ROOT, file)));
}

test("nothing of the flight's is imported by the 3D map or the app", () => {
  const map = reached("src/caps/Cells3DCapability.ts", "src/App.svelte");
  assert.ok(map.has("src/layers/cellVolumeLayer.ts"), "the walk does not reach the map's own storm layer");
  const flights = [...map].filter((file) => FLIGHT_ONLY.some((pattern) => pattern.test(file)));
  assert.deepEqual(flights, []);
});

test("the walk does reach the flight's code from the flight", () => {
  // Or the test above could pass by reaching nothing.
  const flight = reached("src/lib/studio/flight/pilot.ts");
  for (const file of ["src/lib/studio/flight/cloudCover.ts", "src/lib/studio/flight/deckShape.ts", "src/layers/scenicPass.ts", "src/layers/cloudShadow.ts", "src/lib/cloudDeck.ts"]) {
    assert.ok(flight.has(file), file);
  }
});
