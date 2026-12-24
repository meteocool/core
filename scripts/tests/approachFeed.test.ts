import assert from "node:assert/strict";
import test from "node:test";
import { get } from "svelte/store";
import type { Storm } from "../../src/api/index.ts";
import { areaAround, comingStorms, startApproachFeed } from "../../src/lib/approachFeed.ts";
import { archiveWindow, inspectLatLon, latLon, sharedActiveCap, toolbarVisible } from "../../src/stores.ts";
import { detail, feature, sid, storm, trackerTrack } from "./stormFixtures.ts";

/**
 * Which storms are looked at closely for the player's point, how often, and
 * what of the point goes out with the asking: nothing finer than the area.
 */

const HERE: [number, number] = [50.12345, 10.67891];
const COMING = sid("A");
const LEAVING = sid("B");
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
/** A storm last at `lon` on the reader's latitude, going east by `step` degrees a scan. */
const moving = (id: string, lon: number, step: number, seen: string): Storm => storm(
  id, { last_seen: seen, primary_track: `${id}-t` }, [2, 1, 0].map((back) => [lon - back * step, 50.12]),
);

function backend(list: () => Storm[]) {
  const urls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = decodeURIComponent(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    urls.push(url);
    const id = /\/storms\/(\w+)/.exec(url)?.[1];
    const one = list().find((each) => each.id === id);
    const body = url.includes("/lightning/stats")
      ? { bins: Array<number>(30).fill(1), bin_size_min: 1 }
      : one
        ? detail(one, { tracks: [trackerTrack(`${id}-t`, [feature("f", 0)])] })
        : { type: "FeatureCollection", features: list() };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { urls, restore: () => { globalThis.fetch = original; } };
}
const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });

test("the area asked for is the same all over a half-degree square, and reaches 40 km past it", () => {
  assert.deepEqual(areaAround([50.12345, 10.67891]), [9.5, 49.5, 12, 51]);
  assert.deepEqual(areaAround([50.49, 10.51]), areaAround([50.01, 10.99]));
  assert.deepEqual(areaAround([-0.1, -0.1]), [-1.5, -1, 1, 0.5]);
});

/** Run `body` with the feed on for a reader at HERE, and put everything back. */
async function withFeed(
  list: () => Storm[], body: (feed: ReturnType<typeof startApproachFeed>, urls: string[]) => Promise<void>,
): Promise<void> {
  const server = backend(list);
  sharedActiveCap.set("radar");
  archiveWindow.set(null);
  inspectLatLon.set(null);
  latLon.set(HERE);
  const feed = startApproachFeed();
  try {
    await settle();
    await body(feed, server.urls);
  } finally {
    feed.stop();
    server.restore();
    archiveWindow.set(null);
    inspectLatLon.set(null);
    toolbarVisible.set("yes");
    latLon.set(null as never);
  }
}
const ids = () => get(comingStorms).map(({ id }) => id);
const lists = (urls: string[]) => urls.filter((url) => /\/storms\?/.test(url));

test("only a storm coming this way is asked about, and once a scan", async () => {
  let seen = minutesAgo(5);
  await withFeed(() => [moving(COMING, 10.3, 0.05, seen), moving(LEAVING, 11.4, 0.05, seen)], async (feed, urls) => {
    assert.deepEqual(ids(), [COMING]);
    assert.deepEqual(get(comingStorms)[0].strikes, { halfHour: 30, tenMinutes: 10 });
    const about = () => urls.filter((url) => /\/storms\/\w|lightning/.test(url)).length;
    assert.equal(about(), 2);
    assert.ok(!urls.some((url) => url.includes(LEAVING)));

    // The same scan again: the list only. A new one: the storm again.
    await feed.refresh();
    assert.equal(about(), 2);
    seen = minutesAgo(1);
    await feed.refresh();
    assert.equal(about(), 4);
  });
});

