<script lang="ts">
/**
 * Everything an open radar can show, as a phone offers it: the sheet the last
 * segment of its tray's pill opens (SiteSweepTray), a glass tray rising in
 * the pill's place. A row for each quantity the radar has, with its whole
 * name and a line on what it shows, the chosen one checked and followed by
 * whatever the tray says about its sweep (lib/siteTray.ts). Choosing a row
 * draws that quantity and puts the sheet away.
 *
 * Its header names the radar and says when the sweep on screen was scanned,
 * with the way to the radar's own page (RadarInfo), for which the pill has
 * no room on a phone, and the close disc, which puts the sheet away and
 * leaves the radar open.
 *
 * A modal dialog: Tab stays in it, the arrows go from row to row, and Escape,
 * the close disc or a tap anywhere else puts it away; the tap does nothing
 * more, so it neither closes the radar nor selects a storm. Moved to <body>,
 * as the product menu is: the pill's backdrop filter would otherwise place
 * it against the pill.
 */
import { createEventDispatcher, onMount, tick } from "svelte";
import { fly } from "svelte/transition";
import { _, locale } from "svelte-i18n";
import { faCircleInfo } from "@fortawesome/free-solid-svg-icons/faCircleInfo";
import CloseDisc from "./CloseDisc.svelte";
import Icon from "./Icon.svelte";
import { hideNativeControls } from "../lib/nativeBridge";
import { lowestOnly } from "../lib/siteSweeps";
import type { Quantity, SiteSweepView } from "../lib/siteSweeps";
import { noteSentence, type SweepNote } from "../lib/siteTray";

/** The open radar, as its tray has it. */
export let view: SiteSweepView;
/** The quantity drawn. */
export let quantity: Quantity;
/** The radar's name, as the tray says it ("Offenthal radar"). */
export let title: string;
/** What the tray says about the sweep on screen, written out under the chosen row. */
export let notes: SweepNote[];

const dispatch = createEventDispatcher<{ choose: Quantity; close: void; about: void }>();
const uid = `site-sheet-${Math.random().toString(36).slice(2)}`;

let sheet: HTMLDivElement;
/** The row Tab lands on: the chosen one, then whichever the arrows went to. */
let current: Quantity = quantity;

/** No rise where the reader asked for less motion. */
const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

$: scanned = view.startedAt ?? view.scannedAt;
$: scannedNote = scanned
  ? $_("site.scanned", { values: { time: new Date(scanned).toLocaleTimeString($locale ?? undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }) } })
  : null;
/** Whether the row Tab lands on is one of the rows; if not, the first is. */
$: currentShown = view.quantities.includes(current);

/** What a row's description is made of: its line, that it is of the lowest tilt alone, and for the chosen row the notes. */
function describedBy(option: Quantity, chosen: boolean, sweepNotes: SweepNote[]): string {
  return [
    `${uid}-${option}-hint`,
    ...(lowestOnly(option) ? [`${uid}-${option}-lowest`] : []),
    ...(chosen ? sweepNotes.map((note) => `${uid}-note-${note.kind}`) : []),
  ].join(" ");
}

/*
 * Escape puts the sheet away and nothing else. Capture phase, as the panels'
 * is, and marked as taken: the tray, which closes the radar on Escape, sees
 * the sheet and lets it be. And Tab from outside the sheet comes into it:
 * the focus is left out there when the row that had it goes, as shear's
 * does when a newer scan has none at this tilt.
 */
function onWindowKeydown(event: KeyboardEvent) {
  if (event.key === "Tab" && sheet && !sheet.contains(document.activeElement)) {
    event.preventDefault();
    focusChosen();
    return;
  }
  if (event.key !== "Escape" || event.defaultPrevented) return;
  event.preventDefault();
  dispatch("close");
}

/* Tab and Shift+Tab go round the sheet's controls (the way to the radar's
   page, the close disc, a row) and never out of it, whichever controls the
   browser itself would stop at; the arrows, Home and End go from row to row
   without choosing, which Enter, Space or a tap does. */
