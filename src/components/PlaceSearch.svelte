<script lang="ts">
/**
 * Asking the radar about somewhere else: a search for a town, and the places
 * the reader has saved (lib/savedPlaces.ts), behind a disc on the top line.
 *
 * Choosing a place moves the map there and makes it the inspected point, so
 * the tray shows its precipitation, as a point picked on the map does.
 *
 * The way in, too, for a reader whose location is not to be had: the locate
 * button's failure opens it with the reason at its top, and a page that
 * opened on all of Europe for want of a location points at it with a pill
 * under the top line. The same pill offers to save a place just searched for.
 *
 * The field is a combobox: the arrow keys move through the places while the
 * focus stays in it, Enter goes to one, Escape closes. The saved places are
 * renamed and removed in a list of their own ("Edit"), since a choice in a
 * list cannot hold buttons.
 */
import { flushSync, onDestroy, onMount, tick } from "svelte";
import { get } from "svelte/store";
import { fly } from "svelte/transition";
import { _, locale } from "svelte-i18n";
import { fromLonLat, toLonLat } from "ol/proj";
import { faMagnifyingGlass } from "@fortawesome/free-solid-svg-icons/faMagnifyingGlass";
import { faLocationDot } from "@fortawesome/free-solid-svg-icons/faLocationDot";
import { faStar } from "@fortawesome/free-solid-svg-icons/faStar";
import { faTrashCan } from "@fortawesome/free-solid-svg-icons/faTrashCan";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import Icon from "./Icon.svelte";
import CloseDisc from "./CloseDisc.svelte";
import { inspectLatLon, latLon, layerswitcherVisible } from "../stores";
import { DeviceDetect as dd } from "../lib/DeviceDetect";
import { geolocationToastKey } from "../lib/geolocation";
import { hasOpenModal } from "../lib/modalDialog";
import { hideNativeControls } from "../lib/nativeBridge";
import { placeSearch, placeSearchOffered, placeSuggested } from "../lib/placeSearch";
import { reverseGeocode, searchPlaces } from "../lib/reverseGeocode";
import type { FoundPlace } from "../lib/reverseGeocode";
import {
  NAME_MAX, placeAt, placesKept, removePlace, renamePlace, samePlace, savedPlaces, savePlace,
} from "../lib/savedPlaces";
import type { NewPlace, SavedPlace } from "../lib/savedPlaces";
import { isAbort } from "../lib/timedFetch";
import type { LayerManager } from "../lib/LayerManager";

export let layerManager: LayerManager;

/** How long the typing rests before the search is sent. */
const DEBOUNCE_MS = 350;
/** The shortest name looked up: there are towns of two letters. */
const LEAST_CHARS = 2;
/** The zoom a place is shown at, unless the map is closer already: the town and what is coming towards it. */
const PLACE_ZOOM = 9;
/** How long "saved" stands before the pill goes. */
const SAVED_NOTE_MS = 2500;

const inApp = dd.isApp();
const listId = "place-search-list";
const noticeId = "place-search-notice";

let disc: HTMLButtonElement;
let panel: HTMLDivElement | undefined;
let field: HTMLInputElement | undefined;
let query = "";
let found: FoundPlace[] = [];
let state: "idle" | "searching" | "done" | "failed" = "idle";
let editing = false;
/** The option the arrow keys are on; -1 for none. */
let active = -1;
/** What had the focus when the search opened, to give it back to. */
let opener: HTMLElement | null = null;
/** The place last chosen from a search: the name the inspected point goes by, and is offered to be saved under. */
let chosen: NewPlace | null = null;
/** The name just saved from the pill, while it says so. */
let savedNote: string | null = null;
let noteTimer: ReturnType<typeof setTimeout> | undefined;
/** The px the on-screen keyboard leaves, from the top of the page. */
let room = typeof window === "undefined" ? 0 : window.innerHeight;

$: open = $placeSearch !== null;
$: typed = query.trim();

/* ---- the lists ---- */

type Option = { key: string; name: string; area: string; saved: boolean; lat: number; lon: number };

