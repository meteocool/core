import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import {
  cirrusShare, DECK_BASE_GLSL, DECK_CEILING_M, DECK_ASH, DECK_CIRRUS, DECK_DUST, DECK_ICE_M, DECK_STEP_M,
  deckBaseM, deckBlock, deckBounds, deckDepthM, deckFrame, deckMosaic,
  deckKinds, deckLooks, deckMarks, deckRanges, DECK_KIND_TEXELS, DECK_RANGE_SPREAD, DECK_SHOWERS, DECK_UNDER_ICE, DECK_VEIL_M,
  deckCredit, deckRoof, deckSun, deckTiles, deckType, deckZoom,
} from "../../src/lib/cloudDeck.ts";
import { CLOUD_TYPE, DRAWN_LOOKS, ICE_LOOKS, UNDER_VEIL, TYPE_TRUST, WATER_LOOKS } from "../../src/lib/cloudTypes.ts";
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

/** One tile of tops, some low, some high, some clear, `size` square, the same every time. */
function mixedSky(size: number): Uint8Array {
  return new Uint8Array(size * size).map((_, at) => {
    const [x, y] = [at % size, Math.floor(at / size)];
    if ((x * 7 + y * 3) % 11 < 3) return 0;
    return x < size / 2 ? 20 + ((x * y) % 9) : 130 + ((x + y) % 7);
  });
}

test("without a type, or where it has no class, the deck is what its tops alone make it, to the byte", () => {
  const size = 32;
  const tops = [mixedSky(size), null, mixedSky(size), null];
  const alone = deckMosaic(tops, size);
  assert.equal(alone.classes, null);
  assert.equal(alone.looks, null);
  assert.deepEqual(deckMosaic(tops, size, [null, null, null, null]), alone);
  const { classes, ...unclassified } = deckMosaic(tops, size, [new Uint8Array(size * size), null, null, null]);
  assert.ok(classes);
  assert.deepEqual({ ...unclassified, classes: null }, alone);
  // Nor by a class that says nothing the tops do not: low or medium and opaque, or one not known here.
  for (const type of [CLOUD_TYPE.LOW, CLOUD_TYPE.MEDIUM, 77]) {
    const typed = deckMosaic(tops, size, tops.map((tile) => tile && new Uint8Array(size * size).fill(type)));
    assert.deepEqual({ ...typed, classes: null }, alone, `${type}`);
  }
  // A class with a look of its own leaves the tops and the sorts as they are, and says where it is beside them.
  for (const type of [CLOUD_TYPE.HIGH, CLOUD_TYPE.VERY_HIGH]) {
    const typed = deckMosaic(tops, size, tops.map((tile) => tile && new Uint8Array(size * size).fill(type)));
    assert.ok(typed.looks, `${type}`);
    assert.deepEqual({ ...typed, classes: null, looks: null }, alone, `${type}`);
  }
});

test("a storm's top the satellite could not see through is thick ice cloud and an anvil, as far as the ice cloud there is of it", () => {
  const size = 32;
  // Ice cloud at 9.6 km over the west half, low cloud over the east; the north half of both a storm's top by its class.
  const ice = new Uint8Array(size * size * 2);
  for (let at = 0; at < size * size; at += 1) if (at % size < size / 2) ice.set([150, 255], at * 2);
  const classes = new Uint8Array(size * size).map((_, at) => (at < (size * size) / 2 ? CLOUD_TYPE.VERY_HIGH : CLOUD_TYPE.THIN_VEIL));
  const looks = deckLooks(classes, ice, size)!;
  const kindSize = size / DECK_KIND_TEXELS;
  const at = (column: number, row: number) => [...looks.slice((row * kindSize + column) * 4, (row * kindSize + column) * 4 + 4)];
  assert.deepEqual(at(1, 1), [255, 255, 0, 0]);
  assert.deepEqual(at(1, 6), [0, 0, 0, 0], "a veil is drawn as a veil");
  // A place with no ice cloud takes what the ice cloud beside it is: smoothed between the two, the cloud's edge is as thick as its middle.
  assert.deepEqual(at(4, 1), [255, 255, 0, 0]);
  assert.deepEqual(at(6, 1), [0, 0, 0, 0]);
  // High cloud it could not see through is as thick, and no anvil.
  const high = deckLooks(classes.map((type) => (type === CLOUD_TYPE.VERY_HIGH ? CLOUD_TYPE.HIGH : type)), ice, size)!;
  assert.deepEqual([...high.slice((kindSize + 1) * 4, (kindSize + 1) * 4 + 4)], [255, 0, 0, 0]);
  // Of a class that has no look, or with no ice cloud for one to be of, there is nothing to look up.
  assert.equal(deckLooks(new Uint8Array(size * size).fill(CLOUD_TYPE.THIN_VEIL), ice, size), null);
  // And one hides the more the less the satellite saw through it.
  const hides = [CLOUD_TYPE.MEAN_VEIL, CLOUD_TYPE.THICK_VEIL, CLOUD_TYPE.HIGH].map((type) => deckLooks(new Uint8Array(size * size).fill(type), ice, size)![0]);
  assert.ok(hides[0] > 0 && hides[1] > 1.5 * hides[0] && hides[2] === 255 && hides[1] < 200);
  assert.equal(deckLooks(classes, new Uint8Array(size * size * 2), size), null);
});

