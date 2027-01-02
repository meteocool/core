import assert from "node:assert/strict";
import test from "node:test";
import { deckBounds, deckMosaic, type CloudDeck } from "../../src/lib/cloudDeck.ts";
import { CLEAR_DECK, deckAirAt, deckForm, deckInside, deckThick, DECK_REPEAT_M } from "../../src/lib/studio/flight/deckShape.ts";

/**
 * What a flight meets of the satellite's deck (flight/deckShape.ts): the
 * cloud it goes blind in is the one drawn, each sort in its own way.
 */

const SIZE = 64;
const BLOCK = { z: 5, x: 16, y: 10 };
const STATION_M = 600;

/** A deck of the same cloud all over, its top so many 64 m steps up at a texel. */
function deckOf(step: (x: number, y: number) => number): CloudDeck {
  const tile = new Uint8Array(SIZE * SIZE).map((_, at) => step(at % SIZE, Math.floor(at / SIZE)));
  return { ...deckMosaic([tile, tile, tile, tile], SIZE), bounds: deckBounds(BLOCK), credit: "" };
}

/** What is met at many places of a deck at one height. */
function flown(deck: CloudDeck, altitude: number, seconds = 0) {
  return Array.from({ length: 400 }, (_, at) => deckAirAt(deck, 9 + (at % 20) * 0.13, 47 + Math.floor(at / 20) * 0.11, altitude, STATION_M, seconds));
}
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

const STRATUS = deckOf(() => 22);
const CUMULUS = deckOf((x, y) => (x % 4 < 2 && y % 4 < 2 ? 28 : 0));
const CIRRUS = deckOf(() => 150);

test("outside the deck, and over and under its cloud, the air is clear", () => {
  assert.deepEqual(deckAirAt(STRATUS, 100, 0, 1000, STATION_M, 0), CLEAR_DECK);
  for (const altitude of [200, 1900, 9000]) assert.ok(flown(STRATUS, altitude).every(({ cloud }) => cloud === 0), `${altitude}`);
});

test("in stratus nothing is seen and nothing is felt", () => {
  for (const { cloud, turbulence, draft, ice } of flown(STRATUS, 1050)) {
    assert.ok(cloud > 0.85, `${cloud}`);
    assert.deepEqual([turbulence, draft, ice], [0, 0, 0]);
  }
});

test("cumulus are heaps with clear air between them, and air rising in them", () => {
  const air = flown(CUMULUS, 1320);
  const inside = air.filter(({ cloud }) => cloud > 0.5);
  const between = air.filter(({ cloud }) => cloud === 0);
  // The satellite saw a quarter of the sky covered, in places wider than the heaps in them.
  assert.ok(inside.length > 50 && between.length > 200, `${inside.length} in, ${between.length} between`);
  assert.ok(mean(inside.map(({ draft }) => draft)) > 1);
  assert.ok(inside.every(({ turbulence }) => turbulence > 0 && turbulence < 0.2));
});

test("cirrus is crystals going past, never blind", () => {
  for (const { cloud, ice, turbulence } of flown(CIRRUS, 150 * 64 - 750)) {
    assert.ok(cloud > 0 && cloud < 0.3, `${cloud}`);
    assert.ok(ice > 0.3);
    assert.equal(turbulence, 0);
  }
});

test("cloud thickens on the way in: no step from clear air to blind", () => {
  // Down through the stratus a metre at a time.
  let was = 0;
  for (let altitude = 1800; altitude > 1000; altitude -= 1) {
    const { cloud } = deckAirAt(STRATUS, 10, 48, altitude, STATION_M, 0);
    assert.ok(Math.abs(cloud - was) < 0.06, `${altitude} m: ${was} to ${cloud}`);
    was = cloud;
  }
  assert.ok(was > 0.85);
});

test("the heaps drift: where there was cloud there is another a minute on", () => {
  const [now, then] = [flown(CUMULUS, 1320, 0), flown(CUMULUS, 1320, 60)];
  assert.ok(now.some(({ cloud }, at) => Math.abs(cloud - then[at].cloud) > 0.3));
  assert.deepEqual(flown(CUMULUS, 1320, 60), then);
});

