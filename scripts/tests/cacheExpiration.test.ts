import assert from "node:assert/strict";
import test from "node:test";
import { cacheExpiration } from "../../src/lib/cacheExpiration.ts";

const request = new Request("https://example.com/tile.png");
const cacheName = "tiles";

function fixture(evict?: () => Promise<void>) {
  const pending: Promise<unknown>[] = [];
  const event = { waitUntil: (work: Promise<unknown>) => pending.push(work) } as unknown as ExtendableEvent;
  const recent = new Set<string>();
  let sweeps = 0;
  const expiry = {
    async isURLExpired() { return Boolean(evict); },
    async updateTimestamp(url: string) { recent.add(url); },
    async expireEntries() { sweeps++; await evict?.(); },
  };
  let active = false;
  const plugin = cacheExpiration(() => { active = true; return expiry; }, 60);
  return {
    async read(cachedResponse?: Response) {
      const result = await plugin.cachedResponseWillBeUsed!({ cacheName, request, event, cachedResponse });
      await Promise.all(pending);
      return result;
    },
    write: () => plugin.cacheDidUpdate!({ cacheName, request, event, newResponse: new Response() }),
    active: () => active,
    touched: () => recent.has(request.url),
    sweeps: () => sweeps,
  };
}

test("fresh hits retain LRU priority without scanning the cache", async () => {
  for (const date of [null, "invalid", new Date().toUTCString()]) {
    const cache = fixture();
    const tile = new Response(null, { headers: date ? { Date: date } : {} });
    assert.equal(await cache.read(tile), tile);
    assert.ok(cache.touched());
    assert.equal(cache.sweeps(), 0);
  }
});

test("a miss or an old Date goes to the network, and a successful fill enforces the cache bounds", async () => {
  const cache = fixture();
  assert.equal(await cache.read(), null);
  assert.ok(!cache.active());
  assert.equal(await cache.read(new Response(null, { headers: { Date: new Date(0).toUTCString() } })), null);
  assert.ok(cache.active(), "stale entries must be eligible for quota cleanup before replacement");
  assert.ok(!cache.touched());
  await cache.write();
  assert.ok(cache.touched());
  assert.equal(cache.sweeps(), 1);
});

test("concurrent undated hits can serve once while expiring, without reviving an evicted entry", async () => {
  const tile = new Response();
  let present = true;
  let sweeping = false;
  const cache = fixture(async () => {
    if (sweeping) return;
    sweeping = true;
    await new Promise<void>((resolve) => setImmediate(resolve));
    present = false;
    sweeping = false;
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { configurable: true, value: { match: async () => present ? tile : undefined } });
  try {
    const results = await Promise.all([cache.read(tile), cache.read(tile)]);
    assert.ok(results.every((result) => result === tile));
    assert.ok(!present);
    assert.ok(!cache.touched());

    present = true;
    const untracked = fixture(async () => {});
    assert.equal(await untracked.read(tile), tile);
    assert.ok(untracked.touched());
  } finally {
    if (original) Object.defineProperty(globalThis, "caches", original);
    else Reflect.deleteProperty(globalThis, "caches");
  }
});
