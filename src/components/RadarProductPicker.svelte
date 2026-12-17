<script lang="ts">
/**
 * Which product the radar map's observed frames are drawn from, picked here,
 * with how old each one's newest scan is (lib/observedProduct.ts).
 *
 * Two faces of one control. In the scale line it is the legend's caption: the
 * chosen product and its age. On a phone, where that caption has no room, it
 * is a pill with a radar dish, the product's short name and its age. The age
 * is the radar's "last updated": there is no other. Where there is no scale
 * line at all (the player below the desktop's width, and the apps'), it is
 * the pill on its own.
 * Either opens the same menu above the tray.
 *
 * In a past window it names the product alone: how long ago the newest scan
 * was is the live radar's age, and says nothing of the window's.
 *
 * The reflectivity at a height is one row, whichever height, with the
 * heights in a segmented control under it: picking the row draws the height
 * last picked (`DEFAULT_CAPPI_HEIGHT` at first) and closes the menu, as any
 * choice does; picking a height draws it and leaves the menu open, so the
 * heights can be gone through one after another.
 *
 * On a forecast step it shows the forecast's product and opens nothing: WN
 * is the forecast whatever was picked (FORECAST_PRODUCT). The choice itself
 * is left as it was, so it is back the moment the player is on the present
 * or the past again.
 *
 * On a phone everything but the menu and its control is blurred while it is
 * open: the menu is the one thing to read, and a tap anywhere else closes
 * it, as does its close disc. The control lives in the tray, under the blur
 * whatever its z-index, so a twin of it is drawn over the blur in its place.
 *
 * The menu is moved to <body>: the tray clips what overflows it, and a
 * backdrop filter on any ancestor would position a fixed child against that
 * ancestor rather than the window. The explainer its "?" opens
 * (RadarExplainer.svelte) is App.svelte's (`radarExplainerOpen`): the
 * sheet it is on a phone hides the tray, and with it this control.
 */
import { onDestroy, tick } from "svelte";
import { fade } from "svelte/transition";
import { _, locale } from "svelte-i18n";
import { faChevronUp } from "@fortawesome/free-solid-svg-icons/faChevronUp";
import { faCircleQuestion } from "@fortawesome/free-solid-svg-icons/faCircleQuestion";
import { faSatelliteDish } from "@fortawesome/free-solid-svg-icons/faSatelliteDish";
import CloseDisc from "./CloseDisc.svelte";
import Icon from "./Icon.svelte";
import Segmented from "./Segmented.svelte";
import { archiveWindow, onForecastStep, radarExplainerOpen, radarProducts, siteMode, siteSweepView, smallScreen } from "../stores";
import { radarSite } from "../lib/radarSites";
import { hideNativeControls } from "../lib/nativeBridge";
import { topStackPx } from "../lib/safeArea";
import {
  CAPPI_HEIGHTS_KM, DEFAULT_CAPPI_HEIGHT, FORECAST_PRODUCT, PRODUCT_GROUPS, ageSpan, cappiAt, fallsBehind, heightOf,
} from "../lib/observedProduct";
import type { CappiHeight, ObservedProduct, ScanRange } from "../lib/observedProduct";

/** `adaptive`: the caption, but the pill on a phone. */
export let variant: "caption" | "pill" | "adaptive" = "caption";

/** Space kept between the menu and the window's edges, and above the control. */
const MARGIN = 8;

let open = false;
let trigger: HTMLButtonElement;
let twinButton: HTMLButtonElement | undefined;
let menu: HTMLDivElement | undefined;
let left = 0;
let bottom = 0;
/** Set on a phone (`show`); else the stylesheet's. */
let width: number | null = null;
let maxHeight: number | null = null;
/** Where the control is, and the sizes its placer gave it, for its twin over the blur. */
let twin: { left: number; top: number; width: number; height: number; vars: string } | null = null;
const PILL_VARS = ["--picker-pill-h", "--picker-pill-pad"];

/** Narrower than this, the menu takes the width beside the map's buttons rather than its own. */
const PHONE_WIDTH = 520;

/** Where the map's own buttons are (zoom, locate, rotate, layers): what the menu must not run under. */
function mapButtons(): DOMRect[] {
  return [...document.querySelectorAll<HTMLElement>(".ol-control:not(.ol-attribution):not(.ol-hidden), .lsToggle")]
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0);
}

/* The apps' buttons float down the right edge, outside the page, so
   `mapButtons` cannot keep the menu clear of them: they go while it is up. */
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

