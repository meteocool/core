import assert from "node:assert/strict";
import test from "node:test";
import { cloudBase, USUAL_BASE_KM, type StationAir } from "../../src/lib/studio/flight/cloudBase.ts";
import { cloudscape } from "../../src/lib/studio/flight/cloudscape.ts";

/** Three stations of about the same height and dryness round Munich. */
const stations: StationAir[] = [
  { lon: 11.5, lat: 48.1, elevation: 500, temperature: 20, dewPoint: 12 },
  { lon: 11.6, lat: 48.2, elevation: 520, temperature: 21, dewPoint: 12 },
  { lon: 11.4, lat: 48.0, elevation: 480, temperature: 19, dewPoint: 11 },
];

test("a base is worked out from stations that report every number", () => {
  const base = cloudBase(stations, 11.5, 48.1);
  assert.ok(base);
  assert.ok(Number.isFinite(base.km));
  assert.ok(base.km > 1 && base.km < 2);
});

test("a station that sends no height does not turn the base into NaN", () => {
  const broken = [{ ...stations[0], elevation: Number.NaN }, { ...stations[1], elevation: undefined as unknown as number }];
  const base = cloudBase([...stations, ...broken], 11.5, 48.1);
  assert.deepEqual(base, cloudBase(stations, 11.5, 48.1));
  assert.ok(Number.isFinite(base?.km));
  assert.ok(Number.isFinite(base?.warmer));
});

test("stations that all send no height say nothing of the base", () => {
  const nothing = stations.map((station) => ({ ...station, elevation: Number.NaN }));
  assert.equal(cloudBase(nothing, 11.5, 48.1), null);
});

test("a sky with no usable cloud base is made with the usual one, and never with NaN in it", () => {
  for (const high of [false, true]) {
    assert.ok(!cloudscape(Number.NaN, high).includes("NaN"));
    assert.ok(!cloudscape(Number.POSITIVE_INFINITY, high).includes("Infinity"));
    assert.equal(cloudscape(Number.NaN, high), cloudscape(USUAL_BASE_KM, high));
  }
});

test("the sky is made for standard and for high fidelity, and they are different shaders", () => {
  assert.notEqual(cloudscape(1.5, false), cloudscape(1.5, true));
});

test("another base is another shader", () => {
  assert.notEqual(cloudscape(1.5, true), cloudscape(2.5, true));
});
