<script lang="ts">
/**
 * What a long press on the radar map offers: the precipitation at that point,
 * the forecast for it, a cross-section from it, a flight from it towards the
 * next storm, or a link to it to send someone.
 *
 * A tap answers the first of these outright. The hold asks which question was
 * meant: a context menu, the way a long press works everywhere else on the
 * platform. The "More" beside a tapped point opens it too (PointMore).
 *
 * Headed with the place's name, looked up as it opens, and "At this
 * location" until that answer lands or when there is none.
 *
 * Pinned to the point with an OpenLayers overlay, over a dot marking it, with
 * a notch pointing at the dot, and placed so it stays on screen: above the
 * point, or below it near the top, leaning inwards near either side. Anything
 * else the reader does closes it: a tap elsewhere, Escape, the map moving,
 * another layer, a storm tapped. Its own "Close" lets a tapped point go as
 * well, with its "More".
 */
import { onDestroy, onMount, tick } from "svelte";
import { _, locale } from "svelte-i18n";
import { get } from "svelte/store";
import Overlay, { type Positioning } from "ol/Overlay";
import { fromLonLat } from "ol/proj";
import { unByKey } from "ol/Observable";
import type { EventsKey } from "ol/events";
import { faDroplet } from "@fortawesome/free-solid-svg-icons/faDroplet";
import { faChartLine } from "@fortawesome/free-solid-svg-icons/faChartLine";
import { faBinoculars } from "@fortawesome/free-solid-svg-icons/faBinoculars";
import { faPlaneDeparture } from "@fortawesome/free-solid-svg-icons/faPlaneDeparture";
import { faRulerHorizontal } from "@fortawesome/free-solid-svg-icons/faRulerHorizontal";
import { faLocationDot } from "@fortawesome/free-solid-svg-icons/faLocationDot";
import { faRulerCombined } from "@fortawesome/free-solid-svg-icons/faRulerCombined";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import Icon from "./Icon.svelte";
import { share, shareAvailable, shareIcon } from "../lib/share";
import {
  archiveWindow, cells3dFailed, chaseMode, inspectLatLon, latLon, mapView, pointMenuAt, rotationSignatures, rulerTo, selectedStorm,
  sharedActiveCap, siteMode,
} from "../stores";
import { rulerLabel } from "../lib/ChaseManager";
import { chaseWatched } from "../lib/chase/watch";
import { postChasePin, takesChasePin } from "../lib/nativeBridge";
import { fromSite } from "../lib/sweepGeometry";
import { canFlyFromMap, flyFromMap } from "../lib/studio/flyFromMap";
import { canWatchSky, watchSkyFrom } from "../lib/studio/skywatch/request";
import { readSiteAt } from "../lib/SiteSweepManager";
import { startSectionAt } from "../lib/SectionManager";
import { windowHasSections } from "../lib/section";
import { networkAt } from "../layers/networkAt";
import { describeReading } from "../lib/siteSweeps";
import { describeSignature, nearestSignature } from "../lib/rotationSignatures";
import { openModelCompare } from "../lib/modelCompare";
import { hideNativeControls } from "../lib/nativeBridge";
import { hasOpenModal } from "../lib/modalDialog";
import { fadeEdges } from "../lib/fadeEdges";
import { reverseGeocode } from "../lib/reverseGeocode";
import { topStackPx } from "../lib/safeArea";
import type { LayerManager } from "../lib/LayerManager";

export let layerManager: LayerManager;

/**
 * Room the menu needs above the point, and to either side of it, in px. Above,
 * the menu as drawn for the point is measured, since a sweep's reading or a
 * rotation signature makes it taller; this is for one not laid out yet.
 */
const NEEDS_ABOVE = 218;
const NEEDS_SIDE = 120;
/** More above it for the share entry, where there is one: an entry's height. And for the flight's. */
const SHARE_ENTRY = 56;
const FLY_ENTRY = 56;
/** And for the cross-section's, where it is offered. */
const SECTION_ENTRY = 56;
/** And for the ruler's, in storm chasing mode. */
const RULER_ENTRY = 56;
/** Kept clear between the menu and the page's chrome above or below it. */
const EDGE_GAP = 8;
/** The top line's controls under the safe area (`--mc-control-lg`), which a menu above the point stops under. */
const TOP_LINE_PX = 44;
/** The least a menu too tall for its room is cut to; its entries scroll inside. */
const MIN_HEIGHT = 160;
/**
 * How far into the menu the notch sits when the menu leans to one side: clear
 * of the 20px corner, so the notch comes off a straight edge rather than out
 * of the curve. Less where the point is nearer the screen's edge than this.
 */
