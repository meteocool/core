<script lang="ts">
/**
 * The radar map's tools, down the left edge of a screen with room for them
 * (lib/toolRail.ts): how the radar is drawn (RailLook), and under that a
 * cross-section, measuring, reading values off the map, a single radar's own
 * sweeps, the lightning and the rain's motion. Two more are built and not
 * offered yet (features.ts): the products, all of them in sight
 * (RailProducts), and a second map beside this one. What a phone has of this
 * it has in places a reader has to know of (a long press, a radar's mark, the
 * settings); a wide screen has the room to say what there is.
 *
 * With a storm selected the tools are about it: the cross-section goes
 * through it, and the radar is the one nearest it. With none, the reader taps
 * out the section's line, and the radar is the one nearest the middle of the
 * map.
 *
 * Lightning takes the map to the nearest strikes, on screen or not far off
 * it, and is greyed while there are none.
 *
 * A tool that is on is pressed, and pressed again it is off. The rail folds
 * to a pill with its name, which is kept (`toolRailOpen`). What it does to
 * the map goes with it: without the rail nothing would say why there is less
 * rain on it, or how to put a measured line away.
 *
 * Under the logo on the web. In the apps it starts under their own buttons,
 * which float over the page's top corners. It ends above whatever stands on
 * the tray; where that leaves it too little what is over the tools scrolls, and
 * they stay in sight. The point menu may open where the rail is, so the
 * rail goes while that is up, as the apps' buttons do.
 */
import { onDestroy } from "svelte";
import { _, locale } from "svelte-i18n";
import type { IconDefinition } from "@fortawesome/fontawesome-common-types";
import { faAnglesRight } from "@fortawesome/free-solid-svg-icons/faAnglesRight";
import { faBolt } from "@fortawesome/free-solid-svg-icons/faBolt";
import { faChartArea } from "@fortawesome/free-solid-svg-icons/faChartArea";
import { faChevronDown } from "@fortawesome/free-solid-svg-icons/faChevronDown";
import { faChevronUp } from "@fortawesome/free-solid-svg-icons/faChevronUp";
import { faCrosshairs } from "@fortawesome/free-solid-svg-icons/faCrosshairs";
import { faRulerHorizontal } from "@fortawesome/free-solid-svg-icons/faRulerHorizontal";
import { faTableColumns } from "@fortawesome/free-solid-svg-icons/faTableColumns";
import { faTowerBroadcast } from "@fortawesome/free-solid-svg-icons/faTowerBroadcast";
import Icon from "./Icon.svelte";
import RailLook from "./RailLook.svelte";
import RailProducts from "./RailProducts.svelte";
import {
  archiveWindow, besideProduct, echoFloor, mapView, measureLine, measuring, motionLayerVisible, openHintCount, openStripCount, pointMenuAt, radarFloor,
  radarStrength, readingValues, sectionAiming, sectionLine, sectionPlacing, selectedStorm, siteMode, strikesNear, toolRailOpen,
} from "../stores";
import { FEATURES } from "../features";
import { networkAt } from "../layers/networkAt";
import { drawsFrames } from "../layers/radarFrames";
import { shownIn } from "../lib/archive";
import { toggleBeside } from "../lib/besideMap";
import { DeviceDetect as dd } from "../lib/DeviceDetect";
import { clearMeasure, startMeasure } from "../lib/MeasureManager";
import { arrivalText } from "../lib/measuredArrival";
import { measuredArrival } from "../lib/measuredStorm";
import { hasOpenModal } from "../lib/modalDialog";
import { openNearestRadar } from "../lib/openRadar";
import { radarSite } from "../lib/radarSites";
import { windowHasSections } from "../lib/section";
import { closeSection, startSection } from "../lib/SectionManager";
import { splitFits } from "../lib/sideBySide";
import { positionOf } from "../lib/stormSelection";
import { reportToast } from "../lib/Toast";
import { railFits, railTools } from "../lib/toolRail";
import type { RailTool } from "../lib/toolRail";

/** Take the map to the nearest strikes: App has the map and the strikes. */
export let onLightning: () => void;

const inApp = dd.isApp();
const readable = drawsFrames();
let innerWidth = window.innerWidth;
let innerHeight = window.innerHeight;
$: fits = railFits(innerWidth, innerHeight, inApp);

