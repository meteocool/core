import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import {
  cirrusShare, DECK_BASE_GLSL, DECK_CEILING_M, DECK_CIRRUS, DECK_STEP_M, deckBaseM, deckBlock, deckBounds, deckDepthM, deckFrame, deckMosaic,
  deckKinds, deckRanges, DECK_KIND_TEXELS, DECK_RANGE_SPREAD, DECK_UNDER_ICE,
  deckTiles, deckZoom,
} from "../../src/lib/cloudDeck.ts";
import { decodeValuePng } from "../../src/lib/valuePng.ts";

/**
 * The satellite's cloud deck as a flight draws it (lib/cloudDeck.ts): the
 * tiles round the aircraft, put together into one picture, and the base
 * each top is drawn down to.
 *
 * Munich on 2026-12-11 at 13:00Z is the day it is for: a deck over nearly
 * all of Bavaria with its top about 2.6 km up, and rain under a fifth of it.
 */

/** A greyscale PNG of `values`, `width` wide, as the backend writes a value tile: one unfiltered row after another. */
function png(values: Uint8Array, width: number): ArrayBuffer {
  const chunk = (type: string, body: Uint8Array) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])));
    return Buffer.concat([head, body, tail]);
  };
  const height = values.length / width;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (width + 1));
  for (let y = 0; y < height; y += 1) rows.set(values.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const file = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array(0)),
  ]);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
}

/** Munich's deck: its top 2.6 km up, the nearest 64 m step to it. */
const MUNICH_TOP = Math.round(2600 / DECK_STEP_M);

test("a tile's bytes are a cloud top in 64 m steps above the sea, 0 for none", async () => {
  // A 4x4 tile: Munich's deck on its left half, a 9 km anvil top in one corner, clear on the right.
  const values = new Uint8Array([
    MUNICH_TOP, MUNICH_TOP, 0, 0,
    MUNICH_TOP, MUNICH_TOP, 0, 0,
    MUNICH_TOP, MUNICH_TOP, 0, 0,
    MUNICH_TOP, MUNICH_TOP, 0, 141,
  ]);
  const decoded = await decodeValuePng(png(values, 4));
  assert.equal(decoded.width, 4);
  const { texels, ice, size, highestM } = deckMosaic([decoded.values, null, null, null], 4);
  assert.equal(size, 8);
  assert.equal(highestM, 141 * DECK_STEP_M);
  assert.equal(texels[0] * DECK_STEP_M, 2624);
  // Cloud where the tile has a top, none where it has not, and none in the tiles not there.
  const cloudy = (x: number, y: number) => texels[(y * size + x) * 2 + 1] === 255;
  assert.deepEqual([0, 1, 2, 3].map((x) => cloudy(x, 0)), [true, true, false, false]);
  // The anvil is ice, in a layer of its own.
  assert.equal(cloudy(3, 3), false);
  assert.deepEqual([...ice.slice((3 * size + 3) * 2, (3 * size + 3) * 2 + 2)], [141, 255]);
  assert.equal(ice[1], 0);
  assert.equal(cloudy(4, 0), false);
  assert.equal(cloudy(0, 4), false);
});

test("a clear texel carries no top: smoothed, the deck's edge stays level and does not slope to the ground", () => {
  const tile = new Uint8Array(16);
  tile[5] = 40;
  tile[6] = 44;
  const { texels, size } = deckMosaic([tile, null, null, null], 4);
  const at = (x: number, y: number) => (y * size + x) * 2;
  assert.deepEqual([texels[at(1, 0)], texels[at(1, 0) + 1]], [0, 0]);
  assert.deepEqual([texels[at(1, 1)], texels[at(2, 1)]], [40, 44]);
  // Smoothed halfway to the clear texel over the first, or averaged with it far off, the top is still the cloud's own.
  const [top, cover] = [(texels[at(1, 1)] + texels[at(1, 0)]) / 2, (texels[at(1, 1) + 1] + texels[at(1, 0) + 1]) / 2];
  assert.equal((top / cover) * 255, 40);
  assert.ok(DECK_BASE_GLSL.includes("cell.r / cell.g"));
});

