import assert from "node:assert/strict";
import test from "node:test";
import { LAMP_FLOATS, lampsOf, populationOf, tileMetres, townLampsFor, townReach } from "../../src/lib/studio/flight/townLights.ts";
import type { TileInput, VectorLayer } from "../../src/lib/studio/flight/townLights.ts";
import type { TilePoint, WaterFeature } from "../../src/lib/studio/flight/waterMesh.ts";

const EXTENT = 4096;
/** A z12 tile over Munich, and a z8 one round it. */
const FINE = { z: 12, x: 2180, y: 1421 };
const COARSE = { z: 8, x: 136, y: 88 };

const feature = (type: number, properties: Record<string, unknown>, rings: Array<Array<[number, number]>>): WaterFeature => ({
  type, properties, loadGeometry: () => rings.map((ring) => ring.map(([x, y]): TilePoint => ({ x, y }))),
});
const layer = (...features: WaterFeature[]): VectorLayer => ({ length: features.length, extent: EXTENT, feature: (index) => features[index] });
/** A square from (x, y), `side` tile units, closed. */
const square = (x: number, y: number, side: number): Array<[number, number]> => [[x, y], [x + side, y], [x + side, y + side], [x, y + side], [x, y]];

/** Each lamp as where it is, its colour, how bright, how long its run. */
function lamps(input: TileInput) {
  const { lamps: floats, count } = lampsOf(input);
  return Array.from({ length: count }, (_, at) => {
    const base = at * LAMP_FLOATS;
    return { x: floats[base], y: floats[base + 1], colour: floats[base + 2], bright: floats[base + 3], run: floats[base + 5], speed: floats[base + 7] };
  });
}

const unitsPerKm = (tile: { z: number; y: number }) => (1000 * EXTENT) / tileMetres(tile.z, tile.y);

test("the same tile makes the same lamps, another tile others", () => {
  const side = unitsPerKm(FINE);
  const town = (tile: { z: number; x: number; y: number }) => ({ ...tile, layers: { landuse: layer(feature(3, { kind: "residential" }, [square(500, 500, side)])) } });
  const first = lampsOf(town(FINE));
  assert.ok(first.count > 50);
  assert.deepEqual(lampsOf(town(FINE)).lamps, first.lamps);
  assert.notDeepEqual(lampsOf(town({ ...FINE, x: FINE.x + 1 })).lamps, first.lamps);
});

test("houses are lit at a town's density, only inside their outline, and works denser and whiter", () => {
  const side = 2 * unitsPerKm(FINE);
  const outline = square(800, 800, side);
  const homes = lamps({ ...FINE, layers: { landuse: layer(feature(3, { kind: "residential" }, [outline])) } });
  const perKm2 = homes.length / 4;
  assert.ok(perKm2 > 80 && perKm2 < 260, `${perKm2} lamps a square kilometre`);
  // Within a cell of the grid the outline is laid on and a few metres more.
  const slack = EXTENT / 256 + 5;
  for (const lamp of homes) {
    assert.ok(lamp.x > 800 - slack && lamp.x < 800 + side + slack && lamp.y > 800 - slack && lamp.y < 800 + side + slack, `${lamp.x}, ${lamp.y}`);
    assert.equal(lamp.run, 0);
  }
  const works = lamps({ ...FINE, layers: { landuse: layer(feature(3, { kind: "industrial" }, [outline])) } });
  assert.ok(works.length > homes.length * 1.2);
  const white = (all: typeof homes) => all.filter((lamp) => lamp.colour >= 2).length / all.length;
  assert.ok(white(works) > white(homes) + 0.2);
  // Few bright, many faint.
  const sorted = homes.map((lamp) => lamp.bright).sort((a, b) => a - b);
  assert.ok(sorted[Math.floor(sorted.length / 2)] < 0.5 && sorted[sorted.length - 1] > 0.9);
});

