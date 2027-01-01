<script lang="ts">
  /**
   * The rain totals' tray: which window the map draws, its legend, what the
   * window covers and what it lacks, and how many heavy-rain areas were found
   * in it. Above that, once a place is tapped, what fell there and what is
   * against the number, and the area it is in.
   *
   * Everything here is an estimate from radar and rain gauges, and says so. A
   * flash flood notice is meteocool's own and never an official warning; an
   * area held back is shown as one that is not confirmed, with the reason.
   */
  import { _, locale } from "svelte-i18n";
  import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
  import Icon from "./Icon.svelte";
  import ScaleLine from "./scales/ScaleLine.svelte";
  import Segmented from "./Segmented.svelte";
  import { rainAsked, rainTotals, rainWindow } from "../stores";
  import {
    RAIN_WINDOWS, areasOf, coverOf, formatMm, isNotice, noticeCount, rainTotalLegend, readingOf, windowOf,
  } from "../lib/rainTotals";
  import type { RainAtLike, RainWindowLike } from "../lib/rainTotals";
  import type { HeavyRainArea } from "../api";

  $: windows = RAIN_WINDOWS.map((value) => ({ value, label: $_("chrome.rain_totals.hours", { values: { hours: value } }) }));

  const legend = rainTotalLegend();
  const ticks = legend.ticks.map(({ value, at }, i, all) => ({
    at,
    html: i === all.length - 1 ? `${value}<span class="scale-unit">mm</span>` : `${value}`,
  }));

  $: totals = typeof $rainTotals === "string" ? null : $rainTotals;
  $: shown = totals ? windowOf(totals.windows, $rainWindow) : null;
  $: cover = shown ? coverOf(shown) : null;
  $: found = totals ? areasOf(totals.areas, $rainWindow) : [];
  $: notices = totals ? noticeCount(totals.areas, $rainWindow) : 0;
  $: held = found.length - notices;

  /** A window's span: its two times, with the day where it runs over midnight. */
  function span(window: RainWindowLike, tag: string | null | undefined): { start: string; end: string } {
    const [start, end] = [new Date(window.start * 1000), new Date(window.end * 1000)];
    const overnight = start.toDateString() !== end.toDateString();
    const format = new Intl.DateTimeFormat(tag ?? "en", {
      hour: "numeric", minute: "2-digit", ...(overnight ? { weekday: "short" } : {}),
    });
    return { start: format.format(start), end: format.format(end) };
  }

  /** A total at the place as it is said: a number, at least a number, or that there is none. */
  function amount(at: RainAtLike, tag: string | null | undefined): string {
    const reading = readingOf(at);
    if (reading === "unmeasured") return $_("chrome.rain_totals.place.unmeasured");
    const { text, trace } = formatMm(at.mm ?? 0, tag);
    if (trace) return $_("chrome.rain_totals.place.trace", { values: { mm: text } });
    return $_(reading === "least" ? "chrome.rain_totals.place.least" : "chrome.rain_totals.place.mm", { values: { mm: text } });
  }

  const number = (value: number, tag: string | null | undefined, digits = 0) => value.toLocaleString(tag ?? "en", {
    minimumFractionDigits: digits, maximumFractionDigits: digits,
  });

  /** Why an area is held back, each reason a sentence, with the numbers it rests on where there are any. */
  function reasons(area: HeavyRainArea, tag: string | null | undefined): string[] {
    return area.held_for.map((reason) => {
      if (reason === "cold" && typeof area.coldest_c === "number") {
        return $_("chrome.rain_totals.area.cold_at", { values: { temperature: number(area.coldest_c, tag, 1) } });
      }
      if (reason === "gauges" && typeof area.gauge_low_mm === "number" && typeof area.gauge_high_mm === "number") {
        return $_("chrome.rain_totals.area.gauges_measured", {
          values: { count: area.gauges, low: number(area.gauge_low_mm, tag), high: number(area.gauge_high_mm, tag) },
        });
      }
      return $_(`chrome.rain_totals.area.${reason}`);
    });
  }

  $: place = $rainAsked;
  $: reading = place && typeof place.at !== "string" ? place.at : null;
  /* What is against the numbers at the place, each said once: the windows share most of it. */
  $: doubts = reading ? [...new Set(reading.windows.flatMap((window) => window.doubts))] : [];
</script>

