import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import type { CloudDeck } from "../../src/lib/cloudDeck.ts";
import { CLOUD_TYPE } from "../../src/lib/cloudTypes.ts";
import { CloudCover } from "../../src/lib/studio/flight/cloudCover.ts";

/** Fetching the satellite's deck round a flight (lib/studio/flight/cloudCover.ts): the type's tiles never hold back the tops'. */

const SIZE = 16;

/** A greyscale value tile all of one byte. */
function tile(byte: number): Uint8Array<ArrayBuffer> {
  const chunk = (type: string, body: Uint8Array) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])));
    return Buffer.concat([head, body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE);
  header.writeUInt32BE(SIZE, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.alloc(SIZE * (SIZE + 1), byte);
  for (let y = 0; y < SIZE; y += 1) rows[y * (SIZE + 1)] = 0;
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array(0)),
  ]));
}

const LISTING = {
  frames: [{
    credit: "tops",
    top: { tile_id: "top", values: { tile_id: "top", encoding: "height-64m-u8" } },
    kind: { credit: "type", type: { tile_id: "type", values: { tile_id: "type", encoding: "cloud-type-u8" } } },
  }],
};

/** A backend with a deck of low cloud, whose type's tiles wait for `types`. */
function backend(types: Promise<Response>): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/cloudcover")) return new Response(JSON.stringify(LISTING), { headers: { "content-type": "application/json" } });
    return url.includes("/type/") ? (await types).clone() : new Response(tile(20));
  }) as typeof fetch;
  return () => { globalThis.fetch = original; };
}

async function until(done: () => boolean): Promise<void> {
  for (let tries = 0; tries < 300 && !done(); tries += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.ok(done());
}

/** Fly over Munich until `done`, asking as the flight does. */
const fly = (cover: CloudCover, done: () => boolean) => until(() => {
  cover.near(11.7, 48, 1);
  return done();
});

test("a deck whose type comes with its tops is drawn once, with it", async () => {
  const restore = backend(Promise.resolve(new Response(tile(CLOUD_TYPE.LOW))));
  const shown: Array<CloudDeck | null> = [];
  const cover = new CloudCover((deck) => shown.push(deck));
  try {
    await fly(cover, () => shown.length > 0);
    assert.equal(shown.length, 1);
    assert.equal(shown[0]?.classes?.[0], CLOUD_TYPE.LOW);
    assert.equal(shown[0]?.credit, "tops; type");
  } finally {
    cover.stop();
    restore();
  }
});

test("a type that will not come does not hold back the tops, and is drawn when it does come", async () => {
  let arrive: (response: Response) => void = () => {};
  const restore = backend(new Promise((resolve) => { arrive = resolve; }));
  const shown: Array<CloudDeck | null> = [];
  const cover = new CloudCover((deck) => shown.push(deck));
  try {
    await fly(cover, () => shown.length > 0);
    assert.equal(shown[0]?.classes, null);
    assert.equal(shown[0]?.credit, "tops");
    arrive(new Response(tile(CLOUD_TYPE.LOW)));
    await until(() => shown.length > 1);
    assert.equal(shown[1]?.classes?.[0], CLOUD_TYPE.LOW);
    assert.equal(shown[1]?.credit, "tops; type");
  } finally {
    cover.stop();
    restore();
  }
});

test("a type that comes after the deck was switched off is not drawn", async () => {
  let arrive: (response: Response) => void = () => {};
  const restore = backend(new Promise((resolve) => { arrive = resolve; }));
  const shown: Array<CloudDeck | null> = [];
  const cover = new CloudCover((deck) => shown.push(deck));
  try {
    await fly(cover, () => shown.length > 0);
    cover.rest();
    arrive(new Response(tile(CLOUD_TYPE.LOW)));
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    assert.deepEqual(shown.slice(1), [null]);
  } finally {
    cover.stop();
    restore();
  }
});
