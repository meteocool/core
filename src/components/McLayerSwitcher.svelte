<script lang="ts">
  import Icon from "./Icon.svelte";
  import { faLayerGroup } from "@fortawesome/free-solid-svg-icons/faLayerGroup";
  import { faPlaneDeparture } from "@fortawesome/free-solid-svg-icons/faPlaneDeparture";
  import { FLIGHT_PAGE_HASH } from "../lib/studio/flightPage";
  import MiniMap from "./MiniMap.svelte";
  import { createEventDispatcher, onDestroy } from "svelte";
  import * as attributions from "../layers/attributions";
  import { DeviceDetect as dd } from "../lib/DeviceDetect";
  import { postToNative } from "../lib/nativeBridge";
  import { _ } from "svelte-i18n";
  import { capabilityEnabled } from "../caps/enabled";
  import { FEATURES } from "../features";
  import { toolbarTransitionEnd } from "../lib/toolbarTransition";
  import { selectedStorm } from "../stores";
  import { cloudsNew, layersNew, meteoairNew } from "../lib/whatsNew";
  import NewBubble from "./NewBubble.svelte";

  export let layerManager;

  // Driven by the capability registry rather than fixed markup, so a
  // capability withdrawn in src/caps/enabled.ts takes its tile with it and the
  // rest close the gap.
  // Each emoji that is not drawn as one by default carries U+FE0F, without
  // which Firefox on a Mac draws a box of hex digits (scripts/tests/emoji.test.ts).
  $: tiles = [
    { layer: "radar", label: `🌧️ ${$_("rain_and_thunderstorms")}` },
    // Not a map: the flight through the 3D map's storms, on a page of its own (lib/studio/flightPage.ts).
    { layer: "meteoair", label: `✈️ meteoair`, needs: "cells3d", page: true },
    { layer: "clouds", label: `☁️ ${$_("clouds")}` },
    // The only tile whose map is not the layer it stands for: see MiniMap.
    { layer: "cells3d", label: `⛰️ ${$_("storm_cells_3d")}`, preview: true },
    { layer: "precipTypes", label: `💧 ${$_("precipitation_types")}` },
    { layer: "lightning", label: `⚡️ ${$_("lightning")}` },
    { layer: "rainTotals", label: `☔ ${$_("rain_totals")}` },
  ].filter((tile) => capabilityEnabled(tile.needs ?? tile.layer)
    // The rain totals' tile only where this build has their map (features.ts).
    && (tile.layer !== "rainTotals" || FEATURES.rainTotals)
    // meteoair's tile only where this build offers the flight (features.ts).
    && (tile.layer !== "meteoair" || FEATURES.meteoair));

  // The apps' own layers button wears the bubble the web's toggle does here.
  onDestroy(layersNew.subscribe((isNew) => {
    if (dd.isApp()) postToNative(isNew ? "layerSwitcherNew" : "layerSwitcherNotNew");
  }));

  // Rain & thunderstorms is what this app is for, so it leads: a wide hero
  // across the top, the rest paired two across beneath it. An odd tile out in
  // that remainder spans its row rather than leaving a hole: the 3D map, which
  // with meteoair and the clouds before it has a row of its own.
  $: oddOut = (tiles.length - 1) % 2 === 1;

  const childCanvases = {};

  /** Whether the panel is up; the tiles attach their maps only while it is. */
  let isOpen = false;

  const allAttributionsArray = Object.entries(attributions)
    .filter((k) => k[0] !== "imprintAttribution")
    .map((k) => k[1]);
  allAttributionsArray.sort();
  // Built but never rendered; kept so the attribution list stays derived.
  const _allAttributions = allAttributionsArray.join(" ");

  window.openLayerswitcher = () => {
    const ls = document.getElementById("ls");
    if (!ls) return;
    // The detail popup is anchored above everything, including this panel.
    // Opening the switcher means the reader is done with that cell, or with
    // that storm core, whose popup would otherwise stay up over the switcher
    // and then over whichever flat map was picked, where nothing draws it. Here
    // and not in open(), because the apps' own switcher buttons call this
    // directly and never pass through open().
    selectedStorm.set(null);
    ls.style.display = "block";
    // Here rather than in open(), so the apps' own buttons are covered too:
    // they hide their chrome while the switcher is up.
    postToNative("layerSwitcherOpened");
    // The View is shared with the main map, which carries bottom padding for
    // the glass tray; the tiles are not under it.
    layerManager.maps[0]?.getView().setProperties({ padding: [0, 0, 0, 0] });
    layerManager.forEachMap((map, cap) => {
      const target = childCanvases[cap];
      // A preview, not a handover: see LayerManager.setPreviewTarget.
      layerManager.setPreviewTarget(cap, target);
      map.updateSize();
    });
    isOpen = true;
  };

  function open() {
    window.openLayerswitcher?.();
  }

  function close() {
    const ls = document.getElementById("ls");
    if (ls) ls.style.display = "none";
    layerManager.forEachMap((map) => {
      map.setTarget(null);
      map.updateSize();
    });
    isOpen = false;
    postToNative("layerSwitcherClosed");
    // Map.svelte re-measures the tray and restores the view padding.
    toolbarTransitionEnd();
  }

  function childMounted(data) {
    childCanvases[data.detail.layer] = data.detail.id;
  }

  const dispatch = createEventDispatcher();

  /** To the flight's page: the same page at its hash, which loads it again as that (the apps' too). */
  function fly() {
    close();
    window.location.hash = FLIGHT_PAGE_HASH;
  }

  function changeLayer(event) {
    close();
    dispatch("changeLayer", event.detail);
  }
