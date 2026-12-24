import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as intl from "intl-messageformat";
import { LOCALES } from "../../src/locale/choose.ts";

/**
 * The message catalogues against English, their source: a translation says
 * only what English has a key for, parses, and takes the same arguments. What
 * a language lacks is not an error, English stands in (src/locale/i18n.ts).
 */

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/locale");

// The package is built as both, and Node reads it as CommonJS.
const { IntlMessageFormat } = ("IntlMessageFormat" in intl ? intl : (intl as { default: typeof intl }).default);

type Node = { type: number; value?: string; options?: Record<string, { value: Node[] }>; children?: Node[] };

function flatten(value: unknown, prefix = "", into: Record<string, string> = {}): Record<string, string> {
  if (typeof value === "string") into[prefix] = value;
  else for (const [key, child] of Object.entries(value as object)) flatten(child, prefix ? `${prefix}.${key}` : key, into);
  return into;
}

const read = (file: string): Record<string, string> => flatten(JSON.parse(readFileSync(path.join(DIR, file), "utf8")));

/** The arguments a message takes; HTML is text to it, as svelte-i18n has it. */
function argumentsOf(message: string, language: string): string[] {
  const found = new Set<string>();
  const walk = (nodes: Node[]): void => nodes.forEach((node) => {
    // 1 to 6: an argument, a number, a date, a time, a select, a plural.
    if (node.type >= 1 && node.type <= 6) found.add(String(node.value));
    Object.values(node.options ?? {}).forEach((option) => walk(option.value));
  });
  walk(new IntlMessageFormat(message, language, undefined, { ignoreTag: true }).getAst() as Node[]);
  return [...found].sort();
}

const english = read("en.json");

for (const language of LOCALES.filter((locale) => locale !== "en")) {
  test(`${language}'s messages are English's, with its arguments`, () => {
    const studio = `studio/studio-text-${language}.json`;
    assert.ok(existsSync(path.join(DIR, studio)), `${studio} is missing`);
    const messages = { ...read(`${language}.json`), ...flatten(JSON.parse(readFileSync(path.join(DIR, studio), "utf8")), "studio") };
    for (const [key, message] of Object.entries(messages)) {
      // Lists are as long as their language makes them (loading_3d_words).
      if (/\.\d+$/.test(key)) continue;
      assert.ok(key in english, `${language} has ${key}, which English lacks`);
      assert.deepEqual(argumentsOf(message, language), argumentsOf(english[key], "en"), `${language}'s ${key}`);
    }
  });
}

const archive = read("archive/archive-text-en.json");

for (const language of LOCALES.filter((locale) => locale !== "en")) {
  test(`${language}'s archive messages are English's, with its arguments`, () => {
    for (const [key, message] of Object.entries(read(`archive/archive-text-${language}.json`))) {
      assert.ok(key in archive, `${language} has ${key}, which English lacks`);
      assert.deepEqual(argumentsOf(message, language), argumentsOf(archive[key], "en"), `${language}'s ${key}`);
    }
  });
}
