<script lang="ts">
/**
 * A second radar map beside the first, drawing another product of the same
 * place at the same time (the tool rail's "Side by side"; lib/sideBySide.ts).
 *
 * The two share one View, so moving either moves both, in the same frame:
 * there is nothing to pass from one to the other. The player drives the
 * radar map, and that hands this one its product's picture for each step
 * (RadarCapability.setBeside), so playback waits for both. What is drawn
 * besides is what says where one is: the basemap and its names, the ground
 * no radar reaches, the reader's own position and the point they asked about.
 * Storms, lightning and the tools' lines are the first map's alone, and a tap
 * here does nothing.
 *
 * Each half says which product it draws. This one's name opens the products
 * to choose from, and where its product has no picture it says why instead
 * of drawing another. A mouse over either half puts a crosshair at the same
 * place on the other, and with "Read values" on both read theirs.
 *
 * A chunk of its own, and everything it makes goes with it: its map, its
 * layers, and the WebGL context they are drawn in.
 */
import { onMount, tick } from "svelte";
import { _ } from "svelte-i18n";
import OlMap from "ol/Map";
import type BaseLayer from "ol/layer/Base";
import LayerGroup from "ol/layer/Group";
import VectorLayer from "ol/layer/Vector";
import Attribution from "ol/control/Attribution";
import { unByKey } from "ol/Observable";
import { faChevronDown } from "@fortawesome/free-solid-svg-icons/faChevronDown";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import Crosshair from "./Crosshair.svelte";
import Icon from "./Icon.svelte";
import ProductOptions from "./ProductOptions.svelte";
import ValueReadout from "./ValueReadout.svelte";
import ColumnScaleLine from "./scales/ColumnScaleLine.svelte";
import RadarScaleLine from "./scales/RadarScaleLine.svelte";
import type RadarCapability from "../caps/RadarCapability";
import { BesideRadar } from "../layers/besideRadar";
import { radolanOverlay, releaseOverlay } from "../layers/dwd";
import { labelsOnly, releaseLabels } from "../layers/vector";
import { isColumnEncoding } from "../lib/columnValues";
import { inOrder } from "../lib/LayerManager";
import type { LayerManager } from "../lib/LayerManager";
import { hasOpenModal } from "../lib/modalDialog";
import { DEFAULT_PRODUCT, FORECAST_PRODUCT } from "../lib/observedProduct";
import type { ObservedProduct } from "../lib/observedProduct";
import { radarSite } from "../lib/radarSites";
import { pointerOn } from "../lib/sideBySide";
import { selectedFlightTrack } from "../lib/studio/flightTracks";
import {
  besideDrawn, besideProduct, drawnEncoding, mapBaseLayer, onForecastStep, pointMenuAt, radarProducts, readingValues, sectionAiming,
  sectionPlacing, selectedStorm, siteMode, stormDetails,
} from "../stores";

export let layerManager: LayerManager;
/** Whether this device has a mouse to follow. */
export let mouse: boolean;

const radar = layerManager.getCapability("radar") as RadarCapability;
const first = radar.getMap();
let element: HTMLDivElement;
let second: OlMap | null = null;
let drawing: BesideRadar | null = null;

/** Where the mouse is, in pixels from the corner of whichever map it is over, and over which. */
let pointer: { pixel: [number, number]; over: OlMap } | null = null;
/** The same place on the other map, in the window. */
let across: { x: number; y: number } | null = null;
$: across = pointer && second && placeOn(pointer.over === first ? second : first, pointer.pixel);
function placeOn(map: OlMap, [x, y]: [number, number]) {
  const box = map.getViewport().getBoundingClientRect();
  return { x: box.left + x, y: box.top + y };
}
function follow(map: OlMap): () => void {
  const viewport = map.getViewport();
  const onMove = (event: PointerEvent) => {
    const pixel = pointerOn(map.getEventPixel(event), map.getSize());
    pointer = pixel && { pixel, over: map };
  };
  const onLeave = () => { pointer = null; };
  viewport.addEventListener("pointermove", onMove);
  viewport.addEventListener("pointerleave", onLeave);
  return () => {
    viewport.removeEventListener("pointermove", onMove);
    viewport.removeEventListener("pointerleave", onLeave);
  };
}

/** What marks a place on the first map (the reader's position, how sure it is, the point asked about), of the same features. */
function marks(): BaseLayer[] {
  return first.getLayers().getArray()
    .filter((layer): layer is VectorLayer => layer instanceof VectorLayer
      && (layer.get("kind") ?? layer.getSource()?.get("kind")) === "geolocationPositionLayer")
    .map((layer) => new VectorLayer({ source: layer.getSource()!, style: layer.getStyle(), zIndex: layer.getZIndex() }));
}