const LEAN = 30;
/** The notch's and the dot's half-widths, to centre them on the lean. */
const NOTCH_HALF = 9;
const DOT_HALF = 7;

let element: HTMLElement;
let menu: HTMLElement;
let entriesEl: HTMLElement;
let overlay: Overlay | null = null;
let below = false;
let side: "left" | "center" | "right" = "center";
/** How far in from the menu's leaning edge the point is, in px. */
let lean = 0;
/** The place's name, once known, for the point it was asked for. */
let placeName: string | null = null;
let namedFor: [number, number] | null = null;

async function name(point: [number, number] | null) {
  namedFor = point;
  placeName = null;
  if (!point) return;
  const found = await reverseGeocode(point[0], point[1], get(locale) ?? "en", "local", "point-menu");
  // Another hold since, or the menu put away: the answer is for nowhere shown.
  if (namedFor === point) placeName = found;
}
$: void name($pointMenuAt);

/* In site mode the hold also reads the open radar's own bin under the
   finger: its value, bearing, range and beam height, from the sweep the map
   is drawing (lib/sweepGeometry.ts holds the CPU copy of the shader). */
$: siteReading = $pointMenuAt && $siteMode ? readSiteAt($pointMenuAt[1], $pointMenuAt[0]) : null;
$: siteRead = siteReading ? describeReading(siteReading.reading, siteReading.quantity, siteReading.bin, $_) : null;

/* A rotation signature of meteocool's within reach of the point: what it
   says of itself, under the heading that names it for what it is. */
const SIGNATURE_WITHIN_KM = 5;
$: signatureNear = $pointMenuAt ? nearestSignature($rotationSignatures, $pointMenuAt[0], $pointMenuAt[1], SIGNATURE_WITHIN_KM) : null;
$: signatureLines = signatureNear ? describeSignature(signatureNear.signature, $_) : [];
let keys: EventsKey[] = [];

const map = () => layerManager.getCapability("radar")?.getMap();

/**
 * The flight, wherever it can take off from this map now and this build
 * offers it (lib/studio/flyFromMap.ts). On a phone as well: Studio's tools
 * are a desktop's, but a flight has controls for a touch screen
 * (components/meteoair/Landing.svelte offers it alike).
 */
$: flyable = canFlyFromMap(layerManager, $cells3dFailed);
/** And the view from the ground there (lib/studio/skywatch). */
$: skyable = canWatchSky(layerManager, $cells3dFailed);

/* In storm chasing mode, with the reader's position known: how far the point
   is from them and which way, said in the entry itself, which lays a ruler
   to it on the map (lib/ChaseManager.ts). The language is read so the
   compass point follows it. */
$: ruled = $chaseMode && $latLon && $pointMenuAt
  ? fromSite($latLon[1], $latLon[0], $pointMenuAt[1], $pointMenuAt[0]) : null;
$: ruledText = ruled && $locale ? rulerLabel(ruled.groundM, ruled.azimuthDeg) : "";

/* With the app's own team on the map, the point can be the team's pin. The
   app is handed the point and sends it: the page sets nothing itself. Not in
   an app without the handler, which could do nothing with it. */
$: pinnable = $chaseWatched?.source === "app" && $pointMenuAt !== null && takesChasePin();

onMount(() => {
  const radar = map();
  if (!radar) return undefined;
  overlay = new Overlay({ element, stopEvent: true });
  radar.addOverlay(overlay);
  // The point is under the finger that held it; once the map moves it is not.
  keys = [radar.on("movestart", close)];
  return () => {
    unByKey(keys);
    if (overlay) radar.removeOverlay(overlay);
  };
});

/**
 * Where the map's foot is for the menu, px from the map's top: the highest
 * of what covers its bottom edge (the player, an open radar's tray), which
 * mark themselves with `data-map-foot`.
 */
