<script lang="ts">
/**
 * One of the weather satellites by itself, turning slowly in front of the
 * earth it looks at. A drag turns it by hand; it stands still where the
 * reader asks for less motion, and while it is scrolled out of sight.
 *
 * `ready` once it is drawn, `failed` where it cannot be: the page then goes
 * without.
 */
import { createEventDispatcher, onDestroy, onMount } from "svelte";
import { makeSatelliteRenderer, type SatelliteRenderer } from "../layers/satelliteRenderer";
import { parseMesh, type Mesh, type Vec3 } from "../lib/satelliteMesh";
import { meteosat12 } from "../lib/meteosat12";
import type { SatelliteId } from "../lib/weatherSatellites";

export let satellite: SatelliteId;
/** What the picture is, for a reader who cannot see it. */
export let label: string;

const dispatch = createEventDispatcher<{ failed: void }>();

/** How fast it turns by itself, degrees a second. */
const TURN = 8;
const PITCH = 16;

/** The line each turns about: the middle of the body, or between it and the one wing. */
const PIVOT: Record<SatelliteId, Vec3> = { "meteosat-12": [0, 0, 0], "goes-19": [2.4, 0, 0] };

const SHAPES: Record<SatelliteId, () => Promise<Mesh>> = {
  "meteosat-12": async () => meteosat12(),
  "goes-19": async () => {
    const response = await fetch(`${import.meta.env.BASE_URL}models/goes-19/goes-19.bin`);
    if (!response.ok) throw new Error(`goes-19.bin: ${response.status}`);
    return parseMesh(await response.arrayBuffer());
  },
};

const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let canvas: HTMLCanvasElement | null = null;
let renderer: SatelliteRenderer | null = null;
let ready = false;
let held = false;
let seen = true;
let yaw = -32;
let pitch = PITCH;
let last: number | null = null;
let frame: number | null = null;
let gone = false;

function draw(now: number) {
  frame = null;
  if (!canvas || !renderer) return;
  if (!held && !still && last !== null) yaw = (yaw + (Math.min(now - last, 100) / 1000) * TURN) % 360;
  last = now;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const [width, height] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  renderer.draw({ yaw, pitch });
  if (!still) again();
}

/** The next frame, unless there is nobody to see it. */
function again() {
  if (frame === null && seen && renderer && ready) frame = requestAnimationFrame(draw);
}

async function show(id: SatelliteId) {
  if (!renderer) return;
  ready = false;
  try {
    const mesh = await SHAPES[id]();
    if (gone || id !== satellite) return;
    renderer.show(mesh, PIVOT[id]);
    ready = true;
    again();
  } catch {
    if (!gone && id === satellite) dispatch("failed");
  }
}
$: if (renderer) void show(satellite);

function pointerdown(event: PointerEvent) {
  held = true;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function pointermove(event: PointerEvent) {
  if (!held) return;
  yaw = (yaw + event.movementX * 0.5) % 360;
  // A finger that goes up or down scrolls the page.
  if (event.pointerType === "mouse") pitch = Math.min(50, Math.max(-35, pitch + event.movementY * 0.3));
  again();
}
const letGo = () => { held = false; };
function lost(event: Event) {
  event.preventDefault();
  if (!gone) dispatch("failed");
}

let watchers: { disconnect(): void }[] = [];
onMount(() => {
  const gl = canvas?.getContext("webgl2", { alpha: true, antialias: true });
  renderer = gl ? makeSatelliteRenderer(gl) : null;
  if (!renderer || !canvas) {
    dispatch("failed");
    return;
  }
  canvas.addEventListener("webglcontextlost", lost);
  const sight = new IntersectionObserver(([entry]) => {
    seen = entry.isIntersecting;
    last = null;
    again();
  });
  sight.observe(canvas);
  const size = new ResizeObserver(() => again());
  size.observe(canvas);
  watchers = [sight, size];
});

onDestroy(() => {
  gone = true;
  if (frame !== null) cancelAnimationFrame(frame);
  watchers.forEach((watcher) => watcher.disconnect());
  renderer?.dispose();
  renderer = null;
});
</script>

<!-- `model`: the sheet leaves a drag that begins on it alone (CellSheet). -->
<div class="model stage">
  <canvas
    bind:this={canvas}
    class:held
    class:ready
    aria-label={label}
    on:pointerdown={pointerdown}
    on:pointermove={pointermove}
    on:pointerup={letGo}
    on:pointercancel={letGo}></canvas>
</div>

<style>
  /* Space in both themes, with the earth's edge over the satellite, which looks at it. */
  .stage {
    position: relative;
    overflow: hidden;
    width: 100%;
    height: 100%;
    border-radius: var(--mc-radius-inner);
    background:
      radial-gradient(130% 62% at 50% -47%, #dff0ff 0 60%, #4f93d8 88%, #2b62a8 95%, rgba(70, 140, 230, 0.55) 97%, transparent 118%),
      radial-gradient(1px 1px at 12% 62%, #fff9, transparent),
      radial-gradient(1px 1px at 27% 84%, #fff7, transparent),
      radial-gradient(1.5px 1.5px at 41% 44%, #fff6, transparent),
      radial-gradient(1px 1px at 63% 78%, #fff8, transparent),
      radial-gradient(1.5px 1.5px at 84% 58%, #fff9, transparent),
      radial-gradient(1px 1px at 92% 88%, #fff6, transparent),
      radial-gradient(1px 1px at 73% 37%, #fff7, transparent),
      radial-gradient(1px 1px at 7% 36%, #fff6, transparent),
      #05070c;
  }
  canvas {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    cursor: grab;
    touch-action: pan-y;
    opacity: 0;
    transition: opacity var(--mc-motion-fast) ease-out;
  }
  canvas.ready { opacity: 1; }
  canvas.held { cursor: grabbing; }
</style>