test("the four tiles are put together from the north-west, row by row", () => {
  const filled = (step: number) => new Uint8Array(4).fill(step);
  const { texels, size } = deckMosaic([filled(10), filled(20), filled(30), filled(40)], 2);
  const top = (x: number, y: number) => texels[(y * size + x) * 2];
  assert.deepEqual([top(0, 0), top(3, 0), top(0, 3), top(3, 3)], [10, 20, 30, 40]);
});

test("where a sheet meets cirrus, it goes on a little way under it at its own height, and does not climb to it", () => {
  // A row of low cloud 1.3 km up, then cirrus at 9.6 km.
  const tile = new Uint8Array(256).map((_, at) => (at % 16 < 4 ? 20 : 150));
  const { texels, ice, size } = deckMosaic([tile, null, null, null], 16);
  const row = (layer: Uint8Array) => Array.from({ length: 16 }, (_, x) => layer[(8 * size + x) * 2]);
  assert.deepEqual(row(texels), Array.from({ length: 16 }, (_, x) => (x < 4 + DECK_UNDER_ICE ? 20 : 0)));
  assert.deepEqual(row(ice), Array.from({ length: 16 }, (_, x) => (x < 4 ? 0 : 150)));
});

test("what sort of cloud a place is comes from its tops: a sheet, heaps grown together, heaps apart", () => {
  const size = 48;
  const kindAt = (step: (x: number, y: number) => number, over?: Uint8Array) => {
    const texels = new Uint8Array(size * size * 2);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) texels.set(step(x, y) ? [step(x, y), 255] : [0, 0], (y * size + x) * 2);
    }
    const { kinds, kindSize } = deckKinds(texels, size, over);
    assert.equal(kindSize, size / DECK_KIND_TEXELS);
    const at = (kindSize / 2) * (kindSize + 1) * 2;
    return { heaped: kinds[at] / 255, covered: kinds[at + 1] / 255 };
  };
  const sheet = kindAt(() => 15);
  assert.deepEqual(sheet, { heaped: 0, covered: 1 });
  const bumps = kindAt((x, y) => 15 + ((Math.floor(x / 2) + Math.floor(y / 2)) % 2) * 5);
  assert.ok(bumps.heaped > 0.9 && bumps.covered === 1, JSON.stringify(bumps));
  const apart = kindAt((x, y) => (x % 4 < 2 && y % 4 < 2 ? 15 : 0));
  assert.ok(apart.heaped > 0.9 && apart.covered < 0.3, JSON.stringify(apart));
  // One straight edge does not make a sheet into heaps.
  assert.ok(kindAt((x) => (x < size / 2 ? 15 : 0)).heaped < 0.2);
  // What is hidden under higher cloud is not known to be clear.
  const over = new Uint8Array(size * size * 2).map((_, at) => ((at >> 1) % size >= size / 2 ? 255 : 0));
  assert.equal(kindAt((x) => (x < size / 2 ? 15 : 0), over).covered, 1);
});

test("nowhere cloudy, the deck reaches nowhere up", () => {
  assert.equal(deckMosaic([new Uint8Array(4), null, null, null], 2).highestM, 0);
});