const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

function optionsFor(text: string, saved: readonly SavedPlace[], hits: readonly FoundPlace[]): Option[] {
  const wanted = plain(text);
  const own = saved.filter((place) => plain(place.name).includes(wanted));
  return [
    ...own.map((place) => ({ ...place, key: place.id, area: "", saved: true })),
    // One saved under the same name is in the list already.
    ...hits.filter((hit) => !own.some((place) => place.name === hit.name && samePlace(place, hit)))
      .map((hit) => ({ ...hit, key: `${hit.lat},${hit.lon}`, saved: false })),
  ];
}
$: options = optionsFor(typed, $savedPlaces, found);
$: if (active >= options.length) active = -1;
$: if (editing && $savedPlaces.length === 0) editing = false;

$: status = state === "searching" ? $_("places.searching")
  : state === "failed" ? $_("places.failed")
    : state === "done" && options.length === 0 ? $_("places.none", { values: { query: typed } })
      : "";
/** For a screen reader, which is not told when a list fills. */
$: spoken = status || (state === "done" ? $_("places.found", { values: { count: options.length } }) : "");

/* ---- the search ---- */

let timer: ReturnType<typeof setTimeout> | undefined;
let request: AbortController | null = null;

function callOff() {
  clearTimeout(timer);
  request?.abort();
  request = null;
}

function mapLon(): number | null {
  const centre = layerManager.maps[0]?.getView().getCenter();
  return centre ? toLonLat(centre)[0] : null;
}

async function search() {
  callOff();
  const mine = new AbortController();
  request = mine;
  state = "searching";
  try {
    const places = await searchPlaces(typed, get(locale) ?? "en", mapLon(), mine.signal);
    if (request !== mine) return;
    found = places;
    state = "done";
  } catch (error) {
    if (request !== mine || isAbort(error)) return;
    found = [];
    state = "failed";
  }
}

function onInput() {
  callOff();
  active = -1;
  found = [];
  editing = false;
  const enough = query.trim().length >= LEAST_CHARS;
  // Said from the first letter: the debounce is part of the wait.
  state = enough ? "searching" : "idle";
  if (enough) timer = setTimeout(() => void search(), DEBOUNCE_MS);
}

/* ---- going to a place ---- */

function goTo(place: { name: string; lat: number; lon: number }) {
  chosen = { name: place.name, lat: place.lat, lon: place.lon };
  clearNote();
  const view = layerManager.maps[0].getView();
  view.animate({
    center: fromLonLat([place.lon, place.lat]),
    zoom: Math.max(view.getZoom() ?? 0, PLACE_ZOOM),
    duration: 500,
  });
  // Only when it moves: the strip waits for a new answer on every write.
  const held = get(inspectLatLon);
  if (held?.[0] !== place.lat || held[1] !== place.lon) inspectLatLon.set([place.lat, place.lon]);
  close();
}

/* ---- saving the inspected point ---- */

/** The inspected point, once it has a name, while it is not saved. */
let here: NewPlace | null = null;
async function nameHere(point: [number, number] | null, isOpen: boolean, saved: readonly SavedPlace[]) {
  here = null;
  if (!point || !isOpen) return;
  const [lat, lon] = point;
  if (placeAt(saved, { lat, lon })) return;
  if (chosen && samePlace(chosen, { lat, lon })) {
    here = chosen;
    return;
  }
  const name = await reverseGeocode(lat, lon, get(locale) ?? "en", "local", "place-search");
  if (get(inspectLatLon) === point && get(placeSearch) && !placeAt(get(savedPlaces), { lat, lon })) {
    here = { name: name ?? $_("places.unnamed"), lat, lon };
  }
}
$: void nameHere($inspectLatLon, open, $savedPlaces);

function saveHere() {
  if (here) savePlace(here);
  field?.focus();
}

/** The place just searched for, while it is still the one inspected and not saved: the pill's offer. */
$: offered = chosen && $inspectLatLon && samePlace(chosen, { lat: $inspectLatLon[0], lon: $inspectLatLon[1] })
  && !placeAt($savedPlaces, chosen) ? chosen : null;

