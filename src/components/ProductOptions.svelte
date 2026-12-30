<script lang="ts">
/**
 * Every radar product as a button, by its group: the tool rail's own list
 * (RailProducts), and the second map's when two are side by side (BesideMap).
 *
 * The lowest scans and the column maxima are rows, as their names are words.
 * The echo tops, VIL and the heights are numbers and short, so they stand
 * four to a line. Their tooltips say what each is and how old. The buttons'
 * look is the rail's, for all its parts (ToolRail).
 */
import { onDestroy } from "svelte";
import { _ } from "svelte-i18n";
import { archiveWindow, radarProducts } from "../stores";
import { PRODUCT_GROUPS, ageText, echoTopOf, fallsBehind, heightOf } from "../lib/observedProduct";
import type { ObservedProduct, ProductGroup } from "../lib/observedProduct";

/** The product that is drawn. */
export let shown: ObservedProduct;
/** Greyed, and none of them picked. */
export let disabled = false;
/** What the list is called: the id of the element that says so. */
export let labelledby: string;
export let onchoose: (product: ObservedProduct) => void;

/** The ages are minutes: a tick a quarter of one keeps them honest. */
let nowS = Date.now() / 1000;
const clock = setInterval(() => { nowS = Date.now() / 1000; }, 15_000);
onDestroy(() => clearInterval(clock));

$: ({ scans, ranges } = $radarProducts);
$: archived = $archiveWindow !== null;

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

/* One stop for Tab, the chosen product, and the arrows between them all, as a
   radio group has. An arrow moves the focus and picks nothing: each product
   is a set of tiles to load. */
let list: HTMLDivElement;
let focused: ObservedProduct | null = null;
$: stop = focused ?? shown;
/** Put the focus on the product that is drawn. */
export function focusShown() {
  list.querySelector<HTMLElement>("[aria-checked='true']")?.focus();
}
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

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div class="list" class:disabled bind:this={list} role="radiogroup" aria-labelledby={labelledby} aria-disabled={disabled}
  on:keydown={onKey} on:focusout={onFocusOut}>
  {#each PRODUCT_GROUPS as { group, products } (group)}
    <div class="group" role="group" aria-labelledby={`${labelledby}-${group}`}>
      <span class="group-name" id={`${labelledby}-${group}`} title={$_(`chrome.radar_product.group_${group}_hint`)}>
        {$_(`chrome.radar_product.group_${group}`)}
      </span>
      <div class="options" class:line={inLine(group)}>
        {#each products as product (product)}
          <button type="button" role="radio" class="option" class:behind={!archived && fallsBehind(product, scans)}
            aria-checked={product === shown} aria-disabled={disabled} tabindex={product === stop ? 0 : -1}
            aria-label={inLine(group) ? $_(`chrome.radar_product.${product}`) : undefined}
            title={tip(product, archived ? null : ageText(ranges[product], nowS, $_), $_)}
            on:focus={() => { focused = product; }} on:click={() => { if (!disabled) onchoose(product); }}>{label(product, $_)}</button>
        {/each}
      </div>
    </div>
  {/each}
</div>

<style>
  .disabled { opacity: 0.5; }
</style>