function footOf(radar: NonNullable<ReturnType<typeof map>>): number {
  const height = radar.getSize()?.[1] ?? 0;
  const top = radar.getViewport().getBoundingClientRect().top;
  const covers = Array.from(document.querySelectorAll("[data-map-foot]"))
    .map((cover) => cover.getBoundingClientRect())
    .filter((box) => box.height > 0)
    .map((box) => box.top - top);
  return Math.max(0, Math.min(height, ...covers));
}

async function place(point: [number, number] | null) {
  const radar = map();
  if (!overlay || !radar) return;
  if (!point) {
    overlay.setPosition(undefined);
    return;
  }
  // What the menu says of this point is in it before it is measured.
  await tick();
  if (get(pointMenuAt) !== point) return;
  const coordinate = fromLonLat([point[1], point[0]]);
  const pixel = radar.getPixelFromCoordinate(coordinate);
  const width = radar.getSize()?.[0] ?? 0;
  const entries = (get(shareAvailable) ? SHARE_ENTRY : 0) + (flyable ? FLY_ENTRY : 0) + (skyable ? FLY_ENTRY : 0) + (sectionOffered ? SECTION_ENTRY : 0)
    + (ruled ? RULER_ENTRY : 0) + ($chaseMode && get(rulerTo) ? RULER_ENTRY : 0) + (pinnable ? RULER_ENTRY : 0);
  // Placed first, at its own height, so it is laid out and can be measured;
  // turned the right way below in the same task, before anything is painted.
  menu.style.maxHeight = "";
  entriesEl.scrollTop = 0;
  overlay.setPosition(coordinate);
  const height = element.offsetHeight || NEEDS_ABOVE + entries;
  // Above the point where it fits; below where it does not and there is more
  // room there; and cut to the room it gets where it fits neither way.
  const head = topStackPx() + TOP_LINE_PX - radar.getViewport().getBoundingClientRect().top;
  const roomAbove = pixel ? pixel[1] - Math.max(0, head) - EDGE_GAP : 0;
  const roomBelow = pixel ? footOf(radar) - pixel[1] - EDGE_GAP : 0;
  below = !!pixel && height > roomAbove && roomBelow > roomAbove;
  const given = below ? roomBelow : roomAbove;
  if (pixel && element.offsetHeight && height > given) {
    // The cap is on the content: the notch, the dot and the menu's own padding come off it.
    const { paddingTop, paddingBottom } = getComputedStyle(menu);
    const around = height - menu.offsetHeight + parseFloat(paddingTop) + parseFloat(paddingBottom);
    menu.style.maxHeight = `${Math.max(MIN_HEIGHT, given - around)}px`;
  }
  side = !pixel ? "center"
    : pixel[0] < NEEDS_SIDE ? "left"
      : pixel[0] > width - NEEDS_SIDE ? "right" : "center";
  // The menu's edge goes LEAN past the point, so the notch has straight edge
  // to come off, though short of the screen's own edge by a gutter.
  const room = !pixel ? 0 : side === "left" ? pixel[0] - 8 : width - pixel[0] - 8;
  lean = side === "center" ? 0 : Math.max(0, Math.min(LEAN, room));
  overlay.setPositioning(`${below ? "top" : "bottom"}-${side}` as Positioning);
  // And the dot's middle on the point, where a tapped one has its ring.
  overlay.setOffset([side === "left" ? -lean : side === "right" ? lean : 0, below ? -DOT_HALF : DOT_HALF]);
  overlay.setPosition(coordinate);
  // Where the keyboard goes, so Escape and the arrow keys reach it.
  requestAnimationFrame(() => menu?.querySelector("button")?.focus({ preventScroll: true }));
}
/* A past window older than the day the radars' sweeps are kept has no
   cross-section on any of its steps, so it is not offered there; nor over
   the United States, whose radars no section reads. */
$: sectionOffered = windowHasSections($archiveWindow, Date.now())
  && !($pointMenuAt && networkAt($pointMenuAt[0], $pointMenuAt[1]) === "us");
$: void place($pointMenuAt);

function close() {
  if ($pointMenuAt) pointMenuAt.set(null);
}

/** Closed for good: the point the menu is about goes too, where it is the tapped one, and with it its marker, "More" and strip. */
function dismiss() {
  const point = $pointMenuAt;
  const held = $inspectLatLon;
  close();
  if (point && held && point[0] === held[0] && point[1] === held[1]) inspectLatLon.set(null);
}