/** The ages are minutes: a tick a quarter of one keeps them honest. */
let nowS = Date.now() / 1000;

/*
 * With one radar open (site mode), the pill is about that radar: its name
 * in place of the product's, and how long ago its sweep on screen was
 * scanned in place of the composites' ages, which say nothing about it.
 */
$: openSite = $siteMode && $siteSweepView?.site.site === $siteMode.site ? $siteMode.site : null;
$: siteName = openSite ? (radarSite(openSite)?.name ?? openSite.toUpperCase()) : null;
$: siteScanned = openSite ? ($siteSweepView?.startedAt ?? $siteSweepView?.scannedAt ?? null) : null;
/** The sweep's own scan time to the second, as the pill's title says it. */
$: siteScannedNote = siteScanned
  ? $_("site.scanned", { values: { time: new Date(siteScanned).toLocaleTimeString($locale ?? undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }) } })
  : null;
function siteAge(iso: string | null, now: number, t = $_): string {
  if (!iso) return t("chrome.radar_product.unavailable");
  const minutes = Math.max(0, Math.round((now - Date.parse(iso) / 1000) / 60));
  return t("chrome.radar_product.age", { values: { minutes } });
}
const clock = setInterval(() => { nowS = Date.now() / 1000; }, 15_000);
onDestroy(() => clearInterval(clock));

$: face = variant === "adaptive" ? ($smallScreen ? "pill" : "caption") : variant;
$: ({ chosen, drawn, scans, ranges } = $radarProducts);
/** The height the heights' row stands for: the one drawn, else the last one picked. */
let lastHeight: CappiHeight = DEFAULT_CAPPI_HEIGHT;
$: if (heightOf(chosen) !== null) lastHeight = heightOf(chosen)!;
$: heights = CAPPI_HEIGHTS_KM.map((km) => ({ value: km, label: $_("chrome.radar_product.height_km", { values: { km } }) }));
$: forecast = $onForecastStep;
/** A past window is open: no age, which would be measured against now. */
$: archived = $archiveWindow !== null;
/** What the control names: the choice, or the forecast's product on its steps. */
$: shown = forecast ? FORECAST_PRODUCT : chosen;
/** The choice has fallen behind, and the default is drawn in its place. */
$: fellBack = !forecast && chosen !== drawn;
$: forecastNote = $_("chrome.radar_product.forecast", { values: { product: $_(`chrome.radar_product.${FORECAST_PRODUCT}`) } });
$: if (forecast && open) close();
$: fellBackNote = $_("chrome.radar_product.fell_back", {
  values: { product: $_(`chrome.radar_product.${chosen}`), fallback: $_(`chrome.radar_product.${drawn}`) },
});

/** How long ago its scans were: one age, or a span where its countries differ. */
function age(product: ObservedProduct, scanRanges: Record<ObservedProduct, ScanRange | null>, now: number, t = $_): string {
  const span = ageSpan(scanRanges[product], now);
  if (span === null) return t("chrome.radar_product.unavailable");
  const [from, to] = span;
  const text = from === to
    ? t("chrome.radar_product.age", { values: { minutes: from } })
    : t("chrome.radar_product.age_span", { values: { from, to } });
  // The menu wraps an age onto two lines: a number keeps its dash and its
  // unit, so it is "6–11 min" over "ago" rather than "6–" over "11 min".
  return text.replace(/–/g, "–\u2060").replace(/(\d) /g, "$1\u00a0");
}

$: siteAgeText = siteAge(siteScanned, nowS, $_);
$: pillProductText = $_(`chrome.radar_product.${shown}_short`);
$: pillAgeText = forecast
  ? $_("chrome.radar_product.forecast_short")
  : fellBack
    ? $_("chrome.radar_product.fell_back_short")
    : !archived
      ? age(chosen, ranges, nowS, $_)
      : "";
$: pillVisibleText = siteName
  ? `${siteName} ${siteAgeText}`
  : (pillAgeText ? `${pillProductText} ${pillAgeText}` : pillProductText);
$: pillFullProduct = forecast
  ? forecastNote
  : fellBack
    ? fellBackNote
    : $_(`chrome.radar_product.${chosen}`);
