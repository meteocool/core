import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LOCALES } from "../../src/locale/choose.ts";

/**
 * The privacy policy is one static page per language. Each says what the
 * English one says, so it has the same parts in the same order, links to the
 * same places, and lists the others.
 */

const path = (locale: string) => (locale === "en" ? "privacy.html" : `privacy/${locale}.html`);
const page = (locale: string) => readFileSync(new URL(`../../${path(locale)}`, import.meta.url), "utf8");

/** The policy's own tags, below the language list. The template's credit links a German page in German. */
const tags = (html: string) => {
  const policy = html.slice(html.indexOf("<hr />"));
  return [...policy.matchAll(/<[a-z][^>]*>/g)]
    .map(([tag]) => tag.replace(/\s+/g, " ").replace(/https:\/\/www\.ratgeberrecht\.eu\/[^"]*/, "ratgeberrecht"));
};

const english = tags(page("en"));

for (const locale of LOCALES) {
  test(`the privacy policy in ${locale} has every part of the English one`, () => {
    const html = page(locale);
    assert.match(html, new RegExp(`<html lang="${locale}">`));
    assert.deepEqual(tags(html), english);
  });

  test(`the privacy policy in ${locale} lists every language`, () => {
    const html = page(locale);
    for (const other of LOCALES) {
      assert.ok(html.includes(`hreflang="${other}" href="https://meteocool.com/${path(other)}"`), other);
      if (other === locale) continue;
      assert.ok(html.includes(`<a href="/${path(other)}${other === "en" ? "?lang=en" : ""}" hreflang="${other}"`), other);
    }
  });
}
