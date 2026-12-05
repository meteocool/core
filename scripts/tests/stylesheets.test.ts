import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

/**
 * The app's stylesheets cascade in one order (src/vendor.css, src/app.css). The build keeps an
 * order only within one file: stylesheets imported from scripts go into
 * whichever chunks it chooses, and the chunks' order on the page decides. On
 * 2026-12-05 the archive page's own import of global.css and glass.css made a
 * shared chunk that loaded before OpenLayers', which then drew its white
 * controls over the glass.
 */
const SRC = new URL("../../src/", import.meta.url).pathname;
const read = (path: string) => readFileSync(join(SRC, path), "utf8");
const cssImports = (css: string) => [...css.matchAll(/@import\s+"([^"]+)"/g)].map((m) => m[1]);

function scripts(dir: string): string[] {
  return readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return scripts(path);
    return /\.(ts|js|svelte)$/.test(entry.name) ? [path] : [];
  });
}

test("the libraries' stylesheet takes OpenLayers' and then Shoelace's two themes", () => {
  assert.deepEqual(cssImports(read("vendor.css")), ["ol/ol.css",
    "@shoelace-style/shoelace/dist/themes/light.css", "@shoelace-style/shoelace/dist/themes/dark.css"]);
});

test("the app's own stylesheet takes global and then the glass, last", () => {
  assert.deepEqual(cssImports(read("app.css")), ["./global.css", "./glass.css"]);
});

test("the archive page's stylesheet keeps the same order for the two it takes", () => {
  assert.deepEqual(cssImports(read("archive.css")), ["./global.css", "./glass.css"]);
});

test("no script imports one of the ordered stylesheets itself, only vendor.css, app.css or archive.css", () => {
  const ordered = /import\s+["'][^"']*(ol\/ol\.css|global\.css|glass\.css|shoelace\/dist\/themes\/[^"']+\.css)["']/;
  const strays = scripts(".").filter((path) => ordered.test(read(path)));
  assert.deepEqual(strays, []);
});

test("the app imports the libraries' stylesheet before anything else, and its own after", () => {
  const app = read("App.svelte");
  const imports = [...app.matchAll(/^import\s.*$/gm)].map((m) => m[0]);
  assert.equal(imports[0], "import \"./vendor.css\";");
  assert.ok(imports.includes("import \"./app.css\";"));
});

test("the archive page imports its one stylesheet", () => {
  assert.match(read("entrypoints/archive.ts"), /import\s+"\.\.\/archive\.css"/);
});
