import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { lightningSummary, yTickLabel } from "../../src/lib/lightningChart.ts";
import type { Translate } from "../../src/locale/t.ts";

/**
 * The lightning histogram's y axis: labelled at its ends, the foot with 0
 * and the top with the busiest minute, wherever Chart.js lists them.
 */
test("the top of the axis reads the busiest minute", () => {
  assert.equal(yTickLabel(224, 224), "224");
});

test("the foot of the axis reads 0, not the quietest minute", () => {
  assert.equal(yTickLabel(0, 224), "0");
});

test("the ticks in between go unlabelled", () => {
  assert.equal(yTickLabel(100, 224), "");
  assert.equal(yTickLabel(200, 224), "");
});

const catalogue = (lang: string): Record<string, string> =>
  JSON.parse(readFileSync(new URL(`../../src/locale/${lang}.json`, import.meta.url), "utf8")) as Record<string, string>;

const formatIcu = (template: string, values: Record<string, string | number> = {}): string => {
  const withPlurals = template.replace(
    /\{(\w+),\s*plural,\s*one\s*\{([^}]*)\}\s*other\s*\{([^}]*)\}\}/g,
    (_m, name: string, one: string, other: string) => {
      const n = Number(values[name]);
      return (n === 1 ? one : other).replace(/#/g, String(n));
    },
  );
  return withPlurals.replace(/\{(\w+)\}/g, (_m, name: string) => String(values[name]));
};

const translator = (lang: string): Translate => {
  const messages = catalogue(lang);
  return (key, options) => {
    const template = messages[key];
    assert.ok(template !== undefined, `${lang}.json has no "${key}"`);
    return formatIcu(template, options?.values);
  };
};

const en = translator("en");
const de = translator("de");

test("lightningSummary reports no recent lightning when all bins are zero", () => {
  assert.equal(lightningSummary(Array(30).fill(0), en), catalogue("en").lightning_none);
  assert.equal(lightningSummary(Array(30).fill(0), de), catalogue("de").lightning_none);
});

test("lightningSummary summarizes total strikes, peak and 30-minute range live", () => {
  const bins = Array(30).fill(0);
  bins[29] = 1;
  assert.equal(
    lightningSummary(bins, en),
    "1 strike in the last 30 minutes, peak 1 per minute",
  );
  assert.equal(
    lightningSummary(bins, de),
    "1 Einschlag in den letzten 30 Minuten, Spitze 1 pro Minute",
  );

  bins[0] = 4;
  bins[10] = 12;
  assert.equal(
    lightningSummary(bins, en),
    "17 strikes in the last 30 minutes, peak 12 per minute",
  );
  assert.equal(
    lightningSummary(bins, de),
    "17 Einschläge in den letzten 30 Minuten, Spitze 12 pro Minute",
  );
});

test("lightningSummary summarizes archive window ending time", () => {
  const bins = Array(30).fill(0);
  bins[5] = 3;
  bins[20] = 9;
  const until = Math.floor(new Date(2026, 10, 25, 14, 30, 0).getTime() / 1000);
  assert.equal(
    lightningSummary(bins, en, until),
    "12 strikes in the 30 minutes ending 14:30, peak 9 per minute",
  );
  assert.equal(
    lightningSummary(bins, de, until),
    "12 Einschläge in den 30 Minuten bis 14:30, Spitze 9 pro Minute",
  );
});
