<script lang="ts">
/**
 * When and where the flight is, between the readouts at the top of a desk's
 * or a tablet's view: the day and the time of the weather flown through, the
 * map's red dot while that is the sky's now, and the place under the
 * aircraft where the geocoder knows one. The place goes first where there
 * is little room, and all of it where there is none.
 */
import { onDestroy, onMount } from "svelte";
import { format } from "date-fns";
import { _ } from "svelte-i18n";
import getDfnLocale from "../../../locale/locale";
import { currentLocale } from "../../../locale/t";
import { reverseGeocode } from "../../../lib/reverseGeocode";
import type { Pilot } from "../../../lib/studio/flight/pilot";
import { flownLive, placeOutdated } from "../../../lib/studio/flight/whenWhere";
import { archiveWindow, cloudsTime, replay } from "../../../stores";

export let pilot: Pilot;
/** The room there is, from `left` to `right`, and the middle of the view, CSS pixels. */
export let left: number;
export let right: number;
export let middle: number;

/** How often the clock and the place are looked at, ms. */
const LOOK_MS = 5000;
/** The bubble's own padding, both sides, and the least a place is worth showing in, CSS pixels. */
const PADDING = 24;
const PLACE_LEAST = 80;

let now = Date.now();
let place: string | null = null;
let asked: { lon: number; lat: number } | null = null;
let gone = false;

/** Look the place up again once the aircraft is well away from the last one. To a hundredth of a degree: no more is said of it. */
async function look(): Promise<void> {
  now = Date.now();
  const { lon, lat } = pilot.telemetry.state;
  if (!placeOutdated(asked, lon, lat)) return;
  const mine = { lon, lat };
  asked = mine;
  const found = await reverseGeocode(Number(lat.toFixed(2)), Number(lon.toFixed(2)), currentLocale(), "local", "flight");
  // A lookup overtaken by the next one comes back empty.
  if (!gone && asked === mine) place = found;
}
onMount(() => {
  void look();
  const timer = setInterval(() => { void look(); }, LOOK_MS);
  return () => clearInterval(timer);
});
onDestroy(() => { gone = true; });

$: scan = $cloudsTime.shown ?? $cloudsTime.newest;
$: when = format(scan === null ? now : scan * 1000, "EEE d MMM, HH:mm", { locale: getDfnLocale() });
$: live = flownLive($cloudsTime, $archiveWindow !== null, $replay, now / 1000);

let width = 0;
let timeWidth = 0;
$: room = right - left;
$: fits = timeWidth > 0 && timeWidth + PADDING <= room;
$: placed = place !== null && timeWidth + PADDING + PLACE_LEAST <= room;
/* In the middle of the view, or as near it as the readouts either side leave room. */
$: centre = Math.max(left + width / 2, Math.min(right - width / 2, middle));
</script>

<div class="when-where" class:fits style:left={`${centre}px`} style:max-width={`${Math.max(0, room)}px`} bind:clientWidth={width}>
  <span class="when" bind:clientWidth={timeWidth}>
    {#if live}<span class="live"><i></i>{$_("latest")}</span>{/if}
    <time>{when}</time>
  </span>
  {#if placed}<span class="place">{place}</span>{/if}
</div>

<style>
  .when-where {
    position: absolute;
    top: calc(var(--mc-safe-top) + 16px);
    display: flex;
    gap: 10px;
    box-sizing: border-box;
    width: max-content;
    padding: 8px 12px;
    border-radius: 10px;
    background: rgba(5, 7, 10, 0.55);
    font: 700 14px/1.3 var(--mc-font);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    transform: translateX(-50%);
    /* Hidden, not gone, where it has no room: its width is what says when it has. */
    visibility: hidden;
  }
  .when-where.fits { visibility: inherit; }
  :global(.flight-deck.touch) > .when-where { top: var(--deck-top); }
  .when { display: flex; flex: none; gap: 10px; }
  .live { display: inline-flex; align-items: center; gap: 6px; }
  .live i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--mc-red);
    animation: live 1s ease-in-out infinite alternate;
  }
  @keyframes live {
    to { opacity: 0.35; }
  }
  .place { overflow: hidden; max-width: 260px; color: #c9d0d8; font-weight: 600; text-overflow: ellipsis; }
  @media (prefers-reduced-motion: reduce) {
    .live i { animation: none; }
  }
  /* A phone's top row has no room, whichever way it is held. */
  @container mc-frame (max-height: 520px) or (max-width: 560px) {
    :global(.flight-deck.touch) > .when-where { display: none; }
  }
</style>
