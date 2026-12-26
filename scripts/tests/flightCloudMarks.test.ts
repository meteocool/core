import assert from "node:assert/strict";
import test from "node:test";
import { DECK_STEP_M, DECK_TILES, deckBlock, deckBounds, deckMosaic, type CloudDeck } from "../../src/lib/cloudDeck.ts";
import { CLOUD_TYPE } from "../../src/lib/cloudTypes.ts";
import {
  CLOUD_MARKS_SHOWN, CLOUD_REACH_KM, cloudMarks, inSight, pinAltitude, type CloudMark,
} from "../../src/lib/studio/flight/cloudMarks.ts";
import { distanceM } from "../../src/lib/studio/flight/geo.ts";
import { pathRuns, pointAlong } from "../../src/lib/studio/flight/radarRays.ts";
import { beamToSatellite, satelliteSeen } from "../../src/lib/studio/flight/satellites.ts";

/** Which of the satellite's clouds get a pin in the view, and where (lib/studio/flight/cloudMarks.ts), and the beam from the satellite to one. */

const LON = 11.7;
const LAT = 48.0;
const SIZE = 64;
const HERE = { lon: LON, lat: LAT, heading: 0 };
const STATION_M = 900;
const always = () => true;
const nothing = () => false;

/** A deck round Munich, each texel the top (steps of 64 m) and class `at` gives for how many texels it is east and south of the aircraft. */
function deckOf(at: (east: number, south: number) => readonly [number, number]): CloudDeck {
  const bounds = deckBounds(deckBlock(LON, LAT, 5));
  const width = SIZE * DECK_TILES;
  const [west, north, east, south] = bounds;
  const phi = (LAT * Math.PI) / 180;
  const column = Math.floor((((LON + 180) / 360 - west) / (east - west)) * width);
  const row = Math.floor((((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2 - north) / (south - north)) * width);
  const tiles = (byte: 0 | 1) => Array.from({ length: DECK_TILES * DECK_TILES }, (_unused, tile) => (
    Uint8Array.from({ length: SIZE * SIZE }, (_none, texel) => (
      at((tile % DECK_TILES) * SIZE + (texel % SIZE) - column, Math.floor(tile / DECK_TILES) * SIZE + Math.floor(texel / SIZE) - row)[byte]
    ))
  ));
  return { ...deckMosaic(tiles(0), SIZE, tiles(1)), bounds, credit: "" };
}
const LOW = [24, CLOUD_TYPE.LOW] as const;
const MEDIUM = [70, CLOUD_TYPE.MEDIUM] as const;
const CLEAR = [0, CLOUD_TYPE.CLEAR_LAND] as const;
const km = (mark: CloudMark) => distanceM(LON, LAT, mark.lon, mark.lat) / 1000;

test("two sorts of cloud side by side both have pins, each on its own side", () => {
  const both = cloudMarks(deckOf((east) => (east < 0 ? LOW : MEDIUM)), HERE, STATION_M, always);
  // The nearest of each before the second of either.
  assert.deepEqual(both.slice(0, 2).map((mark) => mark.cloud.type).sort(), ["low", "medium"]);
  for (const mark of both) assert.equal(mark.cloud.type, mark.lon < LON ? "low" : "medium");
});

test("one sort has a few pins, however much there is of it: ahead, and well apart", () => {
  const marks = cloudMarks(deckOf(() => LOW), HERE, STATION_M, always);
  assert.equal(marks.length, 3);
  assert.equal(marks[0].topM, 24 * DECK_STEP_M);
  marks.forEach((mark, at) => {
    assert.ok(mark.lat > LAT, "ahead");
    for (const other of marks.slice(at + 1)) assert.ok(distanceM(mark.lon, mark.lat, other.lon, other.lat) >= 25_000);
  });
  // Flown the other way, only the first is kept behind, and the others are ahead again.
  const back = cloudMarks(deckOf(() => LOW), { ...HERE, heading: 180 }, STATION_M, always, marks);
  assert.ok(back.filter((mark) => mark.lat > LAT).length <= 1);
  assert.ok(back.filter((mark) => mark.lat < LAT).length >= 1);
});

test("dust in the air has pins of its own, in its layer, and no top to tell", () => {
  const marks = cloudMarks(deckOf(() => [50, CLOUD_TYPE.DUST]), HERE, STATION_M, always);
  assert.ok(marks.length > 0);
  for (const { cloud, layer, baseM, topM } of marks) {
    assert.deepEqual([cloud.sort, cloud.topM, layer], ["dust", null, "haze"]);
    assert.ok(topM > baseM && baseM >= 0);
  }
});

test("a clear sky has none, nor has a scrap, nor cloud further off than a pin is for", () => {
  assert.deepEqual(cloudMarks(deckOf(() => CLEAR), HERE, STATION_M, always), []);
  assert.deepEqual(cloudMarks(deckOf((east, south) => (east === 2 && south === -2 ? LOW : CLEAR)), HERE, STATION_M, always), []);
  assert.deepEqual(cloudMarks(deckOf((_east, south) => (south < -60 ? LOW : CLEAR)), HERE, STATION_M, always), []);
});

test("a pin is ahead rather than behind, not under the nose, and within reach", () => {
  const deck = deckOf(() => LOW);
  for (const heading of [0, 90, 180, 270]) {
    const [mark] = cloudMarks(deck, { ...HERE, heading }, STATION_M, always);
    const north = mark.lat - LAT;
    const east = (mark.lon - LON) * Math.cos((LAT * Math.PI) / 180);
    const ahead = north * Math.cos((heading * Math.PI) / 180) + east * Math.sin((heading * Math.PI) / 180);
    assert.ok(ahead > 0, `heading ${heading}`);
    assert.ok(km(mark) > 10 && km(mark) < CLOUD_REACH_KM, `${km(mark)} km`);
  }
});

test("there are never more than are shown, and a place that is not seen has none", () => {
  const deck = deckOf((east) => (east < 0 ? LOW : MEDIUM));
  assert.ok(cloudMarks(deck, HERE, STATION_M, always).length <= CLOUD_MARKS_SHOWN);
  assert.deepEqual(cloudMarks(deck, HERE, STATION_M, nothing), []);
  assert.deepEqual(cloudMarks(deck, HERE, STATION_M, (mark) => mark.lon < LON).filter((mark) => mark.cloud.type !== "low"), []);
});

test("a pin that is up stays where it is while its cloud does, and the one picked even when it is not seen", () => {
  const deck = deckOf(() => LOW);
  const [first] = cloudMarks(deck, HERE, STATION_M, always);
  const { lon, lat } = first;
  const further = { ...HERE, lat: LAT + 0.05 };
  const [still] = cloudMarks(deck, further, STATION_M, always, [first]);
  assert.equal(still, first);
  assert.deepEqual([still.lon, still.lat], [lon, lat]);
  assert.deepEqual(cloudMarks(deck, further, STATION_M, nothing, [first]), []);
  assert.deepEqual(cloudMarks(deck, further, STATION_M, nothing, [first], first), [first]);
  // Its cloud gone, it goes, picked or not.
  assert.deepEqual(cloudMarks(deckOf(() => CLEAR), further, STATION_M, always, [first], first), []);
});

test("a pin floats over its cloud from above, under it from below", () => {
  const cloud = { baseM: 3000, topM: 4000 };
  assert.ok(pinAltitude(cloud, 9000) > 4000);
  assert.equal(pinAltitude(cloud, 1000), 3000);
  assert.equal(pinAltitude(cloud, 3500), 3500);
});

test("a pin's cloud is out of sight behind the ground or a storm", () => {
  const deck = deckOf(() => LOW);
  const [mark] = cloudMarks(deck, HERE, STATION_M, always);
  const eye = { lon: LON, lat: LAT, altitude: 9000 };
  assert.equal(inSight(deck, eye, mark, STATION_M, 0, nothing), true);
  assert.equal(inSight(deck, eye, mark, STATION_M, 0, always), false);
});

test("the satellite's beam is drawn whole from the pin to its place in the sky, and is an arc", () => {
  // An eye looking along north, with the satellite and the cloud before it.
  const { way } = satelliteSeen({ lon: LON }, LON, -LAT);
  const project = ([north, east, down]: readonly number[]) => (north > 0 ? { x: 0.5 + east / north / 2, y: 0.5 + down / north / 2 } : null);
  const cloud: [number, number, number] = [20_000, 6000, 4000];
  const runs = pathRuns(beamToSatellite(cloud, way), project);
  assert.equal(runs.length, 1);
  const [sky, pin] = [runs[0][0], runs[0].at(-1)!];
  assert.ok(Math.abs(sky.x - 0.5) < 1e-6 && Math.abs(sky.y - (0.5 + way[2] / way[0] / 2)) < 1e-6);
  assert.ok(Math.abs(pin.x - 0.65) < 1e-6 && Math.abs(pin.y - 0.6) < 1e-6);
  // Its middle is off the straight line between its ends.
  const middle = pointAlong(runs, 0.5)!;
  const off = Math.abs((pin.x - sky.x) * (sky.y - middle.y) - (sky.x - middle.x) * (pin.y - sky.y)) / Math.hypot(pin.x - sky.x, pin.y - sky.y);
  assert.ok(off > 0.01, `${off}`);
});
