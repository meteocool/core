<script lang="ts">
/**
 * The storm as a CAPPI that climbs and sinks through it.
 *
 * A CAPPI (constant altitude plan position indicator) is the radar
 * meteorologist's horizontal slice: the reflectivity at one height,
 * everywhere. Here it is drawn in 3D, as the flat top of the volume with
 * everything above the height cut away, and the height moves slowly up and
 * down the storm. That is the reading a single slice cannot give: the core
 * widening or narrowing with height, the weak-echo vault a strong updraft
 * leaves low down, the anvil spreading out at the top.
 *
 * The same raymarcher as the vertical cross-section, with the plane lying
 * flat (see `volumeRaymarch.ts`). The ruler beside it is the height, because
 * a slice with no height on it is a colour field and nothing more.
 *
 * It draws at a capped rate, only while on screen, and rests after a couple
 * of sweeps: it opens beside the 3D map, which is raymarching the same storm
 * every frame already, so it does not also march at the display's rate for
 * as long as the panel stays open, scrolled out of view included.
 *
 * Coloured as the map's clouds are, by reflectivity or by the wind
 * (`volumeQuantity`): a slice through the wind at one height is where a
 * rotating updraft shows as a couplet, green beside red.
 */
import { onDestroy, onMount, tick } from "svelte";
import { _ } from "svelte-i18n";
import { loadOpenedCutaway, PanelReplacement, PanelVelocity } from "../lib/cellCutaway";
import type { Cutaway, VelocityHeader } from "../lib/cellCutaway";
import { createRaymarcher, type Raymarcher } from "../lib/volumeRaymarch";
import { repaints, showsVelocity } from "../lib/volumeVelocity";
import type { VolumePaint } from "../lib/volumeVelocity";
import { radarColormap, srvMotionInUse, volumeQuantity } from "../stores";
import { isAbort } from "../lib/timedFetch";
import { reportShown } from "../lib/report";
import { onWake } from "../lib/wakeup";
import type { CellVolume } from "../api";

export let volume: CellVolume;
export let width = 300;
export let height = 200;
/** The loaded volume's velocity radar, for the line beside the choice of colouring; see CellCutaway's. Bindable. */
export let velocity: VelocityHeader | null | undefined = undefined;

/** Seconds from the storm's base to its top and back. Slow enough to read each height. */
const CYCLE_SECONDS = 16;
/** Seconds for the camera to go round once: parallax, not motion. */
const TURN_SECONDS = 60;
/** How far above the horizon the camera looks down, radians: enough to see the slice face on. */
const TILT = 0.72;
/** Kilometres of height per pixel dragged. */
const DRAG_KM_PER_PX = 0.04;
/** The ruler's width, taken out of the canvas's. */
const RULER_PX = 44;
/** Frames a second while it moves: the slice climbs a few pixels a second. */
const FPS = 24;
/** Sweeps from base to top and back before it rests, at the storm's upper middle. */
const CYCLES = 2;
/** Where it rests, from base to top. */
const REST_AT = 0.6;

let canvas: HTMLCanvasElement;
let cutaway: Cutaway | null = null;
let failed: string | null = null;
/** Whether it was the download that failed rather than WebGL2; see CellCutaway. */
let retryable = false;
let raymarcher: Raymarcher | null = null;
let controller: AbortController | null = null;
let still = false;

/** The slice's height above the box floor, in km. */
let heightKm = 0;
/** Where it sweeps between: the echo's base and its top, from the volume's own framing. */
let lowKm = 0;
let highKm = 8;
/** The whole box, for the ruler's scale. */
let ceilingKm = 16;
/** Cycles swept so far, fractional. */
let phase = 0;
/**
 * Where the sweep ends: after `CYCLES` whole cycles, part way up the next one
 * to the resting height, so it comes to rest rather than jumping there.
 */
const END_PHASE = CYCLES + Math.acos(1 - 2 * REST_AT) / (2 * Math.PI);
/** Done sweeping: it has come to rest, or a reader has put it somewhere. */
let resting = false;
/** Draws one frame at the current height; set once the shader is up. */
let render: (() => void) | null = null;
/** Whether the canvas is on screen; a slice scrolled out of view is not drawn. */
let visible = true;

