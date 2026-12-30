<script lang="ts">
/**
 * The chase team being watched (lib/chase/watch.ts), as a small card under
 * the logo, beside the tool rail where there is one: the team's name and how
 * its connection stands, and, opened, each member with what they said of
 * themselves and how far and which way they are from the reader, where the
 * reader's position is known; then the pin, and what the members saw
 * falling, with who saw it and when.
 *
 * It is the page's answer to a link someone opened: that the link worked,
 * whose team this is, and who is out. Everything in it is read: the page
 * never joins a team, and sends no position, status or pin. A join link is
 * told so, and where joining is done.
 *
 * Closed to its header on a phone, where the map is the point.
 */
import { faChevronDown } from "@fortawesome/free-solid-svg-icons/faChevronDown";
import { faExpand } from "@fortawesome/free-solid-svg-icons/faExpand";
import { faLocationDot } from "@fortawesome/free-solid-svg-icons/faLocationDot";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { boundingExtent } from "ol/extent";
import { fromLonLat } from "ol/proj";
import { _, locale } from "svelte-i18n";
import Icon from "./Icon.svelte";
import type { LayerManager } from "../lib/LayerManager";
import { chaseColour } from "../lib/chase/palette";
import { stopWatchingLink } from "../lib/chase/fromLink";
import { shownSightings } from "../lib/chase/sightings";
import { teamPadding } from "../lib/chase/fit";
import { placesOf, saidOf } from "../lib/chase/team";
import { chaseField, chaseStatus, chaseTeam, chaseWatched } from "../lib/chase/watch";
import { currentLocale } from "../locale/t";
import { whereText } from "../lib/closestPass";
import { fromSite } from "../lib/sweepGeometry";
import { railBox } from "../lib/toolRail";
import { latLon, smallScreen } from "../stores";

export let layerManager: LayerManager;

let open = !$smallScreen;
let card: HTMLElement | undefined;

$: view = $chaseTeam;
$: state = $chaseStatus?.state ?? "connecting";
$: ended = $chaseStatus?.state === "ended" ? $chaseStatus.why : null;
$: places = placesOf(view);
/* What the members saw, newest first; the language is read so the clock follows it. */
$: sightings = $locale !== undefined ? shownSightings(view, currentLocale()) : [];
/* Whether anyone on the public map is drawn as an area: the card says what that circle is. */
$: rough = $chaseField.some((team) => team.members.some((member) => !member.exact));
$: line = ended
  ? $_(ended === "missing" ? "chase.team.ended.missing" : "chase.team.ended.refused")
  : state === "live"
    ? $_("chase.team.watching")
    : $_(state === "retrying" ? "chase.team.reconnecting" : "chase.team.connecting");

/** How far and which way from the reader, or nothing where the reader's position is not known. */
function where(reader: number[] | null, at: { lat: number; lon: number } | null, t: typeof $_): string {
  if (!reader || !at) return "";
  const { groundM, azimuthDeg } = fromSite(reader[1], reader[0], at.lon, at.lat);
  return whereText(Math.round(groundM / 1000), azimuthDeg, t);
}

/* The team and its pin, all on screen: once by itself when a link's team
   first says where anyone is, since that is what the link was opened for,
   and again whenever the reader asks. */
function fit(): void {
  const map = layerManager.getCurrentMap();
  const size = map?.getSize();
  if (!map || !size || !places.length) return;
  const padding = teamPadding([size[0], size[1]], card?.getBoundingClientRect() ?? null, railBox(), $smallScreen);
  map.getView().fit(boundingExtent(places.map((place) => fromLonLat(place))), { padding, maxZoom: 12, duration: 400 });
}

let fitted: string | null = null;
$: if (card && places.length && $chaseWatched?.source === "link" && fitted !== $chaseWatched.team) {
  fitted = $chaseWatched.team;
  fit();
}
</script>

