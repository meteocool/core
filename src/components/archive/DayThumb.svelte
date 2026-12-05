<script lang="ts">
/**
 * A small map of one day's radar and lightning, for the strongest days: drawn once its
 * place on the page comes near the screen, the day fetched only then.
 */
import { onDestroy, onMount } from "svelte";
import type { ArchiveRegion } from "../../lib/archiveLinks";
import { fitView, frameView, hexBins, hexRadius, projectCells, reflectivityField } from "../../lib/archiveDays";
import { OUTLINES } from "../../lib/archiveOutlines";
import { fetchDay } from "./archiveApi";
import { drawExposure, fieldImage } from "./exposure";

export let region: ArchiveRegion;
export let date: string;

/** A hexagon's corner radius on screen, in CSS pixels: finer than the page's map, for a picture this small. */
const HEX_PIXELS = 3.5;

let canvas: HTMLCanvasElement;
let drawn = false;
let observer: IntersectionObserver | null = null;

async function render() {
  const day = await fetchDay(region, date).catch(() => null);
  if (!canvas) return;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const grid = day?.grid_degrees || 0.25;
  const cells = day ? projectCells(region, day.cells, grid) : new Float64Array(0);
  const view = day
    ? frameView(region, cells, day.top_storms, width / height)
    : fitView({ x: 0, y: 0, w: OUTLINES[region].width, h: OUTLINES[region].height }, width / height, OUTLINES[region]);
  const radius = hexRadius(region, view.w / width, HEX_PIXELS, grid);
  const hexes = day ? hexBins(region, day.cells, radius, grid) : new Float64Array(0);
  // A picture this small needs no more than a pixel a cell.
  const echoes = day ? reflectivityField(region, day.reflectivity, grid, 1) : null;
  drawExposure(canvas, {
    region,
    view,
    width,
    height,
    ratio: Math.min(2, window.devicePixelRatio || 1),
    exposures: [{ field: echoes ? fieldImage(echoes) : null, hexes, radius, opacity: 1 }],
    small: true,
  });
  drawn = true;
}

onMount(() => {
  if (typeof IntersectionObserver !== "function") {
    void render();
    return;
  }
  observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer?.disconnect();
    void render();
  }, { rootMargin: "300px 0px" });
  observer.observe(canvas);
});
onDestroy(() => observer?.disconnect());
</script>

<canvas bind:this={canvas} class:drawn aria-hidden="true"></canvas>

<style>
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    opacity: 0;
    transition: opacity 400ms ease;
  }
  canvas.drawn { opacity: 1; }
  @media (prefers-reduced-motion: reduce) {
    canvas { transition: none; }
  }
</style>