test("low cloud hides the ground however thin the stations' base leaves it", () => {
  const thin = deckForm(900, 900, 880, 1, [0, 1]);
  assert.equal(thin.thick, 200);
  // On average over many places: here and there it is thinner, as such cloud is.
  const shows = Array.from({ length: 60 }, (_, at) => {
    const [x, y] = [(at * 1777) % DECK_REPEAT_M, (at * 3331 + 400) % DECK_REPEAT_M];
    let hidden = 0;
    for (let h = thin.base; h < thin.base + thin.thick; h += 2) hidden += 2 * thin.perM * deckThick(thin, deckInside(thin, [x, y, h], h), [x, y, h]);
    return Math.exp(-hidden);
  });
  assert.ok(mean(shows) < 0.25, `${mean(shows)}`);
});

test("a cloud's edge is a fringe: none of it well outside, all of it deep in, and never thinner further in", () => {
  const heap = deckForm(1800, 1800, 900, 0.6, [1, 0.4]);
  assert.ok(heap.fringe > 100);
  for (const place of [[1200, 3400, 1500], [8800, 600, 1650], [15000, 9000, 1400]] as const) {
    assert.equal(deckThick(heap, -heap.fringe, place), 0);
    assert.equal(deckThick(heap, heap.soft + 2 * heap.fringe, place), 1);
    let was = 0;
    for (let inside = -heap.fringe; inside <= heap.soft + 2 * heap.fringe; inside += 5) {
      const thick = deckThick(heap, inside, place);
      assert.ok(thick >= was && thick <= 1, `${inside} m: ${was} to ${thick}`);
      was = thick;
    }
  }
  // Somewhere along its outline thin cloud is drawn out of it, and somewhere it is not.
  const outside = Array.from({ length: 200 }, (_, at) => deckThick(heap, -0.3 * heap.fringe, [at * 137, at * 61, 1500]));
  assert.ok(outside.some((thick) => thick > 0.02) && outside.some((thick) => thick === 0));
});

test("no sky shows through heaps and pads the satellite saw none between, and it does through broken ones", () => {
  // How much of what is over a deck shows straight up through it, at many places.
  const through = (top: number, covers: number) => {
    const form = deckForm(top, top, STATION_M, 1, [1, covers]);
    return Array.from({ length: 400 }, (_, place) => {
      const [x, y] = [(place % 20) * 997, Math.floor(place / 20) * 1033];
      let hidden = 0;
      for (let h = form.base - 150; h < form.base + form.thick + 250; h += 15) {
        hidden += 15 * form.perM * deckThick(form, deckInside(form, [x, y, h], h), [x, y, h]);
      }
      return Math.exp(-hidden);
    });
  };
  for (const top of [1600, 6400]) {
    const open = (covers: number) => through(top, covers).filter((shows) => shows > 0.4).length / 400;
    assert.ok(open(1) < 0.04, `${top} m, closed: ${open(1)}`);
    assert.ok(open(0.5) > 0.1, `${top} m, broken: ${open(0.5)}`);
  }
});

test("heaps apart are lower at the edge of their cloud: none is a stem", () => {
  // How high up its form there is cloud, at the most, over many places.
  const reach = (cover: number) => {
    const form = deckForm(2200, 2000, STATION_M, cover, [1, 0.3]);
    const ups = Array.from({ length: 900 }, (_, place) => {
      const [x, y] = [(place % 30) * 397, Math.floor(place / 30) * 433];
      for (let up = 1.2; up > 0; up -= 0.05) {
        const h = form.base + up * form.thick;
        if (deckInside(form, [x, y, h], h) > 0) return up;
      }
      return 0;
    });
    return Math.max(...ups);
  };
  assert.ok(reach(0.15) < 0.6 * reach(0.8), `${reach(0.15)} ${reach(0.8)}`);
});

test("the shapes go on where the noise they are cut from begins again", () => {
  const form = deckForm(1800, 1800, 0, 0.8, [1, 0.2]);
  for (const [x, y] of [[1300, 7200], [9100, 400], [20_500, 15_800]]) {
    const at = [x, y, 900] as const;
    for (const [east, south] of [[1, 0], [0, 1], [-1, 2]]) {
      const next = [x + east * DECK_REPEAT_M, y + south * DECK_REPEAT_M, 900] as const;
      assert.ok(Math.abs(deckInside(form, at, 1000) - deckInside(form, next, 1000)) < 1e-6);
      assert.ok(Math.abs(deckThick(form, 0, at) - deckThick(form, 0, next)) < 1e-6);
    }
  }
});
