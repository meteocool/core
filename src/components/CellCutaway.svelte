<script lang="ts">
/**
 * The storm as a real surface, cut open, with the core inside it showing.
 *
 * The sibling picture, `CellModel3D`, is the honest diagram: every number
 * in it is one DWD publishes, and its shells are stacked outlines, vertical by
 * construction. That is also its limit. A supercell's core leans downshear and
 * hangs out over its own inflow, and a model built from per-threshold areas
 * cannot lean: it draws the core sitting neatly in the middle of the footprint
 * whatever the storm is doing.
 *
 * This is built from the radar's own three-dimensional field instead, so the
 * lean is in the data. It is the reason this view exists, and the reason it is
 * offered for a handful of storms rather than all of them.
 *
 * ## Raymarched, Not Meshed
 *
 * The usual build is isosurfaces: march a few shells, smooth them, decimate
 * them, ship a mesh. Raymarching the field directly is less code and a better
 * picture. A cloud reads as a cloud largely because its boundary is soft, and a
 * triangle mesh has no soft boundary; a transfer function does, for free. And
 * the cut is a plane test in the fragment shader instead of a capping problem:
 * there is no hollow shell to expose, because the volume is solid all the way
 * through, so slicing it reveals what is inside.
 *
 * ## Written Against WebGL2 Directly
 *
 * For the same reason `CellModel3D` is drawn by hand into a 2D canvas: this is
 * one quad, one shader and one texture, and a 3D engine would cost more bytes
 * than everything else in the popup for a picture the size of a postcard. The
 * only thing wanted from WebGL here is `sampler3D`, which is what WebGL2
 * adds.
 *
 * ## What Is Stylised and What Is Measured
 *
 * The lighting, the opacity ramp and the choice of where to cut are all chosen
 * to look right. The field is not: reflectivity is the strongest radar's
 * reading, and opacity is multiplied by how well the beams reached each
 * voxel, so unsampled air fades out rather than ending in a crisp
 * surface. The label under the canvas says so, because a reader who cannot
 * tell this from the measured view will over-read it.
 *
 * Coloured by reflectivity, or by the wind one radar measured in it
 * (`volumeQuantity`, lib/volumeVelocity.ts): the same storm either way,
 * only its colours change. The panel puts the choice under it, with a line
 * naming the radar, which it learns from here (`velocity`).
 */
import { onDestroy, onMount, tick } from "svelte";
import { _ } from "svelte-i18n";
import { loadOpenedCutaway, PanelReplacement, PanelVelocity } from "../lib/cellCutaway";
import { createRaymarcher, type Raymarcher } from "../lib/volumeRaymarch";
import type { Cutaway, VelocityHeader } from "../lib/cellCutaway";
import { repaints, showsVelocity } from "../lib/volumeVelocity";
import type { VolumePaint } from "../lib/volumeVelocity";
import { cutRotationDeg, cutSweepDeg, radarColormap, srvMotionInUse, volumeQuantity } from "../stores";
import { stopSweep } from "../lib/cutSweep";
import { cutLabel, cutSnapLabels, normaliseCut } from "../lib/cutAngle";
import { isAbort } from "../lib/timedFetch";
import { reportShown } from "../lib/report";
import { onWake } from "../lib/wakeup";
import type { CellVolume } from "../api";

export let volume: CellVolume;
/**
 * Where the storm is going, degrees clockwise from north.
 *
 * The cut is taken along it. A cross-section across the direction of travel
 * shows the storm's width and hides the overhang, which lies downshear, and
 * downshear is, near enough, where the storm is heading. Null falls back to a
 * north-south cut, which is arbitrary and says so by being the same for every
 * storm.
 */
export let headingDeg: number | null = null;
export let width = 320;
export let height = 210;
/**
 * The loaded volume's velocity radar, as its velocity object says, for the
 * line the panel shows under the choice of colouring: null for a volume
 * known to have none, undefined until that is known, which it is only once
 * the storm has been coloured by the wind. Bindable.
 */
