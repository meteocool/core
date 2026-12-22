<script lang="ts">
/**
 * What the cloud clicked on in the view is (lib/studio/flight/cloudPick.ts),
 * beside where it was clicked: its sort, the satellite's class of it, how
 * high its top is, unless it is a haze, and whether the kind was measured or made out from the
 * tops' shape. It goes by itself, and lets every press through to the view.
 */
import { onDestroy } from "svelte";
import { _ } from "svelte-i18n";
import { isHaze, type PickedCloud } from "../../../lib/studio/flight/cloudPick";
import { FEET } from "./instruments";

/** The cloud, and where in the view it was clicked, CSS pixels; null for none. */
export let picked: (PickedCloud & { x: number; y: number }) | null = null;
/** Its time is up. */
export let close: () => void;

const SHOWN_MS = 7000;
const metres = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

let width = 0;
let height = 0;
let areaWidth = 0;
let areaHeight = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

function shownFor(cloud: typeof picked): void {
  if (timer !== null) clearTimeout(timer);
  timer = cloud ? setTimeout(close, SHOWN_MS) : null;
}
$: shownFor(picked);
onDestroy(() => shownFor(null));

$: left = picked ? (picked.x + 18 + width > areaWidth ? Math.max(0, picked.x - 12 - width) : picked.x + 18) : 0;
$: top = picked ? Math.max(0, Math.min(picked.y + 18, areaHeight - height)) : 0;
/** To the nearest hundred, as finely as the satellite tells it. */
const round = (value: number) => metres.format(Math.round(value / 100) * 100);
</script>

<div class="cloud-card" role="status" bind:clientWidth={areaWidth} bind:clientHeight={areaHeight}>
  {#if picked}
    <section class="glass glass-tray" bind:clientWidth={width} bind:clientHeight={height} style:transform={`translate(${Math.round(left)}px, ${Math.round(top)}px)`}>
      <h2>{$_(picked.sort ? `studio.flight.cloud.sort.${picked.sort}` : "studio.flight.cloud.thick")}</h2>
      {#if picked.type}<p>{$_(`studio.flight.cloud.type.${picked.type}`)}</p>{/if}
      {#if !isHaze(picked.sort)}
        <p>
          {picked.topM === null
            ? $_("studio.flight.cloud.top_hidden")
            : $_("studio.flight.cloud.top", { values: { metres: round(picked.topM), feet: round(picked.topM * FEET) } })}
        </p>
      {/if}
      <p class="source">{$_(picked.type ? "studio.flight.cloud.measured" : "studio.flight.cloud.estimated")}</p>
    </section>
  {/if}
</div>

<style>
  .cloud-card { position: absolute; inset: 0; pointer-events: none; }
  section {
    position: absolute;
    top: 0;
    left: 0;
    box-sizing: border-box;
    max-width: min(280px, 100%);
    padding: 10px 14px 12px;
    color: var(--mc-text);
  }
  h2 { margin: 0 0 4px; font: var(--mc-type-heading); }
  p { margin: 0; font: 500 13px/1.4 var(--mc-font); }
  .source { margin-top: 4px; color: var(--mc-text-2); font-size: 12px; }
</style>