function onKeydown(event: KeyboardEvent) {
  if (event.key === "Tab") {
    const stops = [...sheet.querySelectorAll<HTMLButtonElement>("button")].filter((button) => button.tabIndex >= 0 && !button.disabled);
    if (!stops.length) return;
    const at = stops.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at + 1) % stops.length;
    event.preventDefault();
    stops[next].focus();
    return;
  }
  const rows = [...sheet.querySelectorAll<HTMLButtonElement>("[role='radio']")];
  const at = rows.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  let next = at;
  if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (at + 1) % rows.length;
  else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (at + rows.length - 1) % rows.length;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = rows.length - 1;
  else return;
  event.preventDefault();
  rows[next].focus();
}

/*
 * A tap around the sheet puts it away, but only one that began there: a
 * press that starts in the sheet and ends outside it is not one.
 */
let pressedScrim = false;
function scrimDown(event: PointerEvent) {
  pressedScrim = event.target === event.currentTarget;
}
function scrimClick(event: MouseEvent) {
  if (event.target === event.currentTarget && pressedScrim) dispatch("close");
  pressedScrim = false;
}

function portal(node: HTMLElement) {
  document.body.appendChild(node);
  return { destroy: () => node.remove() };
}

/** The chosen row takes the focus, scrolled into view where the rows scroll. */
function focusChosen() {
  if (!sheet?.isConnected) return;
  const chosen = sheet.querySelector<HTMLElement>("[role='radio'][aria-checked='true']") ?? sheet.querySelector<HTMLElement>("[role='radio']");
  (chosen ?? sheet).focus({ preventScroll: true });
  chosen?.scrollIntoView({ block: "nearest" });
}

onMount(() => {
  window.addEventListener("keydown", onWindowKeydown, true);
  // The apps' buttons float down the right edge, outside the page, where a
  // tall sheet reaches: they go while it is up, as for the product menu.
  const releaseControls = hideNativeControls();
  // Once the sheet is in <body>: moving it there would take the focus away.
  tick().then(focusChosen);
  return () => {
    window.removeEventListener("keydown", onWindowKeydown, true);
    releaseControls();
  };
});
</script>

