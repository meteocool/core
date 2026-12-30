<script lang="ts">
/**
 * The radar's products in the tool rail (ToolRail): every one of them in
 * sight, one press from the map, where the player's own control
 * (RadarProductPicker) has them in a menu. That menu says what each is and
 * how old; here there is room for the names, so the rest is their tooltips,
 * and the age is the chosen one's alone.
 *
 * The lowest scans and the column maxima are rows, as their names are words.
 * The echo tops, VIL and the heights are numbers and short, so they stand
 * four to a line. The buttons' look is the rail's, for all its parts.
 *
 * On a forecast step they are greyed, and the forecast's product is the
 * chosen one: it is that whatever was picked (FORECAST_PRODUCT).
 */
import { onDestroy } from "svelte";
import { _ } from "svelte-i18n";
import { faCircleQuestion } from "@fortawesome/free-solid-svg-icons/faCircleQuestion";
import Icon from "./Icon.svelte";
import { archiveWindow, onForecastStep, radarExplainerOpen, radarProducts, siteMode } from "../stores";
import { FORECAST_PRODUCT, PRODUCT_GROUPS, ageText, echoTopOf, fallsBehind, heightOf } from "../lib/observedProduct";
import type { ObservedProduct, ProductGroup } from "../lib/observedProduct";

/** The ages are minutes: a tick a quarter of one keeps them honest. */
let nowS = Date.now() / 1000;
const clock = setInterval(() => { nowS = Date.now() / 1000; }, 15_000);
onDestroy(() => clearInterval(clock));

$: ({ chosen, drawn, scans, ranges } = $radarProducts);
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

/** Whether a group's products are named by a number, and so stand in a line. */
const inLine = (group: ProductGroup): boolean => group === "tops" || group === "heights";

/** What a product's button reads: its number, where it has one, else its name in its group. */
function label(product: ObservedProduct, t = $_): string {
  const dbz = echoTopOf(product);
  if (dbz !== null) return `${dbz} dBZ`;
  const km = heightOf(product);
  if (km !== null) return t("chrome.radar_product.height_km", { values: { km } });
  return t(`chrome.radar_product.${product}_option`);
}
/** What it is, and how old, for its tooltip. */
function tip(product: ObservedProduct, age: string | null, t = $_): string {
  const hint = t(`chrome.radar_product.${product}_hint`);
  return age === null ? hint : `${hint}\n${age}`;
}

/** Draw it. A single radar's sweep is drawn over them all, so one that is open goes. */
function choose(product: ObservedProduct) {
  if (forecast) return;
  siteMode.set(null);
  window.settings.set("radarProduct", product);
}

/* One stop for Tab, the chosen product, and the arrows between them all, as a
   radio group has. An arrow moves the focus and picks nothing: each product
   is a set of tiles to load. */
let list: HTMLDivElement;
let focused: ObservedProduct | null = null;
$: stop = focused ?? shown;
function onKey(event: KeyboardEvent) {
  const items = [...list.querySelectorAll<HTMLElement>("[role='radio']")];
  const at = items.indexOf(event.target as HTMLElement);
  if (at === -1 || event.altKey || event.ctrlKey || event.metaKey) return;
  let next: number;
  if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (at + 1) % items.length;
  else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (at + items.length - 1) % items.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = items.length - 1;
  else return;
  // Not the player's, which steps through the timeline with the same keys.
  event.preventDefault();
  event.stopPropagation();
  items[next].focus();
}
function onFocusOut(event: FocusEvent) {
  if (!list.contains(event.relatedTarget as Node | null)) focused = null;
}
</script>

<div class="products" class:forecast>
  <div class="heading">
    <span class="title" id="rail-products">{$_("chrome.radar_product.title")}</span>
    <button type="button" class="help" title={$_("radar_help.open")} aria-label={$_("radar_help.open")}
      on:click={() => radarExplainerOpen.set(true)}>
      <Icon icon={faCircleQuestion} />
    </button>
    {#if age}<span class="age" title={$_("chrome.radar_product.age_hint")}>{age}</span>{/if}
  </div>
  {#if note}<p class="note" class:behind={fellBack}>{note}</p>{/if}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div class="list" bind:this={list} role="radiogroup" aria-labelledby="rail-products" aria-disabled={forecast}
    on:keydown={onKey} on:focusout={onFocusOut}>
    {#each PRODUCT_GROUPS as { group, products } (group)}
      <div class="group" role="group" aria-labelledby={`rail-products-${group}`}>
        <span class="group-name" id={`rail-products-${group}`} title={$_(`chrome.radar_product.group_${group}_hint`)}>
          {$_(`chrome.radar_product.group_${group}`)}
        </span>
        <div class="options" class:line={inLine(group)}>
          {#each products as product (product)}
            <button type="button" role="radio" class="option" class:behind={!archived && fallsBehind(product, scans)}
              aria-checked={product === shown} aria-disabled={forecast} tabindex={product === stop ? 0 : -1}
              aria-label={inLine(group) ? $_(`chrome.radar_product.${product}`) : undefined}
              title={tip(product, archived ? null : ageText(ranges[product], nowS, $_), $_)}
              on:focus={() => { focused = product; }} on:click={() => choose(product)}>{label(product, $_)}</button>
          {/each}
        </div>
      </div>
    {/each}
  </div>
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
  .forecast .list { opacity: 0.5; }
</style>