<section class="chase-team glass" class:open bind:this={card} aria-label={$_("chase.team.title")} data-state={ended ?? state}>
  <header>
    <button type="button" class="head" aria-expanded={open} on:click={() => { open = !open; }}>
      <span class="swatch" style:background={chaseColour(view?.team.colour)} aria-hidden="true"></span>
      <span class="what">
        <b>{view?.team.name || $_("chase.team.title")}</b>
        <span class="sub" role="status">{line}</span>
      </span>
      <span class="chevron" aria-hidden="true"><Icon icon={faChevronDown} /></span>
    </button>
    {#if places.length}
      <button type="button" class="tool fit" title={$_("chase.team.fit")} aria-label={$_("chase.team.fit")} on:click={fit}>
        <Icon icon={faExpand} />
      </button>
    {/if}
    <button type="button" class="tool close" title={$_("chase.team.close")} aria-label={$_("chase.team.close")} on:click={stopWatchingLink}>
      <Icon icon={faXmark} />
    </button>
  </header>
  {#if open}
    <div class="body">
      {#if $chaseWatched?.kind === "join" && !ended}
        <p class="note join">{$_("chase.team.join_hint")}</p>
      {/if}
      {#if view && !ended}
        <ul>
          {#each view.members as member (member.id)}
            {@const said = saidOf(member)}
            <li class="member" class:away={!member.at || member.stale} data-member={member.id} data-said={said}>
              <span class="swatch" style:background={chaseColour(member.colour)} aria-hidden="true"></span>
              <span class="name">{member.name}</span>
              <span class="said">{$_(`chase.team.status.${said}`)}</span>
              <span class="where">{where($latLon, member.at, $_)}</span>
            </li>
          {/each}
          {#if view.pin}
            <li class="pin">
              <span class="mark" style:color={chaseColour(view.team.colour)} aria-hidden="true"><Icon icon={faLocationDot} /></span>
              <span class="name">{view.pin.label || $_("chase.team.pin")}</span>
              <span class="said">{view.pin.label ? $_("chase.team.pin") : ""}</span>
              <span class="where">{where($latLon, view.pin, $_)}</span>
            </li>
          {/if}
        </ul>
        {#if !view.members.some((member) => member.at)}
          <p class="note nobody">{$_("chase.team.nobody")}</p>
        {/if}
        {#if sightings.length}
          <h3>{$_("chase.team.sightings")}</h3>
          <ul class="sightings">
            {#each sightings as { sighting, colour, name, clock } (sighting.id)}
              <li class="sighting" data-sighting={sighting.id}>
                <span class="swatch" style:background={chaseColour(colour)} aria-hidden="true"></span>
                <span class="name">
                  {sighting.hailMm !== null
                    ? $_("chase.team.sighting.hail_size", { values: { mm: sighting.hailMm } })
                    : $_(`chase.team.sighting.${sighting.falling}`)}
                </span>
                <span class="said">{[name, clock].filter(Boolean).join(" · ")}</span>
                <span class="where">{where($latLon, sighting, $_)}</span>
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
      {#if rough && !ended}
        <p class="note rough">{$_("chase.team.rough")}</p>
      {/if}
    </div>
  {/if}
</section>

<style>
  .chase-team {
    position: absolute;
    top: calc(var(--mc-top-stack) + var(--mc-control-lg) + var(--mc-gutter));
    left: calc(var(--mc-safe-left, 0px) + var(--mc-gutter) + var(--mc-rail-room, 0px));
    width: min(19rem, calc(100vw - 2 * var(--mc-gutter) - var(--mc-control-lg) - var(--mc-gutter)));
    box-sizing: border-box;
    border-radius: 14px;
    z-index: var(--mc-z-pill);
    font: 500 13px/1.3 var(--mc-font);
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    min-height: 44px;
  }
  .head {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 4px 6px 12px;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
  }
  .swatch {
    flex: 0 0 auto;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    box-shadow: 0 0 0 1.5px #fff, 0 0 0 2.5px rgba(0, 0, 0, 0.25);
  }
  .what {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .what b, .name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { color: var(--mc-text-2); font-size: 12px; }
  .chevron {
    flex: 0 0 auto;
    color: var(--mc-text-3);
    font-size: 11px;
    transition: transform 160ms;
  }
  .open .chevron { transform: rotate(180deg); }
  .tool {
    flex: 0 0 auto;
    width: 40px;
    height: 44px;
    border: 0;
    background: transparent;
    color: var(--mc-text-2);
    cursor: pointer;
    display: grid;
    place-items: center;
  }
  .body {
    border-top: 1px solid var(--mc-glass-edge);
    padding: 6px 12px 10px;
    max-height: min(50vh, 22rem);
    overflow-y: auto;
  }
  ul { list-style: none; margin: 0; padding: 0; }
  li {
    display: grid;
    grid-template-columns: 12px minmax(0, 1fr) auto;
    column-gap: 10px;
    align-items: center;
    padding: 5px 0;
  }
  li .name { grid-column: 2; font-weight: 600; }
  li .where { grid-column: 3; grid-row: 1; font-variant-numeric: tabular-nums; white-space: nowrap; }
  li .said { grid-column: 2 / 4; color: var(--mc-text-2); font-size: 12px; }
  li .said:empty { display: none; }
  li.away .swatch { opacity: 0.45; box-shadow: none; }
  li.away .name, li.away .where { color: var(--mc-text-2); }
  .mark { font-size: 13px; display: grid; place-items: center; }
  .note { margin: 6px 0 0; color: var(--mc-text-2); font-size: 12px; }
  .note.join { margin: 2px 0 6px; }
  h3 {
    margin: 10px 0 2px;
    color: var(--mc-text-2);
    font: 600 11px/1.3 var(--mc-font);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
</style>
