<script lang="ts">
/**
 * One day, read out: what it came to in a sentence, its numbers, its clock,
 * and its strongest storms, each with the way onto the map at its peak and,
 * where the 3D clouds are kept, into a flight through it.
 *
 * A day the radar is no longer kept for keeps its summary: no map links
 * then, and a line saying why. A day with no thunderstorm says so in one
 * line instead of a list. A day whose storms could not be fetched says so,
 * with the way to try again.
 *
 * Times are the reader's (clock.ts), each with its own zone's name, and the
 * day where it is not this one: a storm born late in the day can peak or
 * end after midnight.
 */
import { _ } from "svelte-i18n";
import { faArrowRight } from "@fortawesome/free-solid-svg-icons/faArrowRight";
import { faPlaneDeparture } from "@fortawesome/free-solid-svg-icons/faPlaneDeparture";
import { faRotateRight } from "@fortawesome/free-solid-svg-icons/faRotateRight";
import Icon from "../Icon.svelte";
import { FEATURES } from "../../features";
import { flightLink, mapLink, type ArchiveRegion } from "../../lib/archiveLinks";
import {
  capitalise, dayWords, placeWords, positionWords, SEVERITY_COLOURS, SEVERITY_INKS,
  type ArchiveCoverage, type ArchiveDay, type ArchiveDaySummary, type ArchiveStorm,
} from "../../lib/archiveDays";
import type { ReaderClock } from "./clock";
import StormClock from "./StormClock.svelte";

export let region: ArchiveRegion;
export let date: string;
export let summary: ArchiveDaySummary | null;
/** The day in full: undefined while it loads, null where the archive has none or it could not be fetched. */
export let detail: ArchiveDay | null | undefined;
/** The day in full could not be fetched (not: the archive has none of it). */
export let failed = false;
export let onRetry: () => void = () => {};
export let coverage: ArchiveCoverage | null;
export let clock: ReaderClock;
export let locale: string;
export let highlight: string | null = null;
export let onHighlight: (id: string | null) => void = () => {};

$: numbers = new Intl.NumberFormat(locale);
$: regionIn = $_(`archive_page.in_${region}`);
$: storms = detail?.top_storms ?? [];
$: heading = capitalise(dayWords(date, locale), locale);
$: zone = clock.zoneOf(date);
$: strongest = storms[0] ?? null;
$: place = placeWords(summary?.place ?? null, locale);
$: dayLink = summary?.peak ? mapLink(summary.peak, coverage) : null;
/* The radar of the day is gone: neither the day nor any of its storms opens on the map. */
$: expired = Boolean(summary?.peak) && coverage !== null && !dayLink && !storms.some((storm) => stormLink(storm, coverage));

function stormLink(storm: ArchiveStorm, covered: ArchiveCoverage | null): string | null {
  return mapLink({ at: storm.peak_at, lon: storm.lon, lat: storm.lat }, covered, { storm: storm.id });
}
function flight(storm: ArchiveStorm, covered: ArchiveCoverage | null): string | null {
  return FEATURES.meteoair ? flightLink({ at: storm.peak_at, lon: storm.lon, lat: storm.lat }, covered) : null;
}
/** A storm's life, `08:50–13:50 CET`; each end with its zone where the zone changed in between. */
function span(storm: ArchiveStorm, on: string, at: ReaderClock): string {
  const changed = at.zoneAt(storm.born_at) !== at.zoneAt(storm.last_seen);
  return $_("archive_page.storm_span", { values: {
    from: at.timeOn(storm.born_at, on, changed), to: at.timeOn(storm.last_seen, on, true),
  } });
}
/* The numbers' format is handed in, so a change of language writes them again. */
function dbz(value: number | null, format: Intl.NumberFormat = numbers): string | null {
  return value === null || !Number.isFinite(value) ? null : format.format(Math.round(value));
}
</script>