/** Everything the rail alone turns on or off, as the map is without it. */
function putBack() {
  radarFloor.set(null);
  radarStrength.set(1);
  readingValues.set(false);
  clearMeasure();
  besideProduct.set(null);
}
$: if (!fits) putBack();
$: twoFit = FEATURES.sideBySide && splitFits(innerWidth, innerHeight, inApp);
$: if (!twoFit) besideProduct.set(null);
onDestroy(putBack);

$: tools = railTools({
  sectionsKept: windowHasSections($archiveWindow, Date.now()),
  unitedStates: $mapView !== null && networkAt($mapView.lat, $mapView.lon) === "us",
  readable,
  twoFit,
});

$: slicing = $sectionAiming || $sectionPlacing !== null || $sectionLine !== null;
$: openSite = $siteMode ? (radarSite($siteMode.site)?.name ?? $siteMode.site.toUpperCase()) : null;
/** The arrows are the newest rain's: a past window has none. */
$: motionKept = shownIn($archiveWindow, "motion");

function fold() {
  window.settings.set("toolRailOpen", !$toolRailOpen);
}

function section() {
  if (slicing) closeSection();
  else startSection($selectedStorm);
}

function measure() {
  if ($measuring || $measureLine) clearMeasure();
  else startMeasure();
}
/** Escape calls a line off while it is being placed, as it does a cross-section's (SectionHint). */
function onKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || !$measuring || event.defaultPrevented || hasOpenModal()) return;
  // A menu over the map goes first.
  if (document.querySelector("[aria-haspopup][aria-expanded='true']")) return;
  event.preventDefault();
  clearMeasure();
}

/** Looking up which radar is nearest; a second press meanwhile asks nothing. */
let finding = false;
async function radar() {
  if ($siteMode) {
    siteMode.set(null);
    return;
  }
  if (finding) return;
  const storm = $selectedStorm && positionOf($selectedStorm);
  const [lon, lat] = storm ?? [$mapView?.lon, $mapView?.lat];
  if (lon === undefined || lat === undefined) return;
  finding = true;
  const opened = await openNearestRadar(lat, lon).finally(() => { finding = false; });
  if (!opened) reportToast($_("tools.radar_none"));
}

/** The rail's room at the left of the map, for what else stands under the logo (ChaseTeamPanel). */
let width = 0;
$: document.documentElement.style.setProperty("--mc-rail-room", fits && width ? `calc(${width}px + var(--mc-gutter))` : "0px");
onDestroy(() => document.documentElement.style.removeProperty("--mc-rail-room"));

/** One of the rail's tools as it is drawn. */
interface Tile {
  icon: IconDefinition;
  label: string;
  /** What it says under its name just now. */
  now?: string | null;
  hint?: string;
  /** Whether it is on; left out for one that only does something. */
  pressed?: boolean;
  /** Greyed, as there is nothing for it to do. */
  off?: boolean;
  busy?: boolean;
  press: () => void;
}
let tiles: Record<RailTool, Tile>;
$: tiles = {
  section: { icon: faChartArea, label: $_("point_menu_section"), hint: $_("point_menu_section_sub"), pressed: slicing, press: section },
  measure: {
    icon: faRulerHorizontal, label: $_("tools.measure"), hint: $_("tools.measure_sub"),
    now: $measuring ? $_($measuring === "from" ? "tools.measure_from" : "tools.measure_to")
      : $measuredArrival && arrivalText($measuredArrival, $_, $locale),
    pressed: $measuring !== null || $measureLine !== null, press: measure,
  },
  inspect: {
    icon: faCrosshairs, label: $_("tools.inspect"), hint: $_("tools.inspect_sub"),
    pressed: $readingValues, press: () => readingValues.update((on) => !on),
  },
  beside: { icon: faTableColumns, label: $_("tools.beside"), hint: $_("tools.beside_sub"), pressed: $besideProduct !== null, press: toggleBeside },
  radar: {
    icon: faTowerBroadcast, label: $_("tools.radar"), hint: $_("tools.radar_sub"),
    now: openSite, pressed: openSite !== null, busy: finding, press: radar,
  },
  lightning: {
    icon: faBolt, label: $_("storm.key.lightning"), now: $_($strikesNear ? "tools.lightning_go" : "tools.lightning_none"),
    off: !$strikesNear, press: onLightning,
  },
  motion: {
    icon: faAnglesRight, label: $_("chrome.playback.motion"), hint: $_(motionKept ? "tools.motion_sub" : "chrome.archive.no_past"),
    pressed: $motionLayerVisible && motionKept, off: !motionKept, press: () => motionLayerVisible.update((on) => !on),
  },
};
</script>

