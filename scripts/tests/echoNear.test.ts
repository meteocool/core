import assert from "node:assert/strict";
import test from "node:test";
import { echoNear, echoOf, NEAR_BLOCK, type EchoReach } from "../../src/lib/echoNear.ts";
import { echoReachOf } from "../../src/layers/cellVolumeLayer.ts";
import { CLOUD_SHAPE } from "../../src/lib/studio/flight/cloudShape.ts";
import { plainCloudscape } from "../../src/lib/studio/flight/cloudscape.ts";

const DIMS: [number, number, number] = [30, 26, 14];
const EXTENT_KM: [number, number, number] = [9, 7.8, 14];
const BASE_KM = 1.5;

/** A random number generator that gives the same numbers every run. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A volume with a few blobs of echo in it, two bytes a voxel. */
function volume(random: () => number, blobs: number): Uint8Array {
  const [nx, ny, nz] = DIMS;
  const voxels = new Uint8Array(nx * ny * nz * 2);
  for (let b = 0; b < blobs; b += 1) {
    const [cx, cy, cz] = [random() * nx, random() * ny, random() * nz];
    const strength = 60 + random() * 150;
    for (let z = 0; z < nz; z += 1) {
      for (let y = 0; y < ny; y += 1) {
        for (let x = 0; x < nx; x += 1) {
          const away = Math.hypot(x - cx, y - cy, 2 * (z - cz));
          if (away < 2.5) voxels[2 * ((z * ny + y) * nx + x)] = Math.max(voxels[2 * ((z * ny + y) * nx + x)], strength * (1 - away / 3));
        }
      }
    }
  }
  return voxels;
}