/* Keep the pill's visible text at the start of its accessible name (WCAG 2.5.3). */
$: pillAriaLabel = (() => {
  if (face !== "pill") return undefined;
  if (siteName) return `${pillVisibleText} — ${$_("chrome.radar_product.choose")}`;
  if (forecast) return `${pillVisibleText} — ${forecastNote}`;
  return pillProductText.toLocaleLowerCase() === pillFullProduct.toLocaleLowerCase()
    ? `${pillVisibleText} — ${$_("chrome.radar_product.choose")}`
    : `${pillVisibleText} (${pillFullProduct}) — ${$_("chrome.radar_product.choose")}`;
})();

async function show() {
  nowS = Date.now() / 1000;
  const rect = trigger.getBoundingClientRect();
  const style = getComputedStyle(trigger);
  // Its laid-out size about its centre, not its box on screen: a tap lands
  // while the press still scales it down, and a twin cut to that box sat a
  // little smaller and off to one side.
  // The computed size keeps the fractions offsetWidth rounds away.
  const offsetWidth = parseFloat(style.width) || trigger.offsetWidth;
  const offsetHeight = parseFloat(style.height) || trigger.offsetHeight;
  twin = {
    left: rect.left + (rect.width - offsetWidth) / 2,
    top: rect.top + (rect.height - offsetHeight) / 2,
    width: offsetWidth,
    height: offsetHeight,
    vars: PILL_VARS.map((name) => `${name}: ${style.getPropertyValue(name)}`).filter((v) => !v.endsWith(": ")).join("; "),
  };
  bottom = window.innerHeight - rect.top + MARGIN;
  left = rect.left;
  // On a phone the buttons are blurred behind it, out of its way, and it
  // takes the window's width: wider than its own, so shorter. Elsewhere it
  // keeps left of the ones down the right edge.
  const buttons = $smallScreen ? [] : mapButtons();
  const rightColumn = Math.min(window.innerWidth, ...buttons.filter((b) => b.left > window.innerWidth / 2).map((b) => b.left));
  const phone = window.innerWidth < PHONE_WIDTH;
  width = phone ? rightColumn - 2 * MARGIN : null;
  maxHeight = null;
  open = true;
  await tick();
  if (!menu) return;
  // Centred on the control and kept left of the buttons, at any width: pushed
  // to the screen's edge instead, a short window put it under them, where it
  // stopped short of the lowest and was left a few rows tall.
  const menuWidth = menu.offsetWidth;
  const centred = rect.left + rect.width / 2 - menuWidth / 2;
  left = Math.max(MARGIN, Math.min(centred, rightColumn - menuWidth - MARGIN));
  // Still under a button, and it stops short of it and scrolls.
  // Under the top chrome, too: the iOS app's status bar blur is over the page (lib/safeArea.ts).
  const ceiling = Math.max(
    MARGIN,
    topStackPx(),
    ...buttons.filter((b) => b.left < left + menuWidth && b.right > left).map((b) => b.bottom + MARGIN),
  );
  if (window.innerHeight - bottom - menu.offsetHeight < ceiling) {
    maxHeight = window.innerHeight - bottom - ceiling;
    await tick();
  }
  // Scrolled to once the menu is cut to its height, not before, when there
  // was nothing to scroll and a choice low in the menu stayed out of sight:
  // its whole group, so the heights under their row show too.
  const checked = menu?.querySelector<HTMLElement>(".option[role='radio'][aria-checked='true']");
  checked?.focus({ preventScroll: true });
  checked?.closest(".group")?.scrollIntoView({ block: "nearest" });
}

function close(refocus = false) {
  open = false;
  // After the update: until then a phone's control is hidden under its twin.
  if (refocus) tick().then(() => trigger?.focus());
}

/** The menu gives way to the explainer, which has its own close. */
async function explain() {
  close();
  await tick();
  trigger?.focus({ preventScroll: true });
  radarExplainerOpen.set(true);
}

function choose(product: ObservedProduct) {
  window.settings.set("radarProduct", product);
  close(true);
}

/** A height, from under the heights' row: drawn, with the menu left open. */
function chooseHeight(km: CappiHeight) {
  window.settings.set("radarProduct", cappiAt(km));
}

/** Anything outside the menu and its control closes it, as a menu does. */
function outside(event: PointerEvent) {
  if (!open) return;
  const target = event.target as Node;
  if (menu?.contains(target) || trigger?.contains(target) || twinButton?.contains(target)) return;
  close();
}