export let velocity: VelocityHeader | null | undefined = undefined;

let canvas: HTMLCanvasElement;
let cutaway: Cutaway | null = null;
let failed: string | null = null;
/**
 * Whether what failed was the download, which a better network can fix, as
 * against the GPU, which no number of retries will give WebGL2.
 */
let retryable = false;
let unopenable = false;
let frame = 0;
let controller: AbortController | null = null;
let raymarcher: Raymarcher | null = null;

/** How far round the storm has turned, radians. */
let spin = 0;

/*
 * The drag turns the slice, not the camera.
 *
 * The camera already turns on its own, which is what gives the parallax; the
 * slice is the one thing a reader wants to put somewhere, and the obvious
 * gesture for it is to take hold of it. The spin pauses while the finger is
 * down, so the plane stays under it instead of sliding off as the view turns.
 */
let dragging = false;
let dragFrom = 0;
let dragCut = 0;
/** Degrees of slice per pixel dragged: a full half-turn across a phone screen. */
const DRAG_DEG_PER_PX = 0.6;

/** Honoured as in `CellModel3D`: no spin, a fixed three-quarter view. */
let still = false;
/** Seconds for a full turn. Slow: the parallax is the point, not the motion. */
const TURN_SECONDS = 24;
/**
 * How far the camera circles on its own before it rests. One turn shows every
 * side; after that the picture is drawn only when something changes (the
 * slice turning, a drag) instead of raymarching at the display's rate for
 * as long as the popup is open. See `CellModel3D` for the same rule.
 */
const TURNS = 1;
/** Frames a second while the camera is moving. */
const CUT_FPS = 30;
/** How far the camera has circled on its own, radians. */
let spun = 0;
/** Draws one frame at `spin` and the current slice; set once the shader is up. */
let render: (() => void) | null = null;
let lastDrawAt = 0;
let lastTickAt = 0;
/** Whether the canvas is on screen; a picture scrolled out of view is not drawn. */
let visible = true;

function start(loaded: Cutaway): void {
  const made = createRaymarcher(canvas, loaded, $radarColormap);
  if (typeof made === "string") {
    failed = made;
    reportShown("cutaway", new Error(made), { path: volume.path });
    return;
  }
  // Coloured as chosen before its first frame: the assignment runs `repaint`.
  painted = null;
  raymarcher?.release();
  raymarcher = made;
  if (velocities.known !== undefined) made.setVelocity(velocities.known);

  render = () => {
    // Along the track by default, turned by however far the reader has dragged
    // it; the normal is the cut's direction rotated a quarter turn.
    const along = (((headingDeg ?? 0) + $cutRotationDeg + $cutSweepDeg) * Math.PI) / 180;

    // Framed on the storm rather than on the box. A cell rarely fills 40 km,
    // and a camera set to the box draws most of them as a speck in empty air.
    const target = loaded.centreKm;
    const reach = Math.max(loaded.halfKm[0], loaded.halfKm[1], loaded.halfKm[2]);
    const distance = reach * 2.3;
    const tilt = 0.32;
    made.render({
      eye: [
        target[0] + Math.sin(spin) * distance * Math.cos(tilt),
        target[1] - Math.cos(spin) * distance * Math.cos(tilt),
        target[2] + Math.sin(tilt) * distance,
      ],
      target,
      planeNormal: [Math.cos(along), -Math.sin(along), 0],
      // Through the storm, not the middle of the box.
      planePoint: loaded.centreKm,
    });
  };
  requestDraw();
}

/** Whether the camera is still circling on its own. */
function turning(): boolean {
  return !still && !dragging && spun < TURNS * Math.PI * 2;
}

