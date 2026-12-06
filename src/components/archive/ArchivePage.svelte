<script lang="ts">
/**
 * The storm archive's page (archive.html): every day the archive keeps, as a
 * honeycomb of its lightning on a map, a calendar to pick days from, one
 * day read out in full, and the whole period at a glance.
 *
 * The page shows the day its address names (`/archive/2026-11-25`), else the
 * stormiest of the last fortnight, in Europe or, with `?region=na`, North
 * America. Choosing a day puts it in the address, so every day can be
 * linked and the browser's Back goes back a day. Where the address's own
 * page came with the day already in it (`#archive-day`), it is not asked for
 * again. The days are asked for once a region; a day in full once a visit,
 * and again on the reader's word where it could not be fetched.
 *
 * Everything the server wrote into the page for readers without script
 * (`#archive-ssr`) goes once this is up: this says the same and more.
 */
import { onDestroy, onMount, tick } from "svelte";
import { _, locale } from "svelte-i18n";
import { faCloudBolt } from "@fortawesome/free-solid-svg-icons/faCloudBolt";
import { faClockRotateLeft } from "@fortawesome/free-solid-svg-icons/faClockRotateLeft";
import { faRoute } from "@fortawesome/free-solid-svg-icons/faRoute";
import { faCube } from "@fortawesome/free-solid-svg-icons/faCube";
import { faSatelliteDish } from "@fortawesome/free-solid-svg-icons/faSatelliteDish";
import { faTowerCell } from "@fortawesome/free-solid-svg-icons/faTowerCell";
import { faBolt } from "@fortawesome/free-solid-svg-icons/faBolt";
import { faSnowflake } from "@fortawesome/free-solid-svg-icons/faSnowflake";
import { faTemperatureHalf } from "@fortawesome/free-solid-svg-icons/faTemperatureHalf";
import { faCalendarDays } from "@fortawesome/free-solid-svg-icons/faCalendarDays";
import { faLayerGroup } from "@fortawesome/free-solid-svg-icons/faLayerGroup";
import { faCode } from "@fortawesome/free-solid-svg-icons/faCode";
import { faScroll } from "@fortawesome/free-solid-svg-icons/faScroll";
import { faArrowDown } from "@fortawesome/free-solid-svg-icons/faArrowDown";
import { faRotateRight } from "@fortawesome/free-solid-svg-icons/faRotateRight";
import { faMapLocationDot } from "@fortawesome/free-solid-svg-icons/faMapLocationDot";
import { faGithub } from "@fortawesome/free-brands-svg-icons/faGithub";
import { faApple } from "@fortawesome/free-brands-svg-icons/faApple";
import { faAndroid } from "@fortawesome/free-brands-svg-icons/faAndroid";
import logo from "../../assets/logo.svg";
import Icon from "../Icon.svelte";
import { ARCHIVE_REGIONS, mapLink, type ArchiveRegion } from "../../lib/archiveLinks";
import {
  addressOf, capitalise, dayWords, DBZ_STEPS, placeWords, readAddress, shownDay,
  type ArchiveCoverage, type ArchiveDay, type ArchiveDaySummary,
} from "../../lib/archiveDays";
import { fetchCoverage, fetchDay, fetchDays, keepDay } from "./archiveApi";
import { readerClock } from "./clock";
import ExposureMap from "./ExposureMap.svelte";
import StormCalendar from "./StormCalendar.svelte";
import DayPanel from "./DayPanel.svelte";
import AtAGlance from "./AtAGlance.svelte";

/** The legend's reflectivity: the map's steps of colour side by side, weakest first. */
const ECHO_SWATCH = `linear-gradient(90deg, ${DBZ_STEPS.map(([, [r, g, b]], step) => (
  `rgb(${r}, ${g}, ${b}) ${(step / DBZ_STEPS.length) * 100}% ${((step + 1) / DBZ_STEPS.length) * 100}%`
)).join(", ")})`;

const address = readAddress(location.pathname, location.search);
let region: ArchiveRegion = address.region;
/** The day the address names; null on the archive's own page. */
let named: string | null = address.date;

/** The region's days: none while another region's are on their way, so nothing reads the last region's. */
let days: ArchiveDaySummary[] = [];
let listState: "loading" | "ready" | "failed" = "loading";
let coverage: ArchiveCoverage | null = null;
let coverageRequest: Promise<ArchiveCoverage | null> | null = null;

/**
 * The day on show, and the day in full: undefined while it loads, null where
 * the archive has none, or where it could not be fetched (`detailFailed`).
 */
let selected: string | null = named;
let detail: ArchiveDay | null | undefined = undefined;
let detailFailed = false;
let detailKey = "";
/** The region the day in full is of. */
let detailRegion: ArchiveRegion = region;

/** A day pointed at on the calendar, shown on the map while it is. */
let preview: string | null = null;
let previewDetail: { region: ArchiveRegion; day: ArchiveDay } | null = null;
/** A storm pointed at in the list or on the clock. */
let highlight: string | null = null;