/** A layer off the map, with what it holds; a group's, each of them. */
function letGo(map: OlMap, layer: BaseLayer): void {
  map.removeLayer(layer);
  if (layer instanceof LayerGroup) layer.getLayers().forEach((part) => part.dispose());
  layer.dispose();
}

onMount(() => {
  const labels = labelsOnly();
  const reach = radolanOverlay({ networks: true });
  const map = new OlMap({
    target: element,
    view: first.getView(),
    controls: [inOrder(new Attribution({ collapsible: false }))],
    layers: [labels, reach, ...marks()],
  });
  let base: BaseLayer | null = null;
  const unsubscribeBase = mapBaseLayer.subscribe((name) => {
    if (base) letGo(map, base);
    base = layerManager.baseLayerFactory(name);
    map.addLayer(base);
  });
  // Every map gets a new View when the reader lets the maps turn.
  const turned = first.on("change:view", () => map.setView(first.getView()));
  const ignore = [first, map].map(follow);
  second = map;
  drawing = new BesideRadar(map);
  return () => {
    radar.setBeside(null);
    drawing?.destroy();
    drawing = null;
    second = null;
    unByKey(turned);
    ignore.forEach((stop) => stop());
    unsubscribeBase();
    // Off the shared View before it loses its size, which would become the View's.
    map.setView(null);
    map.setTarget(undefined);
    map.removeLayer(labels);
    releaseLabels(labels);
    map.removeLayer(reach);
    releaseOverlay(reach);
    for (const layer of [...map.getLayers().getArray()]) letGo(map, layer);
    map.dispose();
  };
});

$: if (drawing && $besideProduct) radar.setBeside({ radar: drawing, product: $besideProduct });

/** A product by its name; the default by its name among the lowest scans, "Lowest scan" being the EU composite's as well. */
const nameOf = (product: ObservedProduct, t: typeof $_) => t(`chrome.radar_product.${product === DEFAULT_PRODUCT ? `${product}_option` : product}`);
/* What each half draws, as it says. The first's is the radar's own while one is open over it. */
$: site = $siteMode ? (radarSite($siteMode.site)?.name ?? $siteMode.site.toUpperCase()) : null;
$: firstDraws = site ?? nameOf($onForecastStep ? FORECAST_PRODUCT : $radarProducts.drawn, $_);
$: secondDraws = $besideProduct && nameOf($besideProduct, $_);
$: missing = $besideDrawn?.product === $besideProduct ? $besideDrawn?.missing ?? null : null;
/** Its colours, where the player's legend says the other map's; none while it draws nothing. */
$: legend = $besideDrawn && missing === null && (site !== null || $besideDrawn.encoding !== $drawnEncoding) ? $besideDrawn.encoding : null;

let menuOpen = false;
let opener: HTMLButtonElement;
let card: HTMLDivElement;
let options: ProductOptions | undefined;
async function openMenu() {
  menuOpen = !menuOpen;
  if (!menuOpen) return;
  await tick();
  options?.focusShown();
}
function closeMenu(refocus: boolean) {
  menuOpen = false;
  if (refocus) opener.focus();
}
function choose(product: ObservedProduct) {
  besideProduct.set(product);
  closeMenu(true);
}
const close = () => besideProduct.set(null);

/** A press anywhere else closes the menu, as every popup's here. */
function onPress(event: PointerEvent) {
  if (menuOpen && !card.contains(event.target as Node)) closeMenu(false);
}
/* Escape closes the menu, and then the second map, once nothing over the maps
   is what it is for: a dialog, another popup, what the first map's tools are
   being used for, an open storm, a radar (SiteSweepTray). */
function onKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || hasOpenModal()) return;
  if (menuOpen) {
    event.preventDefault();
    closeMenu(true);
    return;
  }
  if (document.querySelector("[aria-haspopup][aria-expanded='true'], [data-closes-on-escape]")) return;
  if ($pointMenuAt || $selectedFlightTrack || $sectionAiming || $sectionPlacing || $siteMode || ($selectedStorm && $stormDetails)) return;
  if ((event.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
  event.preventDefault();
  close();
}
</script>

<svelte:window on:keydown={onKeydown} on:pointerdown|capture={onPress} />

<div class="beside" bind:this={element} role="region" aria-label={$_("tools.beside_map")} on:contextmenu|preventDefault></div>
<div class="divider" aria-hidden="true"></div>

<div class="name first glass" class:away={$pointMenuAt !== null}><span class="product">{firstDraws}</span></div>
<div class="name second glass" bind:this={card}>
  <div class="head">
    <button type="button" class="product" bind:this={opener} aria-haspopup="true" aria-expanded={menuOpen}
      title={$_("tools.beside_choose")} on:click={openMenu}>
      <span>{secondDraws ?? ""}</span>
      <Icon icon={faChevronDown} />
    </button>
    <button type="button" class="close" title={$_("tools.beside_close")} aria-label={$_("tools.beside_close")} on:click={close}>
      <Icon icon={faXmark} />
    </button>
  </div>
  {#if menuOpen && $besideProduct}
    <div class="beside-menu">
      <span class="group-name" id="beside-products">{$_("tools.beside_choose")}</span>
      <ProductOptions bind:this={options} shown={$besideProduct} labelledby="beside-products" onchoose={choose} />
    </div>
  {:else if legend !== null}
    <div class="scale">
      {#if isColumnEncoding(legend)}<ColumnScaleLine encoding={legend} />{:else}<RadarScaleLine />{/if}
    </div>
  {/if}
</div>

{#if missing}
  <p class="missing glass" role="status">
    {$_(`tools.beside_${missing}`)}
  </p>
{/if}

{#if across && mouse}
  <div class="across" style:left={`${across.x}px`} style:top={`${across.y}px`}><Crosshair /></div>
{/if}
{#if $readingValues && second}
  <ValueReadout map={first} {mouse} at={pointer?.pixel ?? null} />
  {#if !missing}<ValueReadout map={second} {mouse} at={pointer?.pixel ?? null} sweeps={false} />{/if}
{/if}

<style>
  /* The right half of the window, as the first map has the left (Map.svelte).
     Before that one in the page, so its buttons, which stay at the window's
     edge, are drawn and pressed over this. */
  .beside {
    position: fixed;
    inset: 0 0 0 50%;
    z-index: var(--mc-z-map);
  }
  .divider {
    position: fixed;
    top: 0;
    bottom: 0;
    left: calc(50% - 1px);
    width: 2px;
    z-index: var(--mc-z-map);
    background: var(--mc-glass-edge);
    box-shadow: 0 0 0 0.5px var(--mc-hairline), 0 0 6px rgba(0, 0, 0, 0.25);
    pointer-events: none;
  }

  /* Either side of the line between the maps, under what stands at the top
     in the window's middle: clear of the rail on the left, and of the
     buttons and an open storm's panel on the right. */
  .name {
    position: fixed;
    top: calc(var(--mc-top-stack) + var(--mc-control-lg) + var(--mc-gutter));
    z-index: var(--mc-z-chrome);
    box-sizing: border-box;
    border-radius: 18px;
    color: var(--mc-text);
    font: 600 13px/1.25 var(--mc-font);
  }
  .first {
    right: calc(50% + var(--mc-gutter));
    max-width: calc(50vw - var(--mc-rail-room, 0px) - 3 * var(--mc-gutter));
    padding: 9px 14px;
    pointer-events: none;
    transition: opacity var(--mc-motion-fast);
  }
  .first.away { opacity: 0; }
  .second {
    left: calc(50% + var(--mc-gutter));
    max-width: min(300px, calc(50vw - 2 * var(--mc-gutter) - var(--mc-control-lg) - 2 * var(--mc-gutter)));
    display: flex;
    flex-direction: column;
    max-height: calc(100vh - var(--mc-top-stack) - var(--mc-control-lg) - 3 * var(--mc-gutter)
      - max(var(--bottom-toolbar-height, 0px), var(--mc-safe-bottom)));
  }
  .head { display: flex; align-items: center; flex: none; padding: 2px; }
  .head button {
    display: flex;
    align-items: center;
    min-height: 32px;
    border: 0;
    border-radius: 16px;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: background-color var(--mc-motion-fast);
  }
  .head button:hover { background: var(--mc-tint-hover); }
  .head button:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  .head .product { flex: 1; gap: 8px; padding: 0 12px; }
  .head .product span { flex: 1; }
  .head .product :global(svg) { flex: none; width: 10px; height: 10px; }
  .head .close { flex: none; justify-content: center; width: 32px; padding: 0; color: var(--mc-text-2); }
  .head .close :global(svg) { width: 13px; height: 13px; }
  .scale { width: 260px; max-width: 100%; box-sizing: border-box; padding: 2px 14px 6px; }
  /* Too narrow for the words beside the player's pictograms, in any language. */
  .scale :global(.legendLabel) { display: none; }
  .beside-menu {
    width: 260px;
    max-width: 100%;
    box-sizing: border-box;
    min-height: 0;
    padding: 0 10px 10px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }

  .missing {
    position: fixed;
    top: 45%;
    left: 75%;
    z-index: var(--mc-z-chrome);
    max-width: min(280px, 40vw);
    margin: 0;
    padding: 10px 16px;
    transform: translateX(-50%);
    border-radius: var(--mc-radius-card);
    color: var(--mc-text);
    font: 600 13px/1.35 var(--mc-font);
    text-align: center;
    pointer-events: none;
  }

  .across {
    position: fixed;
    z-index: var(--mc-z-chrome);
    width: 0;
    height: 0;
    pointer-events: none;
  }
</style>
