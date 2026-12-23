import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  EARTH_KM, HEIGHT_KM, SEES_DEG, WEATHER_SATELLITES, airAt, heightOf, satelliteFor,
} from "../../src/lib/weatherSatellites.ts";
import { MeshBuilder, creased, frame, parseMesh, reachOf, type Mesh } from "../../src/lib/satelliteMesh.ts";
import { meteosat12 } from "../../src/lib/meteosat12.ts";
import { satelliteOf } from "../../src/lib/studio/flight/satellites.ts";
import en from "../../src/locale/en.json" with { type: "json" };

const GOES = path.join(import.meta.dirname, "..", "..", "public", "models", "goes-19", "goes-19.bin");
const goes = () => parseMesh(new Uint8Array(readFileSync(GOES)).buffer);

/** Every number in its place: each triangle's corners exist, each corner has a material, and each normal is of length 1. */
function sound(mesh: Mesh) {
  const corners = mesh.material.length;
  assert.equal(mesh.positions.length, corners * 3);
  assert.equal(mesh.normals.length, corners * 3);
  assert.ok(mesh.indices.length > 0 && mesh.indices.length % 3 === 0);
  assert.ok(mesh.indices.every((index) => index < corners));
  assert.ok(mesh.material.every((number) => number < mesh.materials.length));
  assert.ok(mesh.positions.every(Number.isFinite));
  for (let i = 0; i < mesh.normals.length; i += 3) {
    const long = Math.hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]);
    // A sliver with no area has no way to face, and is never seen.
    assert.ok(Math.abs(long - 1) < 0.02 || long === 0, `a normal of length ${long}`);
  }
}

test("the page opens on the satellite that sees the clouds in view", () => {
  assert.equal(satelliteFor(11), "meteosat-12");
  assert.equal(satelliteFor(-95), "goes-19");
  // Halfway between the two is over the Atlantic.
  assert.equal(satelliteFor(-30), "meteosat-12");
  assert.equal(satelliteFor(-45), "goes-19");
});

test("a longitude past the date line is still a place on the earth", () => {
  assert.equal(satelliteFor(371), "meteosat-12");
  assert.equal(satelliteFor(-455), "goes-19");
  assert.equal(satelliteFor(265), "goes-19");
});

test("with no place in view yet, the page opens on the first satellite", () => {
  assert.equal(satelliteFor(null), "meteosat-12");
  assert.equal(satelliteFor(undefined), "meteosat-12");
  assert.equal(satelliteFor(Number.NaN), "meteosat-12");
});

test("each satellite stands where meteoair's sky has it", () => {
  const [meteosat, goes19] = WEATHER_SATELLITES;
  assert.equal(satelliteOf("eumetsat-fci-ct")?.lon, meteosat.lon);
  assert.equal(satelliteOf("noaa-goes19-abi")?.lon, goes19.lon);
});

test("each satellite has its words", () => {
  for (const { id } of WEATHER_SATELLITES) {
    assert.ok(en.satellites.about[id]);
    assert.ok(en.satellites.over[id]);
  }
});

test("a geostationary satellite goes round once a sidereal day and does not see the poles", () => {
  const metres = (EARTH_KM + HEIGHT_KM) * 1000;
  const hours = (2 * Math.PI * Math.sqrt(metres ** 3 / 3.986e14)) / 3600;
  assert.ok(Math.abs(hours - 23.934) < 0.01);
  assert.ok(SEES_DEG > 81 && SEES_DEG < 82);
});

test("a cloud's height is where the air is as cold as its top", () => {
  assert.ok(Math.abs(heightOf(-40) - 8.46) < 0.01);
  assert.ok(Math.abs(airAt(heightOf(-40)) + 40) < 1e-9);
  // No colder above the weather.
  assert.equal(airAt(12), airAt(11));
});

test("Meteosat-12 is as big as it is published to be", () => {
  const mesh = meteosat12();
  sound(mesh);
  const { low, high, radius } = reachOf(mesh, [0, 0, 0]);
  // 5.2 m from the engine to the baffle's rim.
  assert.ok(Math.abs(high - low - 5.2) < 0.4, `${high - low} m`);
  // Two wings of one panel each.
  assert.ok(radius > 5 && radius < 6, `${radius} m`);
});

test("GOES-19's file reads as a satellite 11 m from its boom to its wing", () => {
  const mesh = goes();
  sound(mesh);
  const x = mesh.positions.filter((_, i) => i % 3 === 0);
  const across = x.reduce((a, b) => Math.max(a, b)) - x.reduce((a, b) => Math.min(a, b));
  assert.ok(Math.abs(across - 11.2) < 0.3, `${across} m`);
  assert.ok(mesh.materials.some(({ surface }) => surface === "cells"));
});

test("a box's faces look outwards", () => {
  const builder = new MeshBuilder();
  builder.box(builder.paint("paint", [1, 1, 1]), [2, 4, 6], frame([0, 0, 0]));
  const { positions, normals, indices } = builder.build();
  assert.equal(indices.length, 36);
  for (let i = 0; i < positions.length; i += 3) {
    assert.ok(positions[i] * normals[i] + positions[i + 1] * normals[i + 1] + positions[i + 2] * normals[i + 2] > 0);
  }
});

test("a sharp edge keeps its faces apart and a blunt one runs them together", () => {
  const fold = (rise: number) => creased({
    materials: [{ surface: "paint", colour: [1, 1, 1] }],
    // Two triangles on one edge, the second lifted by `rise`.
    positions: new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0, -1, rise, 0]),
    material: new Uint8Array(4),
    indices: new Uint32Array([0, 1, 2, 0, 3, 1]),
  });
  assert.equal(fold(0.1).material.length, 4);
  assert.equal(fold(2).material.length, 6);
});