const today = new Date().toISOString().slice(0, 10);
const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/* The reader's own variety of the page's language (text.ts): the numbers and dates in its figures, as in its words. */
$: fmt = $locale ?? "en";
$: clock = readerClock(fmt, days.map((day) => day.date));
$: weekStart = firstDayOfWeek(fmt);
$: regionName = $_(`archive_page.region_${region}`);
$: summary = days.find((day) => day.date === selected)
  ?? (detail && detail.date === selected && detailRegion === region ? detail : null);
$: dayLink = summary?.peak ? mapLink(summary.peak, coverage) : null;
$: byDefault = !named && selected !== null;

/*
 * What the map shows: the day pointed at once it is in, else the day on
 * show; the last one drawn while the next loads, a day pointed at included,
 * so moving along the calendar never flips back to the day on show between
 * two days. Handed on only when it is another day, so pointing at a day the
 * map already shows changes nothing.
 */
let onMap: { region: ArchiveRegion; day: ArchiveDay | null } = { region, day: null };
$: {
  const next = preview
    ? (previewDetail?.day.date === preview && previewDetail.region === region ? previewDetail : undefined)
    : (detail === undefined ? undefined : { region: detail ? detailRegion : region, day: detail });
  if (next !== undefined && (next.day !== onMap.day || next.region !== onMap.region)) onMap = next;
}
$: mapDay = onMap.region === region ? onMap.day : null;
/* A day pointed at, or the last one while the next loads: any day on the map but the one on show. */
$: previewing = Boolean(preview && mapDay && mapDay.date !== selected);
$: caption = mapDay ? captionOf(mapDay, fmt, $_) : null;
/* Still on its way: the days, or the day on show. Not once the archive has said it cannot answer. */
$: drawing = listState === "loading" || (listState === "ready" && selected !== null && detail === undefined);

function captionOf(day: ArchiveDay, tag: string, text: typeof $_): string {
  const place = placeWords(day.place, tag);
  return [
    dayWords(day.date, tag, "medium"),
    text("archive_page.caption_strikes", { values: { count: day.strikes } }),
    day.strikes > 0 && place ? text("archive_page.caption_place", { values: { place } }) : null,
  ].filter(Boolean).join(" · ");
}

/** The first day of the reader's week, 0 Sunday … 6 Saturday; Monday where the browser cannot say. */
function firstDayOfWeek(tag: string): number {
  try {
    const info = (new Intl.Locale(tag) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    });
    const firstDay = (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay;
    if (firstDay) return firstDay % 7;
  } catch { /* an old browser: Monday */ }
  return 1;
}

/**
 * The days the server wrote into the address's own page: kept, so they are
 * not asked for again. Whether there was one: only then is the page the
 * server's day page, with its title.
 */
function keepWritten(): boolean {
  const script = document.getElementById("archive-day");
  if (!script || !named) return false;
  let kept = false;
  try {
    const written = JSON.parse(script.textContent ?? "null") as Partial<Record<ArchiveRegion, ArchiveDay | null>> | null;
    for (const each of ARCHIVE_REGIONS) {
      const day = written?.[each];
      if (day && day.date === named && Array.isArray(day.cells)) {
        keepDay(each, named, day);
        kept = true;
      }
    }
  } catch { /* not the page's to fix: the days are asked for instead */ }
  return kept;
}

/**
 * How far back the radar is kept, asked once a visit; where that could not
 * be asked, again with the next days or day asked for. Settles, never
 * rejects: without it the page offers no map links, and says nothing else.
 */
function askCoverage(): Promise<ArchiveCoverage | null> {
  if (coverage) return Promise.resolve(coverage);
  coverageRequest ??= fetchCoverage().then((covered) => {
    coverage = covered;
    return covered;
  }, () => {
    coverageRequest = null;
    return null;
  });
  return coverageRequest;
}

let listToken = 0;
async function loadList(of: ArchiveRegion) {
  const token = ++listToken;
  listState = "loading";
  try {
    // With the coverage, so the map links are there with the days, not after them.
    const [list] = await Promise.all([fetchDays(of), askCoverage()]);
    if (token !== listToken) return;
    days = list.days;
    listState = "ready";
    selected = shownDay(days, named);
    void loadDetail();
  } catch {
    if (token !== listToken) return;
    listState = "failed";
  }
}

let detailToken = 0;
async function loadDetail() {
  const date = selected;
  const of = region;
  const key = `${of}/${date}`;
  if (key === detailKey && detail !== undefined && !detailFailed) return;
  const token = ++detailToken;
  detailKey = key;
  detailFailed = false;
  if (!date) {
    detail = null;
    return;
  }
  detail = undefined;
  void askCoverage();
  try {
    const day = await fetchDay(of, date);
    if (token !== detailToken) return;
    detailRegion = of;
    detail = day;
  } catch {
    if (token !== detailToken) return;
    // The summary still reads; the storms and the map say so, and wait for another try.
    detailRegion = of;
    detail = null;
    detailFailed = true;
  }
}

