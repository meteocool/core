import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, invert, multiply } from "../../src/layers/cellVolumeLayer";
import { asideOf, deepOf, turned, TURNS, wovenScale } from "../../src/layers/rayWeave";

/** A lens looking down the y axis from a place, with the world's z up, as deep as `far`. */
function lens(eye: readonly [number, number, number], near: number, far: number): Float64Array {
  const view = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, -eye[0], -eye[2], eye[1], 1];
  const deep = [1.2, 0, 0, 0, 0, 2.1, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
  return multiply(deep, view);
}
const near = (got: number, want: number, by = 1e-9) => assert.ok(Math.abs(got - want) < by, `${got} is not ${want}`);

test("four frames in a row draw each of two by two points once", () => {
  assert.equal(new Set(TURNS.map(String)).size, 4);
});

test("a frame draws a quarter of the rays the picture drawn whole would have, and four frames all of them", () => {
  for (const scale of [0.2, 0.5, 1]) near(wovenScale(scale) ** 2 * TURNS.length, scale ** 2);
});

test("a ray of the small picture is the one through its own point of the whole one", () => {
  const main = lens([0.3, 0.2, 0.1], 0.01, 100);
  const [width, height] = [8, 6];
  for (const turn of TURNS) {
    const small = invert(turned(main, turn, width, height))!;
    const whole = invert(main)!;
    const [x, y] = [3, 4];
    const [ax, ay, az, aw] = apply(small, ((x + 0.5) / width) * 2 - 1, ((y + 0.5) / height) * 2 - 1, 0.5);
    const [bx, by, bz, bw] = apply(whole, (2 * x + turn[0] + 0.5) / width - 1, (2 * y + turn[1] + 0.5) / height - 1, 0.5);
    near(ax / aw, bx / bw);
    near(ay / aw, by / bw);
    near(az / aw, bz / bw);
  }
});

test("a ray's point of the small picture is that far aside of where it is in the whole one", () => {
  const [width, height] = [8, 6];
  for (const turn of TURNS) {
    const [across, up] = asideOf(turn, width, height);
    near((3 + 0.5) / width + across, (2 * 3 + turn[0] + 0.5) / (2 * width));
    near((4 + 0.5) / height + up, (2 * 4 + turn[1] + 0.5) / (2 * height));
  }
});

test("a point's depth is told by how far off it is, and where it was a frame ago by that", () => {
  const [now, before] = [lens([0, 0, 0], 0.01, 100), lens([0.02, -0.05, 0.01], 0.01, 100)];
  const point = [0.4, 3, -0.2] as const;
  const [x, y, z, w] = apply(now, ...point);
  const [offset, share] = deepOf(now);
  near(offset + share * w, z);
  const back = multiply(before, invert(now)!);
  const was = [0, 1, 3].map((row) => back[row] * x + back[4 + row] * y + back[8 + row] * (offset + share * w) + back[12 + row] * w);
  const [wx, wy, , ww] = apply(before, ...point);
  near(was[0] / was[2], wx / ww);
  near(was[1] / was[2], wy / ww);
});