function clearNote() {
  clearTimeout(noteTimer);
  savedNote = null;
}

function saveOffered() {
  if (!offered) return;
  const { name } = offered;
  savePlace(offered);
  clearNote();
  savedNote = name;
  noteTimer = setTimeout(clearNote, SAVED_NOTE_MS);
  // The button goes with the offer.
  disc?.focus({ preventScroll: true });
}

function putAwayPill() {
  chosen = null;
  placeSuggested.set(false);
  disc?.focus({ preventScroll: true });
}

/* A location after all, or a place asked about: nothing left to suggest. */
$: if ($latLon || $inspectLatLon || open) placeSuggested.set(false);

/* ---- renaming and removing ---- */

function rename(place: SavedPlace, input: HTMLInputElement) {
  renamePlace(place.id, input.value);
  input.value = $savedPlaces.find((one) => one.id === place.id)?.name ?? place.name;
}

async function remove(index: number) {
  removePlace($savedPlaces[index].id);
  await tick();
  // On to the next one's button, or the field once there are none.
  const buttons = panel?.querySelectorAll<HTMLButtonElement>(".remove") ?? [];
  (buttons[Math.min(index, buttons.length - 1)] ?? field)?.focus();
}

/* ---- opening and closing ---- */

/** In the tap itself, or iOS keeps its keyboard down. */
function show() {
  flushSync(() => placeSearch.set({ because: null }));
  field?.focus({ preventScroll: true });
}

function toggle() {
  if (open) close();
  else show();
}

function close() {
  placeSearch.set(null);
}

let releaseControls: (() => void) | null = null;
function onOpen(isOpen: boolean) {
  if (isOpen && !releaseControls) {
    // The apps' buttons float where it opens.
    releaseControls = hideNativeControls();
    const focused = document.activeElement;
    opener = focused instanceof HTMLElement && focused !== document.body ? focused : null;
    void tick().then(() => field?.focus({ preventScroll: true }));
  } else if (!isOpen && releaseControls) {
    releaseControls();
    releaseControls = null;
    callOff();
    query = "";
    found = [];
    state = "idle";
    editing = false;
    active = -1;
    // Unless the reader has gone on to something else on the page.
    const focused = document.activeElement;
    if (!focused || focused === document.body || panel?.contains(focused)) {
      (opener?.isConnected ? opener : disc)?.focus({ preventScroll: true });
    }
    opener = null;
  }
}
$: onOpen(open);

function onFieldKey(event: KeyboardEvent) {
  // Enter and the arrows belong to an input method while it is composing.
  if (event.isComposing) return;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!options.length || editing) return;
    const step = event.key === "ArrowDown" ? 1 : -1;
    active = active < 0 ? (step > 0 ? 0 : options.length - 1) : (active + step + options.length) % options.length;
    void tick().then(() => document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" }));
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (editing) return;
    if (options[active]) goTo(options[active]);
    else if (state === "searching" || state === "failed") void search();
    else if (typed && options.length) goTo(options[0]);
  }
}

/* Capture phase, as the status sheet's: before the map's own Escape, which closes what is under this. */
function onKeydown(event: KeyboardEvent) {
  if (!open || event.key !== "Escape" || event.isComposing || event.defaultPrevented || hasOpenModal()) return;
  event.preventDefault();
  close();
}

function onPointerDown(event: PointerEvent) {
  if (!open || event.defaultPrevented || hasOpenModal()) return;
  const target = event.target as Node | null;
  if (target && (panel?.contains(target) || disc?.contains(target))) return;
  close();
}

function measureRoom() {
  const seen = window.visualViewport;
  room = seen ? seen.offsetTop + seen.height : window.innerHeight;
}

