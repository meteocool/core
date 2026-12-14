import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

/**
 * Emoji that Unicode draws as text by default (🌧️, 🌤️, ⛰️) are written with
 * U+FE0F after them. Without it Firefox on a Mac finds no text glyph for one
 * and draws a box of hex digits, and from then on does so for that emoji
 * anywhere on the page, U+FE0F or not: one bare use breaks the rest.
 */

const SRC = new URL("../../src", import.meta.url).pathname;

/** The pictures past U+1F000, and the two below it that the app uses; the ✓ and ✦ it draws as text are not these. */
const BARE = /(?:(?!\p{Emoji_Presentation})\p{Extended_Pictographic}(?<=[\u{1F000}-\u{1FFFF}⛰⛈]))(?!\u{FE0F})/u;

const sources = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) => /\.(svelte|ts|json)$/.test(file));

test("the rule finds a bare emoji and passes one with U+FE0F", () => {
  assert.match("\u{1F327} Rain", BARE);
  assert.match("\u{26F0} 3D", BARE);
  assert.doesNotMatch("\u{1F327}\u{FE0F} Rain, \u{1F4A7} types, \u{2713}", BARE);
});

test("no source or string has an emoji without its U+FE0F", () => {
  const bare = sources.flatMap((file) => readFileSync(join(SRC, file), "utf8").split("\n")
    .flatMap((line, i) => (BARE.test(line) ? [`${file}:${i + 1} ${line.trim().slice(0, 80)}`] : [])));
  assert.deepEqual(bare, []);
});
