<script lang="ts">
import { _ } from "svelte-i18n";
import { flightPausesAway, setFlightPausesAway } from "../../../lib/studio/flight/awayPause";

/** Under the touch controls' resume button rather than the deck's paused note. */
export let touch = false;

function change(event: Event): void {
  const box = event.currentTarget as HTMLInputElement;
  setFlightPausesAway(box.checked);
  // Back to the flight's keys: a focused box would keep the outline, and Space or Enter on it would tick it.
  box.blur();
}
</script>

<!-- On the pause screen: whether going to another tab or app pauses the flight, as it did this time, perhaps. -->
<label class="away" class:touch>
  <input type="checkbox" checked={$flightPausesAway} on:change={change} />
  {$_("studio.flight.pause_away")}
</label>

<style>
  .away {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 6px 14px;
    border-radius: var(--mc-radius-pill);
    background: rgba(5, 7, 10, 0.6);
    color: #f2f4f7;
    font: 600 13px/1.2 var(--mc-font);
    cursor: pointer;
    pointer-events: auto;
  }
  .away input { width: 15px; height: 15px; margin: 0; accent-color: var(--mc-orange); cursor: pointer; }
  /* Under the resume button in the middle of the view, and as large to the thumb. */
  .away.touch {
    position: absolute;
    left: 50%;
    top: calc(50% + 40px);
    padding: 10px 16px;
    background: rgba(5, 7, 10, 0.72);
    transform: translateX(-50%);
    touch-action: manipulation;
    white-space: nowrap;
  }
  .away.touch input { width: 18px; height: 18px; }
</style>
