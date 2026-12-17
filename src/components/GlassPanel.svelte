<script lang="ts">
import { createEventDispatcher, onMount } from "svelte";
import CloseDisc from "./CloseDisc.svelte";
import { smallScreen } from "../stores";
import { holdNativeChrome } from "../lib/nativeBridge";
import { modalDialog } from "../lib/modalDialog";

/**
 * A panel of text over the map: About, Settings, Connection details.
 *
 * One component, two frames, chosen by the screen: the same split the storm
 * panels make in App.svelte, so everything that opens over the map takes the
 * same two shapes. On a desktop it is a panel floating over the map; on a
 * phone it is the sheet (CellSheet) a storm's details come up in, at full
 * height, pulled down to dismiss. A floating card the size of a phone's
 * screen would have no grip and no slide, beside storm sheets that have both.
 *
 * Glass, so the map stays in view behind whatever is being read, in the
 * reading material (`.glass-reading` in src/glass.css) and not the chrome's.
 * The chrome's glass boosts saturation and lifts the backdrop, which makes a
 * pill look like a lens and is wrong under a paragraph over a squall line:
 * the radar comes through brighter than it is on the map. See the material for how it holds up. The
 * sheet takes the same material, so the panel reads the same on both.
 *
 * No backdrop dim: the map stays at full strength around the panel, and a tap
 * on it (anywhere outside the floating panel) closes it, as does Escape.
 *
 * Close is the panels' glass disc in the top-right corner, in the chrome's
 * tints; see CloseDisc. On a phone the sheet draws it, out of the scroll.
 */

export let title: string;

/** Fill what the map leaves, for a wall of readings; otherwise a reading column. */
export let wide = false;

/** Wider than a reading column where the screen has room, for a picture beside its facts; as tall as it needs. */
export let broad = false;

/* The sheet is the storm panels' chunk, not this one's: it brings the cell's
   details, charts and model with it, which About has no use for on a desktop. */
const loadSheet = () => import("./CellSheet.svelte");
import Lazy from "./Lazy.svelte";

const dispatch = createEventDispatcher();
const titleId = `panel-${Math.random().toString(36).slice(2)}`;

function close() {
  dispatch("close");
}

onMount(holdNativeChrome);
</script>

