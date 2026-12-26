<script lang="ts">
/**
 * When and where the flight is, between the readouts at the top of a desk's
 * or a tablet's view: the day and the time of the weather flown through, the
 * map's red dot while that is the sky's now, and the place under the
 * aircraft, with its country, where the geocoder knows one. And whether the
 * flight has the real day and night (lib/studio/flight/settings.ts) or is
 * always lit as by day, as a button from the one to the other: a sun for
 * always day; with the real ones a sun or a moon, whichever is up there and
 * then, and a small clock on it. The place goes first where there is little
 * room, the button next, and all of it where there is none.
 */
import { onDestroy, onMount } from "svelte";
import { format } from "date-fns";
import { _ } from "svelte-i18n";
import { faClock } from "@fortawesome/free-solid-svg-icons/faClock";
import { faMoon } from "@fortawesome/free-solid-svg-icons/faMoon";
import { faSun } from "@fortawesome/free-solid-svg-icons/faSun";
import Icon from "../../Icon.svelte";
import getDfnLocale from "../../../locale/locale";
import { currentLocale } from "../../../locale/t";
import { placeInCountry } from "../../../lib/reverseGeocode";
import type { Pilot } from "../../../lib/studio/flight/pilot";
import { flightSettings, nightShown, setRealNight } from "../../../lib/studio/flight/settings";
import { flownLive, placeGone, placeOutdated, sunDown } from "../../../lib/studio/flight/whenWhere";
import { archiveWindow, cloudsTime, replay } from "../../../stores";

export let pilot: Pilot;
/** The room there is, from `left` to `right`, and the middle of the view, CSS pixels. */
export let left: number;
export let right: number;
export let middle: number;

/** How often the clock and the place are looked at, ms. */
const LOOK_MS = 5000;
/** And whether the aircraft is somewhere else altogether, ms: N puts it there with the view black for a moment, and the old place must not be there after it. */
const MOVED_MS = 200;
/** The bubble's own padding, both sides, and the least a place is worth showing in, CSS pixels. */
const PADDING = 24;
const PLACE_LEAST = 80;
/** What the button for day and night takes with the gap before it, as the stylesheet has it, CSS pixels. */
const SKY_WIDTH = 36;

let now = Date.now();
/** Where the aircraft was when last looked at. */
let at = { lon: pilot.telemetry.state.lon, lat: pilot.telemetry.state.lat };
/** The place shown, and where the aircraft was when it was asked for. */
let place: { name: string; for: { lon: number; lat: number } } | null = null;
let asked: { lon: number; lat: number } | null = null;
let gone = false;

/** Look the place up again once the aircraft is well away from the last one. To a hundredth of a degree: no more is said of it. */
async function look(): Promise<void> {
  now = Date.now();
  const { lon, lat } = pilot.telemetry.state;
  at = { lon, lat };
  if (!placeOutdated(asked, lon, lat)) return;
  const mine = { lon, lat };
  asked = mine;
  const found = await placeInCountry(Number(lat.toFixed(2)), Number(lon.toFixed(2)), currentLocale(), "flight");
  // A lookup overtaken by the next one comes back empty.
  if (!gone && asked === mine) place = found === null ? null : { name: found, for: mine };
}
/** Take a place away that the aircraft is no longer at, whatever the next lookup takes, and ask for the new one at once. */
function leave(): void {
  const { lon, lat } = pilot.telemetry.state;
  if (place && placeGone(place.for, lon, lat)) place = null;
  if (asked && placeGone(asked, lon, lat)) void look();
}
onMount(() => {
  void look();
  const timers = [setInterval(() => { void look(); }, LOOK_MS), setInterval(leave, MOVED_MS)];
  return () => timers.forEach(clearInterval);
});
onDestroy(() => { gone = true; });

$: scan = $cloudsTime.shown ?? $cloudsTime.newest;
$: time = scan === null ? now : scan * 1000;
$: when = format(time, "EEE d MMM, HH:mm", { locale: getDfnLocale() });
$: live = flownLive($cloudsTime, $archiveWindow !== null, $replay, now / 1000);
$: night = sunDown(at.lon, at.lat, time);

$: real = nightShown($flightSettings);
$: moon = real && night;

/** The focus is given back at once: the space bar and Enter are the flight's. */
function flip(event: MouseEvent): void {
  setRealNight(!real);
  (event.currentTarget as HTMLElement).blur();
}

let width = 0;
let timeWidth = 0;
$: room = right - left;
$: fits = timeWidth > 0 && timeWidth + PADDING <= room;
$: switched = timeWidth + PADDING + SKY_WIDTH <= room;
$: placed = place !== null && timeWidth + PADDING + (switched ? SKY_WIDTH : 0) + PLACE_LEAST <= room;
/* In the middle of the view, or as near it as the readouts either side leave room. */
$: centre = Math.max(left + width / 2, Math.min(right - width / 2, middle));
</script>

<div class="when-where" class:fits style:left={`${centre}px`} style:max-width={`${Math.max(0, room)}px`} bind:clientWidth={width}>
  <span class="when" bind:clientWidth={timeWidth}>
    {#if live}<span class="live"><i></i>{$_("latest")}</span>{/if}
    <time>{when}</time>
  </span>
  {#if placed}<span class="place">{place?.name}</span>{/if}
  {#if switched}
    <button type="button" class="sky" class:real class:moon tabindex="-1" aria-pressed={real} aria-label={$_("studio.flight.day_night.real")}
      title={$_(real ? "studio.flight.day_night.real" : "studio.flight.day_night.always")} on:click={flip}>
      <Icon icon={moon ? faMoon : faSun} />
      {#if real}<span class="clock"><Icon icon={faClock} /></span>{/if}
    </button>
  {/if}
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
  .place { overflow: hidden; max-width: 340px; color: #c9d0d8; font-weight: 600; text-overflow: ellipsis; }
  /* As tall as the bubble to press, its padding with it. */
  .sky {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: 38px;
    margin: -8px -12px -8px 0;
    padding: 0 8px 0 0;
    border: 0;
    background: none;
    color: #ffcf4d;
    font-size: 16px;
    pointer-events: auto;
    cursor: pointer;
  }
  .sky.moon { color: #cfdcff; }
  .sky:hover { filter: brightness(1.15); }
  .sky:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -4px; border-radius: 10px; }
  /* It goes by the clock: a small one at its foot, on a disc of the bubble's own dark. */
  .clock {
    position: absolute;
    right: 9px;
    bottom: 7px;
    display: grid;
    place-items: center;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    background: #101317;
    color: #fff;
    font-size: 9px;
  }
  @media (prefers-reduced-motion: reduce) {
    .live i { animation: none; }
  }
  /* A phone's top row has no room, whichever way it is held. */
  @container mc-frame (max-height: 520px) or (max-width: 560px) {
    :global(.flight-deck.touch) > .when-where { display: none; }
  }
</style>