test("a look that overtakes a refresh has its new storms, and asks for none of them twice", async () => {
  let seen = minutesAgo(5);
  await withFeed(() => [moving(COMING, 10.3, 0.05, seen)], async (feed, urls) => {
    const about = () => urls.filter((url) => /\/storms\/\w|lightning/.test(url)).length;
    const [before, first] = [lists(urls).length, get(comingStorms)[0]];

    // Overtaken with the list on its way.
    seen = minutesAgo(3);
    await Promise.all([feed.refresh(), feed.look()]);
    assert.deepEqual([lists(urls).length, about()], [before + 1, 4]);
    assert.notEqual(get(comingStorms)[0], first);

    // Overtaken with the storm's own answer on its way.
    let answer = () => {};
    const held = new Promise<void>((resolve) => { answer = resolve; });
    const quick = globalThis.fetch;
    globalThis.fetch = async (...asked) => {
      const response = await quick(...asked);
      if (about() > 4) await held;
      return response;
    };
    seen = minutesAgo(1);
    const refreshed = feed.refresh();
    await settle();
    assert.equal(about(), 6);
    const looked = feed.look();
    await settle();
    answer();
    await Promise.all([refreshed, looked]);
    assert.deepEqual([lists(urls).length, about()], [before + 2, 6]);
    assert.deepEqual(ids(), [COMING]);
  });
});

test("the reader's position is in no request, nor to be worked out from one", async () => {
  const seen = minutesAgo(5);
  const asked: string[][] = [];
  // Two readers of one square, the same storm coming to both: the same requests.
  for (const at of [HERE, [50.15, 10.72] as [number, number]]) {
    await withFeed(() => [moving(COMING, 10.3, 0.05, seen)], async (_feed, urls) => {
      latLon.set(at);
      await settle();
      assert.deepEqual(ids(), [COMING]);
      const boxes = lists(urls).map((url) => new URL(url, "http://localhost").searchParams.get("bbox")!.split(",").map(Number));
      assert.ok(boxes.length > 0);
      for (const box of boxes) assert.deepEqual(box, areaAround(HERE));
      asked.push(urls.map((url) => url.replace(/since=[^&]*/, "")));
    });
  }
  assert.deepEqual(asked[0], asked[1]);
});

test("a tapped point is looked at at once, near the reader or far, without a list of its own in the same square", async () => {
  // Over the reader, going north: past them, and coming to a point nine kilometres on.
  const north = (seen: string) => storm(
    COMING, { last_seen: seen, primary_track: `${COMING}-t` }, [2, 1, 0].map((back) => [10.68, 50.14 - back * 0.036]),
  );
  const seen = minutesAgo(1);
  await withFeed(() => [north(seen), moving(LEAVING, 13.9, 0.05, seen)], async (_feed, urls) => {
    const first = lists(urls).length;
    inspectLatLon.set([50.1449, 10.6801]);
    await settle();
    inspectLatLon.set([50.2, 10.68]);
    await settle();
    assert.ok(ids().includes(COMING));
    assert.equal(lists(urls).length, first);
    inspectLatLon.set([50.12, 14.3]);
    await settle();
    assert.deepEqual(ids(), [LEAVING]);
    assert.equal(lists(urls).length, first + 1);
  });
});

test("nothing is looked for in a past window, nor where there is no player", async () => {
  const seen = minutesAgo(5);
  await withFeed(() => [moving(COMING, 10.3, 0.05, seen)], async (feed, urls) => {
    assert.deepEqual(ids(), [COMING]);
    archiveWindow.set({ from: 0, to: 1 } as never);
    await settle();
    assert.deepEqual(ids(), []);
    archiveWindow.set(null);
    await settle();
    assert.deepEqual(ids(), [COMING]);
    toolbarVisible.set("no");
    await settle();
    assert.deepEqual(ids(), []);
    const asked = urls.length;
    await feed.refresh();
    assert.equal(urls.length, asked);
  });
});