/* Placed to stay on screen, the menu can still open under the apps' buttons
   in the top corner, which nothing here can move, so they go while it is up. */
let releaseChrome: (() => void) | null = null;
function holdChrome(open: boolean) {
  if (open && !releaseChrome) releaseChrome = hideNativeControls();
  else if (!open && releaseChrome) {
    releaseChrome();
    releaseChrome = null;
  }
}
$: holdChrome($pointMenuAt !== null);

/* Held on another layer, or a storm tapped: the question is somewhere else. */
$: if ($sharedActiveCap !== "radar" || $selectedStorm) close();

function precipitation() {
  const point = $pointMenuAt;
  close();
  // Not for the point the strip has already: written again, it would wait
  // for a grid nothing asks for.
  const held = $inspectLatLon;
  if (point && (point[0] !== held?.[0] || point[1] !== held?.[1])) inspectLatLon.set(point);
}

function forecast() {
  const point = $pointMenuAt;
  close();
  if (point) openModelCompare(point[0], point[1]);
}

/** A cross-section starting here: the next tap on the map ends it (lib/SectionManager.ts). */
function section() {
  const point = $pointMenuAt;
  close();
  if (point) startSectionAt(point[0], point[1]);
}

/** A ruler from the reader to here, which stays on the map and moves with them. */
function rule() {
  const point = $pointMenuAt;
  close();
  if (point) rulerTo.set(point);
}

function pinHere() {
  const point = $pointMenuAt;
  close();
  if (point) postChasePin({ lat: point[0], lon: point[1] });
}

function unrule() {
  close();
  rulerTo.set(null);
}

/**
 * A link to the map centred on the point, with the point's precipitation open
 * the way "Precipitation" opens it here, so the receiver lands on the place
 * and on what it is getting. The share reads the button's place before the
 * menu goes, for the popover an iPad points at it.
 */
function sendPoint(event: MouseEvent) {
  const point = $pointMenuAt;
  if (!point) return;
  const view = get(mapView);
  void share({
    change: { view: { lat: point[0], lon: point[1], zoom: view?.zoom ?? 8 }, point },
    subject: placeName,
    anchor: event.currentTarget as Element,
  });
  close();
}

/**
 * Fly from the point (lib/studio/flyFromMap.ts): towards the next storm,
 * whichever way that is.
 */
function flyFromHere() {
  const point = $pointMenuAt;
  close();
  if (!point) return;
  flyFromMap(layerManager, { lat: point[0], lon: point[1], heading: null, altitude: null, speed: null, view: "outside" });
}

/** Stand at the point and look round its sky (lib/studio/skywatch/request.ts). */
function skyFromHere() {
  const point = $pointMenuAt;
  close();
  if (point) watchSkyFrom(layerManager, { lat: point[0], lon: point[1] });
}

/* A tap anywhere else puts it away, as a context menu does. Capture phase,
   so it is seen before whatever the tap lands on. */
function onOutside(event: PointerEvent) {
  if (event.defaultPrevented || hasOpenModal()) return;
  if ($pointMenuAt && !element.contains(event.target as Node)) close();
}
function onKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || hasOpenModal()) return;
  if (event.key === "Escape" && $pointMenuAt) {
    event.preventDefault();
    close();
  }
}
window.addEventListener("pointerdown", onOutside, true);
window.addEventListener("keydown", onKeydown, true);
onDestroy(() => {
  holdChrome(false);
  window.removeEventListener("pointerdown", onOutside, true);
  window.removeEventListener("keydown", onKeydown, true);
});
</script>

