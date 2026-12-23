import assert from "node:assert/strict";
import test from "node:test";
import { DECK_STEP_M, DECK_TILES, deckBlock, deckBounds, deckMosaic, type CloudDeck } from "../../src/lib/cloudDeck.ts";
import { CLOUD_TYPE } from "../../src/lib/cloudTypes.ts";
import { cloudHit } from "../../src/lib/studio/flight/cloudPick.ts";
import {
  CLOUD_MARKS_SHOWN, CLOUD_REACH_KM, cloudMarks, cloudName, droppedMark, inSight, pinAltitude, type CloudMark,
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
const names = (marks: readonly CloudMark[]) => marks.map((mark) => cloudName(mark.cloud)).sort();
const km = (mark: CloudMark) => distanceM(LON, LAT, mark.lon, mark.lat) / 1000;

test("two sorts of cloud side by side have a pin each, and one sort has one however much there is", () => {
  const both = cloudMarks(deckOf((east) => (east < 0 ? LOW : MEDIUM)), HERE, STATION_M, always);
  assert.equal(both.length, new Set(names(both)).size);
  assert.ok(both.some((mark) => mark.cloud.type === "low") && both.some((mark) => mark.cloud.type === "medium"), names(both).join());
  for (const mark of both) assert.equal(mark.cloud.type, mark.lon < LON ? "low" : "medium");
  const one = cloudMarks(deckOf(() => LOW), HERE, STATION_M, always);
  assert.equal(one.length, 1);
  assert.equal(one[0].topM, 24 * DECK_STEP_M);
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
  assert.deepEqual(cloudMarks(deck, HERE, STATION_M, (mark) => mark.lon < LON).map((mark) => mark.cloud.type), ["low"]);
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

test("a click on the cloud itself puts a pin where it was, kept only for as long as it is picked", () => {
  const deck = deckOf(() => LOW);
  const hit = cloudHit(deck, { lon: LON, lat: LAT, altitude: 6000 }, [0.5, 0, 1], STATION_M, 0, nothing);
  assert.ok(hit);
  assert.ok(hit.altitude < 6000 && hit.lat > LAT);
  const mark = droppedMark(hit)!;
  assert.deepEqual([mark.lon, mark.lat, mark.topM, mark.dropped], [hit.lon, hit.lat, hit.altitude, true]);
  assert.ok(cloudMarks(deck, HERE, STATION_M, nothing, [mark], mark).includes(mark));
  assert.ok(!cloudMarks(deck, HERE, STATION_M, always, [mark]).includes(mark));
  // Cloud the satellite did not see, only taken to be there under a veil, has no beam to it.
  assert.equal(droppedMark({ ...hit, cloud: { ...hit.cloud, topM: null } }), null);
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