test("dust is no cloud: the deck has none where the satellite saw only dust, and a layer of haze as high as the dust was put", () => {
  const size = 32;
  const filled = (byte: number) => new Uint8Array(size * size).fill(byte);
  // Dust with its top at 4.5 km over the west tile, cloud with dust in it at 1.9 km over the east.
  const deck = deckMosaic([filled(70), filled(30), null, null], size, [filled(CLOUD_TYPE.DUST), filled(CLOUD_TYPE.DUST_IN_CLOUD), null, null]);
  const at = (x: number, y: number) => (y * deck.size + x) * 2;
  assert.deepEqual([...deck.texels.slice(at(5, 5), at(5, 5) + 2), ...deck.ice.slice(at(5, 5), at(5, 5) + 2)], [0, 0, 0, 0]);
  assert.deepEqual([...deck.texels.slice(at(40, 5), at(40, 5) + 2)], [30, 255]);
  const look = (column: number, row: number) => [...deck.looks!.slice((row * deck.kindSize + column) * 4, (row * deck.kindSize + column) * 4 + 4)];
  assert.deepEqual(look(1, 1), [0, 0, 255, 0]);
  assert.deepEqual(look(10, 1), [0, 0, Math.round(255 * DRAWN_LOOKS[CLOUD_TYPE.DUST_IN_CLOUD]!.dust!), 0]);
  assert.deepEqual(look(1, 10), [0, 0, 0, 0]);
  assert.equal(deck.dustM, 70 * DECK_STEP_M);
  assert.equal(deck.highestM, 70 * DECK_STEP_M, "the deck reaches as high as its dust");
  // A top that is no dust layer's is not believed, and with none measured the layer is where dust usually is.
  const high = (step: number) => deckMosaic([filled(step), null, null, null], size, [filled(CLOUD_TYPE.DUST), null, null, null]).dustM;
  assert.equal(high(200), DECK_DUST.tops[1]);
  assert.equal(high(10), DECK_DUST.tops[0]);
  assert.equal(deckMosaic([filled(30), null, null, null], size, [filled(CLOUD_TYPE.DUST_IN_CLOUD), null, null, null]).dustM, DECK_DUST.topM);
  assert.equal(deckMosaic([filled(30), null, null, null], size, [filled(CLOUD_TYPE.LOW), null, null, null]).dustM, 0);
  assert.equal(deck.ashM, 0);
});