</script>

<style>
  /* A 44px glass disc on the top line at right, in the discs' own material
     (.glass/.glass-pill), with their hover, press and focus. Web only. */
  .lsToggle {
    position: absolute;
    top: var(--mc-top-stack);
    right: var(--mc-gutter);
    z-index: var(--mc-z-chrome);
    width: var(--mc-control-lg);
    height: var(--mc-control-lg);
    box-sizing: border-box;
    display: grid;
    place-items: center;
    padding: 0;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: transform var(--mc-motion-fast) var(--mc-ease), background-color var(--mc-motion-fast), color var(--mc-motion-fast);
  }
  .lsToggle:hover {
    background: var(--mc-glass-fill-strong);
    color: var(--mc-accent);
  }
  .lsToggle:active {
    transform: scale(var(--mc-press));
  }
  .lsToggle:focus-visible {
    outline: 2px solid var(--mc-accent);
    outline-offset: 2px;
  }

  .lsToggle :global(.lsIcon) {
    position: static;
    transform: none;
    font-size: 20px;
    stroke: none;
  }

  /* Full-screen sheet: solid material, no blur. Three live canvases sit on
     it, and blurring the whole viewport means blurring the whole map. display
     is toggled inline by JS. */
  .ls {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    display: none;
    box-sizing: border-box;
    padding: calc(var(--mc-safe-top) + var(--mc-gutter)) var(--mc-gutter) calc(var(--mc-safe-bottom) + var(--mc-gutter));
    background: var(--mc-sheet);
    color: var(--mc-text);
    font-family: var(--mc-font);
    overflow-y: hidden;
    z-index: var(--mc-z-sheet);
  }

  .gridContainer {
    height: 100%;
    width: 100%;
    margin: 0;
    display: block;
    text-align: center;
  }

  .grid {
    height: 100%;
  }

  /* A definite height, not a flex share: as a flex item of auto basis Safari
     takes its height for indefinite, sizes the fr rows to their (empty)
     content, and leaves the tiles short of the bottom, each row a different
     height. */
  .maps {
    height: 100%;
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-template-rows: 1.4fr;         /* the hero row; the pairs below are 1fr */
    grid-auto-rows: 1fr;
    gap: var(--mc-gutter);
  }

  .cell {
    position: relative;
    min-height: 0;
    cursor: pointer;
    color: #fff;
    border-radius: var(--mc-radius-card);
    overflow: hidden;                    /* clips the canvas to the card; the label is absolute inside */
    -webkit-tap-highlight-color: transparent;
    transition: transform var(--mc-motion-fast) var(--mc-ease);
  }
  .cell::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 1px var(--mc-separator), var(--mc-glass-highlight);
    pointer-events: none;
    z-index: 101;                        /* over the OL viewport and the .label (100) */
  }
  .cell:active {
    transform: scale(0.985);
  }
  .cell.wide {
    grid-column: span 2;
  }
  /* The flight's tile: a sky to fly into, not a map. */
  .cell.flight {
    display: grid;
    place-items: center;
    width: 100%;
    padding: 0;
    border: 0;
    background:
      radial-gradient(120% 90% at 70% 110%, rgba(255, 159, 10, 0.55), transparent 60%),
      linear-gradient(180deg, #0d2a4f 0%, #2f6db3 55%, #a9c9ea 100%);
    font: inherit;
  }
  .cell.flight .plane {
    font-size: clamp(28px, 9cqmin, 56px);
    color: rgba(255, 255, 255, 0.92);
    filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.35));
    transform: translateY(-14%);
  }
  .cell.flight .label {
    position: absolute;
    left: 10px;
    right: 10px;
    bottom: 10px;
    z-index: 100;
    padding: 8px 12px;
    border-radius: var(--mc-radius-inner);
    background: var(--mc-label-fill);
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 2px 8px rgba(0, 0, 0, 0.25);
    color: #fff;
    font: 600 14px/1.2 var(--mc-font);
    text-align: center;
  }

  /* Over the tile's top corner, clear of the plane and the caption. A tap on it is the tile's. */
  .tileBubble {
    position: absolute;
    top: 10px;
    right: 10px;
    z-index: 100;
    pointer-events: none;
  }

  /* The hero is the primary layer, so its caption is scaled with the card
     rather than left at the secondary tiles' size. */
  .cell.hero :global(.label) {
    left: 14px;
    right: 14px;
    bottom: 14px;
    padding: 10px 16px;
    border-radius: 14px;
    font-size: 16px;
  }
