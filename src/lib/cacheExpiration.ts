import type { WorkboxPlugin } from "workbox-core";
import type { CacheExpiration } from "workbox-expiration";

type Expiry = Pick<CacheExpiration, "isURLExpired" | "expireEntries" | "updateTimestamp">;

export function cacheExpiration(active: () => Expiry, maxAgeSeconds: number): WorkboxPlugin {
  let sweeping: Promise<void> | undefined;
  async function sweep(expiry: Expiry) {
    // Workbox resolves overlapping expireEntries calls before it actually removes the entries.
    if (sweeping) await sweeping;
    return sweeping ??= expiry.expireEntries().finally(() => { sweeping = undefined; });
  }

  async function touch(expiry: Expiry, cacheName: string, request: Request, dated: boolean) {
    // Opaque responses have no Date. As in Workbox, allow one use while expiring them.
    if (!dated && await expiry.isURLExpired(request.url)) {
      await sweep(expiry);
      if (!await caches.match(request, { cacheName })) return;
    }
    await expiry.updateTimestamp(request.url);
  }

  return {
    async cachedResponseWillBeUsed({ cacheName, request, cachedResponse, event }) {
      if (!cachedResponse) return null;
      const expiry = active();
      const date = Date.parse(cachedResponse.headers.get("Date") ?? "");
      if (date < Date.now() - maxAgeSeconds * 1000) return null;
      event.waitUntil(touch(expiry, cacheName, request, Number.isFinite(date)));
      return cachedResponse;
    },
    async cacheDidUpdate({ request }) {
      const expiry = active();
      await expiry.updateTimestamp(request.url);
      await sweep(expiry);
    },
  };
}
