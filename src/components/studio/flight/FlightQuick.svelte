<script lang="ts">
/**
 * What most readers want next and few know the keys for: another storm, and
 * another view of this one, its button called by the view it goes to. In
 * every view, and faint in the clean one, where it can be put away.
 *
 * The same bar for a mouse and for a finger. Whoever shows it says where:
 * the deck at the foot of a desk's view, the touch controls in the top row or
 * over their strip.
 */
import { faCloudBolt } from "@fortawesome/free-solid-svg-icons/faCloudBolt";
import { faEye } from "@fortawesome/free-solid-svg-icons/faEye";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { _ } from "svelte-i18n";
import Icon from "../../Icon.svelte";
import type { Pilot } from "../../../lib/studio/flight/pilot";
import { flightStatus, nextFlightView } from "../../../lib/studio/store";

export let pilot: Pilot;
/** Under a finger: no keys named, and the next storm asked about first (`Pilot.ask`). */
export let touch = false;
/** In the top row of a phone on its side, between the readouts: smaller, as high as the way out there. */
export let compact = false;
/** How wide the next storm's button is, which is never cut short: what the bar needs at least, CSS pixels. */
export let nextWidth = 0;
/** The weather along the track is up where this stands: over it. */
export let raised = false;
/** Put away in the clean view; the other views have it all the same. */
export let hidden = false;

const { deck: flightDeck } = pilot.craft;
$: status = $flightStatus;
$: clean = status.view === "clean";
$: after = nextFlightView(status.view);
$: view = after === "cockpit" && !flightDeck ? "seat" : after;

/** On to the next storm. A thumb finds this too easily to lose a flight by; one that is over has nothing left to ask about. */
function next(): void {
  if (touch && !status.crash) pilot.ask("next");
  else pilot.act("next");
}
</script>

{#if !(clean && hidden)}
  <div class="quick glass glass-pill" class:finger={touch} class:compact class:faded={clean} class:over-profile={raised}>
    <button type="button" tabindex="-1" title={$_("studio.flight.keys.next")} bind:clientWidth={nextWidth} on:click={next}>
      <Icon icon={faCloudBolt} /> <span>{$_("studio.flight.next_ask.go")}</span>{#if !touch} <kbd>N</kbd>{/if}
    </button>
    <button type="button" class="view" tabindex="-1" title={$_(flightDeck ? "studio.flight.keys.view" : "studio.flight.keys.view_plain")}
      on:click={() => pilot.act("view")}>
      <Icon icon={faEye} /> <span>{$_(`studio.flight.quick.${view}`)}</span>{#if !touch} <kbd>V</kbd>{/if}
    </button>
    {#if clean}
      <button type="button" class="hide" tabindex="-1" title={$_("hide")} aria-label={$_("hide")} on:click={() => { hidden = true; }}>
        <Icon icon={faXmark} />
      </button>
    {/if}
  </div>
{/if}

<style>
  .quick {
    display: flex;
    gap: 2px;
    box-sizing: border-box;
    padding: 4px;
    transition: opacity 0.2s;
  }
  .quick.faded:not(:hover, :focus-within) { opacity: 0.32; }
  button {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 8px;
    height: 38px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: transparent;
    color: var(--mc-text);
    font: 600 14px/1 var(--mc-font);
    white-space: nowrap;
    cursor: pointer;
    pointer-events: auto;
  }
  button :global(svg) { flex: none; }
  .hide { width: 38px; padding: 0; justify-content: center; color: var(--mc-text-2); font-size: 12px; }
  button:hover { background: rgba(255, 255, 255, 0.2); }
  button:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  kbd {
    padding: 3px 6px;
    border-radius: 5px;
    background: color-mix(in srgb, var(--mc-text) 16%, transparent);
    font: 600 11px/1 var(--mc-font);
  }

  /* Under a finger there is no pointing at it first to make it out: less faint, and lit only by the press itself. */
  .finger { max-width: 100%; pointer-events: auto; touch-action: none; }
  .finger.faded:not(:focus-within) { opacity: 0.5; }
  .finger button { height: 42px; touch-action: none; }
  .finger button:hover { background: transparent; }
  .finger button:active { background: var(--mc-tint-hover); }
  .finger .hide { width: 42px; }
  /* The longest names of a view are cut short on the narrowest phones; the next storm's never is. */
  .finger .view { flex: 0 1 auto; min-width: 0; }
  .finger .view span { min-width: 0; overflow: hidden; line-height: 1.3; text-overflow: ellipsis; }
  /* On a phone, a little less of it: the view is behind it. */
  @container mc-frame (max-height: 520px) or (max-width: 560px) {
    .finger { padding: 3px; }
    .finger button { gap: 7px; height: 36px; padding: 0 12px; font-size: 13px; }
    .finger .hide { width: 36px; padding: 0; }
    .finger.compact button { gap: 5px; height: 30px; padding: 0 9px; font-size: 12px; }
    .finger.compact .hide { width: 30px; padding: 0; }
  }
</style>