test("a volcano's ash is a haze of its own, as high as the ash was put, beside any dust", () => {
  const size = 32;
  const filled = (byte: number) => new Uint8Array(size * size).fill(byte);
  // Ash with its top at 9 km over the west tile, cloud with ash in it over the east, and dust in the south-west.
  const deck = deckMosaic(
    [filled(140), filled(30), filled(60), null], size, [filled(CLOUD_TYPE.ASH), filled(CLOUD_TYPE.ASH_IN_CLOUD), filled(CLOUD_TYPE.DUST), null],
  );
  const at = (x: number, y: number) => (y * deck.size + x) * 2;
  assert.deepEqual([...deck.texels.slice(at(5, 5), at(5, 5) + 2), ...deck.ice.slice(at(5, 5), at(5, 5) + 2)], [0, 0, 0, 0]);
  assert.deepEqual([...deck.texels.slice(at(40, 5), at(40, 5) + 2)], [30, 255]);
  const look = (column: number, row: number) => [...deck.looks!.slice((row * deck.kindSize + column) * 4, (row * deck.kindSize + column) * 4 + 4)];
  assert.deepEqual(look(1, 1), [0, 0, 0, 255]);
  assert.deepEqual(look(10, 1), [0, 0, 0, Math.round(255 * DRAWN_LOOKS[CLOUD_TYPE.ASH_IN_CLOUD]!.ash!)]);
  assert.deepEqual(look(1, 10), [0, 0, 255, 0]);
  assert.deepEqual([deck.ashM, deck.dustM, deck.highestM], [140 * DECK_STEP_M, 60 * DECK_STEP_M, 140 * DECK_STEP_M]);
  assert.equal(deckMosaic([filled(30), null, null, null], size, [filled(CLOUD_TYPE.ASH_IN_CLOUD), null, null, null]).ashM, DECK_ASH.topM);
});

test("a ray is told where the deck has looks, at every level, with all that a texel's range takes in", () => {
  const size = 64;
  const kindSize = size / DECK_KIND_TEXELS;
  const looks = new Uint8Array(kindSize * kindSize * 4);
  looks[(5 * kindSize + 9) * 4 + 1] = 200;
  const marks = deckMarks(looks, kindSize, size);
  assert.deepEqual(marks.map((level) => level.length), deckRanges(new Uint8Array(size * size * 2), size).map((level) => level.length / 2));
  let width = size;
  for (const level of marks) {
    const wide = size / width;
    for (let at = 0; at < width * width; at += 1) {
      const [x, y] = [(at % width) * wide, Math.floor(at / width) * wide];
      // How far the texel is from the square that has the look, in texels of the deck.
      const [left, top] = [9 * DECK_KIND_TEXELS, 5 * DECK_KIND_TEXELS];
      const off = Math.max(left - (x + wide - 1), x - (left + DECK_KIND_TEXELS - 1), top - (y + wide - 1), y - (top + DECK_KIND_TEXELS - 1), 0);
      // Marked over the square, the squares beside it, and as far round those as a range reaches; nowhere well past that.
      if (off <= DECK_KIND_TEXELS + DECK_RANGE_SPREAD * wide) assert.equal(level[at], 255, `${width} ${x} ${y}`);
      if (off > DECK_KIND_TEXELS + (DECK_RANGE_SPREAD + 1) * wide * 2) assert.equal(level[at], 0, `${width} ${x} ${y}`);
    }
    width = Math.max(1, width >> 1);
  }
  assert.ok(deckMarks(new Uint8Array(kindSize * kindSize * 4), kindSize, size).every((level) => level.every((byte) => byte === 0)));
  // Marked apart where it is a storm's anvil, which has a body drawn under it: thick cloud alone, dust or ash is not.
  const plain = new Uint8Array(kindSize * kindSize * 4);
  plain[(5 * kindSize + 9) * 4] = 255;
  plain[(5 * kindSize + 9) * 4 + 2] = 255;
  assert.deepEqual([...new Set(deckMarks(plain, kindSize, size)[0])].sort(), [0, 128]);
  assert.deepEqual([...new Set(marks[0])].sort(), [0, 255]);
});

