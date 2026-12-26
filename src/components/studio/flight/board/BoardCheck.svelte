<script lang="ts">
/**
 * The check the board may ask of a reader before it takes a flight
 * (lib/studio/flight/board/turnstile.ts), on a card of the deck's: an
 * invitation to fly with others, which the flight never waits for. The
 * widget draws itself only when it has something to ask; the card round it
 * is there only then, saying what it is for, with one large button to fly on
 * alone instead. Either way it is not up again until the next take-off
 * (lib/studio/flight/board/session.ts, `Invitation`).
 *
 * The widget's place is in the page from the start and never taken out of
 * it: it is where the check runs, asked or not. While it does not ask, it is
 * folded to nothing instead, since Turnstile leaves its "Success!" up after
 * the reader has answered, until the next check.
 */
import { _ } from "svelte-i18n";
import type { BoardDeck } from "./meteoairBoard";

export let board: BoardDeck;

const { asking, place, alone } = board.check;
/** The widget's place, given to it once it is in the page. */
const hold = (element: HTMLElement) => place(element);
</script>

<section class="board-check" class:asking={$asking} class:glass={$asking} class:glass-tray={$asking}
  aria-label={$asking ? $_("studio.flight.board.check.title") : undefined}>
  {#if $asking}
    <h2>{$_("studio.flight.board.check.title")}</h2>
    <p>{$_("studio.flight.board.check.hint")}</p>
  {/if}
  <div class="widget" use:hold></div>
  {#if $asking}
    <button type="button" class="glass-pill" tabindex="-1" aria-describedby="board-check-once" on:click={alone}>
      {$_("studio.flight.board.check.alone")}
    </button>
    <p class="once" id="board-check-once">{$_("studio.flight.board.check.once")}</p>
  {/if}
</section>

<style>
  /* Where it stands is the deck's to say (FlightDeck.svelte): last of its cards in the middle, nothing to see and no room
     taken while it does not ask. */
  .board-check {
    position: relative;
    z-index: 3;
    width: 332px;
    max-width: 100%;
    box-sizing: border-box;
    color: var(--mc-text);
    font: 13px/1.35 var(--mc-font);
    pointer-events: none;
  }
  .board-check.asking { padding: 14px 16px 12px; }
  /* Flown by touch, the sticks have the bottom: under the top rows of readouts instead, or as far up as a low screen
     needs for the whole card to be on it. */
  :global(.flight-deck.touch) .board-check {
    position: absolute;
    top: clamp(var(--deck-top), calc(100cqh - 276px), calc(var(--deck-top) + 96px));
    left: 50%;
    width: min(332px, calc(100% - 32px));
    transform: translateX(-50%);
  }
  /* The deck lets presses through what is on it to the view (FlightDeck.svelte); not on this card while it asks. */
  .board-check.asking { pointer-events: auto; }
  h2 {
    margin: 0 0 4px;
    font: var(--mc-type-heading);
  }
  p {
    margin: 0 0 12px;
    color: var(--mc-text-2);
  }
  /* The widget is 65px tall when it asks; nothing when it does not, whatever Turnstile still shows in it. */
  .widget {
    height: 0;
    overflow: hidden;
  }
  .board-check.asking .widget {
    height: auto;
    min-height: 65px;
    overflow: visible;
  }
  button {
    display: block;
    width: 100%;
    min-height: 44px;
    margin-top: 12px;
    padding: 6px 16px;
    border: 0;
    background: var(--mc-accent);
    color: #fff;
    font: 650 15px/1.2 var(--mc-font);
    cursor: pointer;
  }
  button:hover { background: var(--mc-accent-strong); }
  button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .once {
    margin: 7px 0 0;
    font-size: 11.5px;
    text-align: center;
  }
  /* A phone on its side under a browser's bars: wider and closer set, for all of it to be on the screen. */
  @container mc-frame (max-height: 380px) {
    .board-check.asking { padding: 10px 14px 8px; }
    :global(.flight-deck.touch) .board-check {
      top: clamp(var(--deck-top), calc(100cqh - 246px), calc(var(--deck-top) + 96px));
      /* Between the thrust and the stick, which stay in reach. */
      width: clamp(300px, calc(100% - 310px), 430px);
    }
    p { margin-bottom: 8px; }
    button { margin-top: 8px; }
    .once { margin: 5px 0 0; }
  }
</style>
