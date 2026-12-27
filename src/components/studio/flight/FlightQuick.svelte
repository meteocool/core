<script lang="ts">
/**
 * What most readers want next and few know the keys for: another storm, and
 * another view of this one, its button called by the view it goes to. And
 * while the aircraft is in cloud, rain or hail too thick to see through, the
 * bubble of clear air, before the two, gone again with the cloud. In every
 * view, and faint in the clean one, where it can be put away.
 *
 * The same bar for a mouse and for a finger. Whoever shows it says where:
 * the deck at the foot of a desk's view, the touch controls in the top row or
 * over their strip. Where the view is small its words are short, and with no
 * room for those either there are only the icons.
 */
import { faCloudBolt } from "@fortawesome/free-solid-svg-icons/faCloudBolt";
import { faEye } from "@fortawesome/free-solid-svg-icons/faEye";
import { faShieldHalved } from "@fortawesome/free-solid-svg-icons/faShieldHalved";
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
/** The room there is for it across, CSS pixels. */
export let room = Infinity;
/** What the next storm and the next view need of that with their words, CSS pixels. */
export let least = 0;
/** The weather along the track is up where this stands: over it. */
export let raised = false;
/** Put away in the clean view; the other views have it all the same. */
export let hidden = false;

const { deck: flightDeck } = pilot.craft;
$: status = $flightStatus;
$: clean = status.view === "clean";
$: after = nextFlightView(status.view);
$: view = after === "cockpit" && !flightDeck ? "seat" : after;
$: offered = status.thick && !status.crash;

/* Its words, or the icons alone where those do not fit: tried again whenever the room or what is in it is another. */
/** What the bar has round its buttons and between two of them, CSS pixels. */
const ROUND = 10;
let width = 0;
let nextWidth = 0;
let viewWidth = 0;
let icons = false;
function refit(..._changed: unknown[]): void {
  icons = false;
}
$: refit(room, offered, clean);
$: if (!icons && room > 0 && width > room) icons = true;
$: if (!icons && nextWidth && viewWidth) least = nextWidth + viewWidth + ROUND;

/** On to the next storm. A thumb finds this too easily to lose a flight by; one that is over has nothing left to ask about. */
function next(): void {
  if (touch && !status.crash) pilot.ask("next");
  else pilot.act("next");
}
</script>

{#if !(clean && hidden)}
  <div class="quick glass glass-pill" class:finger={touch} class:compact class:icons class:faded={clean} class:over-profile={raised} bind:offsetWidth={width}>
    {#if offered}
      <button type="button" class="bubble" class:lit={status.bubble !== null} tabindex="-1" aria-pressed={status.bubble !== null}
        title={$_("studio.flight.keys.bubble")} aria-label={$_("studio.flight.bubble.title")} on:click={() => pilot.act("bubble")}>
        <Icon icon={faShieldHalved} /> <span>{$_("studio.flight.touch.bubble")}</span>{#if !touch} <kbd>E</kbd>{/if}
      </button>
    {/if}
    <button type="button" tabindex="-1" title={$_("studio.flight.keys.next")} aria-label={$_("studio.flight.next_ask.go")}
      bind:offsetWidth={nextWidth} on:click={next}>
      <Icon icon={faCloudBolt} /> <span class="full">{$_("studio.flight.next_ask.go")}</span><span class="short">{$_("studio.flight.quick.next")}</span>{#if !touch} <kbd>N</kbd>{/if}
    </button>
    <button type="button" tabindex="-1" title={$_(flightDeck ? "studio.flight.keys.view" : "studio.flight.keys.view_plain")}
      aria-label={$_(`studio.flight.quick.${view}`)} bind:offsetWidth={viewWidth} on:click={() => pilot.act("view")}>
      <Icon icon={faEye} /> <span class="full">{$_(`studio.flight.quick.${view}`)}</span><span class="short">{$_("studio.flight.quick.view")}</span>{#if !touch} <kbd>V</kbd>{/if}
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
  .short, .icons span { display: none; }
  .bubble { animation: offered 0.25s ease-out; }
  .bubble.lit { background: color-mix(in srgb, var(--mc-orange) 26%, transparent); color: var(--mc-orange); }
  @keyframes offered {
    from { opacity: 0; }
  }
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
  .finger { flex: none; pointer-events: auto; touch-action: none; }
  .finger.faded:not(:focus-within) { opacity: 0.5; }
  .finger button { height: 42px; touch-action: none; }
  .finger button:not(.lit):hover { background: transparent; }
  .finger button:not(.lit):active { background: var(--mc-tint-hover); }
  .finger .hide { width: 42px; }
  /* In a narrow window as on a phone, short words. */
  @container mc-frame (max-width: 560px) {
    .full { display: none; }
    .quick:not(.icons) .short { display: inline; }
  }
  /* On a phone, a little less of it: the view is behind it. */
  @container mc-frame (max-height: 520px) or (max-width: 560px) {
    .finger .full { display: none; }
    .finger:not(.icons) .short { display: inline; }
    .finger { padding: 3px; }
    .finger button { gap: 7px; height: 36px; padding: 0 12px; font-size: 13px; }
    .finger .hide { width: 36px; padding: 0; }
    .finger.compact button { gap: 5px; height: 30px; padding: 0 9px; font-size: 12px; }
    .finger.compact .hide { width: 30px; padding: 0; }
  }
</style>
