import assert from "node:assert/strict";
import test from "node:test";
import en from "../../src/locale/en.json";
import { DECK_CIRRUS, DECK_STEP_M, deckBlock, deckBounds, deckMosaic, type CloudDeck } from "../../src/lib/cloudDeck.ts";
import { CLOUD_TYPE } from "../../src/lib/cloudTypes.ts";
import { CLOUD_CERTAINTIES, cloudCertainty, cloudOf, cloudSort, isHaze } from "../../src/lib/studio/flight/cloudPick.ts";

/** What a cloud of the satellite's deck is called, and how sure that is (lib/studio/flight/cloudPick.ts). */

const LON = 11.7;
const LAT = 48.0;
const SIZE = 64;

/** A deck round Munich all of one top, steps of 64 m, and of one class where given. */
function deckOf(step: number, type?: number): CloudDeck {
  const filled = (byte: number) => Array.from({ length: 4 }, () => new Uint8Array(SIZE * SIZE).fill(byte));
  const mosaic = deckMosaic(filled(step), SIZE, type === undefined ? undefined : filled(type));
  return { ...mosaic, bounds: deckBounds(deckBlock(LON, LAT, 5)), credit: "" };
}

test("the sorts of cloud are told apart by how high, how heaped and how broken", () => {
  assert.equal(cloudSort(1500, [0, 1], false), "stratus");
  assert.equal(cloudSort(1500, [0.9, 1], false), "stratocumulus");
  assert.equal(cloudSort(1500, [0.9, 0.4], false), "cumulus");
  assert.equal(cloudSort(4500, [0, 1], false), "altostratus");
  assert.equal(cloudSort(4500, [0.9, 1], false), "altocumulus");
  assert.equal(cloudSort(9500, [0, 1], true), "cirrostratus");
  assert.equal(cloudSort(9500, [0.9, 1], true), "cirrus");
});

test("a sheet has its class, its sort and its top, and so has a veil", () => {
  assert.deepEqual(cloudOf(deckOf(24, CLOUD_TYPE.LOW), 0.5, 0.5, 1200), { type: "low", sort: "stratus", topM: 24 * DECK_STEP_M });
  assert.deepEqual(cloudOf(deckOf(150, CLOUD_TYPE.THICK_VEIL), 0.5, 0.5, 9000), { type: "thick_veil", sort: "cirrostratus", topM: 150 * DECK_STEP_M });
});

test("a heap of a field of showers has the top that was measured, though it is drawn lower", () => {
  const deck = deckOf(24);
  const measured = new Uint8Array(deck.size * deck.size).fill(80);
  assert.equal(cloudOf({ ...deck, measured }, 0.5, 0.5, 1200)?.topM, 80 * DECK_STEP_M);
  // A top taken for higher than it was measured stays so.
  assert.equal(cloudOf({ ...deck, measured: measured.fill(1) }, 0.5, 0.5, 1200)?.topM, 24 * DECK_STEP_M);
});

test("without a class the sort is still told, from the tops", () => {
  for (const deck of [deckOf(24), deckOf(24, CLOUD_TYPE.NONE)]) {
    assert.deepEqual(cloudOf(deck, 0.5, 0.5, 1200), { type: null, sort: "stratus", topM: 24 * DECK_STEP_M });
  }
  assert.equal(cloudOf(deckOf(24, CLOUD_TYPE.CLEAR_LAND), 0.5, 0.5, 1200), null, "where the satellite saw all of the ground there is none");
});

test("high cloud nothing is seen through is thick high cloud, by no sort's name", () => {
  assert.deepEqual(cloudOf(deckOf(150, CLOUD_TYPE.HIGH), 0.5, 0.5, 9000), { type: "high", sort: null, topM: 150 * DECK_STEP_M });
});

test("very high cloud the satellite could not see through is a storm's top or its anvil, as it is drawn", () => {
  assert.deepEqual(cloudOf(deckOf(150, CLOUD_TYPE.VERY_HIGH), 0.5, 0.5, 9000), { type: "very_high", sort: "anvil", topM: 150 * DECK_STEP_M });
  // With its top in the layer of water it is drawn as the cloud its top makes it, and called that.
  assert.equal(cloudOf(deckOf(100, CLOUD_TYPE.VERY_HIGH), 0.5, 0.5, 6000)?.sort, "altostratus");
});

test("cloud under a veil has no top measured", () => {
  const size = SIZE;
  const tops = new Uint8Array(size * size).map((_, at) => (at % size < 8 ? 24 : 150));
  const types = tops.map((step) => (step === 24 ? CLOUD_TYPE.LOW : CLOUD_TYPE.VEIL_OVER_CLOUD));
  const deck: CloudDeck = { ...deckMosaic([tops, null, null, null], size, [types, null, null, null]), bounds: [0, 0, 1, 1], credit: "" };
  const at = [40.5 / deck.size, 20.5 / deck.size] as const;
  assert.deepEqual(cloudOf(deck, ...at, 9000)?.topM, 150 * DECK_STEP_M);
  // Out of sight of the sheet measured it is the sort such cloud is guessed to be; beside the sheet, that sheet going on.
  assert.deepEqual(cloudOf(deck, ...at, 1200), { type: "veil_over_cloud", sort: "stratocumulus", topM: null });
  assert.deepEqual(cloudOf(deck, 10.5 / deck.size, 20.5 / deck.size, 1200), { type: "veil_over_cloud", sort: "stratus", topM: null });
  assert.equal(cloudOf(deck, 0.75, 0.75, 1200), null);
});

