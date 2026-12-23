<script lang="ts">
/**
 * Site mode's controls while a radar is open: what to draw of it
 * (reflectivity, radial velocity, velocity relative to the selected storm,
 * and where the radar has them its correlation coefficient, differential
 * reflectivity, and the velocity's shear and divergence), at which tilt, and
 * the way out. The coefficient and ZDR are of the lowest tilt alone: picking
 * one shows that tilt, without a choice, and leaving it goes back to the
 * tilt that was open; shear and divergence are offered at a tilt that has
 * them (lib/siteSweeps.ts decides all of it). A glass pill of its own, floating
 * a gap over the player, as the stations' picker does (StationPicker); the
 * radar's name and how long ago its sweep was scanned are on the player's
 * product pill (RadarProductPicker).
 *
 * Each tilt is offered with how high its beam is 100 km out, which is what a
 * reader choosing one wants to know. A velocity sweep says whether the
 * server could dealias it, because a fold looks exactly like a couplet: a
 * short badge in the pill, its whole sentence in the title (lib/siteTray.ts
 * says which notes there are).
 *
 * Storm-relative velocity grows the pill by a row over the controls: whose
 * motion it takes out, which opens the controls to set one by hand
 * (StormMotion). The root's `site-open` and `site-srv` say how much of the
 * stack over the player this is (--mc-site-float-h in glass.css), so the
 * stations' picker, the strips and "Back to now" stand on it. Where the screen is too narrow
 * the pill scrolls sideways, its edges fading out, and the "i" and the way
 * out stay where they are, after it.
 *
 * On a phone the pill is one row as tall as ever, which never scrolls: a
 * segment for reflectivity, one for velocity, and one that opens a sheet of
 * everything the radar can show (SiteQuantitySheet); then the tilt, a disc
 * for a note the reader must know (that there is no sweep, or it could not
 * be loaded or dealiased), and the way out. The segments say their names
 * short where the whole ones leave no room, and give way with an ellipsis
 * after that; the ends never do. The chosen tilt shows its elevation alone;
 * the list it opens has the beam heights. The other notes, and the way to
 * the radar's own page, are in the sheet.
 *
 * The "i" beside the way out opens the radar's own page: its photo, where it
 * stands and what it is (RadarInfo, a chunk fetched when it is first asked for).
 */
import { onDestroy, tick } from "svelte";
import { _ } from "svelte-i18n";
import { fly } from "svelte/transition";
import { fadeEdges } from "../lib/fadeEdges";
import { escapeBelongsToField } from "../lib/escapeTarget";
import { hasOpenModal } from "../lib/modalDialog";
import { haptic } from "../lib/haptics";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { faChevronDown } from "@fortawesome/free-solid-svg-icons/faChevronDown";
import { faCircleInfo } from "@fortawesome/free-solid-svg-icons/faCircleInfo";
import { faClock } from "@fortawesome/free-solid-svg-icons/faClock";
import { faTriangleExclamation } from "@fortawesome/free-solid-svg-icons/faTriangleExclamation";
import Icon from "./Icon.svelte";
import Segmented from "./Segmented.svelte";
import SiteQuantitySheet from "./SiteQuantitySheet.svelte";
import StormMotion from "./StormMotion.svelte";
import { pointMenuAt, radarInfoOpen, selectedStorm, siteMode, siteSweepView, smallScreen, stormDetails } from "../stores";
import { radarSite } from "../lib/radarSites";
import { lowestOnly, tiltAngle, tiltBeam, tiltLabel, withQuantity, withTilt } from "../lib/siteSweeps";
import type { OfferedTilt, Quantity, SiteSweepView } from "../lib/siteSweeps";
import { noteBadge, noteSentence, phonePill, pillLabelKey, pillNote, sweepNotes, type Message } from "../lib/siteTray";
import type { Translate } from "../locale/t";

