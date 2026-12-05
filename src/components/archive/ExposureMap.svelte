<script lang="ts">
/**
 * The day (exposure.ts) as the page's picture: the region's land, the day's
 * strongest radar echoes where it has them, its strikes as a honeycomb over
 * them, and on top the paths of the day's strongest storms in their
 * severity's colour, each numbered at its peak as the list of storms below
 * numbers it.
 *
 * Framed on the day's activity (`frameView`): close on it where it was in
 * one part of the region, the whole region where it was spread out. A new
 * day fades in over the last while the view moves to it, at once for a
 * reader who asks for less motion.
 *
 * A picture only, hidden from assistive tech: the caption under it says
 * what it shows, and the day below says it all in words.
 */
import { onDestroy, onMount } from "svelte";
import type { ArchiveRegion } from "../../lib/archiveLinks";
import { project } from "../../lib/archiveOutlines";
import {
  between, fitView, frameView, hexBins, hexRadius, projectCells, reflectivityField, SEVERITY_COLOURS, SEVERITY_INKS,
  type ArchiveDay, type View,
} from "../../lib/archiveDays";
import { OUTLINES } from "../../lib/archiveOutlines";
import { drawExposure, fieldImage, type Exposure } from "./exposure";

export let region: ArchiveRegion;
/** The day on show; null while none is (loading, or a day with no summary). */
export let day: ArchiveDay | null;
/** A storm to stand out, by id: the one the reader points at in the list. */
export let highlight: string | null = null;

let box: HTMLDivElement;
let canvas: HTMLCanvasElement;
let width = 0;
let height = 0;
let ratio = 1;
const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** What is drawn now, and the days before it, fading out. */
let current: { key: string; day: ArchiveDay; cells: Float64Array; exposure: Exposure } | null = null;
let fading: Exposure[] = [];
let view: View = fitView({ x: 0, y: 0, ...size(region) }, 1.25, OUTLINES[region]);
/** Where the view is headed: a move under way follows it if the frame changes on the way. */
let goal: View = view;
let frame = 0;
let moving = false;
/** A hexagon's corner radius on screen, in CSS pixels. */
const HEX_PIXELS = 6.5;
/** The radar's pixels across each of its cells: enough that its steps of colour have smooth edges up close. */
const FIELD_DETAIL = 6;
/** The most days fading out at once: pointing quickly across the calendar leaves no more. */
const FADING_MOST = 3;

function size(of: ArchiveRegion) {
  return { w: OUTLINES[of].width, h: OUTLINES[of].height };
}

const aspect = () => (width > 0 && height > 0 ? width / height : 1.25);

function draw() {
  if (!canvas || !width || !height) return;
  const exposures: Exposure[] = [...fading];
  if (current) exposures.push(current.exposure);
  drawExposure(canvas, { region, view, width, height, ratio, exposures });
}

/**
 * Moves the view to `target` over `ms`, at once when `ms` is 0; with `fade`,
 * the day on show fades in and those before it out, else it stays as it is.
 */
function animate(target: View, ms: number, fade: boolean) {
  cancelAnimationFrame(frame);
  goal = target;
  if (ms <= 0) {
    moving = false;
    view = target;
    fading = [];
    if (current) current.exposure.opacity = 1;
    draw();
    return;
  }
  const from = view;
  const start = performance.now();
  const rising = current?.exposure;
  const risingFrom = fade ? 0 : rising?.opacity ?? 1;
  const setting = fading.map((exposure) => ({ exposure, from: exposure.opacity }));
  moving = true;
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / ms);
    // Ease in and out: the view sets off gently and settles.
    const eased = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
    view = between(from, goal, eased);
    const f = Math.min(1, t / 0.6);
    for (const each of setting) each.exposure.opacity = each.from * (1 - f);
    if (rising) rising.opacity = risingFrom + (1 - risingFrom) * f;
    draw();
    if (t < 1) {
      frame = requestAnimationFrame(step);
    } else {
      moving = false;
      fading = [];
    }
  };
  frame = requestAnimationFrame(step);
}

let shownRegion: ArchiveRegion = region;

/** The day's radar as a picture, where the day has any. */
function fieldOf(of: ArchiveRegion, next: ArchiveDay) {
  const field = reflectivityField(of, next.reflectivity, next.grid_degrees || 0.25, FIELD_DETAIL);
  return field ? fieldImage(field) : null;
}

/**
 * A day (or region, or size) to show: a new day fades in over the last while
 * the view moves to it; the same day again, at a new size, only moves the
 * view, and never fades it out and back in.
 */
function show(next: ArchiveDay | null, of: ArchiveRegion, instantly: boolean) {
  const key = next ? `${of}/${next.date}` : `${of}/none`;
  const regionChanged = of !== shownRegion;
  shownRegion = of;
  const fresh = current?.key !== key || regionChanged;
  if (fresh) {
    if (regionChanged) fading = [];
    else if (current) fading = [...fading, { ...current.exposure }].slice(-FADING_MOST);
    current = next
      ? {
        key,
        day: next,
        cells: projectCells(of, next.cells, next.grid_degrees || 0.25),
        exposure: { field: fieldOf(of, next), hexes: new Float64Array(0), radius: 0, opacity: 0 },
      }
      : null;
  }
  const target = current
    ? frameView(of, current.cells, current.day.top_storms, aspect())
    : fitView({ x: 0, y: 0, ...size(of) }, aspect(), OUTLINES[of]);
  if (current) {
    // The honeycomb is made for the view the map settles on: its hexagons one size on screen however close that is.
    const grid = current.day.grid_degrees || 0.25;
    const radius = hexRadius(of, target.w / width, HEX_PIXELS, grid);
    if (Math.abs(radius - current.exposure.radius) > radius * 0.02) {
      current.exposure.hexes = hexBins(of, current.day.cells, radius, grid);
      current.exposure.radius = radius;
    }
  }
  if (fresh) {
    animate(target, instantly || reduced || regionChanged ? 0 : 650, true);
  } else if (moving) {
    // Under way: the move follows the new frame.
    goal = target;
  } else if (instantly || reduced) {
    view = goal = target;
    draw();
  } else if (target.x !== view.x || target.y !== view.y || target.w !== view.w || target.h !== view.h) {
    animate(target, 650, false);
  }
}

