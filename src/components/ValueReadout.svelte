<script lang="ts">
/**
 * The tool rail's "Read values": the radar's value under the mouse, beside
 * it, or, where there is no mouse, at a crosshair in the middle of the map.
 *
 * With a single radar open its own sweep is read, as the long press reads it
 * (`readSiteAt`), and past its reach the composites under it. It is what is
 * drawn there, whole: an echo "Show from" leaves out is read all the same.
 * Read again whenever the map draws, so it keeps up with playback.
 *
 * With two maps side by side each has one, and a mouse over either is over
 * the same place of both, so they are told where it is (BesideMap).
 */
import { onMount } from "svelte";
import Crosshair from "./Crosshair.svelte";
import { get } from "svelte/store";
import { _, locale } from "svelte-i18n";
import { unByKey } from "ol/Observable";
import { toLonLat } from "ol/proj";
import type { Map as OlMap } from "ol";
import type { Coordinate } from "ol/coordinate";
import { nowcastCoverage, onForecastStep } from "../stores";
import { dwdCoverageInv, radarCoverageInv } from "../layers/extents";
import { drawnByAny } from "../layers/networkAt";
import { radarValueAt } from "../layers/radarValue";
import { describeReading } from "../lib/siteSweeps";
import { readSiteAt } from "../lib/SiteSweepManager";
import { valueText } from "../lib/valueAt";

export let map: OlMap;
/** Whether this device has a mouse to follow. */
export let mouse: boolean;
/** Where the mouse is, in pixels from the map's corner, null for off it; left out, the map's own mouse is followed. */
export let at: number[] | null | undefined = undefined;
/** Whether an open radar's sweep is drawn on this map. */
export let sweeps = true;

/** The label's room beside the pointer, near enough: past it, it goes on the other side. */
const ROOM = { x: 170, y: 48 };

let pointer: number[] | null = null;
$: if (at !== undefined) {
  pointer = at;
  readSoon();
}
let spot: { x: number; y: number; left: boolean; up: boolean } | null = null;
let text = "";

/** Why there is no value here: no echo, or nobody looking. */
function nothingAt(at: Coordinate): string {
  if (get(onForecastStep)) {
    const covered = !dwdCoverageInv.intersectsCoordinate(at) || drawnByAny(get(nowcastCoverage)?.shown ?? [], at);
    return $_(covered ? "site.read.no_echo" : "forecast_none_here");
  }
  return $_(radarCoverageInv.intersectsCoordinate(at) ? "radar_no_coverage" : "site.read.no_echo");
}

/** Counts the readings, so that one whose tile came late does not replace a newer. */
let readings = 0;
async function read() {
  const centre = map.getView().getCenter();
  const pixel = mouse ? pointer : centre && map.getPixelFromCoordinate(centre);
  const place = pixel && map.getCoordinateFromPixel(pixel);
  readings += 1;
  const mine = readings;
  if (!pixel || !place) {
    spot = null;
    return;
  }
  const [lon, lat] = toLonLat(place);
  const site = sweeps ? readSiteAt(lon, lat) : null;
  let next: string;
  if (site) next = describeReading(site.reading, site.quantity, site.bin, $_).value;
  else {
    const value = await radarValueAt(map, place).catch(() => null);
    if (mine !== readings) return;
    next = (value && valueText(value.encoding, value.byte, $locale)) ?? nothingAt(place);
  }
  const box = map.getViewport().getBoundingClientRect();
  const [x, y] = [box.left + pixel[0], box.top + pixel[1]];
  spot = { x, y, left: x + ROOM.x > box.right, up: y + ROOM.y > box.bottom };
  text = next;
}

let due = 0;
/** Once a frame at most, however often the mouse and the map say they moved. */
function readSoon() {
  if (due) return;
  due = requestAnimationFrame(() => {
    due = 0;
    void read();
  });
}

onMount(() => {
  const viewport = map.getViewport();
  const onMove = (event: PointerEvent) => {
    pointer = map.getEventPixel(event);
    readSoon();
  };
  const onLeave = () => {
    pointer = null;
    readSoon();
  };
  if (at === undefined) {
    viewport.addEventListener("pointermove", onMove);
    viewport.addEventListener("pointerleave", onLeave);
  }
  const drawn = map.on("postrender", readSoon);
  readSoon();
  return () => {
    viewport.removeEventListener("pointermove", onMove);
    viewport.removeEventListener("pointerleave", onLeave);
    unByKey(drawn);
    cancelAnimationFrame(due);
    readings += 1;
  };
});
</script>

{#if spot}
  <div class="at" style:left={`${spot.x}px`} style:top={`${spot.y}px`}>
    {#if !mouse}<Crosshair />{/if}
    <output class="value glass" class:left={spot.left} class:up={spot.up} aria-live="off" aria-label={$_("tools.inspect")}>{text}</output>
  </div>
{/if}

<style>
  .at {
    position: fixed;
    z-index: var(--mc-z-chrome);
    width: 0;
    height: 0;
    pointer-events: none;
  }
  .value {
    position: absolute;
    top: 14px;
    left: 14px;
    padding: 5px 10px;
    border-radius: 10px;
    color: var(--mc-text);
    font: 700 13px/1.25 var(--mc-font);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .value.left { left: auto; right: 14px; }
  .value.up { top: auto; bottom: 14px; }
</style>