$: mode = $siteMode;
$: view = $siteSweepView;
$: phone = $smallScreen;
$: name = mode ? (radarSite(mode.site)?.name ?? mode.site.toUpperCase()) : "";
$: title = $_("site.title", { values: { name } });
$: offered = view?.quantities ?? ["reflectivity" as Quantity];
$: options = offered.map((quantity) => ({ value: quantity, label: $_(`site.quantity.${quantity}`) }));
$: fixedTilt = Boolean(mode && lowestOnly(mode.quantity));

$: document.documentElement.classList.toggle("site-open", Boolean(mode && view));
$: srvShown = Boolean(mode && view && mode.quantity === "srv");
$: document.documentElement.classList.toggle("site-srv", srvShown);
onDestroy(() => document.documentElement.classList.remove("site-open", "site-srv"));

function setQuantity(quantity: Quantity) {
  siteMode.update((current) => (current && view ? withQuantity(view.site, current, quantity) : current));
}

function setTilt(event: Event) {
  const elevation = Number((event.target as HTMLSelectElement).value);
  siteMode.update((current) => (current && view ? withTilt(view.site, current, elevation) : current));
}

function close() {
  siteMode.set(null);
}

function about() {
  radarInfoOpen.set(true);
}

/*
 * The sheet a phone's pill opens. The focus goes back to whatever opened it,
 * the last segment or the note's disc, once the pill is shown again; to the
 * last segment where the disc has gone with the note.
 */
let sheetOpen = false;
let moreButton: HTMLButtonElement | undefined;
let returnTo: HTMLElement | null = null;

function openSheet(from: HTMLElement | null | undefined) {
  returnTo = from ?? null;
  sheetOpen = true;
}

function closeSheet() {
  sheetOpen = false;
  const to = returnTo;
  returnTo = null;
  tick().then(() => (to?.isConnected ? to : moreButton)?.focus());
}

function chooseFromSheet(quantity: Quantity) {
  if (mode && quantity !== mode.quantity) {
    setQuantity(quantity);
    haptic("detent");
  }
  closeSheet();
}

/** The radar's page takes the sheet's place, and the focus with it. */
function aboutFromSheet() {
  sheetOpen = false;
  about();
}

// A phone turned on its side has the wide pill, and no sheet.
$: if (!phone && sheetOpen) sheetOpen = false;

/*
 * Escape closes the radar, unless something over it is what the key is for:
 * its sheet, a dialog, a popup a control says it has open (the product menu,
 * the storm key, the status sheet), a note that says Escape puts it away
 * (`data-closes-on-escape`, the stations' note), the storm motion's controls,
 * the point menu, the open storm's panel (whose motion a storm-relative sweep
 * is read against, so it goes first), or a field other than the tray's own
 * tilt. Capture phase, so the storm is still open when this looks; the
 * popups close on the same key after this has let it be.
 */
let tray: HTMLElement | undefined;
let motionOpen = false;
function onKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || !$siteMode) return;
  if (sheetOpen || motionOpen || hasOpenModal()) return;
  if (document.querySelector("[aria-haspopup][aria-expanded='true'], [data-closes-on-escape]")) return;
  if ($pointMenuAt || ($selectedStorm && $stormDetails)) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (escapeBelongsToField(target && {
    editable: target.isContentEditable,
    field: /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName),
    inTray: !!tray?.contains(target),
  })) return;
  event.preventDefault();
  close();
}
window.addEventListener("keydown", onKeydown, true);
onDestroy(() => window.removeEventListener("keydown", onKeydown, true));

$: chosenTilt = view && mode
  ? view.tilts.reduce((best, tilt) => (Math.abs(tilt.elevation - mode.elevation) < Math.abs(best.elevation - mode.elevation) ? tilt : best), view.tilts[0])
  : null;

/** What the tray says about the sweep on screen: badges on a wide screen; on a phone a disc and the sheet. */
$: notes = view && mode ? sweepNotes(view, mode.quantity) : [];
$: dealiaser = view?.dealiaser ?? null;
$: badges = notes.map((note) => ({ note, ...noteBadge(note.kind, dealiaser) }));
$: urgent = pillNote(notes);

