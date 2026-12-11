import assert from "node:assert/strict";
import test from "node:test";
import { tilePixelOf } from "../../src/lib/studio/flight/precipitation.ts";
import { ASK_AGAIN_MS, makeClassReader, momentOf, tileUrl } from "../../src/lib/studio/flight/precipitationTiles.ts";
import type { ClassRaster } from "../../src/lib/studio/flight/precipitationTiles.ts";

const TEMPLATE = "https://tiles.example/meteoradar/abc/{z}/{x}/{-y}.png";
const [LON, LAT] = [13.405, 52.52];

/** A tile whose every pixel is `byte`. */
const flat = (byte: number): ClassRaster => ({ width: 512, height: 512, values: new Uint8Array(512 * 512).fill(byte) });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function rig(
  tile: (url: string) => Promise<ClassRaster | null> = async () => flat(3),
  frame: (moment: number | null) => Promise<string | null> = async () => TEMPLATE,
) {
  const calls = { frames: [] as Array<number | null>, tiles: [] as string[] };
  const clock = { now: 1_000_000 };
  const reader = makeClassReader({
    frame: async (moment) => {
      calls.frames.push(moment);
      return frame(moment);
    },
    tile: async (url) => {
      calls.tiles.push(url);
      return tile(url);
    },
    now: () => clock.now,
  });
  return { reader, calls, clock };
}

test("a template's placeholders are filled with the tile's zoom, column and row from the bottom", () => {
  assert.equal(tileUrl(TEMPLATE, 6, 34, 43), "https://tiles.example/meteoradar/abc/6/34/43.png");
});

test("a pinned time is held to its ten minutes, and now is no moment at all", () => {
  assert.equal(momentOf(null), null);
  assert.equal(momentOf(1_000_599), 1_000_200);
  assert.equal(momentOf(1_000_200), 1_000_200);
});

test("the answer is none until the frame and the tile have come, and then the class under the place", async () => {
  const { reader, calls } = rig();
  assert.equal(reader.classAt(LON, LAT, null), null);
  await settle();
  assert.equal(reader.classAt(LON, LAT, null), null);
  await settle();
  assert.equal(reader.classAt(LON, LAT, null), 3);
  const at = tilePixelOf(LON, LAT);
  assert.deepEqual(calls.tiles, [tileUrl(TEMPLATE, at.z, at.x, at.tmsY)]);
});

test("a tile is asked for once however often it is read, and a missing tile is not asked for again", async () => {
  const { reader, calls } = rig(async () => null);
  for (let i = 0; i < 4; i += 1) {
    reader.classAt(LON, LAT, null);
    await settle();
  }
  assert.equal(reader.classAt(LON, LAT, null), null);
  assert.equal(calls.tiles.length, 1);
  assert.equal(calls.frames.length, 1);
});

test("a tile that fails to load is the same as none", async () => {
  const { reader } = rig(async () => {
    throw new Error("offline");
  });
  reader.classAt(LON, LAT, null);
  await settle();
  reader.classAt(LON, LAT, null);
  await settle();
  assert.equal(reader.classAt(LON, LAT, null), null);
});

test("the live frame is asked for again after five minutes, a pinned one never is", async () => {
  const { reader, calls, clock } = rig();
  reader.classAt(LON, LAT, null);
  reader.classAt(LON, LAT, 600);
  await settle();
  clock.now += ASK_AGAIN_MS - 1;
  reader.classAt(LON, LAT, null);
  reader.classAt(LON, LAT, 600);
  await settle();
  assert.deepEqual(calls.frames, [null, 600]);
  clock.now += 2;
  reader.classAt(LON, LAT, null);
  reader.classAt(LON, LAT, 600);
  await settle();
  assert.deepEqual(calls.frames, [null, 600, null]);
});

test("a past frame that failed is asked for again after five minutes, and the frames kept are bounded", async () => {
  let fails = true;
  const { reader, calls, clock } = rig(undefined, async () => {
    if (fails) throw new Error("offline");
    return TEMPLATE;
  });
  reader.classAt(LON, LAT, 600);
  await settle();
  clock.now += ASK_AGAIN_MS - 1;
  reader.classAt(LON, LAT, 600);
  await settle();
  assert.deepEqual(calls.frames, [600]);
  fails = false;
  clock.now += 2;
  reader.classAt(LON, LAT, 600);
  await settle();
  assert.deepEqual(calls.frames, [600, 600]);
  assert.equal(reader.classAt(LON, LAT, 600), null);
  await settle();
  assert.equal(reader.classAt(LON, LAT, 600), 3);
  // Once it is there it is not asked for again.
  clock.now += 10 * ASK_AGAIN_MS;
  reader.classAt(LON, LAT, 600);
  await settle();
  assert.deepEqual(calls.frames, [600, 600]);
  // Many moments on, the oldest are dropped, and so asked for anew.
  for (let moment = 1; moment <= 20; moment += 1) {
    reader.classAt(LON, LAT, moment * 600 + 100_000);
    await settle();
  }
  const asked = calls.frames.length;
  reader.classAt(LON, LAT, 600);
  await settle();
  assert.equal(calls.frames.length, asked + 1);
});

test("a byte of zero is no precipitation", async () => {
  const { reader } = rig(async () => flat(0));
  reader.classAt(LON, LAT, null);
  await settle();
  reader.classAt(LON, LAT, null);
  await settle();
  assert.equal(reader.classAt(LON, LAT, null), null);
});
