import assert from "node:assert/strict";
import { test } from "node:test";
import type { Map as GlMap } from "maplibre-gl";
import { coarsenDepth } from "../../src/layers/terrain";

test("only the ground's depth is drawn in the coarser mesh, and its meshes are kept to be freed", () => {
  const seen: Array<[number, unknown]> = [];
  const draws = {
    terrainDepth: (_: unknown, terrain: { meshSize: number; _meshCache: Record<string, unknown> }) => {
      terrain._meshCache["1"] ??= { size: terrain.meshSize };
      seen.push([terrain.meshSize, terrain._meshCache["1"]]);
    },
  };
  const gl = { painter: { drawFunctions: draws } } as unknown as GlMap;
  coarsenDepth(gl, 64);
  coarsenDepth(gl, 64);
  const own = { size: 128 };
  const terrain = { meshSize: 128, _meshCache: { "1": own } as Record<string, unknown> };
  draws.terrainDepth(null, terrain);
  draws.terrainDepth(null, terrain);
  assert.deepEqual(seen.map(([size]) => size), [64, 64]);
  assert.equal(seen[0][1], seen[1][1], "made once");
  assert.equal(terrain.meshSize, 128);
  assert.equal(terrain._meshCache["1"], own);
  assert.equal(terrain._meshCache["depth 1"], seen[0][1]);
});

test("a map without that pass is left as it is", () => {
  assert.doesNotThrow(() => coarsenDepth({} as GlMap, 64));
});
