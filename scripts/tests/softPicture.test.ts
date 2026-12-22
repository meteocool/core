import assert from "node:assert/strict";
import { test } from "node:test";
import { makeSoftPicture, softSize } from "../../src/layers/softPicture";

test("the small picture covers the whole of the map's, however it divides", () => {
  assert.equal(softSize(656, 1 / 3), 219);
  assert.equal(softSize(1, 1 / 3), 1);
});

test("where a machine will not draw into half floats, what is soft is drawn on the map as before", () => {
  // Nothing but the question for them is asked of it: any other call would throw.
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const soft = makeSoftPicture(gl, 1 / 3);
  assert.equal(soft.begin(true), false);
  assert.doesNotThrow(() => { soft.end(); soft.dispose(); });
});