test("a class takes the deck's sort of cloud towards its own, as far as it is believed", () => {
  const size = 48;
  const kindAt = (step: number, type: number, looks: typeof WATER_LOOKS) => {
    const texels = new Uint8Array(size * size * 2).map((_, at) => (at % 2 ? 255 : step));
    const { kinds, kindSize } = deckKinds(texels, size, undefined, { classes: new Uint8Array(size * size).fill(type), looks });
    const at = (kindSize / 2) * (kindSize + 1) * 2;
    return { heaped: kinds[at] / 255, covered: kinds[at + 1] / 255 };
  };
  const near = (value: number, to: number) => assert.ok(Math.abs(value - to) < 0.005, `${value} ${to}`);
  // A smooth, closed low top is a sheet, but of broken cloud it is heaps apart.
  const broken = kindAt(20, CLOUD_TYPE.FRACTIONAL, WATER_LOOKS);
  near(broken.heaped, TYPE_TRUST);
  near(broken.covered, 1 - TYPE_TRUST / 2);
  // A smooth, closed high one runs from fibres to an even veil, by how thick it is.
  near(kindAt(150, CLOUD_TYPE.THIN_VEIL, ICE_LOOKS).heaped, TYPE_TRUST);
  near(kindAt(150, CLOUD_TYPE.MEAN_VEIL, ICE_LOOKS).heaped, TYPE_TRUST / 2);
  assert.deepEqual(kindAt(150, CLOUD_TYPE.THICK_VEIL, ICE_LOOKS), { heaped: 0, covered: 1 });
});

test("a thick veil closes over the gaps its tops have", () => {
  const size = 48;
  const texels = new Uint8Array(size * size * 2);
  for (let at = 0; at < size * size; at += 1) if (at % 3) texels.set([150, 255], at * 2);
  const of = (type: number) => deckKinds(texels, size, undefined, { classes: new Uint8Array(size * size).fill(type), looks: ICE_LOOKS }).kinds;
  const [plain, thick] = [of(CLOUD_TYPE.NONE), of(CLOUD_TYPE.THICK_VEIL)];
  assert.ok(thick[1] > plain[1] && thick[0] < plain[0], `${thick.slice(0, 2)} ${plain.slice(0, 2)}`);
});

test("a field of showers is heaps apart, with sky where its tops are lowest", () => {
  const size = 64;
  const all = size * 2;
  /** A deck whose tops are these, metres, by the column and the row of its two-texel blocks, all of it cloud. */
  const of = (topM: (x: number, y: number) => number, type?: number) => {
    const tiles = (byte: (x: number, y: number) => number) => [0, 1, 2, 3].map((tile) => new Uint8Array(size * size).map((_, at) => (
      byte((at % size) + (tile % 2) * size, Math.floor(at / size) + (tile >> 1) * size))));
    return deckMosaic(tiles((x, y) => Math.round(topM(x >> 1, y >> 1) / DECK_STEP_M)), size, type === undefined ? undefined : tiles(() => type));
  };
  // A third of it towers, the rest lower and low.
  const showers = (x: number, y: number) => [700, 1600, 5000][(x * 7 + y * 5 + ((x * y) % 3)) % 3];
  const field = of(showers);
  const middle = (Math.floor(field.kindSize / 2) * field.kindSize + Math.floor(field.kindSize / 2)) * 2;
  assert.equal(field.kinds[middle], 255);
  assert.ok(field.kinds[middle + 1] <= 255 * DECK_SHOWERS.covers + 1, `${field.kinds[middle + 1]}`);
  const inside = Array.from({ length: all * all }, (_, at) => at).filter((at) => [at % all, Math.floor(at / all)].every((place) => place > 16 && place < all - 16));
  const open = inside.filter((at) => field.texels[at * 2 + 1] === 0);
  assert.ok(open.length > 0.15 * inside.length && open.length < 0.6 * inside.length, `${open.length / inside.length}`);
  assert.ok(open.every((at) => field.measured![at] * DECK_STEP_M < 1000), "only the lowest are gaps");
  assert.ok(inside.every((at) => field.texels[at * 2] * DECK_STEP_M < 2500), "and no heap is a chimney");
  assert.ok(inside.some((at) => field.measured![at] * DECK_STEP_M > 4900), "what was measured is kept");

  // Not an overcast with a swell on it, a rough sheet higher up, nor what there is among high cloud.
  const swell = (x: number, y: number) => 2200 + 900 * Math.sin(x / 3) * Math.cos(y / 4);
  const rough = (x: number, y: number) => showers(x, y) * 0.5 + 4300;
  for (const [deck, tops] of [[of(swell), swell], [of(rough), rough], [of(showers, CLOUD_TYPE.THIN_VEIL), null]] as const) {
    assert.equal(deck.measured, null);
    if (tops) assert.ok(inside.every((at) => deck.texels[at * 2 + 1] === 255));
  }

  // Low cloud that ends at high cloud is as uneven, and no field of anything: wherever in a square the border is.
  for (const border of [32, 33]) assert.equal(of((x) => (x < border ? 900 : 4800)).measured, null, `${border}`);
});