</style>

{#if !dd.isApp()}
  <button
    type="button"
    class="lsToggle glass glass-pill"
    aria-label={$layersNew ? `${$_("chrome.layer_switcher")}, ${$_("chrome.new")}` : $_("chrome.layer_switcher")}
    title={$_("chrome.layer_switcher")}
    on:click={open}>
    <Icon icon={faLayerGroup} class="lsIcon" />
    {#if $layersNew}<NewBubble corner />{/if}
  </button>
{/if}

<div class="ls" id="ls">
  <div class="gridContainer">
    <div class="grid">
      <div class="maps">
        {#each tiles as tile, index (tile.layer)}
          {#if tile.page}
            <button type="button" class="cell flight" on:click={fly}>
              <span class="plane" aria-hidden="true"><Icon icon={faPlaneDeparture} /></span>
              <span class="label">{tile.label}</span>
              {#if $meteoairNew}<span class="tileBubble"><NewBubble /></span>{/if}
            </button>
          {:else}
          <div
            class="cell"
            class:hero={index === 0}
            class:wide={index === 0 || (oddOut && tile.layer === "cells3d")}>
            <MiniMap
              {layerManager}
              layer={tile.layer}
              label={tile.label}
              preview={tile.preview ?? false}
              open={isOpen}
              on:mount={childMounted}
              on:changeLayer={changeLayer} />
            {#if tile.layer === "clouds" && $cloudsNew}<span class="tileBubble"><NewBubble /></span>{/if}
          </div>
          {/if}
        {/each}
      </div>
    </div>
  </div>
</div>
