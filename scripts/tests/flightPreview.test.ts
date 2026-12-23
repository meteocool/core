import assert from "node:assert/strict";
import test from "node:test";
import { flightPreviewPathOf, previewPathFor } from "../../src/lib/sharePreview.ts";

/** A flight's link unfurls as the radar round where it starts, at its past scan where it names one. */

const card = (query: string) => flightPreviewPathOf(new URLSearchParams(query));

test("a live flight's card is the radar round its start, now", () => {
  assert.equal(
    card("fly=47.6,11.5&hdg=200&alt=FL120&spd=300kt&s=abc"),
    "/v3/preview/og.png?aspectRatio=wide&frame=true&latLonZ=47.6000,11.5000,7",
  );
});

test("a past flight's card is at its scan, with the hour before it", () => {
  assert.equal(
    card("fly=-33.9,151.2&at=2026-12-22T15:00Z"),
    "/v3/preview/og.png?aspectRatio=wide&frame=true&latLonZ=-33.9000,151.2000,7&from=20261222T1400Z&to=20261222T1500Z&t=20261222T1500Z",
  );
});

test("a malformed moment is left out, and nowhere to start is no card", () => {
  assert.equal(card("fly=47.6,11.5&at=yesterday"), "/v3/preview/og.png?aspectRatio=wide&frame=true&latLonZ=47.6000,11.5000,7");
  assert.equal(card("fly=95,11.5"), null);
  assert.equal(card("fly=47.6"), null);
  assert.equal(card("at=2026-12-22T15:00Z"), null);
  assert.equal(card("fly=47.6,11.5\"><script>"), null);
});

test("the share dialog shows a flight's link the card it unfurls as", () => {
  assert.equal(
    previewPathFor("https://app.meteocool.com/meteoair.html?fly=47.6,11.5&hdg=200&s=abc"),
    "/v3/preview/og.png?aspectRatio=wide&frame=true&latLonZ=47.6000,11.5000,7",
  );
  // Elsewhere `fly` is no flight, and a flight page link with nowhere to start falls back to the map's card.
  assert.equal(previewPathFor("https://meteocool.com/?fly=47.6,11.5"), "/v3/preview/og.png?aspectRatio=wide&frame=true&default");
  assert.equal(previewPathFor("https://meteocool.com/meteoair.html?fly=95,11.5"), "/v3/preview/og.png?aspectRatio=wide&frame=true&default");
});
