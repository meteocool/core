import { test } from "node:test";
import assert from "node:assert/strict";

import { geocodingUrl } from "../../src/urls";
import { asFoundPlaces, placeInCountry, reverseGeocode, searchPlaces, stormPlace } from "../../src/lib/reverseGeocode";

/** Answers every request with `answer`, and remembers where each one went. */
function geocoder(answer: () => Response) {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    return answer();
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json" },
});

test("a point the geocoder has no answer for is nameless, and nobody else is asked", async () => {
  // What Nominatim says a few kilometres offshore: a 200 with an error in it.
  const server = geocoder(() => json({ error: "Unable to geocode" }));
  try {
    assert.equal(await reverseGeocode(54.4, 7.1, "en", "local", "test-miss"), null);
    assert.equal(await stormPlace(54.4, 7.1, "en"), null);
    assert.equal(server.calls.length, 2);
    for (const url of server.calls) assert.ok(url.startsWith(`${geocodingUrl}/reverse?`), url);
    // A miss is an answer: the same tap again asks nobody.
    assert.equal(await reverseGeocode(54.4, 7.1, "en", "local", "test-miss"), null);
    assert.equal(server.calls.length, 2);
  } finally {
    server.restore();
  }
});

test("a geocoder that fails is asked again next time, not remembered as a miss", async () => {
  let status = 502;
  const server = geocoder(() => (status === 200
    ? json({ address: { town: "Holzkirchen", county: "Landkreis Miesbach", state: "Bavaria", country: "Germany" } })
    : json({}, status)));
  try {
    assert.equal(await reverseGeocode(47.88, 11.7, "en", "local", "test-fail"), null);
    assert.equal(server.calls.length, 1);
    status = 200;
    assert.equal(await reverseGeocode(47.88, 11.7, "en", "local", "test-fail"), "Holzkirchen");
    assert.equal(server.calls.length, 2);
  } finally {
    server.restore();
  }
});

test("a flight's place has its country with it, or is the country alone", async () => {
  const answers = [{ town: "Holzkirchen", state: "Bavaria", country: "Germany" }, { country: "Austria" }, { village: "Nowhere" }];
  const server = geocoder(() => json({ address: answers.shift() }));
  try {
    assert.equal(await placeInCountry(47.88, 11.71, "en", "test-country"), "Holzkirchen, Germany");
    assert.equal(await placeInCountry(47.2, 12.71, "en", "test-country"), "Austria");
    assert.equal(await placeInCountry(47.3, 12.71, "en", "test-country"), "Nowhere");
  } finally {
    server.restore();
  }
});

const hit = (name: string, lat: number, lon: number, address: object, addresstype = "town") => ({
  name, lat: String(lat), lon: String(lon), addresstype, address,
});
const BAVARIA = { state: "Bavaria", country: "Germany" };

test("a search keeps one of each place, where there is radar, and no regions", () => {
  assert.deepEqual(asFoundPlaces([
    hit("Paris", 48.85, 2.35, { state: "Île-de-France", country: "France" }, "city"),
    hit("Paris", 48.86, 2.34, { state: "Île-de-France", country: "France" }, "suburb"),
    hit("Hambu", -7, 147, { country: "Papua New Guinea" }, "village"),
    hit("Freiburg", 46.8, 7.1, { country: "Switzerland" }, "state"),
    hit("Holzkirchen", 47.88, 11.7, { county: "Landkreis Miesbach", ...BAVARIA }),
    hit("Holzkirchen", 48.58, 13.24, { county: "Landkreis Passau", ...BAVARIA }, "village"),
    hit("Berlin", 52.5, 13.4, { state: "Berlin", country: "Germany" }, "city"),
  ]), [
    { name: "Paris", area: "Île-de-France, France", lat: 48.85, lon: 2.35 },
    { name: "Holzkirchen", area: "Landkreis Miesbach, Bavaria, Germany", lat: 47.88, lon: 11.7 },
    { name: "Holzkirchen", area: "Landkreis Passau, Bavaria, Germany", lat: 48.58, lon: 13.24 },
    { name: "Berlin", area: "Germany", lat: 52.5, lon: 13.4 },
  ]);
});

test("a search asks the app's own geocoder, near the map, once per name", async () => {
  const server = geocoder(() => json([hit("Springfield", 39.8, -89.6, { state: "Illinois", country: "United States" }, "city")]));
  try {
    const { signal } = new AbortController();
    assert.equal((await searchPlaces("Springfield", "de-DE", -90, signal)).length, 1);
    await searchPlaces("springfield", "de", -90, signal);
    assert.equal(server.calls.length, 1);
    assert.ok(server.calls[0].startsWith(`${geocodingUrl}/search?`), server.calls[0]);
    const asked = new URL(server.calls[0], "http://localhost").searchParams;
    assert.equal(asked.get("accept-language"), "de");
    assert.equal(asked.get("viewbox")?.split(",")[0], "-170");
    await searchPlaces("Springfield", "de", 11, signal);
    assert.equal(server.calls.length, 2);
  } finally {
    server.restore();
  }
});

test("a search that fails rejects, and is asked again", async () => {
  const server = geocoder(() => json({}, 502));
  try {
    const { signal } = new AbortController();
    await assert.rejects(searchPlaces("Hannover", "en", null, signal));
    await assert.rejects(searchPlaces("Hannover", "en", null, signal));
    assert.equal(server.calls.length, 2);
  } finally {
    server.restore();
  }
});
