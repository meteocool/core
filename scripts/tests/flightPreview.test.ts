import assert from "node:assert/strict";
import test from "node:test";
import { flightCardPathOf, previewPathFor } from "../../src/lib/sharePreview.ts";

/** A flight's link unfurls as the flight page's own picture, wherever it starts. */

const card = (query: string) => flightCardPathOf(new URLSearchParams(query));

test("a flight's card is the flight page's picture, live or past", () => {
  assert.equal(card("fly=47.6,11.5&hdg=200&alt=FL120&spd=300kt&s=abc"), "/meteoair-card.jpg");
  assert.equal(card("fly=-33.9,151.2&at=2026-12-22T15:00Z"), "/meteoair-card.jpg");
});

test("nowhere to start is no card", () => {
  assert.equal(card("fly=95,11.5"), null);
  assert.equal(card("fly=47.6"), null);
  assert.equal(card("at=2026-12-22T15:00Z"), null);
  assert.equal(card("fly=47.6,11.5\"><script>"), null);
});

test("the share dialog shows a flight's link the card it unfurls as", () => {
  assert.equal(previewPathFor("https://app.meteocool.com/meteoair.html?fly=47.6,11.5&hdg=200&s=abc"), "/meteoair-card.jpg");
  // Elsewhere `fly` is no flight, and a flight page link with nowhere to start falls back to the map's card.
  assert.equal(previewPathFor("https://meteocool.com/?fly=47.6,11.5"), "/v3/preview/og.png?aspectRatio=wide&frame=true&default");
  assert.equal(previewPathFor("https://meteocool.com/meteoair.html?fly=95,11.5"), "/v3/preview/og.png?aspectRatio=wide&frame=true&default");
});