onMount(() => {
  placeSearchOffered.set(true);
  measureRoom();
  window.addEventListener("keydown", onKeydown, true);
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("resize", measureRoom);
  window.visualViewport?.addEventListener("resize", measureRoom);
  window.visualViewport?.addEventListener("scroll", measureRoom);
});
onDestroy(() => {
  placeSearchOffered.set(false);
  placeSearch.set(null);
  callOff();
  clearTimeout(noteTimer);
  releaseControls?.();
  releaseControls = null;
  window.removeEventListener("keydown", onKeydown, true);
  window.removeEventListener("pointerdown", onPointerDown, true);
  window.removeEventListener("resize", measureRoom);
  window.visualViewport?.removeEventListener("resize", measureRoom);
  window.visualViewport?.removeEventListener("scroll", measureRoom);
});
</script>

<button
  type="button"
  class="place-search glass glass-pill"
  class:in-app={inApp}
  class:alone={!inApp && $layerswitcherVisible !== "yes"}
  bind:this={disc}
  aria-label={$_("places.open")}
  title={$_("places.open")}
  aria-haspopup="dialog"
  aria-expanded={open}
  on:click={toggle}>
  <Icon icon={faMagnifyingGlass} />
</button>

{#if !open && (savedNote || offered || $placeSuggested)}
  <div class="under-line">
    <div class="pill glass glass-pill" transition:fly={{ y: -12, duration: 200 }}>
      {#if savedNote}
        <span class="said" role="status">{$_("places.saved_now", { values: { name: savedNote } })}</span>
      {:else}
        {#if offered}
          <button type="button" class="do" on:click={saveOffered}>
            <Icon icon={faStar} /><span>{$_("places.save", { values: { name: offered.name } })}</span>
          </button>
        {:else}
          <button type="button" class="do" on:click={show}>
            <Icon icon={faMagnifyingGlass} /><span>{$_("places.suggest")}</span>
          </button>
        {/if}
        <button type="button" class="away" aria-label={$_("close")} title={$_("close")} on:click={putAwayPill}>
          <Icon icon={faXmark} />
        </button>
      {/if}
    </div>
  </div>
{/if}

{#if open}
  <div
    class="places glass glass-tray glass-reading"
    class:in-app={inApp}
    role="dialog"
    aria-label={$_("places.open")}
    style:--room="{room}px"
    bind:this={panel}>
    <div class="head">
      <div class="field">
        <Icon icon={faMagnifyingGlass} />
        <input
          bind:this={field}
          bind:value={query}
          type="text"
          inputmode="search"
          enterkeyhint="search"
          autocomplete="off"
          autocapitalize="words"
          autocorrect="off"
          spellcheck="false"
          maxlength="100"
          placeholder={$_("places.field")}
          aria-label={$_("places.field")}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={options.length > 0 && !editing}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          aria-describedby={$placeSearch?.because ? noticeId : undefined}
          on:input={onInput}
          on:keydown={onFieldKey} />
        {#if query}
          <button type="button" class="clear" aria-label={$_("places.clear")} title={$_("places.clear")}
            on:click={() => { query = ""; onInput(); field?.focus(); }}>
            <Icon icon={faXmark} />
          </button>
        {/if}
      </div>
      <CloseDisc material="chrome" on:click={close} />
    </div>

    <p class="mc-sr" role="status">{spoken}</p>

    <!-- A finger moving the list puts the keyboard away, which some web views draw over it. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="body" on:touchmove|passive={() => field?.blur()}>
      {#if $placeSearch?.because}
        <p class="notice" id={noticeId}>{$_(geolocationToastKey($placeSearch.because))}</p>
      {/if}

      {#if !typed && here && !editing}
        <button type="button" class="row save" on:click={saveHere}>
          <span class="mark"><Icon icon={faStar} /></span>
          <span class="name">{$_("places.save", { values: { name: here.name } })}</span>
        </button>
      {/if}

      {#if !typed && $savedPlaces.length}
        <div class="title">
          <h2>{$_("places.saved")}</h2>
          <button type="button" class="edit" on:click={() => { editing = !editing; active = -1; }}>
            {$_(editing ? "places.done" : "places.edit")}
          </button>
        </div>
      {/if}

      {#if editing}
        <ul class="list">
          {#each $savedPlaces as place, index (place.id)}
            <li class="row editable">
              <input
                type="text"
                value={place.name}
                maxlength={NAME_MAX}
                autocomplete="off"
                enterkeyhint="done"
                aria-label={$_("places.rename", { values: { name: place.name } })}
                on:change={(event) => rename(place, event.currentTarget)}
                on:keydown={(event) => { if (event.key === "Enter" && !event.isComposing) event.currentTarget.blur(); }} />
              <button type="button" class="remove"
                aria-label={$_("places.remove", { values: { name: place.name } })}
                title={$_("places.remove", { values: { name: place.name } })}
                on:click={() => void remove(index)}>
                <Icon icon={faTrashCan} />
              </button>
            </li>
          {/each}
        </ul>
      {:else}
        <!-- The keys are the field's, which keeps the focus while they move through these. -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div class="list" id={listId} role="listbox" aria-label={$_(typed ? "places.open" : "places.saved")}>
          {#each options as option, index (option.key)}
            <div
              id="{listId}-{index}"
              class="row"
              class:active={index === active}
              role="option"
              tabindex="-1"
              aria-selected={index === active}
              on:mousedown|preventDefault
              on:click={() => goTo(option)}>
              <span class="mark" class:own={option.saved}><Icon icon={option.saved ? faStar : faLocationDot} /></span>
              <span class="name">
                {option.name}
                {#if option.area}<span class="area">{option.area}</span>{/if}
              </span>
            </div>
          {/each}
        </div>
      {/if}

      {#if status}
        <p class="hint" aria-hidden="true">{status}</p>
      {:else if !typed && !$savedPlaces.length}
        <p class="hint">{$_("places.empty")}</p>
      {/if}
      {#if !typed && $savedPlaces.length}
        <p class="hint">{$_($placesKept ? "places.kept_here" : "places.not_kept")}</p>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* Beside the layer switcher, as the settings are beside the logo: the
     status pill between them has the same room on either side. */
  .place-search {
    position: absolute;
    z-index: var(--mc-z-chrome);
    top: var(--mc-top-stack);
    right: calc(var(--mc-gutter) + var(--mc-control-lg) + 8px);
    box-sizing: border-box;
    display: grid;
    place-items: center;
    width: var(--mc-control-lg);
    height: var(--mc-control-lg);
    padding: 0;
    color: var(--mc-text);
    font-size: 18px;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition:
      background-color var(--mc-motion-fast),
      color var(--mc-motion-fast),
      transform var(--mc-motion-fast) var(--mc-ease);
  }
  .place-search.alone { right: var(--mc-gutter); }
  /* Beside the apps' own column, which is wider and stands a little lower. */
  .place-search.in-app {
    top: calc(var(--mc-top-stack) + 8px);
    right: 72px;
  }
  .place-search:hover { background: var(--mc-glass-fill-strong); color: var(--mc-accent); }
  .place-search:active { transform: scale(var(--mc-press)); }
  .place-search:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }

  .under-line {
    position: absolute;
    z-index: var(--mc-z-pill);
    top: calc(var(--mc-top-stack) + var(--mc-control-lg) + var(--mc-gutter));
    /* Clear of the column of map buttons, evenly, so it stays under the status pill. */
    left: calc(var(--mc-control-lg) + 2 * var(--mc-gutter));
    right: calc(var(--mc-control-lg) + 2 * var(--mc-gutter));
    display: flex;
    justify-content: center;
    pointer-events: none;
  }
  .pill {
    pointer-events: auto;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    height: 40px;
    font: 600 13px/1 var(--mc-font);
    letter-spacing: -0.01em;
  }
  .said { padding: 0 16px; }
  .pill button {
    height: 100%;
    display: inline-flex;
    align-items: center;
    color: inherit;
    border-radius: var(--mc-radius-pill);
    -webkit-tap-highlight-color: transparent;
  }
  .pill button:hover { color: var(--mc-accent); }
  .pill button:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  .do { min-width: 0; gap: 7px; padding: 0 4px 0 14px; }
  .do span,
  .said {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: 1.4;
  }
  .do :global(svg) { flex: none; color: var(--mc-accent); }
  .away { flex: none; justify-content: center; width: 40px; color: var(--mc-text-2); }

  /* Over the top line on a phone, where there is no room under it once the
     keyboard is up; beside the map's buttons on a wider screen. */
  .places {
    position: absolute;
    z-index: var(--mc-z-dialog);
    top: var(--mc-top-stack);
    right: calc(2 * var(--mc-gutter) + var(--mc-control-lg));
    width: 23rem;
    max-height: calc(var(--room) - var(--mc-top-stack) - var(--mc-gutter));
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    color: var(--mc-text);
    font: var(--mc-type-body);
  }
  @media only screen and (max-width: 620px) {
    .places {
      left: var(--mc-gutter);
      right: var(--mc-gutter);
      width: auto;
    }
  }

  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px;
  }
  .head > :global(button) { margin: 0; }
  .field {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    height: var(--mc-control-lg);
    padding-left: 14px;
    box-sizing: border-box;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
  }
  .field:focus-within { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  .field > :global(svg) { flex: none; font-size: 14px; color: var(--mc-text-2); }

  /* 16px: under it, iOS zooms the page into a field that takes the focus.
     Selectable: the page turns selection off, and with it WebKit's caret. */
  input {
    flex: 1 1 auto;
    min-width: 0;
    height: 100%;
    font: 400 16px/1.3 var(--mc-font);
    color: var(--mc-text);
    -webkit-user-select: text;
    user-select: text;
    outline: none;
  }
  input::placeholder { color: var(--mc-text-2); opacity: 1; }
  .clear {
    flex: none;
    display: grid;
    place-items: center;
    width: 40px;
    height: 100%;
    font-size: 14px;
    color: var(--mc-text-2);
    border-radius: 50%;
  }

  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 8px 10px;
  }
  .notice,
  .hint {
    margin: 0;
    padding: 4px 10px 6px;
    color: var(--mc-text-2);
    font: 400 13px/1.4 var(--mc-font);
    overflow-wrap: anywhere;
  }
  .notice { padding-bottom: 10px; color: var(--mc-text); }

  .title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-left: 10px;
  }
  h2 {
    margin: 0;
    font: 600 13px/1.3 var(--mc-font);
    color: var(--mc-text-2);
  }
  .edit {
    min-height: 36px;
    padding: 0 10px;
    font: 600 13px/1 var(--mc-font);
    color: var(--mc-accent);
    border-radius: var(--mc-radius-pill);
  }

  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: var(--mc-control-lg);
    padding: 5px 10px;
    box-sizing: border-box;
    text-align: left;
    border-radius: var(--mc-radius-inner);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .row:hover,
  .row.active { background: var(--mc-tint); }
  .row.active { box-shadow: inset 0 0 0 2px var(--mc-accent); }
  .mark {
    flex: none;
    display: inline-flex;
    font-size: 14px;
    color: var(--mc-text-2);
  }
  .mark.own,
  .save .mark { color: var(--mc-accent); }
  .name { min-width: 0; overflow-wrap: anywhere; }
  .area {
    display: block;
    color: var(--mc-text-2);
    font: 400 12px/1.35 var(--mc-font);
  }

  .editable { cursor: default; padding: 3px 0 3px 10px; }
  .editable:hover { background: none; }
  .editable input {
    height: 38px;
    padding: 0 10px;
    border-radius: var(--mc-radius-inner);
    background: var(--mc-tint);
  }
  .editable input:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  .remove {
    flex: none;
    display: grid;
    place-items: center;
    width: var(--mc-control-lg);
    height: var(--mc-control-lg);
    font-size: 15px;
    color: var(--mc-red);
    border-radius: 50%;
  }

  .mc-sr {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  @media (prefers-reduced-motion: reduce) {
    .place-search { transition: none; }
  }
</style>