$: if (width && height) show(day, region, false);

let observer: ResizeObserver | null = null;
onMount(() => {
  ratio = Math.min(2, window.devicePixelRatio || 1);
  observer = new ResizeObserver(([entry]) => {
    const rect = entry.contentRect;
    if (Math.abs(rect.width - width) < 0.5 && Math.abs(rect.height - height) < 0.5) return;
    width = rect.width;
    height = rect.height;
    show(day, region, true);
  });
  observer.observe(box);
});
onDestroy(() => {
  observer?.disconnect();
  cancelAnimationFrame(frame);
});

/* The storms over the honeycomb, in the frame's units; markers stay the same size on screen however close the view. */
$: unitsPerPixel = width ? view.w / width : 1;
$: storms = (current?.day.top_storms ?? []).map((storm, index) => {
  const points = storm.path.map(([lon, lat]) => project(region, lon, lat));
  const [x, y] = project(region, storm.lon, storm.lat);
  return {
    id: storm.id,
    n: index + 1,
    severity: Math.max(0, Math.min(3, storm.severity | 0)),
    line: points.map(([px, py]) => `${Math.round(px)},${Math.round(py)}`).join(" "),
    x,
    y,
  };
});
/** How far apart two markers' middles stay, in CSS pixels. */
const APART = 22;
/*
 * Storms that peaked close together would hide each other's numbers: each
 * marker, the strongest first, is pushed clear of those already placed, and
 * a thin line leads from it back to where its storm peaked.
 */
$: markers = (() => {
  const placed: { x: number; y: number }[] = [];
  return storms.map((storm, index) => {
    let px = (storm.x - view.x) / unitsPerPixel;
    let py = (storm.y - view.y) / unitsPerPixel;
    const ox = px;
    const oy = py;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const clash = placed.find((other) => Math.hypot(other.x - px, other.y - py) < APART - 0.5);
      if (!clash) break;
      let dx = px - clash.x;
      let dy = py - clash.y;
      let length = Math.hypot(dx, dy);
      if (length < 1) {
        // Right on top: out along a direction of its own, round the clock by its number.
        const angle = (index * 137.5 * Math.PI) / 180;
        dx = Math.cos(angle);
        dy = Math.sin(angle);
        length = 1;
      }
      px = clash.x + (dx / length) * APART;
      py = clash.y + (dy / length) * APART;
    }
    placed.push({ x: px, y: py });
    return {
      ...storm,
      mx: view.x + px * unitsPerPixel,
      my: view.y + py * unitsPerPixel,
      moved: Math.hypot(px - ox, py - oy) > 4,
    };
  });
})();
</script>

<div class="exposure" bind:this={box} aria-hidden="true">
  <canvas bind:this={canvas}></canvas>
  {#if width}
    <svg class="storms" viewBox="{view.x} {view.y} {view.w} {view.h}" preserveAspectRatio="none" class:focused={highlight !== null}>
      {#each storms.slice().reverse() as storm (storm.id)}
        <g class="storm" class:lit={highlight === storm.id}>
          {#if storm.line.includes(" ")}
            <polyline class="casing" points={storm.line} />
            <polyline class="path" points={storm.line} style="--colour: {SEVERITY_COLOURS[storm.severity]}" />
          {/if}
        </g>
      {/each}
      {#each markers.slice().reverse() as marker (marker.id)}
        <g class="marker" class:lit={highlight === marker.id}>
          {#if marker.moved}
            <line class="leader" x1={marker.x} y1={marker.y} x2={marker.mx} y2={marker.my} />
            <circle cx={marker.x} cy={marker.y} r={2.6 * unitsPerPixel} fill={SEVERITY_COLOURS[marker.severity]} class="spot" />
          {/if}
          <g transform="translate({marker.mx} {marker.my}) scale({unitsPerPixel})">
            <circle r="10" fill={SEVERITY_COLOURS[marker.severity]} />
            <text y="0.5" fill={SEVERITY_INKS[marker.severity]}>{marker.n}</text>
          </g>
        </g>
      {/each}
    </svg>
  {/if}
  <slot />
</div>

<style>
  .exposure {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }
  canvas, svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }
  .storms { overflow: visible; }
  polyline {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    transition: opacity var(--mc-motion-base, 200ms), stroke-width var(--mc-motion-base, 200ms);
  }
  .casing { stroke: rgba(7, 11, 17, 0.78); stroke-width: 5px; }
  .path { stroke: var(--colour); stroke-width: 2.2px; }
  .marker circle { stroke: #070b11; stroke-width: 2; }
  .marker .spot { stroke: none; }
  .leader { stroke: rgba(244, 246, 248, 0.7); stroke-width: 1px; vector-effect: non-scaling-stroke; }
  .marker text {
    font: 750 11px/1 var(--mc-font);
    text-anchor: middle;
    dominant-baseline: central;
    font-variant-numeric: tabular-nums;
  }
  /* One storm pointed at: it stands out, the others step back. */
  .focused .storm:not(.lit), .focused .marker:not(.lit) { opacity: 0.28; }
  .storm.lit .path { stroke-width: 3.4px; }
  .storm, .marker { transition: opacity var(--mc-motion-base, 200ms); }
</style>
