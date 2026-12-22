import assert from "node:assert/strict";
import test from "node:test";
import worker from "../../worker/index.ts";

/** A file asked for while its deploy is still spreading is missing for a moment, not for a year. */

const KEPT = "public, max-age=31536000, immutable";
/** The asset store: one chunk, and the headers of `public/_headers` on whatever is asked for. */
const ASSETS = {
  fetch: (request: Request) => {
    const found = new URL(request.url).pathname === "/assets/App-new.js";
    return Promise.resolve(new Response(found ? "export {};" : null, {
      status: found ? 200 : 404,
      headers: { "Cache-Control": KEPT, ...(found ? { "Content-Type": "text/javascript" } : {}) },
    }));
  },
};
const asked = (path: string) => worker.fetch(
  new Request(`https://meteocool.test${path}`),
  { ASSETS } as unknown as Parameters<typeof worker.fetch>[1],
  {} as Parameters<typeof worker.fetch>[2],
);

test("a chunk that is there is kept for good", async () => {
  const response = await asked("/assets/App-new.js");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), KEPT);
});

test("a missing file is not kept at all", async () => {
  for (const path of ["/assets/App-old.js", "/audio/none.mp3", "/none.html"]) {
    const response = await asked(path);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("Cache-Control"), "no-store", path);
  }
});