test("under a veil with cloud below it the lower deck goes on, as high and of the sort the low cloud beside it is", () => {
  const size = 64;
  // Low cloud 1.3 km up on the west edge, cirrus over the rest: with lower cloud under it in the north half only.
  const tops = new Uint8Array(size * size).map((_, at) => (at % size < 4 ? 20 : 150));
  const types = new Uint8Array(size * size).map((_, at) => (
    at % size < 4 ? CLOUD_TYPE.LOW : at < (size * size) / 2 ? CLOUD_TYPE.VEIL_OVER_CLOUD : CLOUD_TYPE.THICK_VEIL
  ));
  const { texels, ice, kinds, kindSize, size: width } = deckMosaic([tops, null, null, null], size, [types, null, null, null]);
  const lower = (x: number, y: number) => [...texels.slice((y * width + x) * 2, (y * width + x) * 2 + 2)];
  assert.deepEqual(lower(50, 10), [20, 255]);
  assert.deepEqual(lower(50, 50), [0, 0]);
  assert.equal(ice[(10 * width + 50) * 2], 150, "the veil stays over it");
  const kind = (x: number) => {
    const at = (Math.floor(10 / DECK_KIND_TEXELS) * kindSize + Math.floor(x / DECK_KIND_TEXELS)) * 2;
    return [...kinds.slice(at, at + 2)];
  };
  // Beside the sheet measured it is that sheet going on; out of sight of any, a sheet of heaps with gaps in it.
  assert.deepEqual(kind(5), [0, 255]);
  assert.deepEqual(kind(50), [Math.round(255 * UNDER_VEIL.heaped), Math.round(255 * UNDER_VEIL.covers)]);
});

test("high cloud with its top in the layer of water is not taken for the low cloud under a veil", () => {
  const size = 64;
  const filled = (byte: number) => new Uint8Array(size * size).fill(byte);
  // A veil at 9 km whose west edge has its top at 6.8 km, and stratus at 1.3 km in the tile east of it.
  const tops = filled(140).map((step, at) => (at % size < 6 ? 106 : step));
  const veil = filled(CLOUD_TYPE.VEIL_OVER_CLOUD);
  const lower = (types: Uint8Array[], x: number) => {
    const { texels, size: width } = deckMosaic([tops, filled(20), null, null], size, [...types, null, null]);
    return [...texels.slice((20 * width + x) * 2, (20 * width + x) * 2 + 2)];
  };
  // The edge is itself veil, or thick high cloud beside it.
  for (const edge of [CLOUD_TYPE.VEIL_OVER_CLOUD, CLOUD_TYPE.THIN_VEIL, CLOUD_TYPE.HIGH]) {
    const types = [veil.map((type, at) => (at % size < 6 ? edge : type)), filled(CLOUD_TYPE.LOW)];
    for (const x of [12, 20, 40, 55]) assert.deepEqual(lower(types, x), [20, 255], `${edge} ${x}`);
    // The edge itself is a veil of its own height with that cloud or none under it, or, thick, solid cloud as high as measured.
    const under = { [CLOUD_TYPE.VEIL_OVER_CLOUD]: [20, 255], [CLOUD_TYPE.THIN_VEIL]: [0, 0], [CLOUD_TYPE.HIGH]: [106, 255] }[edge];
    assert.deepEqual(lower(types, 2), under);
  }
  // With no low cloud anywhere the edge is still not gone by: the cloud is as high as it is guessed to be.
  const { texels, size: width } = deckMosaic([tops, null, null, null], size, [veil, null, null, null]);
  assert.deepEqual([...texels.slice((20 * width + 40) * 2, (20 * width + 40) * 2 + 2)], [Math.round(UNDER_VEIL.topM / DECK_STEP_M), 255]);
});