test("no lamp stands in the water, and a hole in an outline is dark", () => {
  const side = 2 * unitsPerKm(FINE);
  const lake = square(1000, 1000, side / 2);
  const wet = lamps({ ...FINE, layers: { landuse: layer(feature(3, { kind: "residential" }, [square(800, 800, side)])), water: layer(feature(3, { kind: "lake" }, [lake])) } });
  const holed = lamps({ ...FINE, layers: { landuse: layer(feature(3, { kind: "residential" }, [square(800, 800, side), lake])) } });
  const inLake = (lamp: { x: number; y: number }) => lamp.x > 1020 && lamp.x < 1000 + side / 2 - 20 && lamp.y > 1020 && lamp.y < 1000 + side / 2 - 20;
  assert.ok(wet.length > 100 && holed.length > 100);
  assert.equal(wet.filter(inLake).length, 0);
  assert.equal(holed.filter(inLake).length, 0);
});

test("where a coarse tile has no outlines, its places are towns as large as their population", () => {
  assert.ok(Math.abs(townReach(10_000) - 1000) < 100);
  assert.equal(townReach(1_500_000), 9000);
  assert.equal(townLampsFor(100), 40);
  assert.equal(townLampsFor(5_000_000), 3000);
  assert.equal(populationOf({ population: "12000" }), 12000);
  assert.ok(populationOf({ population_rank: 10 }) > 1000);

  const place = (population: number) => {
    const all = lamps({ ...COARSE, layers: { places: layer(feature(1, { kind: "locality", population }, [[[2048, 2048]]])) } });
    const metres = tileMetres(COARSE.z, COARSE.y) / EXTENT;
    const distances = all.map((lamp) => Math.hypot(lamp.x - 2048, lamp.y - 2048) * metres).sort((a, b) => a - b);
    return { count: all.length, median: distances[Math.floor(distances.length / 2)] };
  };
  const town = place(10_000);
  const city = place(1_500_000);
  // A coarse tile makes a share of them, each the brighter.
  assert.ok(town.count > 20 && city.count > town.count * 4, `${town.count} and ${city.count}`);
  assert.ok(town.median > 300 && town.median < 1500, `a town reaches ${town.median} m`);
  assert.ok(city.median > 3000 && city.median < 9000, `a city reaches ${city.median} m`);
  // Not a village of its own over a town whose outline is drawn.
  const drawn = lamps({
    ...COARSE,
    layers: {
      landuse: layer(feature(3, { kind: "residential" }, [square(2000, 2000, 100)])),
      places: layer(feature(1, { kind: "locality", population: 8000 }, [[[2048, 2048]]])),
    },
  });
  assert.ok(drawn.every((lamp) => lamp.x > 1990 && lamp.x < 2110 && lamp.y > 1990 && lamp.y < 2110));
});

test("main roads are lit in town and seldom outside it, and the motorway's traffic moves", () => {
  const road = feature(2, { kind: "major_road" }, [[[0, 2048], [4096, 2048]]]);
  const open = lamps({ ...FINE, layers: { roads: layer(road) } });
  const inTown = lamps({ ...FINE, layers: { roads: layer(road), landuse: layer(feature(3, { kind: "residential" }, [square(0, 1900, 4096)])) } });
  const onRoad = (all: typeof open) => all.filter((lamp) => Math.abs(lamp.y - 2048) < 1).length;
  const length = tileMetres(FINE.z, FINE.y);
  assert.ok(onRoad(inTown) > length / 130 && onRoad(inTown) < length / 55);
  assert.ok(onRoad(open) < onRoad(inTown) * 0.35);

  const cars = lamps({ ...FINE, layers: { roads: layer(feature(2, { kind: "highway" }, [[[0, 1000], [4096, 1000]]])) } });
  assert.ok(cars.length > length / 400);
  for (const car of cars) {
    assert.ok(car.run > 0 && car.run <= 400);
    assert.ok(car.speed >= 27 && car.speed <= 35);
  }
  // Both ways, each on its own side.
  assert.ok(cars.some((car) => car.y < 1000) && cars.some((car) => car.y > 1000));
});
