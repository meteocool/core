import assert from "node:assert/strict";
import test from "node:test";
import { beamToSatellite, satelliteOf, satelliteSeen } from "../../src/lib/studio/flight/satellites.ts";

/** Where the satellites the clouds are measured from stand in the sky, and the beam to one (lib/studio/flight/satellites.ts). */

const near = (a: number, b: number, tolerance: number) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b} ± ${tolerance}`);

test("each source of clouds is known by its satellite, and one that is not known is not guessed at", () => {
  assert.equal(satelliteOf("knmi-mtg-cpp")?.name, "Meteosat-12");
  assert.equal(satelliteOf("eumetsat-fci-ct")?.name, "Meteosat-12");
  assert.equal(satelliteOf("noaa-goes19-abi")?.name, "GOES-19");
  assert.equal(satelliteOf("himawari"), null);
  assert.equal(satelliteOf(undefined), null);
});

test("a satellite stands overhead under itself, a geostationary orbit's height off", () => {
  const seen = satelliteSeen({ lon: 0 }, 0, 0);
  near(seen.elevation, 90, 1e-6);
  near(seen.distanceKm, 35_786, 1);
});

test("Meteosat-12 stands in the south-south-west over Munich, a third of the way up", () => {
  const seen = satelliteSeen(satelliteOf("knmi-mtg-cpp")!, 11.6, 48.1);
  near(seen.azimuth, 195.4, 0.1);
  near(seen.elevation, 33.6, 0.1);
  near(seen.distanceKm, 38_289, 5);
});

test("it is on the same side of the sky as the equator, and due along the meridian from under its own", () => {
  near(satelliteSeen({ lon: 10 }, 10, 50).azimuth, 180, 1e-6);
  near(satelliteSeen({ lon: 10 }, 10, -50).azimuth % 360, 0, 1e-6);
  assert.ok(satelliteSeen({ lon: 0 }, 10, 60).elevation < satelliteSeen({ lon: 0 }, 10, 40).elevation);
});

test("the way to it is the unit vector its azimuth and elevation say", () => {
  const { azimuth, elevation, way } = satelliteSeen({ lon: -75.2 }, -98, 38);
  near(Math.hypot(...way), 1, 1e-9);
  const [a, e] = [(azimuth * Math.PI) / 180, (elevation * Math.PI) / 180];
  near(way[0], Math.cos(e) * Math.cos(a), 1e-9);
  near(way[1], Math.cos(e) * Math.sin(a), 1e-9);
  near(way[2], -Math.sin(e), 1e-9);
});

test("the beam starts at the cloud, ends where the satellite stands in the sky, and rises all the way", () => {
  const cloud: [number, number, number] = [20_000, 4000, -1000];
  const { way } = satelliteSeen({ lon: 0 }, 11.6, 48.1);
  const beam = beamToSatellite(cloud, way);
  beam(1).forEach((value, i) => near(value, cloud[i], 1e-6));
  const end = beam(0);
  const far = Math.hypot(...end);
  end.forEach((value, i) => near(value / far, way[i], 1e-6));
  let height = -cloud[2];
  for (let t = 0.99; t > 0; t -= 0.01) {
    const up = -beam(t)[2];
    assert.ok(up > height, `${up} at ${t}`);
    height = up;
  }
});
