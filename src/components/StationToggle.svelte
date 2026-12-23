<script lang="ts">
/**
 * The weather stations over the radar map, on or off: a pill in the player
 * beside the storm key's, in its shape, pressed while they are drawn. While
 * on, which parameter they show is a pill of its own over the player
 * (StationPicker). The choice is kept as the setting `layerStations`
 * (App.svelte), as the storm marks' is.
 *
 * Greyed where there are none (`stationsOffered`), and pressed there it says
 * so in a note over itself rather than switching anything. The note goes on
 * the next press anywhere, on Escape, and with the pill, which moves to the
 * end of the row there and back as the map does (NowcastPlayback). Stations
 * already on stay on: their picker still has the way out. The note says it
 * is Escape's to put away (`data-closes-on-escape`), so an open radar's tray
 * leaves that Escape to it rather than closing the radar too.
 */
import { onDestroy, tick } from "svelte";
import { fade } from "svelte/transition";
import { _ } from "svelte-i18n";
import { hideNativeControls } from "../lib/nativeBridge";
import { stationLayerVisible, stationsOffered } from "../stores";

/** Space kept between the note and the window's edges, and above the pill. */
const MARGIN = 8;

let trigger: HTMLButtonElement;
let note: HTMLDivElement | undefined;
let open = false;
let left = MARGIN;
let bottom = 0;

async function explain() {
  const rect = trigger.getBoundingClientRect();
  bottom = window.innerHeight - rect.top + MARGIN;
  open = true;
  await tick();
  if (!note) return;
  // Centred over the pill, kept inside the window.
  const width = note.offsetWidth;
  left = Math.max(MARGIN, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - MARGIN));
}

function press() {
  if ($stationsOffered) stationLayerVisible.update((on) => !on);
  else if (open) open = false;
  else void explain();
}

function outside(event: PointerEvent) {
  if (open && !trigger.contains(event.target as Node)) open = false;
}

function keydown(event: KeyboardEvent) {
  if (!open || event.key !== "Escape") return;
  event.stopPropagation();
  open = false;
}

/* The apps' buttons float down the right edge, outside the page: they go
   while the note is up, as they do for the storm key. */
let releaseControls: (() => void) | null = null;
function hideControls(hide: boolean) {
  if (hide && !releaseControls) releaseControls = hideNativeControls();
  else if (!hide && releaseControls) {
    releaseControls();
    releaseControls = null;
  }
}
$: hideControls(open);
onDestroy(() => hideControls(false));

function portal(node: HTMLElement) {
  document.body.appendChild(node);
  return { destroy: () => node.remove() };
}
</script>

<svelte:window on:pointerdown={outside} on:keydown={keydown} on:resize={() => { open = false; }} />

<button
  bind:this={trigger}
  type="button"
  class="pill"
  aria-pressed={$stationLayerVisible}
  aria-disabled={!$stationsOffered}
  title={$_($stationsOffered ? "stations.toggle" : "stations.not_global")}
  on:click={press}>
  <!-- A wind barb, the overlay's own mark. -->
  <svg viewBox="0 0 18 10" aria-hidden="true">
    <path d="M2 8 15 8M15 8 12 2M11.5 8 9 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
    <circle cx="2" cy="8" r="1.6" fill="currentColor" />
  </svg>
  <span>{$_("stations.pill")}</span>
</button>

{#if open}
  <div
    bind:this={note}
    use:portal
    class="note glass glass-strong"
    role="alert"
    data-closes-on-escape
    style:left={`${left}px`}
    style:bottom={`${bottom}px`}
    transition:fade={{ duration: 150 }}>
    {$_("stations.not_global")}
  </div>
{/if}

<style>
  /* StormKey's pill, so the two read as one row of the same kind of thing. */
  .pill {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: var(--mc-chip-h);
    box-sizing: border-box;
    padding: 0 var(--mc-chip-pad);
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
    box-shadow: var(--mc-chip-edge);
    color: var(--mc-text);
    font: var(--mc-chip-font);
    white-space: nowrap;
    cursor: pointer;
    transition: transform var(--mc-motion-fast) var(--mc-ease), background-color var(--mc-motion-fast), color var(--mc-motion-fast);
  }
  .pill:hover { background: var(--mc-tint-hover); }
  .pill:active { transform: scale(var(--mc-press)); }
  .pill:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  .pill svg { width: calc(var(--mc-chip-icon) * 1.8); height: calc(var(--mc-chip-icon) * 0.9); }
  /* On: in the accent, as a switch that is on. */
  .pill[aria-pressed="true"] {
    background: color-mix(in srgb, var(--mc-accent) 18%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--mc-accent) 40%, transparent);
    color: var(--mc-accent);
  }
  /* Greyed, but pressed it still says why. */
  .pill[aria-disabled="true"] {
    background: var(--mc-tint);
    box-shadow: var(--mc-chip-edge);
    color: var(--mc-text-3);
    cursor: default;
  }
  .pill[aria-disabled="true"]:active { transform: none; }

  .note {
    position: fixed;
    z-index: var(--mc-z-dialog);
    width: max-content;
    max-width: min(260px, calc(100vw - 16px));
    box-sizing: border-box;
    padding: 10px 14px;
    border-radius: var(--mc-radius-card);
    box-shadow: var(--mc-glass-ring-lg);
    font: 500 13px/1.4 var(--mc-font);
    color: var(--mc-text);
  }
</style>