function keydown(event: KeyboardEvent) {
  if (!open || event.defaultPrevented) return;
  if (event.key === "Escape") {
    event.stopPropagation();
    close(true);
    return;
  }
  if (event.key === "Tab" && menu) {
    const focusables = [...menu.querySelectorAll<HTMLElement>(
      "button:not([disabled]):not([tabindex='-1']), [href], [tabindex]:not([tabindex='-1'])",
    )];
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (event.shiftKey && (active === first || !menu.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !menu.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }
}

/** Arrow/Home/End navigation scoped strictly to the product radio buttons. */
function onOptionKey(event: KeyboardEvent) {
  if (event.defaultPrevented) return;
  const items = [...(menu?.querySelectorAll<HTMLElement>(".option[role='radio']") ?? [])];
  const at = items.indexOf(event.currentTarget as HTMLElement);
  if (at === -1 || !items.length) return;
  let next: number;
  if (event.key === "ArrowDown") next = (at + 1) % items.length;
  else if (event.key === "ArrowUp") next = (at + items.length - 1) % items.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = items.length - 1;
  else return;
  event.preventDefault();
  event.stopPropagation();
  items[next]?.focus();
}

function portal(node: HTMLElement) {
  document.body.appendChild(node);
  return { destroy: () => node.remove() };
}
</script>

<svelte:window on:pointerdown={outside} on:keydown={keydown} on:resize={() => close()} />

<button
  bind:this={trigger}
  type="button"
  class={face}
  class:fellBack
  class:forecast
  class:twinned={open && $smallScreen && twin !== null}
  aria-haspopup="dialog"
  aria-expanded={open}
  aria-disabled={forecast}
  title={siteScannedNote ?? (forecast ? forecastNote : fellBack ? fellBackNote : $_("chrome.radar_product.choose"))}
  aria-label={pillAriaLabel}
  on:click={() => (forecast ? undefined : open ? close() : show())}>
  {@render label()}
</button>

{#snippet label()}
  {#if face === "pill" && siteName}
    <Icon icon={faSatelliteDish} />
    <span class="site">{siteName}</span>
    <span class="age">{siteAgeText}</span>
  {:else if face === "pill"}
    <Icon icon={faSatelliteDish} />
    <span>{pillProductText}</span>
    {#if pillAgeText}
      <span class="age">{pillAgeText}</span>
    {/if}
  {:else}
    <span class="name">{$_(`chrome.radar_product.${shown}`)}<Icon icon={faChevronUp} class="chevron" /></span>
    {#if forecast || fellBack || !archived}
      <span class="age">{forecast ? $_("chrome.radar_product.forecast_short") : fellBack ? $_("chrome.radar_product.fell_back_short") : age(chosen, ranges, nowS, $_)}</span>
    {/if}
  {/if}
{/snippet}

{#if open && $smallScreen}
  <div use:portal class="blur" aria-hidden="true" transition:fade={{ duration: 150 }}></div>
  {#if twin}
    <!-- The control, over the blur; the real one, under it, keeps the focus. -->
    <button
      bind:this={twinButton}
      use:portal
      type="button"
      class="{face} twin"
      class:fellBack
      tabindex="-1"
      aria-hidden="true"
      style="{twin.vars}; left: {twin.left}px; top: {twin.top}px; width: {twin.width}px; height: {twin.height}px"
      on:click={() => close(true)}>
      {@render label()}
    </button>
  {/if}
{/if}

{#if open}
  <div
    bind:this={menu}
    use:portal
    class="menu glass glass-strong"
    role="dialog"
    aria-modal="true"
    aria-labelledby="radar-product-title"
    style:left={`${left}px`}
    style:bottom={`${bottom}px`}
    style:width={width === null ? undefined : `${width}px`}
    style:max-height={maxHeight === null ? undefined : `${maxHeight}px`}>
    <div class="heading">
      <span class="title" id="radar-product-title">{$_("chrome.radar_product.title")}</span>
      <button
        type="button"
        class="help"
        title={$_("radar_help.open")}
        aria-label={$_("radar_help.open")}
        on:click={explain}>
        <Icon icon={faCircleQuestion} />
      </button>
      <CloseDisc material="chrome" on:click={() => close(true)} />
    </div>
    <!-- The options scroll inside the card, not the card
         itself: WebKit does not clip a styled scrollbar to its scroller's
         rounded corners. -->
    <div class="options">
      <div class="product-radios" role="radiogroup" aria-labelledby="radar-product-title">
      {#each PRODUCT_GROUPS as { group, products }, i (group)}
        <div class="group" role="group" aria-labelledby={`radar-product-${group}`}>
          <div class="group-heading">
            <span class="group-text">
              <span class="group-name" id={`radar-product-${group}`}>{$_(`chrome.radar_product.group_${group}`)}</span>
              <span class="group-hint">{$_(`chrome.radar_product.group_${group}_hint`)}</span>
            </span>
            <!-- The ages' column heading, once, over the first group. -->
            <!-- How old each product's newest scan is means nothing in a past window. -->
            {#if i === 0 && !archived}
              <span class="column" title={$_("chrome.radar_product.age_hint")}>{$_("chrome.radar_product.age_heading")}</span>
            {/if}
          </div>
          {#if group === "heights"}
            {@const product = cappiAt(lastHeight)}
            <button
              type="button"
              role="radio"
              class="option"
              class:behind={!archived && fallsBehind(product, scans)}
              aria-checked={heightOf(chosen) !== null}
              on:click={() => choose(product)}
              on:keydown={onOptionKey}>
              <span class="check" aria-hidden="true">{heightOf(chosen) !== null ? "✓" : ""}</span>
              <span class="text">
                <span class="name">{$_("chrome.radar_product.cappi_option")}</span>
                <span class="hint">{$_(`chrome.radar_product.${product}_hint`)}</span>
                <span class="grid">{$_("chrome.radar_product.cappi_grid")}</span>
              </span>
              {#if !archived}
                <span class="age" title={$_("chrome.radar_product.age_hint")}>{age(product, ranges, nowS, $_)}</span>
              {/if}
            </button>
          {:else}
            {#each products as product (product)}
              <button
                type="button"
                role="radio"
                class="option"
                class:behind={!archived && fallsBehind(product, scans)}
                aria-checked={product === chosen}
                on:click={() => choose(product)}
                on:keydown={onOptionKey}>
                <span class="check" aria-hidden="true">{product === chosen ? "✓" : ""}</span>
                <span class="text">
                  <span class="name">{$_(`chrome.radar_product.${product}_option`)}</span>
                  <span class="hint">{$_(`chrome.radar_product.${product}_hint`)}</span>
                  <span class="grid">{$_(`chrome.radar_product.${product}_grid`)}</span>
                </span>
                {#if !archived}
                  <span class="age" title={$_("chrome.radar_product.age_hint")}>{age(product, ranges, nowS, $_)}</span>
                {/if}
              </button>
            {/each}
          {/if}
        </div>
      {/each}
      </div>
      <div class="heights">
        <Segmented compact stretch options={heights} value={lastHeight} label={$_("chrome.radar_product.height")}
          on:change={({ detail }) => chooseHeight(detail)} />
      </div>
    {#if fellBack}
      <p class="note">{fellBackNote}</p>
    {/if}
    </div>
  </div>
{/if}

<style>
  button {
    -webkit-tap-highlight-color: transparent;
    cursor: pointer;
  }

  /* The scale line's caption, as it was: two short lines, right-aligned. */
  .caption {
    display: inline-flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 1px;
    margin: -4px -6px;
    padding: 4px 6px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--mc-text-2);
    font: 600 10px/1.2 var(--mc-font);
    text-align: right;
    white-space: nowrap;
    transition: background-color var(--mc-motion-fast);
  }
  .caption:hover { background: var(--mc-tint-hover); }
  .caption:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 0; }
  .caption .name { color: var(--mc-text); }
  .caption :global(.chevron) {
    width: 7px;
    height: 7px;
    margin-left: 4px;
    vertical-align: 1px;
    color: var(--mc-text-2);
  }
  .caption .age { font-variant-numeric: tabular-nums; }
  .caption.fellBack .age { color: var(--mc-orange-ink); }

  /* Where there is no caption: a pill, sized by whoever places it. */
  .pill {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: var(--picker-pill-h, var(--mc-chip-h));
    box-sizing: border-box;
    padding: 0 var(--picker-pill-pad, var(--mc-chip-pad));
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
    box-shadow: var(--mc-chip-edge);
    color: var(--mc-text);
    font: var(--mc-chip-font);
    white-space: nowrap;
    transition: transform var(--mc-motion-fast) var(--mc-ease), background-color var(--mc-motion-fast);
  }
  .pill:hover { background: var(--mc-tint-hover); }
  .pill:active { transform: scale(var(--mc-press)); }
  .pill:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  .pill :global(svg) { width: calc(var(--mc-chip-icon) + 1px); height: calc(var(--mc-chip-icon) + 1px); }
  .pill .age {
    color: var(--mc-text-2);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  .pill.fellBack .age { color: var(--mc-orange-ink); }
  /* A radar's name can be long ("Neuhaus am Rennweg"): cut, not the age. */
  .pill .site {
    min-width: 0;
    max-width: 12em;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* On a forecast step: greyed out, and nothing to open. */
  .forecast {
    opacity: 0.5;
    cursor: default;
  }
  .caption.forecast:hover { background: none; }
  .pill.forecast:hover { background: var(--mc-tint); }
  .pill.forecast:active { transform: none; }

  .menu {
    position: fixed;
    z-index: var(--mc-z-dialog);
    width: min(300px, calc(100vw - 16px));
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 6px;
    border-radius: var(--mc-radius-card);
    box-shadow: var(--mc-glass-ring-lg);
    font-family: var(--mc-font);
  }
  /* Under the menu and over everything else, the tray and its pills too. */
  .blur {
    position: fixed;
    inset: 0;
    z-index: calc(var(--mc-z-dialog) - 1);
    -webkit-backdrop-filter: blur(5px);
    backdrop-filter: blur(5px);
  }
  /* Its twin is over the blur in its place, and the twin's tint is
     see-through: the blurred original under it would ghost the label. */
  .twinned { visibility: hidden; }
  .twin {
    position: fixed;
    z-index: var(--mc-z-dialog);
    box-sizing: border-box;
    margin: 0;
  }
  .options {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .heading {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 4px 4px 10px;
    color: var(--mc-text);
    font: 700 15px/1.3 var(--mc-font);
  }
  /* "How the radar works", in the corner: a tap target of its own size. */
  /* The title, its "?" beside it, and the close disc pushed to the corner
     by its own auto margin. */
  .heading .title { flex: 0 1 auto; min-width: 0; }
  .heading .help { margin-left: -4px; }
  /* Inside the menu's corner: a sheet pulls the disc out to its own edge,
     which on a card this rounded puts it over the curve. */
  .menu .heading :global(button.edge) { margin: 0 0 0 auto; }
  .help {
    display: inline-grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--mc-text-2);
    transition: background-color var(--mc-motion-fast), color var(--mc-motion-fast);
  }
  .help:hover { background: var(--mc-tint-hover); color: var(--mc-accent); }
  .help:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  .help :global(svg) { width: 17px; height: 17px; }
  .group + .group { margin-top: 4px; }
  /* A section of the menu: what its pictures have in common, and over the
     first, what the minutes on the right are. Out at the title's edge rather
     than the options' text, so it reads as a new section. */
  .group-heading {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px 2px;
  }
  .group-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .group-name {
    color: var(--mc-text-2);
    font: 700 11px/1.3 var(--mc-font);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .group-hint { color: var(--mc-text-3); font: 500 11px/1.3 var(--mc-font); }
  .column {
    flex: 0 0 auto;
    max-width: 64px;
    color: var(--mc-text-3);
    font: 600 10px/1.2 var(--mc-font);
    text-align: right;
    cursor: help;
  }
  .option {
    display: grid;
    grid-template-columns: 16px 1fr auto;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 8px 10px;
    border: 0;
    border-radius: var(--mc-radius-inner);
    background: none;
    color: var(--mc-text);
    font-family: var(--mc-font);
    text-align: left;
  }
  .option:hover { background: var(--mc-tint-hover); }
  .option:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  .check { color: var(--mc-accent); font: 700 13px/1 var(--mc-font); }
  .text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .option .name { font: 600 14px/1.25 var(--mc-font); }
  .option .hint { color: var(--mc-text-2); font: 500 12px/1.3 var(--mc-font); }
  .option .grid {
    color: var(--mc-text-3);
    font: 500 11px/1.3 var(--mc-font);
    font-variant-numeric: tabular-nums;
  }
  /* Wrapped at its words, "1–9 min" over "ago", so the column stays narrow
     and the text beside it gets the width. */
  .option .age {
    max-width: 4.6em;
    color: var(--mc-text-2);
    font: 600 12px/1.25 var(--mc-font);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .option.behind .age { color: var(--mc-orange-ink); }
  /* Under the heights' row, in line with its text. */
  .heights { padding: 0 10px 6px 34px; }
  .note {
    margin: 4px 10px 6px;
    color: var(--mc-orange-ink);
    font: 500 12px/1.35 var(--mc-font);
  }
</style>
