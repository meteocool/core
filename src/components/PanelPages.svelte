<script lang="ts" generics="T extends { key: string; title: string }">
/**
 * Pages inside a panel, as the system's settings have them: a way on slides
 * the panel's content out to the left and the page in from the right, with a
 * back arrow at its top left, and back slides it the other way. One window
 * to keep track of, where a second panel over the first is two.
 *
 * The default slot is the panel as it is, its header included. `pages` is
 * what has been opened from it, the last one on top; `page` draws one's body,
 * under a header this gives it. Each page scrolls by itself. The panel keeps
 * its width and takes the height of what is in front.
 *
 * Side by side rather than one over the other: a panel is glass, and a page
 * sliding over it would have both texts showing through each other. What is
 * behind stays mounted (a player goes on playing) but out of reach of
 * the pointer, the keyboard and a screen reader.
 *
 * Escape goes back, before it closes the panel. The keyboard goes to the
 * back arrow, and on the way back to what opened the page.
 *
 * In a phone's sheet the close disc is the sheet's and stays where it is
 * while the pages pass under it; see lib/sheetContext.ts.
 */
import { onDestroy, onMount, tick } from "svelte";
import { _ } from "svelte-i18n";
import { faChevronLeft } from "@fortawesome/free-solid-svg-icons/faChevronLeft";
import CloseDisc from "./CloseDisc.svelte";
import Disc from "./Disc.svelte";
import { inSheet } from "../lib/sheetContext";
import { hasOpenModal } from "../lib/modalDialog";

/** The pages open now, the one in front last; none for the panel itself. */
export let pages: T[] = [];
/** Put the page in front away. */
export let onBack: () => void;
/** Put the whole panel away. */
export let onClose: () => void;

const sheetCloses = inSheet();

/** How long a page takes to slide, as long as the CSS below says. */
const SLIDE_MS = 340;

/**
 * The pages drawn: those open, and one just put away while it slides out.
 * `at` is where each stands: 0 in front, 1 off to the right, -1 to the left.
 */
let drawn: T[] = [];
/** How many of `drawn` are on, as it is drawn: one behind `pages` for a frame, so there is a place to slide from. */
let depth = 0;
let moving = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let root: HTMLElement;
/** What each page was opened from, for the keyboard to go back to. */
const openers: (HTMLElement | null)[] = [];

async function turn(next: T[]): Promise<void> {
  const forward = next.length > depth;
  const focused = document.activeElement;
  if (next.length === depth) {
    drawn = next;
    return;
  }
  clearTimeout(timer);
  moving = true;
  if (forward) {
    openers[next.length - 1] = root.contains(focused) ? focused as HTMLElement : null;
    drawn = next;
    // The panel itself may have been scrolled: the page starts at its top.
    for (let up = root.parentElement; up; up = up.parentElement) if (up.scrollTop > 0) up.scrollTop = 0;
    await tick();
    // Laid out where it starts from, or there is nothing to slide.
    root.getBoundingClientRect();
  }
  depth = next.length;
  await tick();
  if (forward) root.querySelector<HTMLElement>(".page:last-child .bar button")?.focus({ preventScroll: true });
  else openers[depth]?.focus({ preventScroll: true });
  timer = setTimeout(() => {
    moving = false;
    drawn = pages;
  }, SLIDE_MS);
}

let mounted = false;
$: if (mounted) void turn(pages);

/* The height of what is in front, so the panel grows and shrinks with it. */
let rootHeight = 0;
let pageHeights: number[] = [];
$: height = depth === 0 ? rootHeight : pageHeights[depth - 1];

/* Capture phase, ahead of the panel's own Escape (StormPanel), which leaves a key that was taken. */
function onKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || !pages.length) return;
  if (hasOpenModal()) return;
  event.preventDefault();
  onBack();
}

onMount(() => {
  mounted = true;
  window.addEventListener("keydown", onKeydown, true);
  return () => window.removeEventListener("keydown", onKeydown, true);
});
onDestroy(() => clearTimeout(timer));
</script>

<div class="pages" class:moving bind:this={root}
  style:height={(depth > 0 || moving) && height ? `${height}px` : null}>
  <div class="root" class:left={depth > 0} inert={depth > 0} bind:clientHeight={rootHeight}><slot /></div>
  {#each drawn as page, i (page.key)}
    <section class="page" class:left={i < depth - 1} class:right={i >= depth} inert={i !== depth - 1}
      aria-label={page.title} bind:clientHeight={pageHeights[i]}>
      <header class="bar">
        <Disc icon={faChevronLeft} label={$_("back")} on:click={onBack} />
        <h2>{page.title}</h2>
        {#if !sheetCloses}<CloseDisc on:click={onClose} />{/if}
      </header>
      <div class="body" data-scrolls><slot name="page" {page} /></div>
    </section>
  {/each}
</div>

<style>
  /* Out to the panel's edges, so a page passes under them and not short of
     them; what is in it keeps the panel's inset. */
  .pages {
    --left: var(--mc-drawer-pad);
    --right: var(--mc-page-right, var(--mc-drawer-pad));
    --slide: 340ms cubic-bezier(0.32, 0.72, 0, 1);
    position: relative;
    margin: 0 calc(-1 * var(--right)) 0 calc(-1 * var(--left));
    overflow-x: clip;
  }
  .moving { transition: height var(--slide); }
  .root, .page {
    box-sizing: border-box;
    padding: 0 var(--right) 0 var(--left);
  }
  .moving > .root, .moving > .page { transition: transform var(--slide); }
  .page {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    display: flex;
    flex-direction: column;
    max-height: var(--mc-page-max, calc(100vh - 24px - 16px - var(--mc-fade-bottom)));
    color: var(--mc-text);
    font: var(--mc-type-body);
  }
  .left { transform: translateX(-100%); }
  .right { transform: translateX(100%); }
  /* Once it has gone, and not while it slides: what is hidden takes no focus. */
  .pages:not(.moving) > .left { visibility: hidden; }

  .bar {
    flex: none;
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin-bottom: 10px;
    /* Clear of the sheet's close disc, in a sheet; nothing anywhere else. */
    padding-right: var(--mc-sheet-corner, 0px);
  }
  .bar > :global(button:first-child) { margin-left: 0; }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    /* On the discs' centre line, and still there when it wraps. */
    padding-top: 2px;
    font: var(--mc-type-title);
    letter-spacing: -0.02em;
    overflow-wrap: anywhere;
  }
  .body {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    touch-action: pan-y;
    /* Room for a focus ring at either side, and the last line clear of the edge. */
    margin: 0 -4px;
    padding: 2px 4px 8px;
  }

  /* On a phone the discs are bigger and stand higher; level with them. */
  @media only screen and (max-width: 620px) {
    h2 { padding-top: 0; margin-top: -3px; }
  }

  @media (prefers-reduced-motion: reduce) {
    .moving, .moving > .root, .moving > .page { transition: none; }
  }
</style>