test("cloud the satellite saw through is a veil though its top was put lower, but not one put among low cloud", () => {
  const size = 32;
  const drawn = (topM: number, type: number) => {
    const filled = (byte: number) => [new Uint8Array(size * size).fill(byte), null, null, null];
    const deck = deckMosaic(filled(Math.round(topM / DECK_STEP_M)), size, filled(type));
    const at = (10 * deck.size + 10) * 2;
    return { ice: deck.ice[at] * DECK_STEP_M, water: deck.texels[at] * DECK_STEP_M };
  };
  for (const type of [CLOUD_TYPE.THIN_VEIL, CLOUD_TYPE.MEAN_VEIL, CLOUD_TYPE.THICK_VEIL]) {
    assert.deepEqual(drawn(6656, type), { ice: 8000, water: 0 });
    assert.deepEqual(drawn(7296, type), { ice: 8000, water: 0 });
    assert.deepEqual(drawn(10_048, type), { ice: 10_048, water: 0 });
    assert.deepEqual(drawn(DECK_VEIL_M - DECK_STEP_M, type).ice, 0);
  }
  assert.deepEqual(drawn(6656, CLOUD_TYPE.HIGH), { ice: 0, water: 6656 }, "thick cloud as high is solid");
});

test("where the satellite saw the ground a high top is a veil and no tower, and where it saw all of it a low one is no cloud", () => {
  const size = 32;
  const drawn = (topM: number, type: number) => {
    const filled = (byte: number) => [new Uint8Array(size * size).fill(byte), null, null, null];
    const deck = deckMosaic(filled(Math.round(topM / DECK_STEP_M)), size, filled(type));
    const at = (10 * deck.size + 10) * 2;
    return { ice: deck.ice[at] * DECK_STEP_M, water: deck.texels[at] * DECK_STEP_M };
  };
  for (const type of [CLOUD_TYPE.CLEAR_LAND, CLOUD_TYPE.CLEAR_SEA, CLOUD_TYPE.FRACTIONAL]) {
    assert.deepEqual(drawn(6016, type), { ice: 8000, water: 0 }, `${type}`);
    assert.deepEqual(drawn(9600, type), { ice: 9600, water: 0 }, `${type}`);
  }
  assert.deepEqual(drawn(2624, CLOUD_TYPE.CLEAR_LAND), { ice: 0, water: 0 });
  assert.deepEqual(drawn(2624, CLOUD_TYPE.FRACTIONAL), { ice: 0, water: 2624 }, "broken cloud stays");
});

test("in an overcast or a dense veil a place where the satellite saw the ground is as its top has it: the sheet does not come apart there", () => {
  const size = 64;
  const gap = (at: number) => at % size >= 30 && at % size < 33;
  for (const [step, type] of [[41, CLOUD_TYPE.CLEAR_LAND], [94, CLOUD_TYPE.FRACTIONAL]] as const) {
    const filled = (is: (at: number) => number) => [new Uint8Array(size * size).map((_, at) => is(at)), null, null, null];
    const deckOf = (round: number) => deckMosaic(filled(() => step), size, filled((at) => (gap(at) ? type : round)));
    const at = (20 * size * 2 + 31) * 2;
    for (const round of [CLOUD_TYPE.MEDIUM, CLOUD_TYPE.MEAN_VEIL, CLOUD_TYPE.THICK_VEIL, CLOUD_TYPE.VEIL_OVER_CLOUD]) {
      assert.equal(deckOf(round).texels[at], step, `${type} in ${round}`);
    }
    for (const round of [CLOUD_TYPE.FRACTIONAL, CLOUD_TYPE.THIN_VEIL]) assert.equal(deckOf(round).texels[at], 0, `${type} in ${round}`);
  }
});

test("the tops of high cloud with the ground seen past it still say how high the cloud under a veil beside it is", () => {
  const size = 64;
  // Broken cloud put at 4.8 km in the west, and a veil with cloud under it over the rest.
  const west = (at: number) => at % size < 8;
  const tops = new Uint8Array(size * size).map((_, at) => (west(at) ? 75 : 150));
  const types = tops.map((_, at) => (west(at) ? CLOUD_TYPE.FRACTIONAL : CLOUD_TYPE.VEIL_OVER_CLOUD));
  const { texels, size: width } = deckMosaic([tops, null, null, null], size, [types, null, null, null]);
  assert.equal(texels[(10 * width + 3) * 2], 0);
  assert.equal(texels[(10 * width + 20) * 2], 75);
});