function step(now: number): void {
  frame = 0;
  if (!render || !visible) return;
  if (turning() && lastTickAt) {
    const turned = (Math.min(now - lastTickAt, 250) / 1000) * ((Math.PI * 2) / TURN_SECONDS);
    spin += turned;
    spun += turned;
  }
  lastTickAt = now;
  const moving = turning() || dragging;
  // Capped while the camera moves; the last frame is always drawn, or a turn
  // of the slice landing just after a frame would never show.
  if (!moving || now - lastDrawAt >= 1000 / CUT_FPS - 1) {
    render();
    lastDrawAt = now;
  }
  // Keep going only while the camera moves; a turn of the slice asks for its
  // own frame through `requestDraw`.
  if (moving) frame = requestAnimationFrame(step);
}

/** Draw a frame, and go on drawing for as long as something is moving. */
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

// The slice turned, by the dial, the sweep or a drag: one more frame.
$: if (render) {
  void $cutRotationDeg;
  void $cutSweepDeg;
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
  if (problem) reportShown("cutaway", new Error(problem), { path: volume.path, quantity: next.quantity });
  requestDraw();
}

/*
 * The volume's velocity, an object of its own, asked for only while the
 * storm is coloured by the wind and shared with the CAPPI's panel. Grey
 * until it comes, and drawn from the frame after.
 */
const velocities = new PanelVelocity((landed) => {
  velocity = landed?.header ?? null;
  raymarcher?.setVelocity(landed);
  requestDraw();
});
$: wantsVelocity = showsVelocity($volumeQuantity);
// Out of the wind, one that would not come down is asked for again on the way back in.
$: if (!wantsVelocity) velocities.retry();
$: if (cutaway && wantsVelocity) velocities.want(volume, cutaway, controller?.signal);

function onPointerDown(event: PointerEvent): void {
  dragging = true;
  dragFrom = event.clientX;
  stopSweep(true);
  dragCut = $cutRotationDeg;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  requestDraw();
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging) return;
  cutRotationDeg.set(normaliseCut(dragCut + (event.clientX - dragFrom) * DRAG_DEG_PER_PX));
}

function onPointerUp(): void {
  dragging = false;
}

/** Arrow keys turn the slice too, a few degrees at a time, for anyone not dragging. */
function onKey(event: KeyboardEvent): void {
  const step = event.shiftKey ? 15 : 5;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") stopSweep(true);
  if (event.key === "ArrowLeft") cutRotationDeg.set(normaliseCut($cutRotationDeg - step));
  else if (event.key === "ArrowRight") cutRotationDeg.set(normaliseCut($cutRotationDeg + step));
  else return;
  event.preventDefault();
}

/**
 * Fetch the volume, and draw it once the canvas is there to draw into.
 *
 * Again on a retry, so a volume that did not come down on a train does not
 * leave "unavailable" in the panel until it is closed and opened again, long
 * after the network has come back. The button is the reader's way to ask again; a
 * wake (lib/wakeup.ts) is the app's, so a panel left open through the tunnel
 * has the storm in it by the time anyone looks.
 */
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
      // The canvas is inside `{#if cutaway}`, so it does not exist until
      // Svelte has flushed that assignment. `tick` is the only thing that
      // promises it has: a microtask of our own races the framework's.
      await tick();
      if (canvas) start(loaded);
    })
    .catch((error: Error) => {
      // Our own abort is the panel closing, not the volume failing.
      if (isAbort(error)) return;
      failed = error.message;
      retryable = true;
      reportShown("cutaway", error, { path: volume.path, tier: volume.tier });
    });
}

const wind = () => wantsVelocity;
/** The volume was replaced at its path: drawn in place, the slice where it was. */
const replacement = new PanelReplacement(async (loaded, abort) => {
  controller?.abort();
  controller = abort;
  velocities.forget();
  velocity = undefined;
  start(loaded);
  cutaway = loaded;
  await tick();
}, (error, { path, tier }) => reportShown("cutaway", error, { path, tier }));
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
  if (still) spin = Math.PI * 0.25;
  // Not reset to zero here: the slice follows the selection, not this
  // component's lifetime (see the rule beside the other selection rules in
  // App.svelte), so a link that opens a storm cut at 40 degrees is
  // not undone by the panel mounting a moment later.
  // Not seen well enough to open: the panel says so rather than drawing a
  // cut through interpolation that looks as convincing as a real one.
  if (volume.tier === 1) {
    unopenable = true;
    return;
  }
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

