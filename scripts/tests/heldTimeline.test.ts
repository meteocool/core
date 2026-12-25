import assert from "node:assert/strict";
import test from "node:test";
import type { RadarFrame, RadarFrames } from "../../src/api";
import { wholeTimeline } from "../../src/lib/heldTimeline.ts";

/** A timeseries answer that leaves out what the client said it holds: put together with that, it is the whole one. */

const frame = (tile_id: string) => ({ 300: { tile_id } as RadarFrame });
const HELD: RadarFrames = {
  frames: frame("hx-1"),
  networks: { ch: frame("ch-1"), fr: frame("fr-1") },
  products: { nowcast_fr: frame("run-1"), nowcast_pl: frame("run-1") },
  server_time: 300,
  replay: false,
  version: "a.b.c.d.e",
};

test("what is named as unchanged is taken from the answer held, and a part not named is gone", () => {
  const answer: RadarFrames = {
    frames: {}, networks: { fr: frame("fr-2") }, products: { nowcast_fr: frame("run-2") },
    server_time: 600, replay: false, version: "a.b.f.g", unchanged: ["frames", "networks.ch"],
  };
  const whole = wholeTimeline(answer, HELD);
  assert.deepEqual(whole.frames, HELD.frames);
  assert.deepEqual(whole.networks, { ch: frame("ch-1"), fr: frame("fr-2") });
  assert.deepEqual(whole.products, { nowcast_fr: frame("run-2") }, "Poland's run went stale: it is not kept");
  assert.equal(whole.server_time, 600);
  assert.equal(whole.version, "a.b.f.g");
  assert.deepEqual(HELD.products?.nowcast_fr, frame("run-1"), "the answer held is not written to");
});

test("a backend that does not know `known` answers whole, and its answer stands", () => {
  const answer: RadarFrames = { frames: frame("hx-2"), networks: {}, products: {}, server_time: 600, replay: false };
  assert.equal(wholeTimeline(answer, HELD), answer);
  assert.equal(wholeTimeline(answer, null), answer);
});
