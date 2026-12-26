<script module lang="ts">
/**
 * How wide the slider grows at most, centred on the bottom edge: the guide in
 * the corner beside it (Guide3D) stands on that edge too where this leaves it
 * room.
 */
export const PEEL_MAX_WIDTH = 560;
</script>

<script lang="ts">
/**
 * The 3D map's peel, by hand: how far every storm is thinned towards its
 * core, as the iPhone's AR view offers it.
 *
 * Until it is touched it stands where the style on the map starts it
 * (lib/peel.ts); touched, it is the reader's for the rest of the visit. The
 * track is the palette the clouds are painted in, all of it from the faintest
 * echo the style draws: to the right, less is left but the strong. It is the
 * same whatever the weather. It once ended in the colour of the strongest
 * storm on the map, and on a quiet day it stopped at green and looked broken.
 *
 * It takes the bottom edge the flat map's tray has, and publishes its height
 * as --mc-peel-h for what stands on that edge above it: the guide's pill and
 * card, and the credits. At its end, how the storms are drawn (StylePicker),
 * so the edge stays one strip of controls. Which scan the storms are from is
 * Studio's to choose (StudioTimeline); the map here is always the newest.
 *
 * At its start, what the storms are coloured by (`volumeQuantity`), so the
 * map can be switched to the wind without a storm open; the storm's panel
 * offers the same choice in words. Here in the radar's own shorthand, dBZ,
 * V and SRV, each with its whole name on hover and for a screen reader. In
 * the panel's words the three took 237 of the 377 pixels an iPhone 15 gives
 * the strip, more than the slider's 227; in shorthand they take 102 and
 * leave the slider 123, and 90 on a phone 360 pixels wide (measured
 * 2026-11-06), which a thumb can still drag. With the pickers at the other
 * end as well (features.ts) the slider kept 97, so on a phone the parts
 * stand 8 pixels apart rather than 12, which gives it 109 (measured
 * 2026-12-03, the UI tests' iPhone 15). The peel works on reflectivity in
 * every mode, since that is what a storm's shape is made of, so its track
 * stays in the reflectivity palette.
 */
import { onDestroy } from "svelte";
import { _ } from "svelte-i18n";
import { cloudStyle, peelLevel, peelManual, radarColormap, volumeQuantity } from "../stores";
import { dbzColour } from "../lib/cellVolume";
import { STYLE_FIELD } from "../lib/cloudStyle";
import { VOLUME_QUANTITIES } from "../lib/volumeVelocity";
import { faBinoculars } from "@fortawesome/free-solid-svg-icons/faBinoculars";
import { faCubes } from "@fortawesome/free-solid-svg-icons/faCubes";
import { faPlaneDeparture } from "@fortawesome/free-solid-svg-icons/faPlaneDeparture";
import Icon from "./Icon.svelte";
import Segmented from "./Segmented.svelte";
import StylePicker from "./StylePicker.svelte";
import { FEATURES } from "../features";

/** Go into meteocool Studio (lib/studio); without it, where Studio is not offered, no way in. */
export let openStudio: (() => void) | null = null;
/** Go to the flight's plan (meteoair), Studio's tools or not; without it, no way to fly from here. */
export let openFlight: (() => void) | null = null;
/** Stand at the reader's own place and look at the sky (lib/studio/skywatch); without it, no way to from here. */
export let openSky: (() => void) | null = null;

/** The reflectivity the track spans: the faintest the style draws to the strongest the palettes tell apart. */
$: trackMin = STYLE_FIELD[$cloudStyle].floor;
const TRACK_MAX = 65;
/** Colours along the track, close enough for the palettes' narrow bands. */
const TRACK_STOPS = 24;

$: track = `linear-gradient(to right, ${
  Array.from({ length: TRACK_STOPS }, (_unused, i) => {
    const along = i / (TRACK_STOPS - 1);
    const [r, g, b] = dbzColour(trackMin + (TRACK_MAX - trackMin) * along, $radarColormap);
    return `rgb(${r}, ${g}, ${b}) ${along * 100}%`;
  }).join(", ")
})`;

$: quantities = VOLUME_QUANTITIES.map((value) => ({
  value,
  label: $_(`guide_3d.quantity.${value}`),
  title: $_(`site.quantity.${value}`),
}));

function moved(event: Event) {
  peelManual.set(true);
  peelLevel.set(Number((event.currentTarget as HTMLInputElement).value));
}

let height = 0;
$: document.documentElement.style.setProperty("--mc-peel-h", `calc(${height}px + var(--mc-gutter))`);
onDestroy(() => document.documentElement.style.removeProperty("--mc-peel-h"));
</script>