let dragging = false;
let dragFrom = 0;
let dragHeight = 0;

const clamp = (value: number) => Math.min(highKm, Math.max(lowKm, value));

/** Draw this volume; `inPlace` keeps the slice at the height it stands at, for one replaced while open. */
function start(loaded: Cutaway, inPlace = false): void {
  const made = createRaymarcher(canvas, loaded, $radarColormap);
  if (typeof made === "string") {
    failed = made;
    reportShown("cappi", new Error(made), { path: volume.path });
    return;
  }
  // Coloured as chosen before its first frame: the assignment runs `repaint`.
  painted = null;
  raymarcher?.release();
  raymarcher = made;
  if (velocities.known !== undefined) made.setVelocity(velocities.known);

  const halfBox = loaded.extentM[2] / 2000;
  ceilingKm = loaded.extentM[2] / 1000;
  // From just under the echo's base to a little over its top, so the sweep
  // shows the storm whole at one end and all but gone at the other.
  lowKm = Math.max(0.25, halfBox + loaded.centreKm[2] - loaded.halfKm[2]);
  highKm = Math.min(ceilingKm, halfBox + loaded.centreKm[2] + loaded.halfKm[2] + 0.5);
  if (inPlace) heightKm = clamp(heightKm);
  else heightKm = still ? lowKm + (highKm - lowKm) * REST_AT : lowKm;

  const reach = Math.max(loaded.halfKm[0], loaded.halfKm[1], 4);
  const distance = reach * 2.6;

  render = () => {
    // Looking at what is left of the storm, not at its middle: cut low, all
    // that remains is a slab near the ground, and a camera aimed at the
    // storm's centre would put it at the bottom of the picture.
    const target: [number, number, number] = [
      loaded.centreKm[0], loaded.centreKm[1], (lowKm + heightKm) / 2 - halfBox,
    ];
    made.render({
      eye: [
        target[0] + Math.sin(spin) * distance * Math.cos(TILT),
        target[1] - Math.cos(spin) * distance * Math.cos(TILT),
        target[2] + Math.sin(TILT) * distance,
      ],
      target,
      planeNormal: [0, 0, 1],
      planePoint: [0, 0, heightKm - halfBox],
    });
  };
  requestDraw();
}

/** The camera's angle round the storm, radians. */
let spin = Math.PI * 0.25;
let frame = 0;
let lastTickAt = 0;
let lastDrawAt = 0;

/** Whether it is still sweeping on its own. */
function sweeping(): boolean {
  return !still && !dragging && !resting;
}

function step(now: number): void {
  frame = 0;
  if (!render || !visible) return;
  if (sweeping() && lastTickAt) {
    const dt = Math.min(now - lastTickAt, 250) / 1000;
    spin += dt * ((Math.PI * 2) / TURN_SECONDS);
    phase = Math.min(phase + dt / CYCLE_SECONDS, END_PHASE);
    if (phase >= END_PHASE) resting = true;
    // Eased at both ends, so it lingers at the base and the top rather than
    // bouncing off them.
    heightKm = lowKm + (highKm - lowKm) * (1 - Math.cos(phase * 2 * Math.PI)) / 2;
  }
  lastTickAt = now;
  const moving = sweeping() || dragging;
  // Capped while it moves; the last frame is always drawn, or a key press
  // landing just after a frame would never show.
  if (!moving || now - lastDrawAt >= 1000 / FPS - 1) {
    render();
    lastDrawAt = now;
  }
  if (moving) frame = requestAnimationFrame(step);
}

/** Draw a frame, and go on drawing for as long as the slice is moving. */
function requestDraw(): void {
  if (frame || !render || !visible) return;
  lastTickAt = 0;
  frame = requestAnimationFrame(step);
}

/** Pause while the canvas is scrolled out of view, and draw again when it is back. */
function watchVisibility(node: HTMLElement) {
  if (typeof IntersectionObserver === "undefined") return undefined;
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) requestDraw();
  });
  observer.observe(node);
  return { destroy: () => observer.disconnect() };
}

// A drag or a key moved the slice: one more frame.
$: if (render) {
  void heightKm;
  requestDraw();
}