test("low cloud does not go on under high cloud the satellite saw past, but under a veil in an overcast", () => {
  const size = 32;
  const waterAt = (type: number, x: number, clear = true) => {
    // Clear in the north, five texels off.
    const tops = new Uint8Array(size * size).map((_, at) => (clear && at < 5 * size ? 0 : at % size < 8 ? 20 : 150));
    const types = tops.map((step) => (step === 0 ? CLOUD_TYPE.CLEAR_LAND : step === 20 ? CLOUD_TYPE.LOW : type));
    const deck = deckMosaic([tops, null, null, null], size, [types, null, null, null]);
    return deck.texels[(10 * deck.size + x) * 2];
  };
  for (const type of [CLOUD_TYPE.THIN_VEIL, CLOUD_TYPE.MEAN_VEIL, CLOUD_TYPE.THICK_VEIL, CLOUD_TYPE.FRACTIONAL]) {
    assert.equal(waterAt(type, 8), 0, `${type}`);
    assert.equal(waterAt(type, 8, false), type === CLOUD_TYPE.FRACTIONAL ? 0 : 20, `${type} in an overcast`);
  }
  for (const type of [CLOUD_TYPE.HIGH, CLOUD_TYPE.VERY_HIGH, CLOUD_TYPE.VEIL_OVER_CLOUD]) assert.equal(waterAt(type, 8), 20, `${type}`);
});

test("a top on the lowest step is not a height: that cloud is as high as the low cloud round it, or stays", () => {
  const size = 32;
  const deckWith = (step: number) => deckMosaic([new Uint8Array(size * size).map((_, at) => (at % 2 ? 1 : step)), null, null, null], size);
  const [among, alone] = [deckWith(20), deckWith(1)];
  for (const x of [4, 5]) assert.deepEqual([...among.texels.slice((10 * among.size + x) * 2, (10 * among.size + x) * 2 + 2)], [20, 255]);
  assert.equal(alone.texels[(10 * alone.size + 5) * 2], 1, "fog with nothing else near is fog");
  assert.equal(deckWith(3).texels[(10 * among.size + 4) * 2], 3, "low as measured");
});

test("where many tops are not measured, those in the lowest 300 m are no measure of them", () => {
  const size = 32;
  const deckOf = (steps: number[]) => deckMosaic([new Uint8Array(size * size).map((_, at) => steps[at % steps.length]), null, null, null], size);
  const many = deckOf([1, 4, 4, 20]);
  assert.deepEqual([...many.texels.slice(0, 8)].filter((_, at) => at % 2 === 0), [20, 4, 4, 20], "broken cloud, not fog");
  const foggy = deckOf([1, ...new Array<number>(70).fill(4)]);
  assert.equal(foggy.texels[0], 4, "one among tops that are measured");
});

test("with no lower top measured near, the cloud under a veil is where such cloud is guessed to be", () => {
  const size = 256;
  const filled = (byte: number) => new Uint8Array(size * size).fill(byte);
  const under = (tops: Array<Uint8Array | null>, types: Array<Uint8Array | null>, x: number, y: number) => {
    const { texels, size: width } = deckMosaic(tops, size, types);
    return [...texels.slice((y * width + x) * 2, (y * width + x) * 2 + 2)];
  };
  const veil = filled(CLOUD_TYPE.VEIL_OVER_CLOUD);
  const guessed = Math.round(UNDER_VEIL.topM / DECK_STEP_M);
  assert.deepEqual(under([filled(150), null, null, null], [veil, null, null, null], 100, 100), [guessed, 255]);
  // Low cloud a long way off says nothing of it; near, it does.
  const far = [filled(150), null, null, filled(20)];
  const types = [veil, null, null, filled(CLOUD_TYPE.LOW)];
  assert.deepEqual(under(far, types, 40, 40), [guessed, 255]);
  assert.deepEqual(under(far, types, 250, 250), [20, 255]);
  // Which is clear of the lowest veil's own depth.
  assert.ok(UNDER_VEIL.topM < DECK_ICE_M - deckDepthM(DECK_ICE_M) - 1000);
});