<div class="peel glass glass-tray" bind:offsetHeight={height}
  style:max-width={`${PEEL_MAX_WIDTH}px`}>
  <span class="quantity">
    <Segmented compact options={quantities} value={$volumeQuantity} label={$_("guide_3d.quantity_group")}
      on:change={(event) => volumeQuantity.set(event.detail)} />
  </span>
  <span class="label" aria-hidden="true">{$_("guide_3d.peel")}</span>
  <input
    type="range"
    min="0"
    max="1"
    step="0.01"
    value={$peelLevel}
    aria-label={$_("guide_3d.peel_aria")}
    style:--track={track}
    on:input={moved} />
  <!-- None where the build offers neither the styles nor a way on (features.ts): no gap for an empty end. -->
  {#if FEATURES.stormStyles || openFlight || openSky || openStudio}
    <div class="pickers">
      {#if FEATURES.stormStyles}
        <StylePicker />
      {/if}
      {#if openFlight}
        <button type="button" class="studio" on:click={openFlight} title={$_("guide_3d.fly_title")}>
          <Icon icon={faPlaneDeparture} />
          <span>{$_("guide_3d.fly")}</span>
        </button>
      {/if}
      {#if openSky}
        <button type="button" class="studio sky" on:click={openSky} aria-label={$_("skywatch.open")} title={$_("skywatch.open_title")}>
          <Icon icon={faBinoculars} />
          <span>{$_("skywatch.open")}</span>
        </button>
      {/if}
      {#if openStudio}
        <button type="button" class="studio" on:click={openStudio} title={$_("studio.open_title")}>
          <Icon icon={faCubes} />
          <span>Studio</span>
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .peel {
    position: absolute;
    left: calc(var(--mc-gutter) + env(safe-area-inset-left, 0px));
    right: calc(var(--mc-gutter) + env(safe-area-inset-right, 0px));
    bottom: calc(var(--mc-safe-bottom) + var(--mc-gutter));
    z-index: var(--mc-z-chrome);
    display: flex;
    align-items: center;
    gap: 12px;
    box-sizing: border-box;
    height: var(--mc-control);
    margin: 0 auto;
    /* The segments at the start and the pickers' pills at the end, each as far
       in from its end as from the top and bottom. */
    padding: 0 calc((var(--mc-control) - var(--mc-pill-h)) / 2);
    border-radius: var(--mc-radius-pill);
    color: var(--mc-text);
    font: 600 13px/1 var(--mc-font);
  }
  /* On a phone the segments take room the slider needs beside the pills at
     the end: the parts closer together, the slider keeps a thumb's width. */
  @media (max-width: 620px) {
    .peel {
      gap: 8px;
    }
    /* The Sky button's picture alone, and no word before the slider, which
       says what it is to a screen reader anyway: it keeps its room. */
    .sky span,
    .label { display: none; }
  }
  .pickers {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .label {
    flex: none;
  }
  .quantity {
    flex: none;
    display: flex;
  }
  /* The ways into the flight and into Studio, at the tray's end: pills as the style picker's is. */
  .studio {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: var(--mc-pill-h);
    padding: 0 10px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
    color: var(--mc-text);
    font: 600 12px/1 var(--mc-font);
    cursor: pointer;
    transition: transform var(--mc-motion-fast) var(--mc-ease), background-color var(--mc-motion-fast);
  }
  .studio:hover { background: var(--mc-tint-hover); }
  .studio:active { transform: scale(var(--mc-press)); }
  .studio:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  .studio :global(svg) { width: 12px; height: 12px; }

  /* A native range, so keyboard, focus and touch come with it; only drawn. */
  input {
    flex: 1 1 auto;
    min-width: 0;
    height: 28px;
    margin: 0;
    background: transparent;
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  input::-webkit-slider-runnable-track {
    height: 8px;
    border-radius: 4px;
    background: var(--track);
    box-shadow: inset 0 0 0 1px var(--mc-hairline);
  }
  input::-moz-range-track {
    height: 8px;
    border-radius: 4px;
    background: var(--track);
    box-shadow: inset 0 0 0 1px var(--mc-hairline);
  }
  input::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 22px;
    height: 22px;
    margin-top: -7px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35), 0 0 0 0.5px rgba(0, 0, 0, 0.1);
  }
  input::-moz-range-thumb {
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35), 0 0 0 0.5px rgba(0, 0, 0, 0.1);
  }
  input:focus-visible {
    outline: 2px solid var(--mc-accent);
    outline-offset: 2px;
    border-radius: 4px;
  }
</style>