<svelte:window bind:innerWidth bind:innerHeight on:keydown={onKeydown} />

{#if fits}
  <div class="column" class:in-app={inApp} class:away={$pointMenuAt !== null}
    style:--open-strips={$openStripCount} style:--open-hints={$openHintCount}>
    <div class="tool-rail glass" class:folded={!$toolRailOpen} bind:offsetWidth={width} role="group" aria-label={$_("tools.title")}>
      <button type="button" class="fold" aria-expanded={$toolRailOpen} on:click={fold}>
        <span>{$_("tools.title")}</span>
        {#if !$toolRailOpen && $echoFloor !== null}<span class="floor">≥ {$echoFloor} dBZ</span>{/if}
        <Icon icon={$toolRailOpen ? faChevronUp : faChevronDown} />
      </button>
      {#if $toolRailOpen}
        <div class="products">
          {#if FEATURES.railProducts}<RailProducts />{/if}
          <RailLook />
        </div>
        <div class="tools">
          {#each tools as tool (tool)}
            {@const { icon, label, now, hint, pressed, off = false, busy = false, press } = tiles[tool]}
            <button type="button" class="tool" aria-pressed={pressed} aria-disabled={off} aria-busy={busy} title={hint}
              data-closes-on-escape={tool === "measure" && $measuring ? "" : undefined}
              on:click={() => { if (!off) press(); }}>
              <span class="icon"><Icon {icon} /></span>
              <span class="what">
                <span class="label">{label}</span>
                {#if now}<span class="now">{now}</span>{/if}
              </span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* The room the rail has: from under the logo to over whatever stands on
     the tray, as the hints over it are placed (SectionHint); the player's own
     height until the tray has been measured. It takes no presses itself, so
     the map beside and under a short rail is the map's. */
  .column {
    position: absolute;
    z-index: var(--mc-z-chrome);
    top: calc(var(--mc-top-stack) + var(--mc-control-lg) + var(--mc-gutter));
    bottom: calc(
      max(var(--bottom-toolbar-height, calc(var(--mc-tray-bottom) + var(--mc-player-h))), var(--mc-safe-bottom))
      + var(--mc-tray-gap) + var(--mc-float-stack)
      + var(--open-strips, 0) * (var(--mc-strip-h) + var(--mc-tray-gap))
      + var(--open-hints, 0) * (var(--mc-hint-h) + var(--mc-tray-gap))
    );
    left: calc(var(--mc-gutter) + var(--mc-safe-left));
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    pointer-events: none;
    transition: opacity var(--mc-motion-fast), visibility 0s;
  }
  /* The apps' logo and the buttons under it, which the page cannot see. */
  .column.in-app { top: calc(var(--mc-safe-top) + 200px); }
  .column.away {
    opacity: 0;
    visibility: hidden;
    transition: opacity var(--mc-motion-fast), visibility 0s linear var(--mc-motion-fast);
  }

  .tool-rail {
    display: flex;
    flex-direction: column;
    width: 260px;
    max-height: 100%;
    box-sizing: border-box;
    padding: 4px;
    border-radius: var(--mc-radius-card);
    pointer-events: auto;
  }
  .tool-rail.folded {
    width: auto;
    padding: 0;
    border-radius: var(--mc-radius-pill);
  }

  .fold {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 32px;
    padding: 0 10px;
    border: 0;
    border-radius: calc(var(--mc-radius-card) - 4px);
    background: none;
    color: var(--mc-text-2);
    font: 700 12px/1.25 var(--mc-font);
    text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: background-color var(--mc-motion-fast), color var(--mc-motion-fast);
  }
  .folded .fold {
    min-height: 36px;
    padding: 0 14px;
    border-radius: inherit;
    color: var(--mc-text);
    font-size: 13px;
  }
  .fold:hover { background: var(--mc-tint-hover); color: var(--mc-text); }
  .fold:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  .fold span:first-child { flex: 1; }
  .fold .floor { color: var(--mc-accent); font-variant-numeric: tabular-nums; }
  .fold :global(svg) { flex: none; width: 10px; height: 10px; }

  /* Too little room is taken from what is over the tools, and only once that
     has none left from them. */
  .products, .tools {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
  .products { flex: 0 1 auto; }
  .tools {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px;
    flex: 0 0.001 auto;
    padding-top: 4px;
    border-top: 0.5px solid var(--mc-hairline);
  }

  .tool {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    min-height: 42px;
    margin: 0;
    padding: 4px 4px 4px 5px;
    border: 0;
    border-radius: calc(var(--mc-radius-card) - 4px);
    background: none;
    color: var(--mc-text);
    font-family: var(--mc-font);
    text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: background-color var(--mc-motion-fast), color var(--mc-motion-fast);
  }
  .tool:hover { background: var(--mc-tint-hover); }
  .tool:active { background: var(--mc-tint-active); }
  .tool:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  .tool .icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 50%;
    background: var(--mc-accent-tint);
    color: var(--mc-accent);
    font-size: 13px;
  }
  .tool .what {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .tool .label {
    font: 600 12.5px/1.15 var(--mc-font);
    letter-spacing: -0.015em;
    overflow-wrap: anywhere;
    hyphens: auto;
  }
  .tool .now {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    color: var(--mc-text-2);
    font: 500 10.5px/1.2 var(--mc-font);
  }
  /* On: its disc filled, as a switch that is on. */
  .tool[aria-pressed="true"] { color: var(--mc-accent); }
  .tool[aria-pressed="true"] .icon { background: var(--mc-accent); color: #fff; }
  .tool[aria-disabled="true"] { opacity: 0.5; cursor: default; }
  .tool[aria-disabled="true"]:hover { background: none; }
  .tool[aria-busy="true"] .icon { opacity: 0.5; }

  /* The buttons of its parts (RailProducts, RailLook), one look for them all,
     and for the menu of the second map this opens (BesideMap). */
  :global(:is(.tool-rail, .beside-menu) .group-name) {
    display: block;
    padding: 6px 4px 4px;
    color: var(--mc-text-2);
    font: 600 11px/1.25 var(--mc-font);
  }
  :global(:is(.tool-rail, .beside-menu) .options) { display: grid; gap: 4px; }
  /* Four to a line, whatever each is called. */
  :global(:is(.tool-rail, .beside-menu) .options.line) { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  :global(:is(.tool-rail, .beside-menu) .option) {
    min-width: 0;
    min-height: 32px;
    box-sizing: border-box;
    padding: 4px 10px;
    border: 0;
    border-radius: 10px;
    background: var(--mc-tint);
    color: var(--mc-text);
    font: 600 12.5px/1.2 var(--mc-font);
    letter-spacing: -0.01em;
    text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: background-color var(--mc-motion-fast), color var(--mc-motion-fast);
  }
  :global(:is(.tool-rail, .beside-menu) .line .option) {
    padding: 4px 2px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    text-align: center;
    white-space: nowrap;
  }
  :global(:is(.tool-rail, .beside-menu) .option:hover) { background: var(--mc-tint-hover); }
  :global(:is(.tool-rail, .beside-menu) .option:active) { background: var(--mc-tint-active); }
  :global(:is(.tool-rail, .beside-menu) .option:focus-visible) { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  :global(:is(.tool-rail, .beside-menu) .option.behind) { color: var(--mc-text-3); }
  :global(:is(.tool-rail, .beside-menu) :is(.option[aria-checked="true"], .option[aria-pressed="true"])) { background: var(--mc-accent); color: #fff; }
  :global(:is(.tool-rail, .beside-menu) :is(.option[aria-checked="true"], .option[aria-pressed="true"]):focus-visible) { outline-color: #fff; outline-offset: -4px; }
  :global(:is(.tool-rail, .beside-menu) .option[aria-disabled="true"]) { cursor: default; }
</style>