test("a deck is the two by two tiles whose middle is nearest the aircraft", () => {
  // Munich, at zoom 5 in tile 17, 11: the block from 16, 10, whose middle is a tenth of a tile away.
  assert.deepEqual(deckBlock(11.7, 48.0, 5), { z: 5, x: 16, y: 10 });
  const [west, north, east, south] = deckBounds(deckBlock(11.7, 48.0, 5));
  const x = (11.7 + 180) / 360;
  const phi = (48 * Math.PI) / 180;
  const y = (1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2;
  // Never within half a tile (a 64th of the world at zoom 5) of an edge.
  for (const room of [x - west, east - x, y - north, south - y]) assert.ok(room >= 1 / 64, `${room}`);
  // Kept to the world's tiles at its edge.
  assert.deepEqual(deckBlock(-179.9, 0.1, 5), { z: 5, x: 0, y: 15 });
  assert.deepEqual(deckBlock(179.9, 0.1, 5), { z: 5, x: 30, y: 15 });
});

test("a tile the frame's index says it has not is clear, and not asked for", () => {
  // Rows 21 and 20 by the URL's TMS numbering are rows 10 and 11; two of the four tiles exist, one in each.
  const index = { "5": { x: 16, y: 20, w: 2, h: 2, bits: "kA==" } };
  assert.deepEqual(deckTiles({ z: 5, x: 16, y: 10 }, index), [
    null, { z: 5, x: 17, y: 10, tmsY: 21 },
    { z: 5, x: 16, y: 11, tmsY: 20 }, null,
  ]);
  // Without an index every tile may exist.
  assert.equal(deckTiles({ z: 5, x: 16, y: 10 }, null).filter(Boolean).length, 4);
});

test("the deck is made at the deepest zoom its frame has, from the frame that has tiles round the aircraft", () => {
  const munich = { "5": { x: 16, y: 20, w: 2, h: 2, bits: "8A==" }, "4": { x: 8, y: 10, w: 1, h: 1, bits: "gA==" } };
  const elsewhere = { "5": { x: 0, y: 0, w: 1, h: 1, bits: "gA==" } };
  assert.equal(deckZoom(munich), 5);
  assert.equal(deckZoom(null), 5);
  const frame = (tiles: object, encoding = "height-64m-u8") => ({ top: { tiles, values: { encoding } } });
  const [far, near, other] = [frame(elsewhere), frame(munich), frame(munich, "fraction-u8")];
  assert.equal(deckFrame([far, near], 11.7, 48.0), near);
  // Only the encoding it reads.
  assert.equal(deckFrame([other], 11.7, 48.0), null);
  assert.equal(deckFrame([far], 11.7, 48.0), null);
});

test("a deck deep enough to reach the stations' base begins there, as the radar's clouds do", () => {
  // Munich's 2.6 km top, a middle cloud a kilometre deep, under a base the stations put at 1.8 km.
  assert.equal(deckBaseM(2600, 1800), 1800);
  // A low cloud, 600 m deep, its top at 1.9 km over a 1.5 km base.
  assert.equal(deckBaseM(1900, 1500), 1500);
});

test("a deck too thin to reach it is a sheet under its top, its depth by how high it is", () => {
  assert.equal(deckBaseM(2600, 1200), 1600);
  assert.equal(deckBaseM(9000, 1500), 7500);
  assert.deepEqual([1500, 2500, 5500, 6500].map(deckDepthM), [600, 1000, 1000, 1500]);
});

test("a deck's depth eases from one to the next, so its underside has no cliff where its top crosses 2 or 6 km", () => {
  assert.deepEqual([2000, 6000].map(deckDepthM), [800, 1250]);
  for (let top = 1000; top < 8000; top += 10) {
    assert.ok(Math.abs(deckDepthM(top + 10) - deckDepthM(top)) < 10, `${top}`);
  }
  assert.ok(DECK_BASE_GLSL.includes("400.0 * smoothstep(2000.0 - 500.0, 2000.0 + 500.0, top)"));
});

test("a top under the stations' base is trusted, a sheet 200 m thick under it", () => {
  // Fog or stratus at 1.2 km with the stations' cumulus base at 1.5 km.
  assert.equal(deckBaseM(1200, 1500), 1000);
  assert.equal(deckBaseM(300, 1500), 100);
});

test("the shader works the base out from the same numbers", () => {
  // The thresholds, the first depth and each step up from it (to 1000 m and to 1500 m), and the thinnest.
  for (const number of ["2000.0", "6000.0", "600.0", "400.0", "500.0", "200.0"]) {
    assert.ok(DECK_BASE_GLSL.includes(number), number);
  }
  assert.equal(DECK_CEILING_M, 255 * 64);
});

test("a top high enough to be ice cloud is cirrus, a veil the sky shows through", () => {
  // Munich's 2.6 km stratocumulus and a 5 km altostratus stay solid.
  assert.equal(cirrusShare(2600), 0);
  assert.equal(cirrusShare(DECK_CIRRUS.fromM), 0);
  // The winter sky that greyed out a flight at every level: cirrus at 9 km.
  assert.equal(cirrusShare(9000), 1);
  assert.equal(cirrusShare(DECK_CIRRUS.fullM), 1);
  // Between, it turns from one into the other, smoothly.
  assert.equal(cirrusShare((DECK_CIRRUS.fromM + DECK_CIRRUS.fullM) / 2), 0.5);
  assert.ok(DECK_CIRRUS.opacity > 0 && DECK_CIRRUS.opacity < 0.5);
});

test("the shader turns a deck into cirrus from the same numbers", () => {
  assert.ok(DECK_BASE_GLSL.includes(`smoothstep(${DECK_CIRRUS.fromM.toFixed(1)}, ${DECK_CIRRUS.fullM.toFixed(1)}, top)`));
  assert.ok(DECK_BASE_GLSL.includes(`CIRRUS_OPACITY = ${DECK_CIRRUS.opacity.toFixed(2)}`));
});

test("a deck's cirrus sheet is first looked for at the middle of its veils, on average", () => {
  // Two texels of cirrus, tops at 9 and 11 km, each a veil 1.5 km deep; one of Munich's low deck, which is not cirrus.
  const [nine, eleven] = [Math.round(9000 / DECK_STEP_M), Math.round(11000 / DECK_STEP_M)];
  const { cirrusM } = deckMosaic([new Uint8Array([nine, eleven, MUNICH_TOP, 0]), null, null, null], 2);
  assert.equal(cirrusM, ((nine + eleven) * DECK_STEP_M) / 2 - 750);
  assert.equal(deckMosaic([new Uint8Array([MUNICH_TOP, 0, 0, 0]), null, null, null], 2).cirrusM, 0);
});

test("a deck's ranges hold every top a texel stands for and those round it, at every level", () => {
  // A 16-texel block, clear but for one cloud with its top at step 40 and one at step 9 far from it.
  const size = 16;
  const texels = new Uint8Array(size * size * 2);
  const cloud = (row: number, column: number, step: number) => {
    texels[(row * size + column) * 2] = step;
    texels[(row * size + column) * 2 + 1] = 255;
  };
  cloud(3, 3, 40);
  cloud(12, 12, 9);
  const levels = deckRanges(texels, size);
  assert.deepEqual(levels.map((level) => Math.sqrt(level.length / 2)), [16, 8, 4, 2, 1]);
  const at = (level: number, row: number, column: number) => {
    const width = size >> level;
    return [levels[level][(row * width + column) * 2], levels[level][(row * width + column) * 2 + 1]];
  };
  // Its own texel, and those as far round it as the spread, have it; one further has none.
  assert.deepEqual(at(0, 3, 3), [40, 40]);
  assert.deepEqual(at(0, 3 + DECK_RANGE_SPREAD, 3 - DECK_RANGE_SPREAD), [40, 40]);
  assert.deepEqual(at(0, 3 + DECK_RANGE_SPREAD + 1, 3), [0, 255]);
  // Coarser, a texel that stands for both has the higher top and the lower.
  assert.deepEqual(at(4, 0, 0), [40, 9]);
  assert.deepEqual(at(2, 0, 0), [40, 40]);
  assert.deepEqual(at(2, 3, 3), [9, 9]);
});