test("a frame's type goes with its tops only in the encoding this reads and at their zoom", () => {
  const index = (zoom: string) => ({ [zoom]: { x: 0, y: 0, w: 1, h: 1, bits: "gA==" } });
  const kind = (zoom: string, encoding = "cloud-type-u8") => ({ credit: "", type: { tile_id: "t", tiles: index(zoom), values: { tile_id: "t", encoding } } });
  const top = { tiles: index("5") };
  const typed = kind("5");
  assert.equal(deckType({ top, kind: typed }), typed);
  assert.equal(deckType({ top, kind: kind("4") }), null);
  assert.equal(deckType({ top, kind: kind("5", "cloud-phase-u8") }), null);
  assert.equal(deckType({ top, kind: null }), null);
  // A listing from before there was a type.
  assert.equal(deckType({ top }), null);
});

test("a deck drawn with the type credits both sources, and the tops' alone without it", () => {
  assert.equal(deckCredit("tops 2026", "type 2026"), "tops 2026; type 2026");
  assert.equal(deckCredit("tops 2026", null), "tops 2026");
  assert.equal(deckCredit("same", "same"), "same");
});

test("a deck closes the sky over an eye under it, and not over one above it or where it is broken", () => {
  const size = 32;
  const deck = (cover: number, topM: number) => {
    const texels = new Uint8Array(size * size * 2);
    for (let at = 0; at < texels.length; at += 2) texels.set([Math.round((cover * 255 * topM) / DECK_CEILING_M), Math.round(cover * 255)], at);
    return { texels, size, bounds: [0.5, 0.3, 0.51, 0.31] as [number, number, number, number] };
  };
  assert.ok(deckRoof(deck(1, 2000), 0.505, 0.305, 300) > 0.99);
  assert.equal(deckRoof(deck(1, 2000), 0.505, 0.305, 2500), 0);
  assert.equal(deckRoof(deck(0.5, 2000), 0.505, 0.305, 300), 0);
  assert.equal(deckRoof(deck(1, 2000), 0.6, 0.305, 300), 0);
});

test("a deck hides the sun from an eye under it, where the sun is, and a veil of ice some of it", () => {
  const size = 64;
  const layer = (topM: number, covered: (column: number) => boolean) => {
    const texels = new Uint8Array(size * size * 2);
    for (let at = 0; at < size * size; at += 1) if (covered(at % size)) texels.set([Math.round((255 * topM) / DECK_CEILING_M), 255], at * 2);
    return texels;
  };
  const none = new Uint8Array(size * size * 2);
  // Four kilometres a texel; the sun in the south west, sixteen degrees up, or in the south east.
  const place = { size, bounds: [0.5, 0.3, 0.51, 0.31] as [number, number, number, number] };
  const unitM = (4000 * size) / 0.01;
  const [west, east] = [[-0.68, -0.68, 0.28], [0.68, -0.68, 0.28]] as [number, number, number][];
  const seen = (texels: Uint8Array, ice: Uint8Array, sun = west, eyeM = 300) => deckSun({ ...place, texels, ice }, 0.505, 0.305, eyeM, sun, unitM);
  assert.equal(seen(none, none), 1);
  assert.ok(seen(layer(2000, () => true), none) < 0.01);
  assert.equal(seen(layer(2000, () => true), none, west, 3000), 1);
  // Cloud in the west alone.
  const half = layer(9800, (column) => column < size / 2 - 3);
  assert.ok(seen(half, none, west) < 0.4 && seen(half, none, east) > 0.6);
  const veiled = seen(none, layer(9500, () => true));
  assert.ok(veiled > 0.3 && veiled < 0.6);
  // Ice cloud there is no seeing through is no veil.
  const typed = (type: number) => (
    deckSun({ ...place, texels: none, ice: layer(9500, () => true), classes: new Uint8Array(size * size).fill(type) }, 0.505, 0.305, 300, west, unitM)
  );
  assert.ok(typed(CLOUD_TYPE.HIGH) < 0.01 && typed(CLOUD_TYPE.VERY_HIGH) < 0.01);
  assert.equal(typed(CLOUD_TYPE.THIN_VEIL), veiled);
});