function retryDetail() {
  void loadDetail();
}

let previewToken = 0;
function onPreview(date: string | null) {
  const token = ++previewToken;
  preview = date && date !== selected ? date : null;
  if (!preview) return;
  const of = region;
  fetchDay(of, preview).then((day) => {
    if (token === previewToken && day && of === region) previewDetail = { region: of, day };
  }).catch(() => undefined);
}

function setTitle() {
  document.title = capitalise(named
    ? $_("archive_page.page_title", { values: { day: dayWords(named, fmt) } })
    : $_("archive_page.page_title_hub"), fmt);
}
/* Again in the reader's language where that comes in after the page is up. */
let mounted = false;
let titledIn: string | null | undefined;
$: if (mounted && $locale !== titledIn) {
  titledIn = $locale;
  setTitle();
}

function select(date: string) {
  preview = null;
  previewDetail = null;
  highlight = null;
  if (date === selected && date === named) {
    // The day on show already, in the address too: chosen again, it is only asked for again where it failed.
    if (detailFailed) void loadDetail();
    return;
  }
  named = date;
  selected = date;
  history.pushState(null, "", addressOf(named, region, location.search));
  setTitle();
  void loadDetail();
}

/** The archive's own page, without a day: in place, as a link chosen on this page is. */
function toHub(event: MouseEvent) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  preview = null;
  previewDetail = null;
  highlight = null;
  if (named) {
    named = null;
    history.pushState(null, "", addressOf(null, region, location.search));
    setTitle();
    selected = shownDay(days, null);
    void loadDetail();
  }
  scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
}

function switchRegion(next: ArchiveRegion) {
  if (next === region) return;
  region = next;
  preview = null;
  previewDetail = null;
  highlight = null;
  history.pushState(null, "", addressOf(named, region, location.search));
  days = [];
  selected = named;
  // Without a day named, this forgets the last region's (and that it failed) until the list picks one.
  void loadDetail();
  void loadList(region);
}

function onPopState() {
  const back = readAddress(location.pathname, location.search);
  named = back.date;
  preview = null;
  previewDetail = null;
  highlight = null;
  setTitle();
  if (back.region !== region) {
    region = back.region;
    days = [];
    selected = named;
    void loadDetail();
    void loadList(region);
  } else {
    selected = shownDay(days, named);
    void loadDetail();
  }
}

let calendarHeading: HTMLElement;
async function toCalendar(event: MouseEvent) {
  event.preventDefault();
  calendarHeading?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  await tick();
  calendarHeading?.focus({ preventScroll: true });
}

onMount(() => {
  const written = keepWritten();
  // The server's words for readers without script: this page says them now.
  document.getElementById("archive-ssr")?.remove();
  window.addEventListener("popstate", onPopState);
  /* The day's own title in the reader's language. The Worker's English one
     for the day it wrote into the page stands for a reader in English: it
     is the one search results show. */
  if (!(written && fmt.split("-")[0] === "en")) setTitle();
  titledIn = $locale;
  mounted = true;
  if (named) void loadDetail();
  void loadList(region);
});
onDestroy(() => window.removeEventListener("popstate", onPopState));
</script>

