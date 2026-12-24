import assert from "node:assert/strict";
import test from "node:test";
import worker from "../../worker/index.ts";

/** `/chase`, the path a chase team's links name, is the map's page: the team and its key are in the fragment, which never comes here. */

const asked: string[] = [];
const ASSETS = {
  fetch: (request: Request) => {
    const { pathname, search } = new URL(request.url);
    asked.push(`${pathname}${search}`);
    const found = pathname === "/index.html";
    return Promise.resolve(new Response(found ? "<html><head></head><body>map</body></html>" : null, {
      status: found ? 200 : 404,
      headers: found ? { "Content-Type": "text/html; charset=utf-8" } : {},
    }));
  },
};
const ask = (path: string, method = "GET") => worker.fetch(
  new Request(`https://meteocool.test${path}`, { method }),
  { ASSETS } as unknown as Parameters<typeof worker.fetch>[1],
  {} as Parameters<typeof worker.fetch>[2],
);

test("/chase is the map's page, never indexed and never kept by a shared cache", async () => {
  asked.length = 0;
  const response = await ask("/chase");
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "<html><head></head><body>map</body></html>");
  assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
  assert.equal(response.headers.get("Cache-Control"), "private, no-cache");
  assert.equal(response.headers.get("Referrer-Policy"), "no-referrer");
  assert.deepEqual(asked, ["/index.html"]);
});

test("a query on /chase is not passed on, and nothing under it is a page", async () => {
  asked.length = 0;
  assert.equal((await ask("/chase?x=1")).status, 200);
  assert.deepEqual(asked, ["/index.html"]);
  assert.equal((await ask("/chase/teams")).status, 404);
  assert.equal((await ask("/chaser")).status, 404);
});