// No track, no direction of travel: the slice is measured from north, and the
// caption and buttons say so rather than naming a track that was never measured.
$: reference = headingDeg == null ? ("north" as const) : ("track" as const);
$: [snapA, snapB] = cutSnapLabels(reference, $_);
$: cut = cutLabel($cutRotationDeg + $cutSweepDeg, $_, reference);

// Capped at two: the marching cost is per pixel, and a phone at three times
// density would triple it for a difference nobody can see on a postcard.
const ratio = typeof devicePixelRatio === "number" ? Math.min(devicePixelRatio, 2) : 1;
</script>

{#if unopenable}
  <p class="unavailable">{$_("storm.volume.not_openable")}</p>
{:else if failed}
  <div class="failed">
    <p class="unavailable">{$_("storm.volume.unavailable")}</p>
    {#if retryable}
      <button type="button" class="mc-retry small" on:click={() => load()}>{$_("retry")}</button>
    {/if}
  </div>
{:else if cutaway}
  <figure>
    <canvas
      bind:this={canvas}
      width={Math.round(width * ratio)}
      height={Math.round(height * ratio)}
      style="width: {width}px; height: {height}px;"
      use:watchVisibility
      tabindex="0"
      role="slider"
      aria-label={$_("storm.cut.cutaway_aria")}
      aria-valuemin={-180}
      aria-valuemax={180}
      aria-valuenow={Math.round($cutRotationDeg)}
      aria-valuetext={cut}
      on:pointerdown={onPointerDown}
      on:pointermove={onPointerMove}
      on:pointerup={onPointerUp}
      on:pointercancel={onPointerUp}
      on:keydown={onKey}
    ></canvas>
    <div class="cuts">
      <button type="button" class:on={Math.abs($cutRotationDeg) < 1 || Math.abs($cutRotationDeg) > 179}
        on:click={() => { stopSweep(false); cutRotationDeg.set(0); }}>{snapA}</button>
      <button type="button" class:on={Math.abs(Math.abs($cutRotationDeg) - 90) < 1}
        on:click={() => { stopSweep(false); cutRotationDeg.set(90); }}>{snapB}</button>
    </div>
    <figcaption>
      {$_("storm.cut.cutaway_caption", { values: { cut } })}
    </figcaption>
  </figure>
{:else}
  <!-- The volume on its way down, in the space it will take. Nothing there at
       all would read as a storm with nothing inside it, and everything under
       the panel would move down when the picture arrived. -->
  <div class="waiting" style="width: {width}px; height: {height}px;">
    <sl-spinner></sl-spinner>
  </div>
{/if}

<style>
figure { margin: 0; }
canvas {
  display: block;
  /* The drag turns the slice, so the page must not read it as a pan. */
  touch-action: none;
  cursor: ew-resize;
}
canvas:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.cuts { display: flex; gap: 0.35rem; margin-top: 0.35rem; }
.cuts button {
  font: inherit;
  font-size: 0.7rem;
  padding: 0.1rem 0.5rem;
  border-radius: 999px;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  opacity: 0.55;
  cursor: pointer;
}
.cuts button.on { opacity: 1; }
figcaption {
  font-size: 0.7rem;
  opacity: 0.6;
  margin-top: 0.25rem;
}
.unavailable {
  font-size: 0.75rem;
  opacity: 0.6;
}
.waiting {
  display: grid;
  place-items: center;
  max-width: 100%;
}
.waiting sl-spinner { font-size: 22px; --track-width: 2.5px; }
.failed { display: flex; align-items: center; gap: 0.5rem; }
</style>
