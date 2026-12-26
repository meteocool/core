<script lang="ts">
/**
 * The map of a flight seen from outside: from the seat the navigation
 * display says where the weather is, and outside there is no panel to look
 * at. A small round map with the aircraft in its middle (minimap.ts), on
 * the flight deck.
 *
 * Drawn when the flight deck says a frame has come (`draw`), and then only
 * if the picture has moved by enough to see, or something on it changed.
 * A click on the map steps its range; the small button on its corner turns
 * it heading up or north up.
 */
import { onDestroy, onMount } from "svelte";
import { _ } from "svelte-i18n";
import type { Pilot, Telemetry } from "../../../lib/studio/flight/pilot";
import { prepare } from "./instruments";
import { chosenMap, rangeAfter } from "./flightMap";
import type { FlightMap } from "./flightMap";
import { milesSaid, RANGES_NM, rangesNm, shiftSince } from "./minimap";
import type { Chart } from "./minimap";
import { flightSettings } from "../../../lib/studio/flight/settings";
import type { TrafficShared } from "../../../lib/studio/flight/airspace/shared";

export let pilot: Pilot;
/** What is on the map, which the flight deck keeps up with the flight (flightMap.ts). */
export let map: FlightMap;
/** The other aircraft of the board's airspace, marked on the map; none without a board. */
export let traffic: TrafficShared | null = null;

/** The picture is drawn again once it has moved this far, screen pixels, and this often whatever has moved, ms. */
const REDRAW_PX = 0.6;
const REDRAW_MS = 500;
const TRAFFIC_REDRAW_MS = 250;

let canvas: HTMLCanvasElement | null = null;
let box: HTMLDivElement | null = null;
let heading: HTMLSpanElement | null = null;
let size = 0;
// A slow aircraft's map is the nearest range, whatever another was flown with: half an hour's flight.
let range = pilot.craft.deck ? chosenMap.range : 0;
let { headingUp } = chosenMap;
$: ({ units } = $flightSettings);
$: reach = milesSaid(rangesNm(units)[range], units);

let drawn: Chart | null = null;
let drawnAt = -Infinity;
let stale = true;
let news = -1;
let again: number | null = null;

/** Draw again on the next frame of the page's, whether or not the flight has one coming: a paused flight has none. */
function redrawSoon(): void {
  stale = true;
  if (again !== null) return;
  again = requestAnimationFrame(() => {
    again = null;
    draw(pilot.telemetry);
  });
}

function write(element: HTMLElement | null, value: string): void {
  if (element && element.textContent !== value) element.textContent = value;
}

/** A frame of the flight: the map drawn again if it would look any different. */
export function draw(telemetry: Telemetry): void {
  write(heading, `${String(Math.round(telemetry.state.heading) % 360).padStart(3, "0")}°`);
  if (!canvas || size < 20) return;
  const now = performance.now();
  map.look(telemetry, now);
  if (map.news !== news) stale = true;
  const { state } = telemetry;
  const chart: Chart = {
    lon: state.lon, lat: state.lat, heading: state.heading, headingUp, rangeNm: rangesNm(units)[range], units, radius: size / 2,
  };
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  // Other aircraft move on their own: the map is drawn again for them at least every so often.
  if (!stale && now - drawnAt < (traffic?.traffic.list.length ? TRAFFIC_REDRAW_MS : REDRAW_MS) && shiftSince(chart, drawn) * ratio < REDRAW_PX) return;
  const context = prepare(canvas, size, size);
  if (!context) return;
  const charted = map.draw(context, chart, telemetry, { ratio, now, others: traffic?.traffic.list });
  if (traffic) traffic.charted = charted;
  drawn = chart;
  drawnAt = now;
  stale = false;
  news = map.news;
}

function setRange(next: number): void {
  range = next;
  // A slow aircraft's own range is not the next airliner's.
  if (pilot.craft.deck) chosenMap.range = next;
  redrawSoon();
}
function nextRange(): void {
  setRange(rangeAfter(range));
}
/** The wheel over the map: nearer or further, as it is over the view. */
function wheel(event: WheelEvent): void {
  event.preventDefault();
  const next = Math.min(Math.max(range + Math.sign(event.deltaY), 0), RANGES_NM.length - 1);
  if (next !== range) setRange(next);
}
function turn(): void {
  headingUp = !headingUp;
  chosenMap.headingUp = headingUp;
  redrawSoon();
}

let resize: ResizeObserver | null = null;
onMount(() => {
  map.arrived = redrawSoon;
  resize = new ResizeObserver(() => {
    size = box?.clientWidth ?? 0;
    redrawSoon();
  });
  if (box) resize.observe(box);
});
onDestroy(() => {
  resize?.disconnect();
  if (again !== null) cancelAnimationFrame(again);
  map.arrived = null;
});
</script>

<div class="flight-minimap" role="group" aria-label={$_("studio.flight.minimap.title")} bind:this={box}>
  <button type="button" class="chart" tabindex="-1" on:click={nextRange} on:wheel={wheel}
    title={$_("studio.flight.minimap.range_title", { values: { distance: reach } })}
    aria-label={$_("studio.flight.minimap.range", { values: { distance: reach } })}>
    <canvas bind:this={canvas} aria-hidden="true"></canvas>
  </button>
  <button type="button" class="up" tabindex="-1" on:click={turn}
    title={$_(headingUp ? "studio.flight.minimap.heading_up_title" : "studio.flight.minimap.north_up_title")}
    aria-label={$_(headingUp ? "studio.flight.minimap.heading_up_title" : "studio.flight.minimap.north_up_title")}>
    {$_(headingUp ? "studio.flight.minimap.heading_up" : "studio.flight.minimap.north_up")}<span aria-hidden="true">↑</span>
  </button>
  <span class="heading" bind:this={heading} title={$_("studio.flight.readout.heading")}></span>
</div>

<style>
  /* A round instrument, in the readouts' dark glass; where it stands is the deck's to say. */
  .flight-minimap {
    width: var(--flight-minimap-size, 196px);
    height: var(--flight-minimap-size, 196px);
    pointer-events: none;
  }
  .chart {
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 1px solid rgba(242, 244, 247, 0.22);
    border-radius: 50%;
    box-sizing: border-box;
    /* Darker than a readout's glass: the radar's faint colours are read against it, and bright ground behind would wash them out. */
    background: rgba(5, 7, 10, 0.74);
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.3);
    overflow: hidden;
    cursor: pointer;
    pointer-events: auto;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  /* Which way is up: a small pill on the map's corner, where the circle leaves the square free. */
  .up {
    position: absolute;
    top: -4px;
    right: -6px;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    height: 22px;
    padding: 0 8px;
    border: 0;
    border-radius: 11px;
    background: rgba(5, 7, 10, 0.62);
    color: #f2f4f7;
    font: 700 10px/1 var(--mc-font);
    letter-spacing: 0.05em;
    cursor: pointer;
    pointer-events: auto;
  }
  /* The heading, on the corner across from it: where the deck has no room for its own readout (FlightDeck.svelte shows it). */
  .heading {
    position: absolute;
    bottom: -4px;
    left: -6px;
    display: none;
    align-items: center;
    height: 22px;
    padding: 0 8px;
    border-radius: 11px;
    background: rgba(5, 7, 10, 0.62);
    color: #f2f4f7;
    font: 700 11px/1 var(--mc-font);
    font-variant-numeric: tabular-nums;
  }
  .chart:hover { border-color: rgba(242, 244, 247, 0.45); }
  .up:hover { background: rgba(5, 7, 10, 0.8); }
  .chart:focus-visible, .up:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
</style>