/** A message in the reader's language. `tr` is the template's `$_`, so a change of language says it anew. */
const say = (tr: Translate, message: Message) => tr(message.key, message.values ? { values: message.values } : undefined);

/*
 * A phone's pill. Its segments say their whole names where they fit beside
 * the tilt and the discs on the widest pill the screen has room for, and
 * their short ones where not; the whole ones stay their names for assistive
 * tech and the pointer's tooltip. Whether they fit is measured on a copy of
 * the segments with the whole names that nobody sees (`probe`), so the
 * answer never changes what it measures: the screen's width, the ends' and
 * the copy's.
 */
let short = false;
$: pill = phonePill(offered, mode?.quantity ?? "reflectivity");
$: segments = pill.segments.map((quantity) => {
  const whole = $_(pillLabelKey(quantity, false));
  const label = $_(pillLabelKey(quantity, short));
  return { value: quantity, label, title: label === whole ? undefined : whole };
});
$: opener = {
  label: $_(pillLabelKey(pill.opener, short)),
  title: pill.opener
    ? $_("site.quantity.more_chosen", { values: { quantity: $_(`site.quantity.${pill.opener}`) } })
    : $_("site.quantity.more_label"),
  expanded: sheetOpen,
};
$: wholeSegments = pill.segments.map((quantity) => ({ value: quantity, label: $_(pillLabelKey(quantity, false)) }));
$: wholeOpener = { label: $_(pillLabelKey(pill.opener, false)), title: "", expanded: false };

let float: HTMLElement | undefined;
let line: HTMLElement | undefined;
let ends: HTMLElement | undefined;
let probe: HTMLElement | undefined;

const px = (style: CSSStyleDeclaration, ...properties: string[]) =>
  properties.reduce((sum, property) => sum + (parseFloat(style.getPropertyValue(property)) || 0), 0);

function fit() {
  if (!tray || !float || !line || !ends || !probe) return;
  const room = tray.clientWidth
    - px(getComputedStyle(float), "padding-left", "padding-right", "border-left-width", "border-right-width")
    - ends.getBoundingClientRect().width
    - px(getComputedStyle(line), "column-gap");
  // A pixel to spare: a name cut by a fraction of one is cut all the same.
  short = probe.getBoundingClientRect().width > room - 1;
}

let observer: ResizeObserver | null = null;
function watch(elements: (HTMLElement | null | undefined)[]) {
  observer?.disconnect();
  observer = null;
  if (!elements.length || !elements.every((element) => element instanceof HTMLElement)) return;
  observer = new ResizeObserver(() => fit());
  for (const element of elements) observer.observe(element as HTMLElement);
}
$: watch(phone ? [tray, ends, probe] : []);
onDestroy(() => observer?.disconnect());
</script>

