import assert from "node:assert/strict";
import test from "node:test";
import { anvilWindAloft, blowing, windAtKm, windCell, windLevels } from "../../src/lib/studio/flight/windAloft.ts";

const near = (value: number, wanted: number, within = 1e-9) => assert.ok(Math.abs(value - wanted) < within, `${value} is not ${wanted}`);
const level = (height_m: number, speed_ms: number, from_deg: number) => ({ height_m, speed_ms, from_deg });

/** Answers every request with `answer`, and remembers where each one went. */
function backend(answer: () => Response) {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    return answer();
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("a place is asked for by the middle of its quarter-degree cell", () => {
  assert.deepEqual(windCell(4.93, 43.21), [4.875, 43.125]);
  assert.deepEqual(windCell(-0.01, -0.01), [-0.125, -0.125]);
  assert.deepEqual(windCell(10.25, 48), [10.375, 48.125]);
});

test("a wind from the west blows east, one from the north south", () => {
  const [east, north] = blowing(level(10000, 20, 270));
  near(east, 20);
  near(north, 0);
  near(blowing(level(10000, 10, 0))[1], -10);
  // 250 hPa over Provence on the pinned day: 21 m/s from 228 degrees, so towards 48.
  const [e, n] = blowing(level(10177, 21, 228));
  near((Math.atan2(e, n) * 180) / Math.PI, 48);
});

test("the wind at a height lies between the levels round it", () => {
  const levels = [level(10000, 20, 270), level(5000, 10, 270), level(12000, 30, 180)];
  near(windAtKm(levels, 7.5)![0], 15);
  near(windAtKm(levels, 11)![0], 10);
  near(windAtKm(levels, 11)![1], 15);
  // Outside them, the nearest level's.
  near(windAtKm(levels, 2)![0], 10);
  near(windAtKm(levels, 15)![1], 30);
  assert.equal(windAtKm([], 10), null);
  assert.equal(windAtKm([level(Number.NaN, 10, 0)], 10), null);
});

test("a cell and hour is asked for once, by its middle and never by the place itself", async () => {
  const server = backend(() => json({ levels: [{ pressure_hpa: 250, ...level(10300, 21, 228) }] }));
  try {
    const hour = 1795622400;
    const first = await anvilWindAloft(4.93, 43.21, hour + 700);
    await anvilWindAloft(4.99, 43.01, hour - 900);
    assert.equal(server.calls.length, 1);
    assert.match(server.calls[0], /\/wind\/aloft\?latitude=43\.125&longitude=4\.875&at=1795622400$/);
    near(Math.hypot(first![0], first![1]), 21);
    await windLevels(5.01, 43.21, hour);
    assert.equal(server.calls.length, 2);
  } finally {
    server.restore();
  }
});

test("a backend with no wind is not asked over and over, and leaves none", async () => {
  const server = backend(() => json({ detail: "Not Found" }, 404));
  try {
    assert.equal(await anvilWindAloft(20.1, 50.1, 1795622400), null);
    assert.equal(await anvilWindAloft(20.1, 50.1, 1795622400), null);
    assert.equal(server.calls.length, 1);
  } finally {
    server.restore();
  }
});

test("a backend that cannot be reached leaves none", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
  try {
    assert.equal(await anvilWindAloft(30.1, 50.1, 1795622400), null);
  } finally {
    globalThis.fetch = original;
  }
});
