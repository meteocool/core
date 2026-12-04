<script lang="ts">
/**
 * The storm calendar: every day the archive keeps, by how much lightning
 * struck.
 *
 * On top, the season in one stripe: a bar a day, as tall as its strikes on
 * a log scale, in the colour of its strongest thunderstorm, the day on show
 * marked. Under it the months, newest first, each day a disc glowing with
 * its strikes and carrying a pip for each step of severity its storms
 * reached (one for thunderstorms, two for strong, three for severe), so the
 * colour is never all it says.
 *
 * One Tab stop for all of it: the arrow keys move a day or a week, Page Up
 * and Page Down a month, Home and End to the month's first and last kept
 * day, across months too, as components/ArchiveCalendar.svelte does. A day
 * hovered or focused is previewed on the page's map; one chosen is read
 * below. Days the archive has no summary of cannot be chosen.
 */
import { tick } from "svelte";
import { _ } from "svelte-i18n";
import {
  dayGrade, dayHeat, dayWords, GRADE_COLOURS, GRADE_PIPS, logRange, monthGrids, monthWords, rampColour, stepDay,
  type ArchiveDaySummary,
} from "../../lib/archiveDays";
import { addDays } from "../../lib/archiveLinks";

export let days: ArchiveDaySummary[];
export let selected: string | null;
/** The locale dates and numbers are written in. */
export let locale: string;
/** The region, in words, for the calendar's name. */
export let regionName: string;
/** Today, UTC. */
export let today: string;
/** The first day of the week, 0 Sunday … 6 Saturday. */
export let weekStart = 1;
export let onPreview: (date: string | null) => void = () => {};
export let onSelect: (date: string) => void = () => {};

let group: HTMLDivElement;

$: byDate = new Map(days.map((day) => [day.date, day]));
$: kept = days.map((day) => day.date).sort();
$: months = monthGrids(kept, weekStart);
$: numbers = new Intl.NumberFormat(locale);
$: weekdays = Array.from({ length: 7 }, (_day, i) => new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" })
  // 4 January 1970 was a Sunday.
  .format(new Date(Date.UTC(1970, 0, 4 + ((weekStart + i) % 7)))));
$: weekdayNames = Array.from({ length: 7 }, (_day, i) => new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" })
  .format(new Date(Date.UTC(1970, 0, 4 + ((weekStart + i) % 7)))));

/* The season stripe: every day from the first kept to the last, gaps and all. */
$: stripe = (() => {
  if (!kept.length) return [];
  const out: { date: string; day: ArchiveDaySummary | undefined }[] = [];
  for (let date = kept[0]; date <= kept[kept.length - 1]; date = addDays(date, 1)) out.push({ date, day: byDate.get(date) });
  return out;
})();
$: most = Math.max(1, ...days.map((day) => day.strikes));
/* The quietest day sits a little above the floor, so the stripe's heights tell the days apart. */
$: least = Math.min(most, ...days.map((day) => day.strikes)) / 2;

/** The one day the Tab key lands on, and that the arrows move from. */
let focusDay: string | null = null;
$: if (!focusDay || !byDate.has(focusDay)) focusDay = selected && byDate.has(selected) ? selected : kept[kept.length - 1] ?? null;
/* A day chosen elsewhere (the stripe, the address) is where the Tab key lands next. */
$: followSelected(selected);
function followSelected(date: string | null) {
  if (date && byDate.has(date)) focusDay = date;
}

function label(day: ArchiveDaySummary, tag: string, format: Intl.NumberFormat): string {
  const parts = [
    dayWords(day.date, tag),
    $_("archive_page.aria_strikes", { values: { count: day.strikes } }),
  ];
  if (day.thunderstorms) parts.push($_("archive_page.aria_thunderstorms", { values: { count: day.thunderstorms } }));
  if (day.strong) parts.push($_("archive_page.aria_strong", { values: { count: format.format(day.strong) } }));
  if (day.severe) parts.push($_("archive_page.aria_severe", { values: { count: format.format(day.severe) } }));
  if (day.partial) parts.push($_("archive_page.aria_partial"));
  if (!day.final) parts.push($_("archive_page.aria_so_far"));
  return parts.join(", ");
}

async function onKeydown(event: KeyboardEvent) {
  const from = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-date]")?.dataset.date ?? focusDay;
  if (!from) return;
  const next = stepDay(kept, from, event.key);
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  if (!next) return;
  focusDay = next;
  await tick();
  group?.querySelector<HTMLButtonElement>(`[data-date="${next}"]`)?.focus();
}