<style>
  :where(dialog.panel) {
    margin: 0;
    padding: 0;
    border: 0;
    max-width: none;
    max-height: none;
    background: transparent;
    color: inherit;
    overflow: visible;
  }

  .panel {
    color: var(--mc-text);
    font-family: var(--mc-font);
    outline: none;
  }

  dialog.panel {
    display: none;
  }
  dialog.panel[open] {
    display: flex;
    flex-direction: column;
    opacity: 1;
    transition: opacity var(--mc-motion-fast) var(--mc-ease);
  }
  @starting-style {
    dialog.panel[open] {
      opacity: 0;
    }
  }
  dialog.panel:modal {
    overscroll-behavior: contain;
  }
  dialog.panel::backdrop {
    background: transparent;
    overflow: hidden;
    overscroll-behavior: contain;
    -webkit-user-select: none;
    user-select: none;
  }
  dialog.panel:global(.fallback-modal) {
    z-index: var(--mc-z-panel);
    overscroll-behavior: contain;
  }

  .floating {
    /* Clears the top line of chrome (its tallest members, the 44px discs, as
       well as the Live pill) so the control it was opened from stays in
       view. The side insets are the notch's, which in landscape is on a side
       rather than the top. */
    --panel-top: calc(var(--mc-top-stack) + var(--mc-control-lg) + var(--mc-gutter));
    --panel-bottom: calc(var(--mc-safe-bottom) + var(--mc-gutter));
    --panel-left: calc(var(--mc-gutter) + env(safe-area-inset-left, 0px));
    --panel-right: calc(var(--mc-gutter) + env(safe-area-inset-right, 0px));
    position: fixed;
    top: var(--panel-top);
    bottom: auto;
    left: var(--panel-left);
    right: var(--panel-right);
    margin: 0 auto;
    width: min(31rem, calc(100% - var(--panel-left) - var(--panel-right)));
    max-height: calc(100% - var(--panel-top) - var(--panel-bottom));
    box-sizing: border-box;
  }
  /* A wall of readings: paging through a narrow column of them is worse than
     reading a wide one. */
  .floating.wide {
    width: min(72rem, calc(100% - var(--panel-left) - var(--panel-right)));
    height: calc(100% - var(--panel-top) - var(--panel-bottom));
  }
  .floating.broad {
    width: min(56rem, calc(100% - var(--panel-left) - var(--panel-right)));
  }

  .floating header {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 8px;
    /* Top and right match, so the disc sits square in the corner with the
       same air on both sides of it. */
    padding: 14px 14px 6px var(--mc-drawer-pad);
  }
  /* The drawer's title, as the storm panel sets it: bold and a clear step
     above everything in the panel, so the panel says what it is at a glance. */
  h2 {
    flex: 1 1 auto;
    margin: 0;
    font: var(--mc-type-title);
    letter-spacing: -0.02em;
  }

  /* The only scroller: the panel stops at the bottom of the screen, so a long
     body scrolls inside it instead of running off the map, and fades out at
     both ends into the glass instead of being cut off under the header and
     at the rim. The padding is the fade's length, so the first and last
     lines rest clear of it. */
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    padding: var(--mc-fade-top) var(--mc-drawer-pad) var(--mc-fade-bottom);
    -webkit-mask-image: linear-gradient(to bottom,
      transparent, #000 var(--mc-fade-top),
      #000 calc(100% - var(--mc-fade-bottom)), transparent);
    mask-image: linear-gradient(to bottom,
      transparent, #000 var(--mc-fade-top),
      #000 calc(100% - var(--mc-fade-bottom)), transparent);
  }

  /* In the sheet, which scrolls and insets the body itself: the header is
     the storm panel's (StormPanel.svelte), the disc pulled into the corner
     the sheet keeps clear for it, and the body is the reading. */
  .in-sheet {
    font: var(--mc-type-body);
  }
  .in-sheet header {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin-bottom: 14px;
    padding-right: var(--mc-sheet-corner, 0px);
  }
  .in-sheet h2 {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  /* A phone on its side has about 375px of height for all of this, and half of
     it should not go to a gap above the panel. The top line goes behind it
     here; the panel is modal anyway, and the reading beats the affordance. */
  @media (max-height: 480px) {
    .floating {
      --panel-top: calc(var(--mc-safe-top) + var(--mc-gutter));
      --panel-bottom: calc(var(--mc-safe-bottom) + var(--mc-gutter) / 2);
    }
    .floating header {
      padding: 10px 10px 4px 14px;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    dialog.panel[open] {
      transition: none;
    }
  }
</style>

{#if $smallScreen}
  <Lazy load={loadSheet} floating let:module>
    <!-- The sheet is the dialog, and draws the close disc in its corner, where
         it stays while the reading scrolls; see lib/sheetContext.ts. -->
    <svelte:component this={module.default} full halfway={false} material="reading" onClose={close} dialogLabelledBy={titleId}>
      <div class="panel in-sheet mc-selectable">
        <header>
          <h2 id={titleId}>{title}</h2>
        </header>
        <slot />
      </div>
    </svelte:component>
  </Lazy>
{:else}
  <dialog
    class="panel floating glass glass-tray glass-reading"
    class:wide
    class:broad
    aria-labelledby={titleId}
    tabindex="-1"
    use:modalDialog={{ onClose: close }}>
    <header>
      <h2 id={titleId} class="mc-selectable">{title}</h2>
      <CloseDisc material="chrome" on:click={close} />
    </header>
    <div class="body mc-selectable">
      <slot />
    </div>
  </dialog>
{/if}
