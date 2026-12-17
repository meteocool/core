import assert from "node:assert/strict";
import test from "node:test";
import { roundRectPath } from "../../src/lib/canvasRoundRect.ts";
import { drawBadge } from "../../src/lib/studio/record.ts";
import { drawPfd } from "../../src/components/studio/flight/instruments.ts";
import { drawAssistantTablet } from "../../src/components/studio/flight/assistantTablet.ts";
import { levelFlight } from "../../src/lib/studio/flight/physics.ts";
import type { Telemetry } from "../../src/lib/studio/flight/pilot.ts";

interface RecordedCall {
  op: string;
  args: number[];
}

function makeMockContext({ throwOnRoundRect = true } = {}): {
  context: CanvasRenderingContext2D;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const noop = () => undefined;
  const mock: Record<string, unknown> = {
    font: "",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    textAlign: "left",
    textBaseline: "alphabetic",
    shadowColor: "",
    shadowBlur: 0,
    beginPath: () => { calls.push({ op: "beginPath", args: [] }); },
    closePath: () => { calls.push({ op: "closePath", args: [] }); },
    moveTo: (x: number, y: number) => { calls.push({ op: "moveTo", args: [x, y] }); },
    lineTo: (x: number, y: number) => { calls.push({ op: "lineTo", args: [x, y] }); },
    arcTo: (x1: number, y1: number, x2: number, y2: number, r: number) => {
      assert.ok(Number.isFinite(r) && r >= 0, `arcTo received invalid radius: ${r}`);
      calls.push({ op: "arcTo", args: [x1, y1, x2, y2, r] });
    },
    rect: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    fillText: noop,
    measureText: (value: string) => ({ width: value.length * 7 }),
    save: noop,
    restore: noop,
    scale: noop,
    translate: noop,
    rotate: noop,
    setTransform: noop,
    setLineDash: noop,
    drawImage: noop,
  };
  if (throwOnRoundRect) {
    mock.roundRect = () => {
      throw new Error("CanvasRenderingContext2D.roundRect must not be called");
    };
  }
  return { context: mock as unknown as CanvasRenderingContext2D, calls };
}

test("roundRectPath traces a rounded rectangle manually without calling context.roundRect", () => {
  const { context, calls } = makeMockContext({ throwOnRoundRect: true });
  roundRectPath(context, 10, 20, 100, 40, 8);
  assert.deepEqual(calls, [
    { op: "beginPath", args: [] },
    { op: "moveTo", args: [18, 20] },
    { op: "arcTo", args: [110, 20, 110, 60, 8] },
    { op: "arcTo", args: [110, 60, 10, 60, 8] },
    { op: "arcTo", args: [10, 60, 10, 20, 8] },
    { op: "arcTo", args: [10, 20, 110, 20, 8] },
    { op: "closePath", args: [] },
  ]);
});

test("roundRectPath clamps radius to half the smaller dimension", () => {
  const { context, calls } = makeMockContext();
  roundRectPath(context, 0, 0, 12, 20, 50);
  const radii = calls.filter((call) => call.op === "arcTo").map((call) => call.args[4]);
  assert.deepEqual(radii, [6, 6, 6, 6]);
});

test("roundRectPath clamps negative and NaN radii to zero", () => {
  for (const radius of [-5, Number.NaN, Number.NEGATIVE_INFINITY]) {
    const { context, calls } = makeMockContext();
    roundRectPath(context, 5, 5, 30, 20, radius);
    const radii = calls.filter((call) => call.op === "arcTo").map((call) => call.args[4]);
    assert.deepEqual(radii, [0, 0, 0, 0]);
  }
});

test("roundRectPath skips arcTo safely for non-positive or non-finite dimensions", () => {
  for (const [x, y, width, height] of [
    [0, 0, 0, 20],
    [0, 0, 20, 0],
    [0, 0, -10, 20],
    [0, 0, 20, -4],
    [Number.NaN, 0, 20, 20],
    [0, 0, Number.POSITIVE_INFINITY, 20],
  ]) {
    const { context, calls } = makeMockContext();
    roundRectPath(context, x, y, width, height, 6);
    assert.deepEqual(calls, [{ op: "beginPath", args: [] }]);
  }
});

test("drawBadge, drawPfd, and drawAssistantTablet succeed without context.roundRect", () => {
  const telemetry: Telemetry = {
    state: levelFlight(10, 50, 5000, 90, 210),
    cut: null,
    ias: 170,
    mach: 0.65,
    ground: 0,
    radarAltitude: 5000,
    target: null,
    airport: null,
    dbz: null,
    cloud: 0,
    rain: 0,
    turbulence: 0,
    severity: 0,
    hail: 0,
    ice: 0,
    frost: 0,
    wet: 0,
    charge: 0,
    sun: 1,
    sky: 1,
    draft: 0,
    temperature: -15,
    fps: 60,
    quality: 1,
    storms: [],
    marks: [],
    section: null,
    chart: { storms: [], target: null },
    time: 0,
  };

  for (const throwOnRoundRect of [false, true]) {
    const { context } = makeMockContext({ throwOnRoundRect });
    drawBadge(context, { logo: null, name: "meteocool", tagline: "Rain radar", pitch: "Live" }, 10);
    drawPfd(context, 320, 240, telemetry, { autopilot: true, warp: false, recording: true, brake: false });
    drawAssistantTablet(context, 640, 480, 12.5);
  }
});