<style>
  .rain {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 0;
    font: 500 12px/1.35 var(--mc-font);
    color: var(--mc-text);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .scale {
    flex: 1 1 0;
    min-width: 0;
    /* The "mm" hangs past the strip's end, where the tray would cut it off. */
    padding-right: 18px;
    box-sizing: border-box;
  }
  .status {
    margin: 0;
    color: var(--mc-text-2);
  }
  .status strong { color: var(--mc-text); font-weight: 600; }
  .credit {
    margin: 0;
    font-size: 10px;
    color: var(--mc-text-2);
  }
  .asked {
    position: relative;
    padding: 8px 36px 8px 10px;
    border-radius: 12px;
    background: var(--mc-tint);
  }
  .asked h3 {
    margin: 0 0 2px;
    font: 600 13px/1.3 var(--mc-font);
  }
  .asked p { margin: 2px 0 0; }
  .asked .own { color: var(--mc-text-2); }
  .asked ul {
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
    color: var(--mc-text-2);
  }
  .asked .totals {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    color: var(--mc-text);
  }
  .asked .totals span { color: var(--mc-text-2); }
  .asked .doubtful { text-decoration: line-through; text-decoration-thickness: 1px; }
  .asked section + section {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--mc-glass-edge);
  }
  .close {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 32px;
    height: 32px;
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--mc-text-2);
    cursor: pointer;
  }
  @media only screen and (max-width: 620px) {
    .row { flex-wrap: wrap; }
    .scale { flex: 1 1 100%; }
  }
</style>

<div class="rain" data-testid="rain-totals">
  {#if place}
    <div class="asked" aria-live="polite">
      <button type="button" class="close" on:click={() => rainAsked.set(null)}
        title={$_("chrome.rain_totals.place.close")} aria-label={$_("chrome.rain_totals.place.close")}>
        <Icon icon={faXmark} />
      </button>
      {#if place.area}
        <section data-testid="rain-area">
          {#if isNotice(place.area)}
            <h3>{$_(`chrome.rain_totals.area.notice_${place.area.level}`)}</h3>
            <p class="own">{$_("chrome.rain_totals.area.own_estimate")}</p>
          {:else}
            <h3>{$_("chrome.rain_totals.area.held")}</h3>
          {/if}
          <p>{$_("chrome.rain_totals.area.fell", {
            values: { mm: number(place.area.peak_mm, $locale), hours: place.area.hours, area: number(place.area.area_km2, $locale) },
          })}</p>
          {#if isNotice(place.area)}
            {#if place.area.confirmed_by && typeof place.area.confirmed_mm === "number"}
              <p>{$_("chrome.rain_totals.area.confirmed", {
                values: { mm: number(place.area.confirmed_mm, $locale), station: place.area.confirmed_by },
              })}</p>
            {/if}
          {:else}
            <ul>
              {#each reasons(place.area, $locale) as reason (reason)}<li>{reason}</li>{/each}
            </ul>
            <p class="own">{$_("chrome.rain_totals.area.no_notice")}</p>
          {/if}
        </section>
      {/if}
      <section data-testid="rain-place">
        <h3>{$_("chrome.rain_totals.place.title")}</h3>
        {#if place.at === "loading"}
          <p class="own">{$_("chrome.rain_totals.place.loading")}</p>
        {:else if place.at === "outside"}
          <p class="own">{$_("chrome.rain_totals.place.outside")}</p>
        {:else if place.at === "failed"}
          <p class="own">{$_("chrome.rain_totals.place.failed")}</p>
        {:else if reading}
          <p class="totals">
            {#each reading.windows as window (window.hours)}
              <span>{$_("chrome.rain_totals.hours", { values: { hours: window.hours } })}:
                <strong class:doubtful={readingOf(window) === "doubtful"}>{amount(window, $locale)}</strong></span>
            {/each}
          </p>
          {#if doubts.length}
            <ul>
              {#each doubts as doubt (doubt)}<li>{$_(`chrome.rain_totals.doubt.${doubt}`)}</li>{/each}
            </ul>
          {/if}
        {/if}
      </section>
    </div>
  {/if}

  <div class="row">
    <Segmented compact options={windows} bind:value={$rainWindow} label={$_("chrome.rain_totals.pick")} />
    <div class="scale">
      <ScaleLine palette={legend.palette} {ticks} hint={$_("chrome.rain_totals.scale", { values: { max: legend.max } })} />
    </div>
  </div>

  <p class="status" data-testid="rain-status">
    {#if $rainTotals === "loading"}
      {$_("chrome.rain_totals.loading")}
    {:else if $rainTotals === "past"}
      {$_("chrome.rain_totals.past")}
    {:else if !shown || cover === "none"}
      {$_("chrome.rain_totals.none")}
    {:else}
      {$_("chrome.rain_totals.span", { values: span(shown, $locale) })}
      {#if cover === "part"}
        · <strong>{$_("chrome.rain_totals.missing", { values: { count: shown.missing.length } })}</strong>
      {/if}
      {#if !shown.frame}· {$_("chrome.rain_totals.no_picture")}{/if}
      {#if notices > 0}
        · <strong>{$_("chrome.rain_totals.notices", { values: { count: notices } })}</strong>
      {/if}
      {#if held > 0}
        · {$_("chrome.rain_totals.held", { values: { count: held } })}
      {/if}
      {#if !place}· {$_("chrome.rain_totals.tap")}{/if}
    {/if}
  </p>
  <p class="credit">
    {totals ? `${$_("chrome.rain_totals.estimate")} · ${totals.credit}` : $_("chrome.rain_totals.estimate")}
  </p>
</div>