/** What the storm is coloured by, and the motion storm-relative velocity takes out. */
let paint: VolumePaint;
$: paint = { quantity: $volumeQuantity, motion: $srvMotionInUse.srv.motion };
/** What the raymarcher was last told, so a change that changes no pixel draws nothing. */
let painted: VolumePaint | null = null;
$: if (raymarcher && repaints(painted, paint)) repaint(paint);

/** Colour it so from the next frame; a velocity program that will not build leaves it in reflectivity, reported. */
function repaint(next: VolumePaint): void {
  painted = next;
  const problem = raymarcher?.paint(next);
  if (problem) reportShown("cappi", new Error(problem), { path: volume.path, quantity: next.quantity });
  requestDraw();
}

/* The volume's velocity, asked for only while the storm is coloured by the wind; see CellCutaway's. */
const velocities = new PanelVelocity((landed) => {
  velocity = landed?.header ?? null;
  raymarcher?.setVelocity(landed);
  requestDraw();
});
$: wantsVelocity = showsVelocity($volumeQuantity);
$: if (!wantsVelocity) velocities.retry();
$: if (cutaway && wantsVelocity) velocities.want(volume, cutaway, controller?.signal);

function onPointerDown(event: PointerEvent): void {
  dragging = true;
  dragFrom = event.clientY;
  dragHeight = heightKm;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  requestDraw();
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging) return;
  heightKm = clamp(dragHeight - (event.clientY - dragFrom) * DRAG_KM_PER_PX);
}

/** Let go, the slice stays where it was put: that is what the drag was for. */
function onPointerUp(): void {
  if (!dragging) return;
  dragging = false;
  resting = true;
}

function onKey(event: KeyboardEvent): void {
  const step = event.shiftKey ? 1 : 0.25;
  if (event.key === "ArrowUp") heightKm = clamp(heightKm + step);
  else if (event.key === "ArrowDown") heightKm = clamp(heightKm - step);
  else return;
  // A reader stepping through by hand wants it to stay where they put it.
  still = true;
  event.preventDefault();
}

/** Fetch the volume, and again on a retry or a wake; see CellCutaway's `load`. */
function load(): void {
  controller?.abort();
  velocities.forget();
  velocity = undefined;
  controller = new AbortController();
  failed = null;
  retryable = false;
  loadOpenedCutaway(volume, controller.signal)
    .then(async (loaded) => {
      cutaway = loaded;
      // The canvas is inside `{#if cutaway}`; see CellCutaway for why `tick`.
      await tick();
      if (canvas) start(loaded);
    })
    .catch((error: Error) => {
      // Our own abort is the panel closing, not the volume failing.
      if (isAbort(error)) return;
      failed = error.message;
      retryable = true;
      reportShown("cappi", error, { path: volume.path, tier: volume.tier });
    });
}

const wind = () => wantsVelocity;
/** The volume was replaced at its path: drawn in place, the slice where it was. */
const replacement = new PanelReplacement(async (loaded, abort) => {
  controller?.abort();
  controller = abort;
  velocities.forget();
  velocity = undefined;
  start(loaded, true);
  cutaway = loaded;
  await tick();
}, (error, { path, tier }) => reportShown("cappi", error, { path, tier }));
$: void replacement.follow(cutaway, volume, wind);

const unsubscribeWake = onWake(() => {
  if (retryable) {
    load();
    return;
  }
  void replacement.follow(cutaway, volume, wind);
  velocities.retry();
  if (cutaway && wantsVelocity) velocities.want(volume, cutaway, controller?.signal);
});

onMount(() => {
  still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  load();
});

onDestroy(() => {
  unsubscribeWake();
  controller?.abort();
  replacement.stop();
  velocities.forget();
  if (frame) cancelAnimationFrame(frame);
  raymarcher?.dispose();
});

const ratio = typeof devicePixelRatio === "number" ? Math.min(devicePixelRatio, 2) : 1;
$: canvasWidth = Math.max(120, width - RULER_PX);
$: ticks = Array.from({ length: Math.floor(ceilingKm / 2) + 1 }, (_, i) => i * 2)
  .filter((km) => km <= Math.ceil(highKm + 1));
