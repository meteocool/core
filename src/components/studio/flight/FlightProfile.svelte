<script lang="ts">
/**
 * The weather along the aircraft's track, as a pilot reads it: the section
 * along the route laid flat (sectionChart.ts), so whether the aircraft
 * clears a storm's top, and how far off that is, is read off one picture.
 * From the seat it is also, small, on the navigation display.
 *
 * Drawn when the flight deck says a frame has come
 * (`draw`), and then only if the section or the aircraft's place on it has
 * changed by enough to see.
 */
import { onDestroy, onMount } from "svelte";
import { _ } from "svelte-i18n";
import type { Telemetry } from "../../../lib/studio/flight/pilot";
import type { RouteSection } from "../../../lib/studio/flight/routeSection";
import { flightSettings } from "../../../lib/studio/flight/settings";
import type { UnitSystem } from "../../../lib/studio/flight/settings";
import { overGround } from "../../../lib/studio/flight/wind";
import { radarColormap } from "../../../stores";
import { prepare } from "./instruments";
import { drawSection } from "./sectionChart";

/** Drawn again once the aircraft has moved this far up or down, metres, or its path has turned this far, degrees. */
const REDRAW = { altitude: 15, path: 0.15 };

let canvas: HTMLCanvasElement | null = null;
let box: HTMLDivElement | null = null;
let width = 0;
let height = 0;
let observer: ResizeObserver | null = null;
let drawn: { section: RouteSection; units: UnitSystem; colormap: string; altitude: number; path: number; width: number; height: number } | null = null;

onMount(() => {
  if (!box) return;
  observer = new ResizeObserver(() => {
    width = box?.clientWidth ?? 0;
    height = box?.clientHeight ?? 0;
    drawn = null;
  });
  observer.observe(box);
  width = box.clientWidth;
  height = box.clientHeight;
});

onDestroy(() => observer?.disconnect());

export function draw(telemetry: Telemetry): void {
  const section = telemetry.section;
  if (!canvas || !section || width <= 0 || height <= 0) return;
  const { altitude } = telemetry.state;
  const { units } = $flightSettings;
  // The section lies along the ground, and the path is drawn against it as it goes over the ground.
  const flightPath = overGround(telemetry.state, telemetry.wind).path;
  if (drawn && drawn.section === section && drawn.units === units && drawn.colormap === $radarColormap && drawn.width === width && drawn.height === height
    && Math.abs(drawn.altitude - altitude) < REDRAW.altitude && Math.abs(drawn.path - flightPath) < REDRAW.path) return;
  const context = prepare(canvas, width, height);
  if (!context) return;
  drawSection(context, width, height, section, { colormap: $radarColormap, altitude, flightPath, units });
  drawn = { section, units, colormap: $radarColormap, altitude, path: flightPath, width, height };
}
</script>

<div class="flight-profile" bind:this={box} role="img" aria-label={$_("studio.flight.profile")}>
  <canvas bind:this={canvas}></canvas>
</div>

<style>
  .flight-profile {
    box-sizing: border-box;
    border: 1px solid rgba(242, 244, 247, 0.22);
    border-radius: 8px;
    background: rgba(14, 18, 26, 0.84);
    overflow: hidden;
    pointer-events: none;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
