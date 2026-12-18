import assert from "node:assert/strict";
import test from "node:test";
import type { CloudCoverFrame } from "../../src/api/index.ts";
import { NothingPublished } from "../../src/api/index.ts";
import type { CloudDeck } from "../../src/lib/cloudDeck.ts";
import { CloudCover, type CloudCoverSources } from "../../src/lib/studio/flight/cloudCover.ts";
import type { ValueRaster } from "../../src/lib/valuePng.ts";

/**
 * The satellite's cloud deck round a flight (lib/studio/flight/cloudCover.ts)
 * is of the moment the map shows: a past flight's of its own time, a live
 * one's of now, and never one moment's deck over another's sky.
 */

/** A frame of the listing whose tops' tile set is `tiles`, with tiles everywhere. */
const frame = (tiles: string): CloudCoverFrame => ({
  domain: "us",
  upstream_time: 0,
  source: "test",
  credit: tiles,
  top: { tile_id: tiles, values: { tile_id: tiles, encoding: "height-64m-u8" }, tiles: null },
  cover: null,
} as unknown as CloudCoverFrame);

/** A tile of cloud 640 m up all over. */
const CLOUDY: ValueRaster = { width: 4, height: 4, values: new Uint8Array(16).fill(10) };

/** A minute of flight at Oklahoma City, `slow` ticks of the pilot's, each awaited so what they ask for comes in. */
async function fly(cover: CloudCover, step: number | null, ticks: number, from = 0): Promise<void> {
  for (let tick = 0; tick < ticks; tick += 1) {
    cover.near(-97.5, 35.4, from + tick, step);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** A backend whose listing at each moment is `listings`' (undefined for none published), and what it was asked. */
function backend(listings: (at: number | null) => CloudCoverFrame[] | undefined | Promise<CloudCoverFrame[]>) {
  const asked: Array<number | null> = [];
  const sources: CloudCoverSources = {
    async list(at) {
      asked.push(at);
      const frames = await listings(at);
      if (!frames) throw new NothingPublished("/v3/radar/cloudcover");
      return frames;
    },
    tile: async () => CLOUDY,
  };
  return { asked, sources };
}

const PAST = 1_796_509_800; // 2026-12-05 22:30Z
const shown = () => {
  const decks: Array<CloudDeck | null> = [];
  return { decks, show: (deck: CloudDeck | null) => decks.push(deck), last: () => decks.at(-1) };
};

test("a past flight asks for the clouds of its own moment, and draws them", async () => {
  const { asked, sources } = backend((at) => (at === PAST ? [frame("then")] : [frame("now")]));
  const { show, last } = shown();
  await fly(new CloudCover(show, sources), PAST, 3);
  assert.deepEqual(asked, [PAST]);
  assert.equal(last()?.credit, "then");
});

test("a live flight asks for now", async () => {
  const { asked, sources } = backend(() => [frame("now")]);
  const { show, last } = shown();
  await fly(new CloudCover(show, sources), null, 3);
  assert.deepEqual(asked, [null]);
  assert.equal(last()?.credit, "now");
});

test("a past moment with no clouds kept draws none, not today's", async () => {
  const { sources } = backend((at) => (at === null ? [frame("now")] : undefined));
  const { show, decks } = shown();
  await fly(new CloudCover(show, sources), PAST, 4);
  assert.equal(decks.filter(Boolean).length, 0);
});

test("once the map moves to a past moment, the live deck goes at once and the past one's is asked for", async () => {
  const { asked, sources } = backend((at) => (at === null ? [frame("now")] : undefined));
  const { show, last } = shown();
  const cover = new CloudCover(show, sources);
  await fly(cover, null, 3);
  assert.equal(last()?.credit, "now");
  cover.near(-97.5, 35.4, 3, PAST);
  assert.equal(last(), null, "gone on the first tick at the new moment, before anything is answered");
  await fly(cover, PAST, 3, 4);
  assert.equal(last(), null);
  assert.deepEqual(asked, [null, PAST]);
});

test("a listing that would not come for a past moment draws nothing, and is asked again soon", async () => {
  let down = true;
  const { asked, sources } = backend((at) => {
    if (down) throw new Error("503");
    return at === PAST ? [frame("then")] : [frame("now")];
  });
  const { show, decks, last } = shown();
  const cover = new CloudCover(show, sources);
  await fly(cover, PAST, 3);
  assert.equal(decks.filter(Boolean).length, 0);
  down = false;
  await fly(cover, PAST, 3, 30);
  assert.deepEqual(asked, [PAST, PAST]);
  assert.equal(last()?.credit, "then");
});

test("an answer that comes for a moment no longer flown is let go", async () => {
  let release!: () => void;
  const late = new Promise<void>((resolve) => { release = resolve; });
  const { asked, sources } = backend(async (at) => {
    if (at === null) {
      await late;
      return [frame("now")];
    }
    return [frame("then")];
  });
  const { show, decks, last } = shown();
  const cover = new CloudCover(show, sources);
  // Asked for now; the map opens the past before it answers.
  cover.near(-97.5, 35.4, 0, null);
  cover.near(-97.5, 35.4, 1, PAST);
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await fly(cover, PAST, 3, 2);
  assert.deepEqual(asked, [null, PAST]);
  assert.ok(decks.every((deck) => deck?.credit !== "now"));
  assert.equal(last()?.credit, "then");
});
