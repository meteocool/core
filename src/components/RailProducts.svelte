<script lang="ts">
/**
 * The radar's products in the tool rail (ToolRail): every one of them in
 * sight, one press from the map, where the player's own control
 * (RadarProductPicker) has them in a menu. That menu says what each is and
 * how old; here there is room for the names, so the rest is their tooltips
 * (ProductOptions), and the age is the chosen one's alone.
 *
 * On a forecast step they are greyed, and the forecast's product is the
 * chosen one: it is that whatever was picked (FORECAST_PRODUCT).
 */
import { onDestroy } from "svelte";
import { _ } from "svelte-i18n";
import { faCircleQuestion } from "@fortawesome/free-solid-svg-icons/faCircleQuestion";
import Icon from "./Icon.svelte";
import ProductOptions from "./ProductOptions.svelte";
import { archiveWindow, onForecastStep, radarExplainerOpen, radarProducts, siteMode } from "../stores";
import { FORECAST_PRODUCT, ageText } from "../lib/observedProduct";
import type { ObservedProduct } from "../lib/observedProduct";

/** The ages are minutes: a tick a quarter of one keeps them honest. */
let nowS = Date.now() / 1000;
const clock = setInterval(() => { nowS = Date.now() / 1000; }, 15_000);
onDestroy(() => clearInterval(clock));

$: ({ chosen, drawn, ranges } = $radarProducts);
$: forecast = $onForecastStep;
$: archived = $archiveWindow !== null;
$: shown = forecast ? FORECAST_PRODUCT : chosen;
/** The choice has fallen behind, and the default is drawn in its place. */
$: fellBack = !forecast && chosen !== drawn;
$: note = forecast
  ? $_("chrome.radar_product.forecast", { values: { product: $_(`chrome.radar_product.${FORECAST_PRODUCT}`) } })
  : fellBack
    ? $_("chrome.radar_product.fell_back", {
      values: { product: $_(`chrome.radar_product.${chosen}`), fallback: $_(`chrome.radar_product.${drawn}`) },
    })
    : null;
/** How old the map's picture is, which on a forecast step or in a past window says nothing. */
$: age = forecast || archived ? null : ageText(ranges[drawn], nowS, $_);

/** Draw it. A single radar's sweep is drawn over them all, so one that is open goes. */
function choose(product: ObservedProduct) {
  siteMode.set(null);
  window.settings.set("radarProduct", product);
}
</script>

<div class="products">
  <div class="heading">
    <span class="title" id="rail-products">{$_("chrome.radar_product.title")}</span>
    <button type="button" class="help" title={$_("radar_help.open")} aria-label={$_("radar_help.open")}
      on:click={() => radarExplainerOpen.set(true)}>
      <Icon icon={faCircleQuestion} />
    </button>
    {#if age}<span class="age" title={$_("chrome.radar_product.age_hint")}>{age}</span>{/if}
  </div>
  {#if note}<p class="note" class:behind={fellBack}>{note}</p>{/if}
  <ProductOptions {shown} disabled={forecast} labelledby="rail-products" onchoose={choose} />
</div>

<style>
  .products { padding: 0 6px 8px; }
  .heading {
    display: flex;
    align-items: center;
    gap: 2px;
    min-height: 30px;
    padding: 0 4px;
    color: var(--mc-text);
    font: 700 13px/1.25 var(--mc-font);
  }
  .age {
    margin-left: auto;
    color: var(--mc-text-2);
    font: 500 11px/1.25 var(--mc-font);
    font-variant-numeric: tabular-nums;
    text-align: right;
    cursor: help;
  }
  .help {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--mc-text-2);
    cursor: pointer;
  }
  .help:hover { background: var(--mc-tint-hover); color: var(--mc-accent); }
  .help:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  .help :global(svg) { width: 14px; height: 14px; }
  .note {
    margin: 0 4px 4px;
    color: var(--mc-text-2);
    font: 500 11px/1.35 var(--mc-font);
  }
  .note.behind { color: var(--mc-orange-ink); }
</style>