$: rulerTop = Math.min(ceilingKm, Math.ceil(highKm + 1));
/** Where a height sits on the ruler, from its top. */
const at = (km: number, top: number) => `${(1 - km / top) * 100}%`;
</script>

{#if failed}
  <div class="failed">
    <p class="unavailable">{$_("storm.volume.unavailable")}</p>
    {#if retryable}
      <button type="button" class="mc-retry small" on:click={() => load()}>{$_("retry")}</button>
    {/if}
  </div>
{:else if cutaway}
  <figure class="cappi">
    <div class="stage" style="height: {height}px">
      <canvas
        bind:this={canvas}
        width={Math.round(canvasWidth * ratio)}
        height={Math.round(height * ratio)}
        style="width: {canvasWidth}px; height: {height}px;"
        use:watchVisibility
        tabindex="0"
        role="slider"
        aria-label={$_("storm.volume.cappi_height")}
        aria-valuemin={Math.round(lowKm * 10) / 10}
        aria-valuemax={Math.round(highKm * 10) / 10}
        aria-valuenow={Math.round(heightKm * 10) / 10}
        aria-valuetext="{heightKm.toFixed(1)} km"
        on:pointerdown={onPointerDown}
        on:pointermove={onPointerMove}
        on:pointerup={onPointerUp}
        on:pointercancel={onPointerUp}
        on:keydown={onKey}
      ></canvas>
      <div class="ruler" aria-hidden="true">
        <div class="span" style="top: {at(highKm, rulerTop)}; bottom: calc(100% - {at(lowKm, rulerTop)})"></div>
        {#each ticks as km (km)}
          <span class="tick" style="top: {at(km, rulerTop)}">{km}</span>
        {/each}
        <span class="marker" style="top: {at(heightKm, rulerTop)}">{heightKm.toFixed(1)} km</span>
      </div>
    </div>
    <figcaption>{$_("storm.volume.cappi_caption", { values: { km: heightKm.toFixed(1) } })}</figcaption>
  </figure>
{:else}
  <!-- On its way down: the stage it will be drawn on, so the radars below do
       not jump when it lands; see CellCutaway. -->
  <div class="stage waiting" style="height: {height}px">
    <sl-spinner></sl-spinner>
  </div>
{/if}

<style>
figure { margin: 0; }
/* On the same tinted ground as the panel's structure model, so the two
   pictures read as a pair. */
.stage {
  display: flex; align-items: stretch;
  border-radius: 14px;
  background: var(--mc-tint, rgba(128, 128, 128, 0.08));
  overflow: hidden;
}
canvas {
  display: block;
  /* The drag moves the slice, so the page must not read it as a scroll. */
  touch-action: none;
  cursor: ns-resize;
}
canvas:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.ruler {
  position: relative;
  flex: 1 1 auto;
  margin: 10px 0 10px 4px;
  border-left: 1px solid currentColor;
  font-size: 0.62rem;
  font-variant-numeric: tabular-nums;
}
/* Where the sweep runs: the storm's base to its top. */
.span {
  position: absolute; left: -2px; width: 3px;
  background: currentColor; opacity: 0.25; border-radius: 2px;
}
.tick {
  position: absolute; left: 4px; transform: translateY(-50%);
  opacity: 0.45; line-height: 1;
}
.tick::before {
  content: ""; position: absolute; left: -4px; top: 50%;
  width: 3px; border-top: 1px solid currentColor;
}
.marker {
  position: absolute; left: -5px; transform: translateY(-50%);
  padding: 1px 4px 1px 7px;
  font-weight: 700; line-height: 1.2; white-space: nowrap;
  color: var(--sl-panel-background-color, #fff);
  background: var(--sl-color-neutral-900, #111);
  border-radius: 0 4px 4px 0;
  clip-path: polygon(0 50%, 5px 0, 100% 0, 100% 100%, 5px 100%);
}
figcaption { font: 400 12px/1.35 var(--mc-font); color: var(--mc-text-2); margin-top: 8px; }
.unavailable { font-size: 0.75rem; opacity: 0.6; }
.waiting { align-items: center; justify-content: center; }
.waiting sl-spinner { font-size: 22px; --track-width: 2.5px; }
.failed { display: flex; align-items: center; gap: 0.5rem; }
</style>