<div use:portal class="scrim" role="presentation" on:pointerdown={scrimDown} on:click={scrimClick}>
  <div
    bind:this={sheet}
    class="sheet glass glass-tray glass-reading"
    role="dialog"
    aria-modal="true"
    aria-labelledby="{uid}-title"
    tabindex="-1"
    on:keydown={onKeydown}
    transition:fly={{ y: 16, duration: still ? 0 : 200 }}>
    <header class="head">
      <div class="heading">
        <h2 id="{uid}-title">{title}</h2>
        <div class="meta">
          {#if scannedNote}
            <span class="scanned">{scannedNote}</span>
          {/if}
          <button type="button" class="about" on:click={() => dispatch("about")}>
            <Icon icon={faCircleInfo} />
            <span>{$_("site.info.button")}</span>
          </button>
        </div>
      </div>
      <CloseDisc material="chrome" on:click={() => dispatch("close")} />
    </header>
    <div class="rows" role="radiogroup" aria-label={$_("site.quantity.group")}>
      {#each view.quantities as option, i (option)}
        {@const chosen = option === quantity}
        <button
          type="button"
          role="radio"
          class="option"
          aria-checked={chosen}
          aria-labelledby="{uid}-{option}"
          aria-describedby={describedBy(option, chosen, notes)}
          tabindex={option === current || (!currentShown && i === 0) ? 0 : -1}
          on:focus={() => (current = option)}
          on:click={() => dispatch("choose", option)}>
          <span class="check" aria-hidden="true">{chosen ? "✓" : ""}</span>
          <span class="text">
            <span class="name" id="{uid}-{option}">{$_(`site.sheet.${option}`)}</span>
            <span class="hint" id="{uid}-{option}-hint">{$_(`site.sheet.${option}_hint`)}</span>
            {#if lowestOnly(option)}
              <span class="lowest" id="{uid}-{option}-lowest">{$_("site.sheet.lowest")}</span>
            {/if}
            {#if chosen}
              {#each notes as note (note.kind)}
                {@const sentence = noteSentence(note.kind, view.dealiaser)}
                <span class="note" class:warn={note.warn} id="{uid}-note-{note.kind}">{$_(sentence.key, { values: sentence.values })}</span>
              {/each}
            {/if}
          </span>
        </button>
      {/each}
    </div>
  </div>
</div>

<style>
  /* Over everything, the map and the tray too, and clear: the map stays in
     view, and a tap on it is only a way out. */
  .scrim {
    position: fixed;
    inset: 0;
    z-index: var(--mc-z-dialog);
  }

  /* In the pill's place, a gap over the player, and no higher than the top
     line, under which its rows scroll. */
  .sheet {
    position: absolute;
    left: var(--mc-gutter);
    right: var(--mc-gutter);
    bottom: calc(var(--mc-tray-bottom) + var(--mc-player-h) + var(--mc-tray-gap));
    max-width: 26rem;
    margin: 0 auto;
    max-height: calc(100% - var(--mc-tray-bottom) - var(--mc-player-h) - 2 * var(--mc-tray-gap) - var(--mc-top-stack) - var(--mc-control-lg));
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    padding: 8px;
    outline: none;
  }
  /* A phone on its side: between the player and the top line there is less
     room than the header takes, and no row would show. The sheet stands on
     the screen's foot there, over the player, which is out of reach under
     it anyway, and goes up to the top. */
  @media (max-height: 480px) {
    .sheet {
      bottom: var(--mc-tray-bottom);
      max-height: calc(100% - var(--mc-tray-bottom) - var(--mc-top-stack));
    }
  }

  .head {
    flex: none;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 4px 2px 6px 10px;
  }
  .heading {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  h2 {
    margin: 0;
    color: var(--mc-text);
    font: 700 15px/1.3 var(--mc-font);
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }
  /* When the sweep was scanned, and the way to the radar's page beside it,
     under it where a long name or language leaves no room. */
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }
  .scanned {
    color: var(--mc-text-2);
    font: 500 12px/1.3 var(--mc-font);
    font-variant-numeric: tabular-nums;
  }
  /* A flat tint on the glass, as tall as the tray's controls. */
  .about {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: var(--mc-site-row-h);
    box-sizing: border-box;
    padding: 0 10px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
    color: var(--mc-text);
    font: 600 12px/1.2 var(--mc-font);
    white-space: nowrap;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: transform var(--mc-motion-fast) var(--mc-ease), background-color var(--mc-motion-fast);
  }
  .about:hover { background: var(--mc-tint-hover); }
  .about:active {
    transform: scale(var(--mc-press));
    background: var(--mc-tint-active);
  }
  .about:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  .about :global(svg) {
    width: 12px;
    height: 12px;
    color: var(--mc-text-2);
  }
  /* Inside the tray's corner: a sheet pulls the disc out to its own edge,
     which on a tray this rounded puts it over the curve. */
  .head :global(button.edge) { margin: 0 0 0 auto; }

  /* The only scroller, where the screen is too short for every row. */
  .rows {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .option {
    display: grid;
    grid-template-columns: 16px 1fr;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    padding: 8px 10px;
    border: 0;
    border-radius: var(--mc-radius-inner);
    background: none;
    color: var(--mc-text);
    font-family: var(--mc-font);
    text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .option:hover { background: var(--mc-tint-hover); }
  .option:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  .check { color: var(--mc-accent); font: 700 13px/1 var(--mc-font); }
  .text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .name { font: 600 14px/1.25 var(--mc-font); }
  .hint { color: var(--mc-text-2); font: 500 12px/1.3 var(--mc-font); }
  .lowest { color: var(--mc-text-3); font: 500 11px/1.3 var(--mc-font); }
  /* What the tray says about the chosen sweep; a caution in orange. */
  .note { color: var(--mc-text); font: 600 12px/1.3 var(--mc-font); }
  .note.warn { color: var(--mc-orange-ink); }
</style>
