import { test } from "node:test";
import assert from "node:assert/strict";

import { geocodingUrl } from "../../src/urls";
import { reverseGeocode, stormPlace } from "../../src/lib/reverseGeocode";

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
