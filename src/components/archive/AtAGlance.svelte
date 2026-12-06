<script lang="ts">
/**
 * The whole period at a glance: its totals, the hours of the day storms
 * strike in (every day kept, summed, in the reader's time), and its six
 * strongest days as small maps, each a link to its day.
 */
import { _ } from "svelte-i18n";
import {
  dayWords, hourProfile, peakHour, rampColour, strongestDays, totals,
  type ArchiveDaySummary,
} from "../../lib/archiveDays";
import { dayPath, type ArchiveRegion } from "../../lib/archiveLinks";
import type { ReaderClock } from "./clock";
import DayThumb from "./DayThumb.svelte";

export let region: ArchiveRegion;
export let days: ArchiveDaySummary[];
export let clock: ReaderClock;
export let locale: string;
export let onSelect: (date: string) => void = () => {};

$: numbers = new Intl.NumberFormat(locale);
$: sums = totals(days);
$: profile = hourProfile(days, clock.offsetOf);
$: most = Math.max(1, ...profile.hours);
$: busiest = peakHour(profile.hours);
$: best = strongestDays(days, 6, region);

/** A link to a day on this page: chosen in place, without loading the page again. */
function choose(event: MouseEvent, date: string) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  onSelect(date);
}
</script>

<section class="glance" aria-labelledby="glance-heading">
  <header>
    <h2 id="glance-heading">{$_("archive_page.glance_title")}</h2>
    {#if sums.first && sums.last}
      <p class="lede">{$_("archive_page.glance_lede", { values: {
        days: sums.days, from: dayWords(sums.first, locale, "medium"), to: dayWords(sums.last, locale, "medium"),
      } })}</p>
    {/if}
  </header>

  <dl class="totals">
    <div><dt>{$_("archive_page.total_days")}</dt><dd class="mc-num">{numbers.format(sums.days)}</dd></div>
    <div><dt>{$_("archive_page.total_strikes")}</dt><dd class="mc-num">{numbers.format(sums.strikes)}</dd></div>
    <div><dt>{$_("archive_page.total_thunderstorms")}</dt><dd class="mc-num">{numbers.format(sums.thunderstorms)}</dd></div>
    {#if sums.stormiest}
      <div>
        <dt>{$_("archive_page.total_stormiest")}</dt>
        <dd><a href={dayPath(sums.stormiest, region)} on:click={(event) => choose(event, sums.stormiest ?? "")}>
          {dayWords(sums.stormiest, locale, "short")}</a></dd>
      </div>
    {/if}
  </dl>

  <div class="pair">
    <section class="hours" aria-labelledby="hours-heading">
      <h3 id="hours-heading">{$_("archive_page.hours_title")}</h3>
      <p class="small">{$_("archive_page.hours_note", { values: { zone: clock.zone } })}</p>
      <div class="bars" role="img"
        aria-label={busiest === null ? $_("archive_page.hours_note", { values: { zone: clock.zone } })
          : $_("archive_page.hours_label", { values: { zone: clock.zone, hour: clock.hour(busiest) } })}>
        {#each profile.hours as n, hour (hour)}
          <span class="bar" class:top={hour === busiest}
            style="--h: {(n / most) * 100}%; --c: {rampColour(0.12 + 0.88 * (n / most))}"></span>
        {/each}
      </div>
      <div class="axis" aria-hidden="true">
        {#each [0, 6, 12, 18] as hour (hour)}<span style="--at: {hour / 24}">{clock.hour(hour)}</span>{/each}
      </div>
    </section>

    {#if best.length}
      <section class="best" aria-labelledby="best-heading">
        <h3 id="best-heading">{$_("archive_page.strongest_title")}</h3>
        <p class="small">{$_("archive_page.strongest_note")}</p>
        <ol class="thumbs">
          {#each best as day (day.date)}
            <li>
              <a href={dayPath(day.date, region)} on:click={(event) => choose(event, day.date)}>
                <span class="pic"><DayThumb {region} date={day.date} /></span>
                <span class="when">{dayWords(day.date, locale, "medium")}</span>
                <span class="count mc-num">{$_("archive_page.caption_strikes", { values: { count: day.strikes } })}</span>
              </a>
            </li>
          {/each}
        </ol>
      </section>
    {/if}
  </div>
</section>

<style>
  .glance { display: grid; gap: 24px; }
  h2 { margin: 0; font-size: clamp(24px, 2.6vw, 32px); font-weight: 750; letter-spacing: -0.025em; }
  .lede { margin: 6px 0 0; color: var(--ink-2); font-size: 15px; }
  h3 { margin: 0 0 4px; font-size: 16px; font-weight: 650; letter-spacing: -0.01em; }
  .small { margin: 0 0 14px; color: var(--ink-3); font-size: 13px; line-height: 1.4; }

  .totals {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 16px 24px;
    margin: 0;
  }
  .totals div { display: flex; flex-direction: column-reverse; justify-content: flex-end; gap: 4px; }
  .totals dt { color: var(--ink-3); font-size: 13px; font-weight: 600; }
  .totals dd { margin: 0; font-size: clamp(22px, 2.4vw, 30px); font-weight: 750; letter-spacing: -0.025em; }
  .totals a { color: var(--mc-orange); text-decoration: none; }
  .totals a:hover { text-decoration: underline; text-underline-offset: 3px; }
  .totals a:focus-visible { outline: 2px solid #fff; outline-offset: 3px; border-radius: 4px; }

  .pair {
    display: grid;
    grid-template-columns: minmax(260px, 1fr) minmax(0, 2fr);
    gap: 32px 48px;
    align-items: start;
  }
  .bars {
    display: grid;
    grid-template-columns: repeat(24, minmax(0, 1fr));
    align-items: end;
    gap: 3px;
    height: 120px;
  }
  .bar {
    height: max(2px, var(--h));
    border-radius: 3px 3px 1px 1px;
    background: var(--c);
  }
  .bar.top { box-shadow: 0 0 12px color-mix(in srgb, var(--c) 60%, transparent); }
  .axis { position: relative; height: 16px; margin-top: 6px; color: var(--ink-3); font-size: 11.5px; font-variant-numeric: tabular-nums; }
  .axis span { position: absolute; left: calc(var(--at) * 100%); }

  .thumbs {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 14px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .thumbs a {
    display: grid;
    gap: 2px;
    padding: 0 0 10px;
    border-radius: 16px;
    overflow: hidden;
    background: #0b1119;
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: var(--ink);
    text-decoration: none;
    transition: border-color var(--mc-motion-fast), transform var(--mc-motion-fast) var(--mc-ease);
  }
  .thumbs a:hover { border-color: rgba(255, 159, 10, 0.6); transform: translateY(-2px); }
  .thumbs a:focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
  .pic { display: block; aspect-ratio: 4 / 3; margin-bottom: 8px; background: #070b11; }
  .when { padding: 0 12px; font-size: 14px; font-weight: 650; }
  .count { padding: 0 12px; color: var(--ink-3); font-size: 12.5px; }

  @media (max-width: 900px) {
    .pair { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 640px) {
    .totals { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .thumbs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (prefers-reduced-motion: reduce) {
    .thumbs a { transition: none; }
    .thumbs a:hover { transform: none; }
  }
</style>