<div class="anchor">
  <div
    bind:this={element}
    class="point {side}"
    class:below
    class:shown={$pointMenuAt !== null}
    style:--lean="{lean}px"
    style:--notch-half="{NOTCH_HALF}px"
    style:--dot-half="{DOT_HALF}px">
    <div bind:this={menu} class="menu glass" role="menu" aria-label={placeName ?? $_("point_menu_title")}>
      <p class="head">{placeName ?? $_("point_menu_title")}</p>
      {#if siteRead}
        <p class="site-reading" role="note">
          <span class="value">{siteRead.value}</span>
          <span class="where">{siteRead.where}</span>
        </p>
      {/if}
      {#if signatureNear}
        <p class="site-reading signature" role="note">
          <span class="value">{$_("signature.title")}</span>
          {#each signatureLines as line (line)}
            <span class="where">{line}</span>
          {/each}
        </p>
      {/if}
      <div bind:this={entriesEl} class="entries mc-fade-y" role="none" use:fadeEdges={"y"}>
        <button type="button" role="menuitem" on:click={precipitation}>
          <span class="icon"><Icon icon={faDroplet} /></span>
          <span class="text">
            <span class="label">{$_("point_menu_precipitation")}</span>
            <span class="sub">{$_("point_menu_precipitation_sub")}</span>
          </span>
        </button>
        <button type="button" role="menuitem" on:click={forecast}>
          <span class="icon"><Icon icon={faChartLine} /></span>
          <span class="text">
            <span class="label">{$_("point_menu_forecast")}</span>
            <span class="sub">{$_("point_menu_forecast_sub")}</span>
          </span>
        </button>
        {#if sectionOffered}
          <button type="button" role="menuitem" on:click={section}>
            <span class="icon"><Icon icon={faRulerHorizontal} /></span>
            <span class="text">
              <span class="label">{$_("point_menu_section")}</span>
              <span class="sub">{$_("point_menu_section_sub")}</span>
            </span>
          </button>
        {/if}
        {#if pinnable}
          <button type="button" role="menuitem" class="team-pin" on:click={pinHere}>
            <span class="icon"><Icon icon={faLocationDot} /></span>
            <span class="text">
              <span class="label">{$_("chase.team.pin_here")}</span>
              <span class="sub">{$_("chase.team.pin_here_sub")}</span>
            </span>
          </button>
        {/if}
        {#if ruled}
          <button type="button" role="menuitem" class="ruler" on:click={rule}>
            <span class="icon"><Icon icon={faRulerCombined} /></span>
            <span class="text">
              <span class="label">{$_("chase.ruler")}</span>
              <span class="sub">{ruledText}</span>
            </span>
          </button>
        {/if}
        {#if $chaseMode && $rulerTo}
          <button type="button" role="menuitem" class="ruler-off" on:click={unrule}>
            <span class="icon"><Icon icon={faRulerCombined} /></span>
            <span class="text">
              <span class="label">{$_("chase.ruler_remove")}</span>
              <span class="sub">{$_("chase.ruler_remove_sub")}</span>
            </span>
          </button>
        {/if}
        {#if flyable}
          <button type="button" role="menuitem" on:click={flyFromHere}>
            <span class="icon"><Icon icon={faPlaneDeparture} /></span>
            <span class="text">
              <span class="label">{$_("point_menu_fly")}</span>
              <span class="sub">{$_("point_menu_fly_sub")}</span>
            </span>
          </button>
        {/if}
        {#if skyable}
          <button type="button" role="menuitem" on:click={skyFromHere}>
            <span class="icon"><Icon icon={faBinoculars} /></span>
            <span class="text">
              <span class="label">{$_("skywatch.point_menu")}</span>
              <span class="sub">{$_("skywatch.point_menu_sub")}</span>
            </span>
          </button>
        {/if}
        {#if $shareAvailable}
          <button type="button" role="menuitem" on:click={sendPoint}>
            <span class="icon"><Icon icon={shareIcon()} /></span>
            <span class="text">
              <span class="label">{$_("point_menu_share")}</span>
              <span class="sub">{$_("point_menu_share_sub")}</span>
            </span>
          </button>
        {/if}
      </div>
      <button type="button" role="menuitem" class="close" on:click={dismiss}>
        <Icon icon={faXmark} />
        <span>{$_("close")}</span>
      </button>
    </div>
    <span class="notch" aria-hidden="true"></span>
    <span class="dot" aria-hidden="true"></span>
  </div>
</div>

<style>
  .site-reading {
    flex: none;
    margin: 0 12px 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .site-reading .value { font: 600 14px/1.2 var(--mc-font); color: var(--mc-text); }
  .site-reading .where { font: 500 11px/1.3 var(--mc-font); color: var(--mc-text-2); }
  .site-reading.signature .value { color: rgb(200, 10, 40); }

  /* Where the element waits until OpenLayers moves it into the map. */
  .anchor { display: none; }

  /* The menu and the dot under it, placed as one. The dot is the point, so
     the column's far end is it: the bottom when the menu is above, the top
     when it has flipped below. No material here: a backdrop filter on this
     would leave the menu's own blurring nothing. */
  .point {
    display: flex;
    flex-direction: column;
    align-items: center;
    opacity: 0;
    transform: scale(0.94);
    transform-origin: 50% 100%;
    transition:
      opacity var(--mc-motion-fast) var(--mc-ease),
      transform var(--mc-motion-spring) var(--mc-ease-spring);
  }
  .point.below {
    flex-direction: column-reverse;
    transform-origin: 50% 0;
  }
  .point.shown {
    opacity: 1;
    transform: none;
  }
  /* Leaning inwards at the sides: OpenLayers puts the element's edge on the
     point there, so the dot goes to that edge too, a dot's half-width in. */
  .point.left { align-items: flex-start; transform-origin: 0 100%; }
  .point.right { align-items: flex-end; transform-origin: 100% 100%; }
  .point.below.left { transform-origin: 0 0; }
  .point.below.right { transform-origin: 100% 0; }
  .point.left .dot { margin-left: calc(var(--lean) - var(--dot-half)); }
  .point.right .dot { margin-right: calc(var(--lean) - var(--dot-half)); }
  .point.left .notch { margin-left: calc(var(--lean) - var(--notch-half)); }
  .point.right .notch { margin-right: calc(var(--lean) - var(--notch-half)); }

  /* The notch, from the menu to the dot: the menu's fill and blur, so it reads
     as part of the bubble. A sibling rather than a pseudo-element of the menu,
     whose own backdrop filter would leave it blurring nothing (a backdrop
     sees only as far as the nearest ancestor with one). Tucked a pixel under
     the menu's rim so no seam shows, and turned over when the menu is below. */
  .notch {
    flex: none;
    width: calc(2 * var(--notch-half));
    height: 9px;
    margin-top: -1px;
    margin-bottom: 5px;
    clip-path: polygon(0 0, 100% 0, 50% 100%);
    background: var(--mc-glass-fill-strong);
    -webkit-backdrop-filter: var(--mc-glass-backdrop);
    backdrop-filter: var(--mc-glass-backdrop);
  }
  .point.below .notch {
    margin-top: 5px;
    margin-bottom: -1px;
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
  }

  .dot {
    flex: none;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    /* Red, as a dropped pin is: blue is the reader's own position, and a
       second blue dot beside it would read as the same thing. */
    background: var(--mc-red);
    box-shadow: 0 0 0 3px #fff, 0 1px 6px rgba(0, 0, 0, 0.35);
  }

  .menu {
    min-width: 232px;
    max-width: 280px;
    /* Cut to its room where a point leaves it too little (`place`): the
       entries scroll, between the heading and "Close", which stay. */
    display: flex;
    flex-direction: column;
    padding: 6px;
    border-radius: 20px;
    background: var(--mc-glass-fill-strong);
    box-shadow: var(--mc-glass-ring-lg);
  }

  .entries {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  /* The place is what the menu is about, so it heads it in the primary ink;
     a long name gives way at the end rather than widening the menu. */
  .head {
    flex: none;
    margin: 5px 10px 7px;
    font: 700 14px/1.25 var(--mc-font);
    letter-spacing: -0.01em;
    color: var(--mc-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  button {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    margin: 0;
    padding: 9px 10px;
    border: 0;
    border-radius: 14px;
    background: none;
    color: var(--mc-text);
    font-family: var(--mc-font);
    text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: background-color var(--mc-motion-fast);
  }
  button + button {
    margin-top: 2px;
  }
  button:hover,
  button:focus-visible {
    background: var(--mc-tint);
    outline: none;
  }
  button:active {
    background: var(--mc-tint-active);
  }

  .close {
    flex: none;
    justify-content: center;
    gap: 7px;
    margin-top: 6px;
    padding: 11px 10px;
    background: var(--mc-tint);
    font: 600 14px/1.25 var(--mc-font);
    letter-spacing: -0.01em;
  }
  .close:hover,
  .close:focus-visible { background: var(--mc-tint-active); }

  .icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    background: var(--mc-accent-tint);
    color: var(--mc-accent);
    font-size: 15px;
  }

  .text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .label {
    font: 600 15px/1.25 var(--mc-font);
    letter-spacing: -0.01em;
  }
  .sub {
    font: 400 12px/1.3 var(--mc-font);
    color: var(--mc-text-2);
  }
</style>