/** The echo at a point of the cube as a texture gives it: between the voxels round it, held to its sides. */
function field(echo: Uint8Array, p: readonly number[]): number {
  const [nx, ny, nz] = DIMS;
  const at = p.map((part, axis) => part * DIMS[axis] - 0.5);
  const low = at.map(Math.floor);
  const share = at.map((part, axis) => part - low[axis]);
  const held = (value: number, most: number) => Math.min(Math.max(value, 0), most - 1);
  let sum = 0;
  for (let corner = 0; corner < 8; corner += 1) {
    const [dx, dy, dz] = [corner & 1, (corner >> 1) & 1, corner >> 2];
    const weight = (dx ? share[0] : 1 - share[0]) * (dy ? share[1] : 1 - share[1]) * (dz ? share[2] : 1 - share[2]);
    sum += weight * echo[(held(low[2] + dz, nz) * ny + held(low[1] + dy, ny)) * nx + held(low[0] + dx, nx)];
  }
  return sum;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * The strongest echo the flight's sky is shown at a point, as its shader
 * works it out (cloudscape.ts, `skyDensity`'s `reach`), with its noise at
 * `drift` and `base`, each 0 to 1.
 */
function shown(echo: Uint8Array, p: readonly number[], drift: readonly [number, number], base: number): number {
  const heightKm = p[2] * EXTENT_KM[2];
  const from = [p[0] - ((drift[0] - 0.5) * CLOUD_SHAPE.driftKm) / EXTENT_KM[0], p[1] - ((drift[1] - 0.5) * CLOUD_SHAPE.driftKm) / EXTENT_KM[1], p[2]];
  const sheet = smoothstep(CLOUD_SHAPE.anvilKm, CLOUD_SHAPE.anvilKm + 1.5, heightKm);
  const swell = (CLOUD_SHAPE.swellKm / EXTENT_KM[2]) * (1 - 0.8 * sheet);
  let reach = Math.max(field(echo, p), field(echo, from), field(echo, [from[0], from[1], from[2] - 0.9 * swell]));
  if (sheet > 0) {
    const far = [(CLOUD_SHAPE.anvilSpreadKm * sheet) / EXTENT_KM[0], (CLOUD_SHAPE.anvilSpreadKm * sheet) / EXTENT_KM[1]];
    reach = Math.max(
      reach,
      field(echo, [from[0] + far[0], from[1], from[2]]) - 6, field(echo, [from[0] - far[0], from[1], from[2]]) - 6,
      field(echo, [from[0], from[1] + far[1], from[2]]) - 6, field(echo, [from[0], from[1] - far[1], from[2]]) - 6,
    );
  }
  const baseKm = BASE_KM + 0.3 * (base - 0.5);
  if (smoothstep(baseKm - 0.1, baseKm + 0.45, heightKm) < 1) reach = Math.max(reach, field(echo, [p[0], p[1], (BASE_KM + 0.6) / EXTENT_KM[2]]) - 4);
  return reach;
}

/** The block of the cube a point is in, as the shader finds it. */
function blockOf(p: readonly number[], size: readonly number[]): number {
  const [x, y, z] = p.map((part, axis) => Math.min(Math.max(Math.floor((part * DIMS[axis]) / NEAR_BLOCK[axis]), 0), size[axis] - 1));
  return (z * size[1] + y) * size[0] + x;
}

const reachOfSky = (): EchoReach => {
  const reach = echoReachOf(plainCloudscape(BASE_KM));
  assert.ok(reach, "the sky without finer clouds says how far it looks");
  return reach;
};

test("the sky without finer clouds says how far it looks for its echo, from its own lengths", () => {
  assert.deepEqual(reachOfSky(), {
    asideKm: CLOUD_SHAPE.driftKm / 2, highFromKm: CLOUD_SHAPE.anvilKm, highAsideKm: CLOUD_SHAPE.driftKm / 2 + CLOUD_SHAPE.anvilSpreadKm,
    belowKm: Number((0.9 * CLOUD_SHAPE.swellKm).toFixed(2)), rainFromKm: BASE_KM + 0.6,
  });
  assert.equal(echoReachOf("float skyBody(vec3 p) { return 0.0; }"), null);
});

test("no block says less echo is near than the sky's shader finds from any point in it", () => {
  const random = seeded(7);
  const reach = reachOfSky();
  for (let round = 0; round < 6; round += 1) {
    const echo = echoOf(volume(random, 1 + round));
    const near = echoNear(echo, DIMS, EXTENT_KM, reach);
    for (let i = 0; i < 40000; i += 1) {
      // In the cube, on its sides, and a little past its top and bottom, where a ray's last step can be.
      const p = [random(), random(), random() * 1.04 - 0.02].map((part, axis) => (i % 7 === axis ? Math.round(part) : part));
      // The noise at its ends as often as between them: the furthest it pushes is where a block is likeliest short.
      const end = () => (random() < 0.5 ? Math.round(random()) : random());
      const found = shown(echo, p, [end(), end()], end());
      const said = near.most[blockOf(p, near.size)];
      assert.ok(said >= found - 1e-9, `at ${p.map((part) => part.toFixed(3)).join(", ")}: ${found} shown, ${said} said`);
    }
  }
});

test("air with no echo within the sky's reach is said to be clear", () => {
  const [nx, ny, nz] = DIMS;
  const voxels = new Uint8Array(nx * ny * nz * 2);
  // One voxel of echo in a corner, low down but above the base.
  voxels[2 * ((5 * ny + 2) * nx + 2)] = 200;
  const near = echoNear(echoOf(voxels), DIMS, EXTENT_KM, reachOfSky());
  assert.deepEqual(near.size, [8, 7, 7]);
  assert.equal(near.most[blockOf([2.5 / nx, 2.5 / ny, 5.5 / nz], near.size)], 200);
  // The far corner at the same height, straight above it past a swell, and under the base beside it: none of them near it.
  assert.equal(near.most[blockOf([0.9, 0.9, 5.5 / nz], near.size)], 0);
  assert.equal(near.most[blockOf([2.5 / nx, 2.5 / ny, 0.8], near.size)], 0);
  assert.equal(near.most[blockOf([0.9, 0.9, 0.02], near.size)], 0);
  const clear = near.most.reduce((count, value) => count + (value === 0 ? 1 : 0), 0);
  assert.ok(clear > near.most.length / 2, `${clear} of ${near.most.length} blocks clear`);
});

test("rain is near every point under the base that has echo just inside it overhead, and no other", () => {
  const [nx, ny, nz] = DIMS;
  const voxels = new Uint8Array(nx * ny * nz * 2);
  // Echo at the height the rain is read from (2.1 km: between levels 1 and 2), over one column.
  voxels[2 * ((2 * ny + 12) * nx + 14)] = 180;
  const near = echoNear(echoOf(voxels), DIMS, EXTENT_KM, reachOfSky());
  assert.equal(near.most[blockOf([14.5 / nx, 12.5 / ny, 0.01], near.size)], 180);
  assert.equal(near.most[blockOf([2.5 / nx, 2.5 / ny, 0.01], near.size)], 0);
});