<style>
  /* Over the player, centred: a row the width of the screen that lets
     touches through. */
  .dock {
    position: absolute;
    left: var(--mc-gutter);
    right: var(--mc-gutter);
    bottom: calc(var(--mc-tray-bottom) + var(--mc-player-h) + var(--mc-tray-gap));
    z-index: var(--mc-z-pill);
    display: flex;
    justify-content: center;
    pointer-events: none;
  }
  /* A pill, or with storm-relative velocity a rounded box of two rows, the
     motion over the controls: the same corners, so it reads as the pill grown. */
  .float {
    pointer-events: auto;
    box-sizing: border-box;
    max-width: 100%;
    min-height: var(--mc-float-pill-h);
    padding: 4px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 4px;
    min-width: 0;
    border-radius: calc(var(--mc-float-pill-h) / 2);
  }
  /* Under the sheet, which rises in its place: hidden, and still holding
     that place, so nothing standing on it moves. */
  .float.covered { visibility: hidden; }
  /* The controls in a line: on a wide screen the scroller, then the discs,
     which stay put while it scrolls; on a phone the segments, which give
     way, then the ends, which do not. */
  .line {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .scroller {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    overflow-x: auto;
    overflow-y: hidden;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    border-radius: var(--mc-radius-pill);
    /* Room inside its edge for the focus rings, which it would clip there. */
    padding: 3px;
    margin: -3px;
  }
  .scroller::-webkit-scrollbar { display: none; }
  .row {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  /* Touch pans the row sideways from the segments too; a tap still chooses. */
  .row :global(.segmented.compact) {
    touch-action: pan-x;
  }
  .segments {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
  }
  /* At the pill's right edge, wherever storm-relative's row over them, wider
     than they are, has put it. */
  .ends {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
  }
  /* The segments with their whole names, measured and never seen (`fit`). */
  .probe {
    position: absolute;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
    overflow: hidden;
    visibility: hidden;
    pointer-events: none;
  }
  .probe-pill {
    display: inline-flex;
    width: max-content;
  }
  .motion {
    display: flex;
    min-width: 0;
    padding: 0 2px;
  }
  .motion > :global(*) {
    flex: 1 1 auto;
    min-width: 0;
  }

  /* Whether the sweep was dealiased, short, after the tilt. */
  .badge {
    flex: 0 0 auto;
    white-space: nowrap;
    padding: 3px 7px;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
    color: var(--mc-text-2);
    font: 600 10.5px/1.2 var(--mc-font);
  }
  .badge.warn {
    background: var(--mc-orange-tint);
    color: var(--mc-orange-ink);
  }

  /* The tilt: a capsule in the segmented control's groove, the system's own
     list when tapped. What it shows is drawn under a transparent select, so
     a phone can show less of the chosen tilt than the list says of each. */
  .tilt {
    position: relative;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: var(--mc-site-row-h);
    box-sizing: border-box;
    padding: 0 9px 0 10px;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
    box-shadow: inset 0 1px 1px rgba(0, 0, 0, 0.06);
    color: var(--mc-text);
    /* As the segments beside it (Segmented's compact). */
    font: 600 11.5px/1.2 var(--mc-font);
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .tilt:hover { background: var(--mc-tint-hover); }
  /* The one tilt a quantity has: said, not offered. */
  .tilt.fixed { padding: 0 10px; }
  .tilt.fixed:hover { background: var(--mc-tint); }
  .tilt:has(select:focus-visible) {
    outline: 2px solid var(--mc-accent);
    outline-offset: 1px;
  }
  select {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    font: inherit;
    cursor: pointer;
  }
  .tilt :global(svg) {
    width: 9px;
    height: 9px;
    color: var(--mc-text-2);
  }
  @media only screen and (max-width: 620px) {
    .beam { display: none; }
  }

  /* The way out, the "i", and on a phone the note: discs, like the one that
     lets a tapped point go. */
  .disc {
    flex: 0 0 auto;
    width: var(--mc-site-row-h);
    height: var(--mc-site-row-h);
    display: grid;
    place-items: center;
    padding: 0;
    margin: 0;
    border: 0;
    border-radius: 50%;
    background: var(--mc-tint);
    color: var(--mc-text-3);
    font-size: 13px;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: transform var(--mc-motion-fast) var(--mc-ease), background-color var(--mc-motion-fast), color var(--mc-motion-fast);
  }
  .disc:hover {
    background: var(--mc-tint-hover);
    color: var(--mc-text);
  }
  .disc:active {
    transform: scale(var(--mc-press));
    background: var(--mc-tint-active);
  }
  .disc:focus-visible {
    outline: 2px solid var(--mc-accent);
    outline-offset: 2px;
  }
  /* A note the reader must know, which opens the sheet that writes it out:
     no sweep in the ink of the rest, a caution in orange. */
  .disc.note {
    color: var(--mc-text-2);
    font-size: 12px;
  }
  .disc.note.warn,
  .disc.note.warn:hover {
    background: var(--mc-orange-tint);
    color: var(--mc-orange-ink);
  }
</style>

<!-- The tilt, which both pills have: chosen from the system's list, or said where a quantity has one tilt alone. -->
{#snippet tiltControl(sweeps: SiteSweepView, chosen: OfferedTilt | null)}
  {#if sweeps.tilts.length && fixedTilt && chosen}
    <span class="tilt fixed" title={$_("site.lowest_tilt")}>
      {tiltAngle(chosen.elevation)}<span class="beam">{tiltBeam(chosen.beamKmAt100)}</span>
    </span>
  {:else if sweeps.tilts.length}
    <span class="tilt">
      {#if chosen}
        <span class="chosen" aria-hidden="true">
          {tiltAngle(chosen.elevation)}<span class="beam">{tiltBeam(chosen.beamKmAt100)}</span>
        </span>
      {/if}
      <Icon icon={faChevronDown} />
      <select aria-label={$_("site.tilt")} value={chosen?.elevation} on:change={setTilt}>
        {#each sweeps.tilts as tilt (tilt.elevation)}
          <option value={tilt.elevation}>{tiltLabel(tilt.elevation, tilt.beamKmAt100)}</option>
        {/each}
      </select>
    </span>
  {/if}
{/snippet}

{#snippet wayOut()}
  <button type="button" class="disc" on:click={close}
    title={$_("site.close")} aria-label={$_("site.close")}>
    <Icon icon={faXmark} />
  </button>
{/snippet}

{#if mode && view}
  <div class="dock" bind:this={tray} role="group" aria-label={title} data-map-foot>
    <div class="float controls glass" class:covered={sheetOpen} bind:this={float} transition:fly|global={{ y: 12, duration: 200 }}>
      {#if srvShown}
        <div class="motion">
          <StormMotion bind:open={motionOpen} srv={view.srv} stormMoves={view.stormMoves} />
        </div>
      {/if}
      {#if phone}
        <div class="line" bind:this={line}>
          <span class="segments">
            <Segmented compact options={segments} value={mode.quantity} label={$_("site.quantity.group")}
              more={opener} bind:moreButton
              on:change={(event) => setQuantity(event.detail)} on:more={() => openSheet(moreButton)} />
          </span>
          <span class="ends" bind:this={ends}>
            {@render tiltControl(view, chosenTilt)}
            {#if urgent}
              {@const sentence = say($_, noteSentence(urgent.kind, dealiaser))}
              <button type="button" class="disc note" class:warn={urgent.warn}
                aria-haspopup="dialog" aria-expanded={sheetOpen} title={sentence} aria-label={sentence}
                on:click={(event) => openSheet(event.currentTarget)}>
                <Icon icon={urgent.kind === "none" ? faClock : faTriangleExclamation} />
              </button>
            {/if}
            {@render wayOut()}
          </span>
        </div>
        <span class="probe" aria-hidden="true" inert>
          <span class="probe-pill" bind:this={probe}>
            <Segmented compact options={wholeSegments} value={mode.quantity} label="" more={wholeOpener} />
          </span>
        </span>
      {:else}
        <div class="line">
          <div class="scroller mc-fade-x" use:fadeEdges>
            <span class="row">
              <Segmented compact options={options} value={mode.quantity} label={$_("site.quantity.group")}
                on:change={(event) => setQuantity(event.detail)} />
              {@render tiltControl(view, chosenTilt)}
              {#each badges as badge (badge.note.kind)}
                <span class="badge" class:warn={badge.note.warn} title={say($_, badge.title)}>{say($_, badge.text)}</span>
              {/each}
            </span>
          </div>
          <button type="button" class="disc" on:click={about}
            title={$_("site.info.button")} aria-label={$_("site.info.button")}>
            <Icon icon={faCircleInfo} />
          </button>
          {@render wayOut()}
        </div>
      {/if}
    </div>
  </div>
  {#if sheetOpen}
    <SiteQuantitySheet {view} quantity={mode.quantity} {title} {notes}
      on:choose={(event) => chooseFromSheet(event.detail)} on:close={closeSheet} on:about={aboutFromSheet} />
  {/if}
{/if}