<div class="page">
  <header class="top">
    <a class="mark" href={addressOf(null, region)} on:click={toHub}>
      <Icon icon={faCloudBolt} />
      <span>{$_("archive_page.title")}</span>
    </a>
    <a class="by" href="/">{$_("archive_page.by")}</a>
    <div class="tools">
      <div class="regions" role="group" aria-label={$_("archive_page.region_label")}>
        {#each ARCHIVE_REGIONS as each (each)}
          <button type="button" aria-pressed={region === each} on:click={() => switchRegion(each)}>
            {$_(`archive_page.region_${each}`)}
          </button>
        {/each}
      </div>
      <a class="live" href="/">
        <img src={logo} alt="" />
        <span>{$_("archive_page.live_map")}</span>
        <i class="pulse" aria-hidden="true"></i>
      </a>
    </div>
  </header>

  <main>
    <div class="explore">
      <div class="words">
        <p class="eyebrow"><span class="tag"><Icon icon={faClockRotateLeft} /> {$_("archive_page.tag")}</span></p>
        <h1>{$_("archive_page.headline")}</h1>
        <p class="lede">{$_("archive_page.lede")}</p>
        <div class="go">
          {#if dayLink && summary}
            <a class="board" href={dayLink}>
              <Icon icon={faMapLocationDot} />
              {$_("archive_page.open_day", { values: { day: dayWords(summary.date, fmt, "short") } })}
            </a>
          {/if}
          <a class="board quiet" href="#calendar" on:click={toCalendar}>
            <Icon icon={faArrowDown} />
            {$_("archive_page.pick_day")}
          </a>
        </div>
        <!-- Says which day is on show, and so, to assistive tech, when another is chosen (not pointed at). -->
        <p class="shown" aria-live="polite">
          {#if selected && listState === "ready"}
            {#if !summary}
              {$_("archive_page.shown_none", { values: { day: dayWords(selected, fmt) } })}
            {:else if byDefault}
              {$_("archive_page.shown_default", { values: { day: dayWords(selected, fmt) } })}
            {:else}
              {$_("archive_page.shown", { values: { day: dayWords(selected, fmt) } })}
            {/if}
          {/if}
        </p>
      </div>

      <div class="picture">
        <div class="sticky">
          <div class="window" class:loading={!mapDay && drawing}>
            <ExposureMap {region} day={mapDay} {highlight}>
              {#if previewing && mapDay}
                <span class="chip">{$_("archive_page.previewing", { values: { day: dayWords(mapDay.date, fmt, "short") } })}</span>
              {/if}
            </ExposureMap>
          </div>
          <div class="under">
            <p class="caption mc-num">
              {#if caption}{caption}{:else if detailFailed}{$_("archive_page.day_failed")}
                <button type="button" class="again" on:click={retryDetail}>{$_("archive_page.retry")}</button>
              {:else if drawing}{$_("archive_page.map_loading")}{:else}&nbsp;{/if}
            </p>
            <p class="legend">
              {#if mapDay?.reflectivity?.columns}
                <span><i class="echoes" style="background: {ECHO_SWATCH}" aria-hidden="true"></i>{$_("archive_page.legend_radar")}</span>
              {/if}
              <span><i class="ramp" aria-hidden="true"></i>{$_("archive_page.legend_strikes")}</span>
              {#if mapDay?.top_storms.length}
                <span><i class="paths" aria-hidden="true"></i>{$_("archive_page.legend_storms")}</span>
              {/if}
              <span class="credit">{$_("archive_page.credit_map")}</span>
            </p>
          </div>
        </div>
      </div>

      <section class="calendar" id="calendar" aria-labelledby="calendar-heading">
        <h2 id="calendar-heading" tabindex="-1" bind:this={calendarHeading}>{$_("archive_page.calendar_title")}</h2>
        <p class="small">{$_("archive_page.calendar_lede")} <strong>{$_("archive_page.calendar_utc")}</strong></p>
        {#if listState === "loading"}
          <div class="skeleton" role="status">
            <span class="hidden">{$_("archive_page.loading")}</span>
            <span class="stripe" aria-hidden="true"></span>
            <span class="grid" aria-hidden="true">{#each Array.from({ length: 35 }, (_cell, i) => i) as i (i)}<i></i>{/each}</span>
          </div>
        {:else if listState === "failed"}
          <div class="problem" role="alert">
            <p>{$_("archive_page.unreachable")}</p>
            <button type="button" class="board quiet small-board" on:click={() => loadList(region)}>
              <Icon icon={faRotateRight} /> {$_("archive_page.retry")}
            </button>
          </div>
        {:else if !days.length}
          <p class="problem">{$_("archive_page.empty")}</p>
        {:else}
          <StormCalendar {days} {selected} locale={fmt} {regionName} {today} {weekStart} {onPreview} onSelect={select} />
        {/if}
      </section>
    </div>

    {#if selected && listState !== "failed"}
      <section class="day" aria-live="off">
        <DayPanel {region} date={selected} {summary} {detail} failed={detailFailed} onRetry={retryDetail}
          {coverage} {clock} locale={fmt} {highlight} onHighlight={(id) => { highlight = id; }} />
      </section>
    {/if}

    {#if listState === "ready" && days.length}
      <div class="glance">
        <AtAGlance {region} {days} {clock} locale={fmt} onSelect={(date) => { select(date); scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" }); }} />
      </div>
    {/if}

    <section class="about" aria-labelledby="about-heading">
      <h2 id="about-heading">{$_("archive_page.about_title")}</h2>
      <p class="open">{$_("archive_page.about_lede")}</p>
      <h3>{$_("archive_page.about_keeps")}</h3>
      <ul>
        <li>
          <Icon icon={faSatelliteDish} />
          <p><strong>{$_("archive_page.about_radar")}</strong> {$_("archive_page.about_radar_text")}</p>
        </li>
        <li>
          <Icon icon={faLayerGroup} />
          <p><strong>{$_("archive_page.about_products")}</strong> {$_("archive_page.about_products_text")}</p>
        </li>
        <li>
          <Icon icon={faTowerCell} />
          <p><strong>{$_("archive_page.about_sweeps")}</strong> {$_("archive_page.about_sweeps_text")}</p>
        </li>
        <li>
          <Icon icon={faBolt} />
          <p><strong>{$_("archive_page.about_lightning")}</strong> {$_("archive_page.about_lightning_text")}</p>
        </li>
        <li>
          <Icon icon={faRoute} />
          <p><strong>{$_("archive_page.about_storms")}</strong> {$_("archive_page.about_storms_text")}</p>
        </li>
        <li>
          <Icon icon={faCube} />
          <p><strong>{$_("archive_page.about_3d")}</strong> {$_("archive_page.about_3d_text")}</p>
        </li>
        <li>
          <Icon icon={faSnowflake} />
          <p><strong>{$_("archive_page.about_types")}</strong> {$_("archive_page.about_types_text")}</p>
        </li>
        <li>
          <Icon icon={faTemperatureHalf} />
          <p><strong>{$_("archive_page.about_stations")}</strong> {$_("archive_page.about_stations_text")}</p>
        </li>
        <li>
          <Icon icon={faCalendarDays} />
          <p><strong>{$_("archive_page.about_days")}</strong> {$_("archive_page.about_days_text")}</p>
        </li>
      </ul>
      <h3>{$_("archive_page.about_api")}</h3>
      <p class="open">{$_("archive_page.about_api_text")}</p>
      <nav class="read" aria-label={$_("archive_page.about_api")}>
        <a href="https://api.meteocool.com/docs" target="_blank" rel="noopener"><Icon icon={faCode} /> {$_("archive_page.about_api_docs")}</a>
        <a href="/imprint.html#data"><Icon icon={faScroll} /> {$_("archive_page.about_api_licences")}</a>
        <a href="https://github.com/meteocool/core#meteocool" target="_blank" rel="noopener"><Icon icon={faGithub} /> {$_("archive_page.about_api_source")}</a>
      </nav>
      <div class="go">
        <a class="live big" href="/">
          <img src={logo} alt="" />
          <span>{$_("archive_page.about_live")}</span>
        </a>
        <p class="apps">
          {$_("archive_page.about_apps")}
          <a href="https://itunes.apple.com/app/meteocool-rain-radar/id1438364623" target="_blank" rel="noopener"
            aria-label={$_("archive_page.app_store")} title={$_("archive_page.app_store")}><Icon icon={faApple} /></a>
          <a href="https://play.google.com/store/apps/details?id=com.meteocool" target="_blank" rel="noopener"
            aria-label={$_("archive_page.play_store")} title={$_("archive_page.play_store")}><Icon icon={faAndroid} /></a>
        </p>
      </div>
    </section>
  </main>

  <footer>
    <nav class="links">
      <a href="/">{$_("archive_page.footer_map")}</a>
      <a href="/imprint.html">{$_("archive_page.footer_imprint")}</a>
      <a href="/privacy.html">{$_("archive_page.footer_privacy")}</a>
    </nav>
    <nav class="elsewhere">
      <a href="https://github.com/meteocool/core#meteocool" target="_blank" rel="noopener" aria-label="GitHub" title="GitHub">
        <Icon icon={faGithub} />
      </a>
      <a href="https://itunes.apple.com/app/meteocool-rain-radar/id1438364623" target="_blank" rel="noopener"
        aria-label={$_("archive_page.app_store")} title={$_("archive_page.app_store")}>
        <Icon icon={faApple} />
      </a>
      <a href="https://play.google.com/store/apps/details?id=com.meteocool" target="_blank" rel="noopener"
        aria-label={$_("archive_page.play_store")} title={$_("archive_page.play_store")}>
        <Icon icon={faAndroid} />
      </a>
    </nav>
    <p class="credits">{$_("archive_page.credits")}</p>
  </footer>
</div>

<style>
  /* meteoair's ground, ink and orange, as a page that scrolls: the words on
     the left, the day's picture on the right and staying in view beside the
     calendar, the day below them, then the period, then what the archive is. */
  :global(html), :global(body) { height: auto; min-height: 100%; background: #070b11; }
  :global(body) { overflow-x: hidden; }
  .page {
    --ink: #f4f6f8;
    --ink-2: rgba(244, 246, 248, 0.78);
    --ink-3: rgba(244, 246, 248, 0.62);
    --gutter-l: max(clamp(20px, 4.5vw, 72px), calc(var(--mc-safe-left) + 12px));
    --gutter-r: max(clamp(20px, 4.5vw, 72px), calc(var(--mc-safe-right) + 12px));
    --rule: rgba(255, 255, 255, 0.08);
    min-height: 100vh;
    box-sizing: border-box;
    padding: max(clamp(16px, 3vh, 32px), calc(var(--mc-safe-top) + 8px)) var(--gutter-r) calc(24px + var(--mc-safe-bottom)) var(--gutter-l);
    color: var(--ink);
    font-family: var(--mc-font);
    /* A warmth up where the lightning is, the night everywhere else. */
    background:
      radial-gradient(900px 560px at 78% 220px, rgba(255, 120, 40, 0.07), transparent 70%),
      radial-gradient(700px 500px at 10% 0, rgba(139, 205, 216, 0.05), transparent 70%),
      #070b11;
  }
  .page > * { max-width: 1320px; margin-left: auto; margin-right: auto; }
  .page :global(a), .page :global(a:visited) { color: inherit; }

  /* The header: whose page, the regions, and the way to the live map. */
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 16px;
  }
  .mark {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    color: var(--mc-orange) !important;
    text-decoration: none;
    font-size: 19px;
  }
  .mark span { color: var(--ink); font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
  .mark:hover { text-decoration: none; }
  .mark:focus-visible, .by:focus-visible { outline: 2px solid #fff; outline-offset: 4px; border-radius: 6px; }
  .by { margin-top: 4px; color: var(--ink-3) !important; font-size: 13px; text-decoration: none; }
  .by:hover { color: var(--ink) !important; text-decoration: none; }
  /* The regions and the live map: side by side where they fit, the live map under them where not. */
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-left: auto; min-width: 0; max-width: 100%; }

  .regions {
    display: inline-flex;
    max-width: 100%;
    min-width: 0;
    padding: 3px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: var(--mc-radius-pill);
    background: rgba(255, 255, 255, 0.05);
  }
  .regions button {
    min-width: 0;
    min-height: 36px;
    padding: 0 14px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: none;
    color: var(--ink-2);
    font: 600 13.5px/1.1 var(--mc-font);
    white-space: nowrap;
    cursor: pointer;
    transition: background-color var(--mc-motion-fast), color var(--mc-motion-fast);
  }
  .regions button:hover { color: var(--ink); background: rgba(255, 255, 255, 0.06); }
  .regions button[aria-pressed="true"] { background: rgba(255, 255, 255, 0.92); color: #070b11; }
  .regions button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }

  /* The live map: meteocool's blue, deep enough for white words on it. */
  .live {
    position: relative;
    isolation: isolate;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 16px 0 10px;
    border-radius: var(--mc-radius-pill);
    background: #0062cc;
    color: #fff !important;
    font: 650 15px/1 var(--mc-font);
    text-decoration: none;
    white-space: nowrap;
    box-shadow: 0 8px 24px rgba(10, 132, 255, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.24);
    transition: transform 0.12s ease, background-color 0.12s ease;
  }
  .live img { width: 26px; height: 26px; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.3)); }
  .live:hover { background: #0058b8; transform: translateY(-1px); text-decoration: none; }
  .live:active { transform: translateY(0) scale(0.98); }
  .live:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }
  /* A dot that breathes: this one is now. */
  .pulse {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #5ee08a;
    box-shadow: 0 0 0 0 rgba(94, 224, 138, 0.6);
    animation: pulse 2.4s ease-out infinite;
  }
  @keyframes pulse {
    0% { box-shadow: 0 0 0 0 rgba(94, 224, 138, 0.55); }
    70%, 100% { box-shadow: 0 0 0 7px rgba(94, 224, 138, 0); }
  }

  main { display: block; }

  /* The words, the picture, the calendar. */
  .explore {
    display: grid;
    grid-template-columns: minmax(0, 620px) minmax(0, 1fr);
    grid-template-areas: "words picture" "calendar picture";
    grid-template-rows: auto 1fr;
    gap: 0 clamp(32px, 4vw, 64px);
    margin-top: clamp(28px, 7vh, 84px);
  }
  .words { grid-area: words; align-self: start; }
  .picture { grid-area: picture; margin: 0; min-width: 0; }
  .calendar { grid-area: calendar; margin-top: clamp(48px, 9vh, 96px); scroll-margin-top: 24px; }

  .eyebrow { margin: 0 0 16px; }
  .tag {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border-radius: var(--mc-radius-pill);
    background: rgba(255, 159, 10, 0.16);
    color: var(--mc-orange);
    font-size: 11.5px;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }
  .tag :global(svg) { width: 11px; height: 11px; }
  h1 {
    margin: 0;
    font-size: clamp(40px, 5.6vw, 76px);
    font-weight: 780;
    line-height: 1;
    letter-spacing: -0.035em;
    text-wrap: balance;
  }
  .lede {
    max-width: 30em;
    margin: 18px 0 0;
    color: var(--ink);
    font-size: clamp(17px, 1.5vw, 21px);
    font-weight: 500;
    line-height: 1.42;
    text-wrap: pretty;
  }
  .go {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 14px;
    margin-top: 28px;
  }
  .board {
    position: relative;
    isolation: isolate;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    height: 52px;
    padding: 0 24px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-orange);
    color: #1a1205 !important;
    font: 650 17px/1 var(--mc-font);
    text-decoration: none;
    white-space: nowrap;
    cursor: pointer;
    box-shadow: 0 10px 30px rgba(255, 159, 10, 0.26);
    transition: transform 0.12s ease, background-color 0.12s ease;
  }
  .board :global(svg) { width: 16px; height: 16px; }
  .board:hover { background: color-mix(in srgb, var(--mc-orange) 86%, #fff); transform: translateY(-1px); text-decoration: none; }
  .board:active { transform: translateY(0) scale(0.98); }
  .board:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }
  /* The orange one's halo breathes, slowly and barely, as meteoair's does. */
  .board:not(.quiet)::before {
    content: "";
    position: absolute;
    inset: -4px;
    z-index: -1;
    border-radius: inherit;
    background: var(--mc-orange);
    filter: blur(14px);
    opacity: 0.4;
    pointer-events: none;
    animation: breathe 5.2s ease-in-out infinite alternate;
  }
  @keyframes breathe {
    from { opacity: 0.28; transform: scale(0.97); }
    to { opacity: 0.52; transform: scale(1.03); }
  }
  .board.quiet { background: rgba(255, 255, 255, 0.12); color: var(--ink) !important; box-shadow: none; }
  .board.quiet:hover { background: rgba(255, 255, 255, 0.2); }
  .small-board { height: 44px; padding: 0 18px; font-size: 15px; }
  .shown:empty { margin: 0; }
  .shown {
    margin: 18px 0 0;
    color: var(--ink-3);
    font-size: 14px;
    line-height: 1.45;
  }

  /* The picture: as wide as its column, staying beside the calendar as it scrolls. */
  .sticky { position: sticky; top: 20px; }
  .window {
    position: relative;
    aspect-ratio: 5 / 4;
    max-height: calc(100vh - 150px);
    width: 100%;
    /* Fading into the page on every side: the land's cut edges never show. */
    -webkit-mask-image:
      linear-gradient(90deg, transparent 0, #000 9%, #000 93%, transparent 100%),
      linear-gradient(180deg, transparent 0, #000 9%, #000 91%, transparent 100%);
    -webkit-mask-composite: source-in;
    mask-image:
      linear-gradient(90deg, transparent 0, #000 9%, #000 93%, transparent 100%),
      linear-gradient(180deg, transparent 0, #000 9%, #000 91%, transparent 100%);
    mask-composite: intersect;
  }
  .window.loading::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(100deg, transparent 30%, rgba(255, 255, 255, 0.04) 50%, transparent 70%);
    background-size: 200% 100%;
    animation: shimmer 1.6s linear infinite;
  }
  @keyframes shimmer { from { background-position: 150% 0; } to { background-position: -50% 0; } }
  .chip {
    position: absolute;
    top: 11%;
    left: 10%;
    padding: 5px 11px;
    border-radius: var(--mc-radius-pill);
    background: rgba(7, 11, 17, 0.72);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: var(--ink);
    font-size: 12.5px;
    font-weight: 650;
  }
  .under { padding: 0 6% 0 9%; }
  .caption {
    margin: 4px 0 0;
    color: var(--ink);
    font-size: 14.5px;
    font-weight: 600;
    line-height: 1.4;
    min-height: 1.4em;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 16px;
    margin: 6px 0 0;
    color: var(--ink-3);
    font-size: 12.5px;
  }
  .legend span { display: inline-flex; align-items: center; gap: 7px; }
  .ramp {
    width: 42px;
    height: 6px;
    border-radius: 3px;
    /* The map's own greys to white (`hexRgb`). */
    background: linear-gradient(90deg, #9aa6b8, #dfe6f0, #ffffff);
  }
  .echoes {
    width: 60px;
    height: 6px;
    border-radius: 3px;
  }
  .paths {
    width: 26px;
    height: 3px;
    border-radius: 2px;
    background: linear-gradient(90deg, #f0b429 0 33%, #e03131 33% 66%, #b45ad0 66%);
  }
  .credit { margin-left: auto; }
  .again {
    margin-left: 6px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--mc-orange);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .again:focus-visible { outline: 2px solid #fff; outline-offset: 2px; border-radius: 3px; }
  .hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }

  /* The calendar's section. */
  h2 {
    margin: 0;
    font-size: clamp(24px, 2.6vw, 32px);
    font-weight: 750;
    letter-spacing: -0.025em;
    line-height: 1.15;
  }
  h2:focus { outline: none; }
  .small { margin: 8px 0 22px; max-width: 40em; color: var(--ink-3); font-size: 14px; line-height: 1.45; }
  .small strong { color: var(--ink-2); font-weight: 600; }
  .problem { display: grid; justify-items: start; gap: 14px; margin: 0; color: var(--ink-2); font-size: 15px; }
  .problem p { margin: 0; }
  .skeleton { display: grid; gap: 18px; }
  .skeleton .stripe { display: block; height: 64px; border-radius: 10px; background: rgba(255, 255, 255, 0.04); }
  .skeleton .grid { display: grid; grid-template-columns: repeat(7, 44px); gap: 4px 6px; }
  .skeleton .grid i { display: block; width: 40px; height: 40px; border-radius: 50%; background: rgba(255, 255, 255, 0.04); }

  /* The day, the period and the archive: each set off by a rule. */
  .day, .glance, .about {
    margin-top: clamp(56px, 9vh, 104px);
    padding-top: clamp(32px, 5vh, 48px);
    border-top: 1px solid var(--rule);
  }

  .about h2 { margin-bottom: 16px; }
  /* The open paragraphs read at the lede's width; the products in columns under their own heading. */
  .about .open { max-width: 38em; margin: 0; color: var(--ink-2); font-size: 16px; line-height: 1.5; text-wrap: pretty; }
  .about h3 { margin: 32px 0 16px; font-size: 17px; font-weight: 650; letter-spacing: -0.01em; }
  .about .read { display: flex; flex-wrap: wrap; gap: 10px 22px; margin-top: 14px; font-size: 15px; font-weight: 600; }
  .about .read a { display: inline-flex; align-items: center; gap: 8px; color: var(--ink) !important; }
  .about .read :global(svg) { width: 14px; height: 14px; color: var(--mc-orange); }
  .about ul {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 18px 36px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .about li {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr);
    gap: 0 12px;
    align-items: start;
  }
  .about li :global(svg) { width: 16px; height: 16px; margin-top: 3px; color: var(--mc-orange); }
  .about li p { margin: 0; color: var(--ink-2); font-size: 15px; line-height: 1.5; }
  .about li strong { display: block; margin-bottom: 2px; color: var(--ink); font-weight: 650; }
  .about .go { margin-top: 28px; gap: 14px 22px; }
  .live.big { height: 52px; padding: 0 22px 0 14px; font-size: 16px; }
  .apps { display: inline-flex; align-items: center; gap: 10px; margin: 0; color: var(--ink-3); font-size: 14px; }
  .apps a, .elsewhere a {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.06);
    color: var(--ink-2) !important;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .apps a:hover, .elsewhere a:hover { background: rgba(255, 255, 255, 0.16); color: var(--ink) !important; }
  .apps a:focus-visible, .elsewhere a:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .apps :global(svg), .elsewhere :global(svg) { width: 16px; height: 16px; }

  footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px 22px;
    margin-top: clamp(56px, 9vh, 96px);
    padding-top: 20px;
    border-top: 1px solid var(--rule);
    font-size: 13px;
  }
  footer nav { display: flex; align-items: center; }
  .links { gap: 18px; }
  .links a { color: var(--ink-3) !important; text-decoration: none; }
  .links a:hover { color: var(--ink) !important; }
  .links a:focus-visible { outline: 2px solid #fff; outline-offset: 3px; border-radius: 4px; }
  .elsewhere { gap: 8px; }
  .credits { flex-basis: 100%; margin: 4px 0 0; color: var(--ink-3); font-size: 12.5px; line-height: 1.5; }

  @media (prefers-reduced-motion: reduce) {
    .board:not(.quiet)::before, .pulse, .window.loading::after { animation: none; }
    .board, .live, .regions button { transition: none; }
  }

  /* Narrower: the picture under the words, the calendar under it. */
  @media (max-width: 1023px) {
    .explore {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas: "words" "picture" "calendar";
      grid-template-rows: auto;
    }
    .picture { margin-top: 24px; }
    .sticky { position: static; }
    .window { max-height: none; }
    .calendar { margin-top: 40px; }
  }
  /* A phone: the picture from edge to edge, fading in and out of the page above and below. */
  @media (max-width: 760px) {
    .top { gap: 10px 12px; }
    .tools { width: 100%; margin-left: 0; justify-content: space-between; }
    .regions { flex: 1 1 auto; }
    .regions button { flex: 1 1 0; padding: 0 10px; }
    .live { height: 42px; padding: 0 14px 0 8px; font-size: 14px; }
    .explore { margin-top: 26px; }
    .go .board { flex: 1 1 auto; justify-content: center; }
    .window {
      aspect-ratio: 1 / 1;
      margin: 0 calc(-1 * var(--gutter-r)) 0 calc(-1 * var(--gutter-l));
      width: auto;
      -webkit-mask-image: linear-gradient(180deg, transparent 0, #000 12%, #000 88%, transparent 100%);
      mask-image: linear-gradient(180deg, transparent 0, #000 12%, #000 88%, transparent 100%);
    }
    .chip { top: 13%; left: 16px; }
    .under { padding: 0; }
    .credit { margin-left: 0; }
  }
  @media (max-width: 400px) {
    .by { display: none; }
    /* A region's long name breaks onto a second line rather than push the page sideways. */
    .regions button { font-size: 13px; padding: 4px 8px; white-space: normal; overflow-wrap: break-word; hyphens: auto; }
    /* So do the hero's buttons' words. */
    .go .board { box-sizing: border-box; height: auto; min-height: 52px; padding: 10px 20px; line-height: 1.2; white-space: normal; text-align: center; }
  }
</style>