test("low cloud going on under the edge of high cloud does not take the high cloud's class", () => {
  // Stratus with its top at 1.3 km meets high cloud at 9.6 km, and goes on a little way under it.
  const tops = new Uint8Array(SIZE * SIZE).map((_, at) => (at % SIZE < 32 ? 20 : 150));
  for (const [type, name] of [[CLOUD_TYPE.HIGH, "high"], [CLOUD_TYPE.VERY_HIGH, "very_high"], [CLOUD_TYPE.THIN_VEIL, "thin_veil"], [CLOUD_TYPE.THICK_VEIL, "thick_veil"]]) {
    const types = tops.map((step) => (step === 20 ? CLOUD_TYPE.LOW : type as number));
    const deck: CloudDeck = { ...deckMosaic([tops, null, null, null], SIZE, [types, null, null, null]), bounds: [0, 0, 1, 1], credit: "" };
    const at = [33.5 / deck.size, 20.5 / deck.size] as const;
    assert.deepEqual(cloudOf(deck, ...at, 1200), { type: null, sort: "stratus", topM: null });
    assert.equal(cloudOf(deck, ...at, 9000)?.type, name);
  }
});

test("a veil with its top under 7 km is called cirrus, as its class has it, and not a middle cloud", () => {
  for (const [type, sort] of [
    [CLOUD_TYPE.THIN_VEIL, "cirrus"], [CLOUD_TYPE.MEAN_VEIL, "cirrostratus"], [CLOUD_TYPE.THICK_VEIL, "cirrostratus"], [CLOUD_TYPE.VEIL_OVER_CLOUD, "cirrostratus"],
  ] as const) {
    const picked = cloudOf(deckOf(102, type), 0.5, 0.5, 7600);
    assert.equal(picked?.sort, sort, `${type}`);
    // As high as it is drawn, which is no lower than cirrus begins to be all veil.
    assert.equal(picked?.topM, DECK_CIRRUS.fullM);
  }
  for (const type of [CLOUD_TYPE.NONE, CLOUD_TYPE.MEDIUM]) assert.equal(cloudOf(deckOf(102, type), 0.5, 0.5, 6300)?.sort, "altostratus");
});

test("every class and sort a card can show has its words", () => {
  const { sort, type } = en.studio.flight.cloud;
  for (const byte of Object.values(CLOUD_TYPE)) {
    const picked = cloudOf(deckOf(150, byte), 0.5, 0.5, 9000);
    if (picked?.type) assert.ok(type[picked.type], picked.type);
    if (picked?.sort) assert.ok(sort[picked.sort], picked.sort);
  }
  assert.ok(type.dust && sort.dust && type.ash && sort.ash);
  assert.deepEqual(Object.keys(sort).length, 10);
});

test("cloud with dust or ash in it is that cloud, and either alone a haze", () => {
  assert.ok(isHaze("dust") && isHaze("ash") && !isHaze("stratus") && !isHaze(null));
  assert.equal(cloudOf(deckOf(24, CLOUD_TYPE.ASH_IN_CLOUD), 0.5, 0.5, 1200)?.type, "ash_in_cloud");
  assert.deepEqual(cloudOf(deckOf(24, CLOUD_TYPE.DUST_IN_CLOUD), 0.5, 0.5, 1200), { type: "dust_in_cloud", sort: "stratus", topM: 24 * DECK_STEP_M });
});

test("a cloud's name is as sure as what it was made out from", () => {
  const sure = (step: number, type: number | undefined, altitude: number) => cloudCertainty(cloudOf(deckOf(step, type), 0.5, 0.5, altitude)!);
  // The class's own name, a class that all but names it, a name from the tops' shape, and no class at all.
  assert.equal(sure(150, CLOUD_TYPE.HIGH, 9000), "measured");
  assert.equal(sure(150, CLOUD_TYPE.VERY_HIGH, 9000), "likely");
  assert.equal(sure(150, CLOUD_TYPE.THICK_VEIL, 9000), "likely");
  assert.equal(sure(24, CLOUD_TYPE.LOW, 1200), "estimated");
  assert.equal(sure(24, undefined, 1200), "guess");
  // High cloud by its class, drawn as a middle one by its top: the two do not agree.
  assert.equal(sure(100, CLOUD_TYPE.VERY_HIGH, 6000), "guess");
  // Hidden under a veil nothing of it was measured, and a haze is its class.
  assert.equal(cloudCertainty({ type: "veil_over_cloud", sort: "stratus", topM: null }), "guess");
  assert.equal(cloudCertainty({ type: "dust", sort: "dust", topM: null }), "measured");
  for (const certainty of CLOUD_CERTAINTIES) assert.ok(en.studio.flight.cloud.certainty[certainty], certainty);
});