<article class="panel" aria-labelledby="day-heading">
  <header>
    <p class="kicker">{$_("archive_page.day_kicker")}</p>
    <h2 id="day-heading">{heading}</h2>
  </header>

  {#if summary}
    <div class="lede">
      <p>
        {#if place && summary.strikes > 0}
          {$_("archive_page.summary_strikes_place", { values: { count: summary.strikes, region: regionIn, place } })}
        {:else}
          {$_("archive_page.summary_strikes", { values: { count: summary.strikes, region: regionIn } })}
        {/if}
        {#if summary.thunderstorms > 0}
          {#if strongest && dbz(strongest.peak_dbz, numbers)}
            {$_("archive_page.summary_storms", { values: {
              count: summary.thunderstorms, strong: summary.strong, dbz: dbz(strongest.peak_dbz, numbers), time: clock.timeOn(strongest.peak_at, date, true),
            } })}
          {:else}
            {$_("archive_page.summary_storms_plain", { values: { count: summary.thunderstorms, strong: summary.strong } })}
          {/if}
        {/if}
      </p>
      {#if summary.thunderstorms === 0}
        <p class="quiet">{$_("archive_page.quiet")}</p>
      {/if}
      {#if summary.partial}<p class="note">{$_("archive_page.partial")}</p>{/if}
      {#if !summary.final}<p class="note">{$_("archive_page.not_final")}</p>{/if}
      {#if expired}<p class="note expired">{$_("archive_page.expired")}</p>{/if}
    </div>

    <dl class="stats">
      <div class="stat">
        <dt>{$_("archive_page.stat_strikes")}</dt>
        <dd class="mc-num">{numbers.format(summary.strikes)}</dd>
      </div>
      <div class="stat">
        <dt>{$_("archive_page.stat_thunderstorms")}</dt>
        <dd class="mc-num">{numbers.format(summary.thunderstorms)}</dd>
      </div>
      <div class="stat strong">
        <dt>{$_("archive_page.stat_strong")} <small>{$_("archive_page.stat_strong_note")}</small></dt>
        <dd class="mc-num">{numbers.format(summary.strong)}</dd>
      </div>
      <div class="stat severe">
        <dt>{$_("archive_page.stat_severe")} <small>{$_("archive_page.stat_severe_note")}</small></dt>
        <dd class="mc-num">{numbers.format(summary.severe)}</dd>
      </div>
    </dl>

    <div class="body" class:alone={!storms.length && detail !== undefined && !failed}>
      <section class="clock" aria-labelledby="clock-heading">
        <h3 id="clock-heading">{$_("archive_page.clock_title")}</h3>
        <p class="small">{$_("archive_page.clock_note", { values: { zone } })}</p>
        <StormClock hours={summary.hours} {storms} {date} {clock} {locale} {highlight} {onHighlight} />
      </section>

      {#if failed}
        <div class="storms failed" role="alert">
          <p>{$_("archive_page.day_failed")}</p>
          <button type="button" on:click={onRetry}><Icon icon={faRotateRight} /> {$_("archive_page.retry")}</button>
        </div>
      {:else if detail === undefined && summary.thunderstorms > 0}
        <section class="storms" aria-busy="true">
          <h3>{$_("archive_page.storms_title")}</h3>
          <ol class="list">
            {#each Array.from({ length: Math.min(4, summary.thunderstorms) }, (_row, i) => i) as i (i)}
              <li class="row skeleton"><span></span><span></span></li>
            {/each}
          </ol>
        </section>
      {:else if storms.length}
        <section class="storms" aria-labelledby="storms-heading">
          <h3 id="storms-heading">{$_("archive_page.storms_title")}</h3>
          <ol class="list">
            {#each storms as storm, index (storm.id)}
              {@const severity = Math.max(0, Math.min(3, storm.severity | 0))}
              {@const link = stormLink(storm, coverage)}
              {@const fly = flight(storm, coverage)}
              <li class="row" class:lit={highlight === storm.id}
                on:pointerenter={() => onHighlight(storm.id)} on:pointerleave={() => onHighlight(null)}
                on:focusin={() => onHighlight(storm.id)} on:focusout={() => onHighlight(null)}>
                <span class="n mc-num" style="--c: {SEVERITY_COLOURS[severity]}; --ink-on: {SEVERITY_INKS[severity]}" aria-hidden="true">{index + 1}</span>
                <div class="what">
                  <h4>
                    <span class="mc-visually-hidden">{$_("archive_page.storm_number", { values: { n: index + 1 } })}: </span>
                    {placeWords(storm.place, locale) ?? positionWords(storm.lat, storm.lon, locale)}
                  </h4>
                  <p class="facts">
                    <span class="mc-num">{span(storm, date, clock)}</span>
                    {#if dbz(storm.peak_dbz, numbers)}<span class="mc-num">{$_("archive_page.storm_dbz", { values: { dbz: dbz(storm.peak_dbz, numbers) } })}</span>{/if}
                    <span class="mc-num">{$_("archive_page.storm_strikes", { values: { count: storm.strikes } })}</span>
                    <span class="severity" style="--c: {SEVERITY_COLOURS[severity]}">{$_(`archive_page.severity_${severity}`)}</span>
                  </p>
                </div>
                {#if link || fly}
                  <div class="go">
                    {#if link}
                      <a class="open" href={link}>{$_("archive_page.open_map")} <Icon icon={faArrowRight} /></a>
                    {/if}
                    {#if fly}
                      <a class="fly" href={fly}><Icon icon={faPlaneDeparture} /> {$_("archive_page.fly")}</a>
                    {/if}
                  </div>
                {/if}
              </li>
            {/each}
          </ol>
        </section>
      {/if}
    </div>
  {:else if failed}
    <div class="failed" role="alert">
      <p>{$_("archive_page.day_failed")}</p>
      <button type="button" on:click={onRetry}><Icon icon={faRotateRight} /> {$_("archive_page.retry")}</button>
    </div>
  {:else if detail === null}
    <p class="quiet">{$_("archive_page.no_summary")}</p>
  {:else}
    <div class="lede skeleton-lines" aria-hidden="true"><span></span><span></span></div>
  {/if}
</article>

<style>
  .panel { display: grid; gap: 22px; }
  header { display: grid; gap: 4px; }
  .kicker {
    margin: 0;
    color: var(--mc-orange);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  h2 {
    margin: 0;
    font-size: clamp(26px, 3vw, 36px);
    font-weight: 750;
    letter-spacing: -0.025em;
    line-height: 1.1;
    text-wrap: balance;
  }
  .lede { display: grid; gap: 8px; max-width: 46rem; }
  .lede p { margin: 0; }
  .lede > p:first-child { color: var(--ink); font-size: clamp(17px, 1.4vw, 19px); line-height: 1.45; font-weight: 500; text-wrap: pretty; }
  .quiet { margin: 0; color: var(--ink-2); font-size: 16px; }
  .note { color: var(--ink-3); font-size: 13.5px; line-height: 1.4; }
  .note.expired { color: #ffd08a; }
  .failed { display: grid; justify-items: start; gap: 12px; color: var(--ink-2); font-size: 15px; }
  .failed p { margin: 0; }
  .failed button {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
    padding: 0 16px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: rgba(255, 255, 255, 0.12);
    color: var(--ink);
    font: 650 14px/1 var(--mc-font);
    cursor: pointer;
  }
  .failed button:hover { background: rgba(255, 255, 255, 0.2); }
  .failed button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .failed :global(svg) { width: 13px; height: 13px; }

  .stats {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1px;
    margin: 0;
    border-radius: 18px;
    overflow: hidden;
    background: rgba(255, 255, 255, 0.08);
  }
  .stat {
    display: flex;
    flex-direction: column-reverse;
    justify-content: flex-end;
    gap: 6px;
    padding: 16px 18px 18px;
    background: #0b1119;
  }
  .stat dt { color: var(--ink-2); font-size: 13px; font-weight: 600; }
  .stat dt small { display: block; margin-top: 2px; color: var(--ink-3); font-size: 11.5px; font-weight: 500; }
  .stat dd {
    margin: 0;
    font-size: clamp(26px, 3.2vw, 40px);
    font-weight: 750;
    letter-spacing: -0.03em;
    line-height: 1;
  }
  .stat.strong dd { color: #ff6b6b; }
  .stat.severe dd { color: #d38bf0; }

  .body {
    display: grid;
    grid-template-columns: minmax(260px, 360px) minmax(0, 1fr);
    gap: 28px 48px;
    align-items: start;
  }
  .body.alone { grid-template-columns: minmax(260px, 360px); }
  h3 { margin: 0 0 4px; font-size: 16px; font-weight: 650; letter-spacing: -0.01em; }
  .small { margin: 0 0 12px; color: var(--ink-3); font-size: 13px; line-height: 1.4; }
  .storms h3 { margin-bottom: 12px; }

  .list { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
  .row {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) auto;
    align-items: center;
    gap: 6px 14px;
    padding: 12px 10px;
    margin: 0 -10px;
    border-radius: 14px;
    position: relative;
    transition: background-color var(--mc-motion-fast);
  }
  /* A hairline between rows, inside their rounded ends. */
  .row + .row::before {
    content: "";
    position: absolute;
    top: 0;
    left: 10px;
    right: 10px;
    height: 1px;
    background: rgba(255, 255, 255, 0.07);
  }
  .row.lit { background: rgba(255, 255, 255, 0.05); }
  .n {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: var(--c);
    color: var(--ink-on);
    font-size: 12.5px;
    font-weight: 750;
  }
  .what { min-width: 0; }
  h4 { margin: 0; font-size: 15px; font-weight: 650; line-height: 1.3; overflow-wrap: anywhere; }
  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    margin: 3px 0 0;
    color: var(--ink-2);
    font-size: 13px;
  }
  .severity { display: inline-flex; align-items: center; gap: 6px; }
  .severity::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--c); }
  .go { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; }
  .go a {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-height: 36px;
    padding: 0 14px;
    border-radius: var(--mc-radius-pill);
    font: 650 13px/1 var(--mc-font);
    white-space: nowrap;
    text-decoration: none;
    transition: background-color var(--mc-motion-fast), color var(--mc-motion-fast);
  }
  .go :global(svg) { width: 11px; height: 11px; }
  .open { background: rgba(255, 159, 10, 0.16); color: #ffb340; }
  .open:hover { background: var(--mc-orange); color: #1a1205; }
  .fly { background: rgba(255, 255, 255, 0.08); color: var(--ink); }
  .fly:hover { background: rgba(255, 255, 255, 0.16); }
  .go a:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }

  .skeleton span, .skeleton-lines span {
    display: block;
    height: 14px;
    border-radius: 7px;
    background: rgba(255, 255, 255, 0.07);
  }
  .row.skeleton { grid-template-columns: 1fr; gap: 8px; }
  .row.skeleton span:first-child { width: 55%; }
  .row.skeleton span:last-child { width: 80%; height: 10px; }
  .skeleton-lines { gap: 10px; }
  .skeleton-lines span { height: 18px; }
  .skeleton-lines span:last-child { width: 70%; }
  .mc-visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  @media (max-width: 900px) {
    .body, .body.alone { grid-template-columns: minmax(0, 1fr); }
    .clock { max-width: 380px; width: 100%; justify-self: center; }
  }
  @media (max-width: 640px) {
    .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .row { grid-template-columns: 28px minmax(0, 1fr); align-items: start; }
    .go { grid-column: 2; justify-content: flex-start; }
  }
</style>
