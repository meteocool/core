import assert from "node:assert/strict";
import test from "node:test";

/**
 * While a step of playback fades, only the radar's canvas is drawn again, not
 * the whole map with it; the map's next draw takes over, and a move does.
 */

// What draws: a context that takes every call, and animation frames by hand.
let frames = new Map<number, () => void>();
let frameId = 0;
const weights: number[] = [];
const gl = new Proxy({}, {
  get: (_, name: string) => {
    if (name === "isContextLost") return () => false;
    if (name === "getExtension") return () => null;
    if (name === "getUniformLocation") return (_program: unknown, uniform: string) => uniform;
    if (name === "uniform1f") return (uniform: string, value: number) => { if (uniform === "u_t") weights.push(value); };
    return /^[A-Z0-9_]+$/.test(name) ? name : () => ({});
  },
});
Object.assign(globalThis, {
  document: { createElement: () => ({ style: {}, addEventListener() {}, getContext: () => gl }) },
  requestAnimationFrame: (run: () => void) => { frames.set(++frameId, run); return frameId; },
  cancelAnimationFrame: (id: number) => frames.delete(id),
});
const animationFrame = () => {
  const due = [...frames.values()];
  frames = new Map();
  for (const run of due) run();
};

const { default: TileGrid } = await import("ol/tilegrid/TileGrid.js");
const { CROSSFADE_MS, RadarFrameLayer } = await import("../../src/layers/radarFrames.ts");

const EXTENT = [0, 0, 256, 256];

/** A layer with one source, at the start of a fade from frame "a" to "b". */
function fading(t: { mock: { timers: { enable(options: object): void } } }, hints = [0, 0]) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  frames = new Map();
  weights.length = 0;
  const frame = (key: string) => ({ key, job: () => ({ key: `${key}/0`, size: 2 }) });
  const source = {
    onFrame: null as null | ((next: object) => void),
    zDirection: 0,
    currentFrame: () => frame("a"),
    getTileGrid: () => new TileGrid({ extent: EXTENT, resolutions: [1], tileSize: 256 }),
  };
  const layer = new RadarFrameLayer();
  layer.setCrossfade(true);
  layer.slot(source as never, { order: 0, opacity: 1, encoding: "rvp6", palette: "classic", ink: null } as never);
  let redraws = 0;
  layer.on("change", () => { redraws += 1; });
  const draw = (viewHints = hints) => {
    const state = {
      animate: false, time: Date.now(), size: [256, 256], pixelRatio: 1, extent: EXTENT, viewHints,
      viewState: { center: [128, 128], resolution: 1, rotation: 0 },
      coordinateToPixelTransform: [1, 0, 0, -1, 0, 256], layerIndex: 0, layerStatesArray: [{ opacity: 1 }],
    };
    layer.render(state as never, null as never);
    return state;
  };
  const step = (key: string) => {
    layer.arrived.set(`${key}/0`, new Uint8Array(4).fill(90));
    source.onFrame!(frame(key));
    return draw();
  };
  step("a");
  const state = step("b");
  assert.equal(layer.stats.fades, 1);
  redraws = 0;
  weights.length = 0;
  return { layer, state, draw, redraws: () => redraws };
}

test("a fade draws the radar alone, and the map once more at its end", (t) => {
  const { layer, state, draw, redraws } = fading(t);
  assert.equal(state.animate, false);
  assert.equal(layer.getRenderer()!.ready, false, "a map halfway through a fade is not complete");
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(CROSSFADE_MS / 3);
    assert.equal(redraws(), 0);
    animationFrame();
  }
  assert.deepEqual(weights.map((weight) => Math.round(weight * 100)), [33, 67, 100]);
  assert.equal(redraws(), 1);
  assert.equal(frames.size, 0);
  assert.equal(draw().animate, false);
  assert.equal(layer.getRenderer()!.ready, true);
  assert.equal(frames.size, 0);
});

test("the map's own draw takes a fade over, and draws it whole while it moves", (t) => {
  const { draw } = fading(t);
  assert.equal(frames.size, 1);
  assert.equal(draw().animate, false);
  assert.equal(frames.size, 1, "one draw to come, not two");
  assert.equal(draw([1, 0]).animate, true);
  assert.equal(draw([0, 1]).animate, true);
  assert.equal(frames.size, 0);
});

test("a layer let go of mid-fade draws nothing more", (t) => {
  const { layer } = fading(t);
  assert.equal(frames.size, 1);
  layer.clearRenderer();
  assert.equal(frames.size, 0);
});