/* Leaving one day for the next fires a leave and an enter at once: the preview ends only if nothing takes it up. */
let leaving: ReturnType<typeof setTimeout> | undefined;
function enter(date: string) {
  clearTimeout(leaving);
  onPreview(date);
}
function leave() {
  clearTimeout(leaving);
  leaving = setTimeout(() => onPreview(null), 140);
}
function focusIn(date: string) {
  focusDay = date;
  enter(date);
}
</script>

<div class="calendar">
  {#if stripe.length > 1}
    <!-- The season at a glance. Pointing at a bar previews its day as the calendar's days do;
         the calendar below is the way to it by keyboard and for assistive tech. -->
    <div class="stripe" aria-hidden="true" on:pointerleave={leave}>
      <div class="bars">
        {#each stripe as { date, day } (date)}
          <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
          <div class="bar" class:kept={day} class:on={date === selected}
            style="--h: {day ? 10 + 90 * logRange(day.strikes, least, most) : 0}%; --c: {day ? GRADE_COLOURS[dayGrade(day)] : "transparent"}"
            title={day ? `${dayWords(date, locale, "medium")} · ${numbers.format(day.strikes)}` : dayWords(date, locale, "medium")}
            on:pointerenter={() => day && enter(date)}
            on:click={() => day && onSelect(date)}>
            <i></i>
          </div>
        {/each}
      </div>
      <div class="ticks">
        {#each stripe as { date }, index (date)}
          {#if index === 0 || date.endsWith("-01")}
            <span style="--at: {(index + 0.5) / stripe.length}">{dayWords(date, locale, "short")}</span>
          {/if}
        {/each}
      </div>
    </div>
  {/if}

  <p class="key" aria-hidden="true">
    <span><i class="pips g-thunder"><b></b></i>{$_("archive_page.key_thunder")}</span>
    <span><i class="pips g-strong"><b></b><b></b></i>{$_("archive_page.key_strong")}</span>
    <span><i class="pips g-severe"><b></b><b></b><b></b></i>{$_("archive_page.key_severe")}</span>
    <span><i class="partial-ring"></i>{$_("archive_page.key_partial")}</span>
  </p>

  <!-- The arrows step the day from any of its buttons, so the group listens. -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="months" role="group" aria-label={$_("archive_page.calendar_label", { values: { region: regionName } })}
    bind:this={group} on:keydown={onKeydown} on:pointerleave={leave} on:focusout={leave}>
    {#each months as month (month.key)}
      <section class="month" aria-label={monthWords(month.year, month.month, locale)}>
        <h3>{monthWords(month.year, month.month, locale)}</h3>
        <div class="weekdays" aria-hidden="true">
          {#each weekdays as weekday, i (i)}<abbr title={weekdayNames[i]}>{weekday}</abbr>{/each}
        </div>
        <div class="grid">
          {#each month.cells as date, i (date ?? `blank-${i}`)}
            {#if date}
              {@const day = byDate.get(date)}
              {#if day}
                {@const grade = dayGrade(day)}
                {@const heat = dayHeat(day.strikes)}
                <button type="button" class="day g-{grade}" data-date={date}
                  class:partial={day.partial}
                  class:today={date === today}
                  aria-pressed={date === selected}
                  aria-label={label(day, locale, numbers)}
                  tabindex={date === focusDay ? 0 : -1}
                  style="--glow: {rampColour(0.08 + 0.62 * heat)}; --heat: {heat}"
                  on:click={() => onSelect(date)}
                  on:pointerenter={() => enter(date)}
                  on:focus={() => focusIn(date)}>
                  <span class="disc"></span>
                  <span class="num">{Number(date.slice(8))}</span>
                  <span class="pips">{#each Array.from({ length: GRADE_PIPS[grade] }, (_pip, p) => p) as p (p)}<b></b>{/each}</span>
                </button>
              {:else}
                <span class="day off" aria-hidden="true"><span class="num">{Number(date.slice(8))}</span></span>
              {/if}
            {:else}
              <span class="day blank" aria-hidden="true"></span>
            {/if}
          {/each}
        </div>
      </section>
    {/each}
  </div>
</div>

<style>
  .calendar { display: grid; gap: 14px; }

  /* The season stripe. */
  .stripe { display: grid; gap: 6px; }
  .bars {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 64px;
  }
  .bar {
    position: relative;
    flex: 1 1 0;
    max-width: 26px;
    height: 100%;
    display: flex;
    align-items: flex-end;
    cursor: default;
  }
  .bar.kept { cursor: pointer; }
  .bar i {
    display: block;
    width: 100%;
    height: var(--h);
    min-height: 2px;
    border-radius: 3px 3px 1px 1px;
    background: var(--c);
    opacity: 0.85;
    transition: opacity var(--mc-motion-fast), transform var(--mc-motion-fast);
  }
  .bar:not(.kept) i { background: rgba(255, 255, 255, 0.06); height: 2px; }
  .bar.kept:hover i { opacity: 1; }
  /* The day on show: lit, with the page's orange under it. */
  .bar.on i { opacity: 1; box-shadow: 0 0 0 1.5px var(--mc-orange), 0 0 14px rgba(255, 159, 10, 0.45); }
  .bar.on::after {
    content: "";
    position: absolute;
    left: 50%;
    bottom: -7px;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--mc-orange);
    transform: translateX(-50%);
  }
  .ticks {
    position: relative;
    height: 14px;
    margin-top: 4px;
    color: var(--ink-3);
    font-size: 11.5px;
  }
  .ticks span { position: absolute; left: calc(var(--at) * 100%); white-space: nowrap; transform: translateX(-12px); }

  /* What the pips and rings mean. */
  .key {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    margin: 0;
    color: var(--ink-3);
    font-size: 12.5px;
  }
  .key span { display: inline-flex; align-items: center; gap: 6px; }
  .key .pips { position: static; transform: none; }
  .partial-ring {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 1.5px dashed rgba(244, 246, 248, 0.55);
    box-sizing: border-box;
  }

  .months {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
    gap: 26px 28px;
  }
  .month { min-width: 0; }
  h3 {
    margin: 0 0 8px 4px;
    color: var(--ink);
    font-size: 15px;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .weekdays, .grid {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    justify-items: center;
  }
  .weekdays abbr {
    padding: 2px 0 6px;
    color: var(--ink-3);
    font-size: 11.5px;
    font-weight: 600;
    text-decoration: none;
    text-transform: uppercase;
  }
  .grid { row-gap: 4px; }

  .day {
    position: relative;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    max-width: 100%;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--ink);
    font: 500 15px/1 var(--mc-font);
    font-variant-numeric: tabular-nums;
    -webkit-tap-highlight-color: transparent;
  }
  button.day { cursor: pointer; transition: transform var(--mc-motion-fast) var(--mc-ease); }
  button.day:active { transform: scale(var(--mc-press, 0.96)); }
  .day.off { color: rgba(244, 246, 248, 0.26); }
  .num { position: relative; z-index: 1; margin-top: -3px; }
  /* The day's lightning: a disc that glows larger and hotter with its strikes. */
  .disc {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: radial-gradient(circle at 50% 50%,
      color-mix(in srgb, var(--glow) calc(38% + 40% * var(--heat)), transparent) 0%,
      color-mix(in srgb, var(--glow) calc(16% + 26% * var(--heat)), transparent) 42%,
      transparent 71%);
    transform: scale(calc(0.55 + 0.5 * var(--heat)));
    transition: transform var(--mc-motion-base) var(--mc-ease);
  }
  /* The text on the hottest discs stays dark enough to read. */
  .num { text-shadow: 0 0 3px rgba(7, 11, 17, 0.9), 0 0 8px rgba(7, 11, 17, 0.6); }
  button.day:hover .disc { transform: scale(calc(0.62 + 0.5 * var(--heat))); }
  button.day:hover { background: rgba(255, 255, 255, 0.06); }
  .day.partial::before {
    content: "";
    position: absolute;
    inset: 3px;
    border-radius: 50%;
    border: 1.5px dashed rgba(244, 246, 248, 0.45);
  }
  .day.today .num { font-weight: 750; }
  /* The day on show: the page's orange round it. */
  .day[aria-pressed="true"] {
    box-shadow: inset 0 0 0 2px var(--mc-orange), 0 0 16px rgba(255, 159, 10, 0.35);
  }
  .day[aria-pressed="true"] .num { color: #fff; font-weight: 750; }
  .day:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }

  /* Severity in pips under the date. */
  .pips {
    position: absolute;
    left: 50%;
    bottom: 6px;
    display: inline-flex;
    gap: 2px;
    transform: translateX(-50%);
  }
  .pips b {
    display: block;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--pip);
    box-shadow: 0 0 0 1px rgba(7, 11, 17, 0.8);
  }
  .g-thunder { --pip: #f0b429; }
  .g-strong { --pip: #e03131; }
  .g-severe { --pip: #b45ad0; }

  @media (max-width: 380px) {
    .day { width: 40px; height: 40px; font-size: 14px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .disc, button.day, .bar i { transition: none; }
  }
</style>
