<script lang="ts">
/**
 * The cross-section the reader drew: reflectivity against height along the
 * line, from every radar in reach, and a player of its own: the last two
 * hours of it, whatever the map behind shows. In the drawer, beside the map,
 * a switch ties the two players together.
 *
 * A flat picture, drawn by hand into a 2D canvas: the section is at most
 * 1,600 by 64 cells and is drawn once per answer, so there is nothing for
 * the GPU to do that `putImageData` does not. Distance along the bottom,
 * height up the side, the line's ends named A and B as the handles are. The
 * colours are the map's own palette; a cell the beams barely reached fades,
 * and one no beam reached is hatched, so the cone of silence over a radar
 * and the air past the last radar's range read as unseen, never as clear.
 * The caption says which radars it came from and when the latest of them scanned,
 * because a reader who cannot tell this from the composite will over-read it;
 * each radar's name opens its own page. Under the title, the places the line
 * runs between; on the map its ends are only A and B.
 *
 * What a section is (SectionAbout, behind the "i") and a radar it names are
 * pages of this panel, slid in over it (PanelPages).
 *
 * In the storms' frame (StormPanel), as a sheet on a phone and the corner
 * drawer on a desktop, like a station's.
 */
import { onDestroy, onMount } from "svelte";
import { _, locale } from "svelte-i18n";
import { faPlay } from "@fortawesome/free-solid-svg-icons/faPlay";
import { faPause } from "@fortawesome/free-solid-svg-icons/faPause";
import { format } from "date-fns";
import Icon from "./Icon.svelte";
import Lazy from "./Lazy.svelte";
import PanelPages from "./PanelPages.svelte";
import SectionAbout from "./SectionAbout.svelte";
import StormPanel from "./StormPanel.svelte";
import { colorSchemeDark, radarColormap, radarExplainerOpen, sectionLine, sectionSync, sectionView, smallScreen } from "../stores";
import { rvp6Table } from "../lib/rvp6";
import { SECTION_MAX_M, SECTION_MIN_M, axisTicks, endLabel, lengthKm, paintSection, tickSpacingKm } from "../lib/section";
import type { Section } from "../lib/section";
import { radarSite } from "../lib/radarSites";
import { reverseGeocode } from "../lib/reverseGeocode";

export let onClose: () => void;
export let onRetry: () => void;
export let onPlayPause: () => void;
/** The scrubber moved to a step, unix seconds. */
export let onSeek: (step: number) => void;
/** Told where the panel is once it has come to rest, so the map can keep the line clear of it. */
export let onShown: ((covering: DOMRect) => void) | null = null;

/** How long a sheet takes to slide in, and a little more. */
const SETTLE_MS = 380;
/** How often to look again while the sheet is still on its way: a busy device starts the slide late. */
const STILL_SLIDING_MS = 60;

/** The plot's height in CSS pixels; its width follows the panel. */
const PLOT_H = 200;
/** Room for the axes' labels. */
const LEFT = 30;
const BOTTOM = 22;
const TOP = 16;
const RIGHT = 10;

const hourMinute = (ms: number) => format(new Date(ms), "HH:mm");

/** What is opened from the panel: what a section is, or one of its radars. */
interface Page { key: string; title: string; radar?: { code: string; load: ReturnType<typeof loadRadar> } }
let pages: Page[] = [];
const open = (page: Page) => { pages = [...pages, page]; };
const back = () => { pages = pages.slice(0, -1); };

// A radar's page and its country's texts, chunks of their own, as App.svelte loads them for its panel.
// One loader a page, made as it opens: another would load it again (Lazy).
const loadRadar = (code: string, language: string | null | undefined) => () => Promise.all([
  import("./RadarInfoBody.svelte"),
  import("../lib/radarInfoLoad").then(({ loadRadarInfo }) => loadRadarInfo(code, language)),
]);

const openRadar = (code: string, name: string) => open({
  key: code, title: $_("site.title", { values: { name } }), radar: { code, load: loadRadar(code, $locale) },
});

let canvas: HTMLCanvasElement;
let width = 320;
let drawn: Section | null = null;
/** The cells as pixels, kept on an offscreen canvas and scaled into the plot. */
let image: HTMLCanvasElement | null = null;

const ratio = typeof devicePixelRatio === "number" ? Math.min(devicePixelRatio, 2) : 1;

function paint(section: Section, palette: string, dark: boolean): HTMLCanvasElement {
  const { n, nz } = section.header;
  const off = document.createElement("canvas");
  off.width = n;
  off.height = nz;
  const context = off.getContext("2d");
  if (context) {
    const pixels = paintSection(section, rvp6Table(palette), dark ? "light" : "dark");
    context.putImageData(new ImageData(pixels, n, nz), 0, 0);
  }
  return off;
}

function draw(section: Section | null, palette: string, dark: boolean, w: number): void {
  if (!canvas) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  const h = PLOT_H;
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, w, h);
  const ink = dark ? "rgba(255,255,255,0.7)" : "rgba(0,0,0,0.6)";
  const faint = dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)";
  const plotW = w - LEFT - RIGHT;
  const plotH = h - TOP - BOTTOM;
  context.font = "500 10px system-ui, sans-serif";
  context.fillStyle = ink;
  context.strokeStyle = faint;
  context.lineWidth = 1;

  if (section && (drawn !== section || !image)) {
    image = paint(section, palette, dark);
    drawn = section;
  }
  if (section && image) {
    context.imageSmoothingEnabled = true;
    context.drawImage(image, LEFT, TOP, plotW, plotH);
  }

  // Height: a label every 4 km, up to the ceiling.
  const ceilingKm = section ? (section.header.nz * section.header.step_m[1]) / 1000 : 16;
  context.textAlign = "right";
  context.textBaseline = "middle";
  for (let km = 0; km <= ceilingKm; km += 4) {
    const y = TOP + plotH - (km / ceilingKm) * plotH;
    context.beginPath();
    context.moveTo(LEFT, y);
    context.lineTo(LEFT + plotW, y);
    context.stroke();
    context.fillText(`${km}`, LEFT - 5, y);
  }
  // Distance: round kilometres, A at the left and B at the right.
  context.textAlign = "center";
  context.textBaseline = "top";
  const lengthM = section?.header.length_m ?? 0;
  // Not under A's or B's own label; the unit with the last, where the axis is read off.
  const ticks = axisTicks(lengthM, tickSpacingKm(lengthM));
  const labelled = ticks.filter((tick) => tick.at > 0.06 && tick.at < 0.9);
  for (const tick of ticks) {
    const x = LEFT + tick.at * plotW;
    context.beginPath();
    context.moveTo(x, TOP + plotH);
    context.lineTo(x, TOP + plotH + 3);
    context.stroke();
    if (labelled.includes(tick)) context.fillText(tick === labelled.at(-1) ? `${tick.km} km` : `${tick.km}`, x, TOP + plotH + 5);
  }
  context.font = "700 11px system-ui, sans-serif";
  context.textAlign = "left";
  context.fillText("A", LEFT + 1, TOP + plotH + 5);
  context.textAlign = "right";
  context.fillText("B", LEFT + plotW - 1, TOP + plotH + 5);
  context.font = "500 9px system-ui, sans-serif";
  context.textAlign = "left";
  context.textBaseline = "top";
  context.fillText("km", LEFT - 28, 1);
}

$: section = $sectionView.frame;
$: draw(section, $radarColormap, $colorSchemeDark, width);

/* The caption: how long the line is, which radars, when the latest scan was. */
$: km = section ? lengthKm(section.header) : null;
$: radars = section ? section.header.sites.map((code) => ({ code, name: radarSite(code)?.name ?? null })) : [];
$: scanned = section?.header.scanned_at ? hourMinute(Date.parse(section.header.scanned_at)) : null;
$: place = km !== null
  ? $_("section.place", { values: { from: endLabel(fromName, "A"), to: endLabel(toName, "B"), km } })
  : null;

/* What is at either end, once looked up: no name while an end is dragged, at sea or offline. */
const NAME_REST_MS = 300;
let fromName: string | null = null;
let toName: string | null = null;
/** The end and language a name was last wanted for: an answer for another is for nowhere shown. */
const wanted: Record<"from" | "to", string> = { from: "", to: "" };
const waiting: Partial<Record<"from" | "to", ReturnType<typeof setTimeout>>> = {};

function nameEnd(end: "from" | "to", point: [number, number] | undefined, language: string): void {
  const key = point ? `${point.join(",")},${language}` : "";
  if (wanted[end] === key) return;
  wanted[end] = key;
  clearTimeout(waiting[end]);
  const set = (name: string | null) => { if (end === "from") fromName = name; else toName = name; };
  set(null);
  if (!point) return;
  waiting[end] = setTimeout(async () => {
    const name = await reverseGeocode(point[1], point[0], language, "local", `section-${end}`);
    if (wanted[end] === key) set(name);
  }, NAME_REST_MS);
}
$: nameEnd("from", $sectionLine?.from, $locale ?? "en");
$: nameEnd("to", $sectionLine?.to, $locale ?? "en");

/* The player: a step a notch, the track filled up to the thumb. */
$: steps = $sectionView.steps;
$: index = Math.max(steps.indexOf($sectionView.step), 0);
$: clock = steps.length ? hourMinute($sectionView.step * 1000) : "";
$: earliest = steps.length ? hourMinute(steps[0] * 1000) : "";
$: filled = steps.length > 1 ? index / (steps.length - 1) : 0;

/* The caption's lines come and go with the radars in each step; it keeps the
   tallest it has been for this line, or the panel would jump as it plays. */
let captionHeight = 0;
let captionRoom = 0;
const startOver = (..._for: unknown[]) => { captionRoom = 0; };
$: startOver($sectionLine, width);
$: captionRoom = Math.max(captionRoom, captionHeight);

let figure: HTMLElement;
onMount(() => {
  let timer = setTimeout(function shown() {
    const panel = figure?.closest("section") ?? figure;
    if (!panel || !onShown) return;
    if (panel.closest(".sheet")?.getAnimations?.().length) timer = setTimeout(shown, STILL_SLIDING_MS);
    else onShown(panel.getBoundingClientRect());
  }, SETTLE_MS);
  return () => clearTimeout(timer);
});

onDestroy(() => {
  image = null;
  nameEnd("from", undefined, "");
  nameEnd("to", undefined, "");
});
</script>

<PanelPages {pages} onBack={back} {onClose}>
<StormPanel label={$_("section.title")} {place} {onClose}
  infoLabel={$_("section.about.title")} onInfo={() => open({ key: "about", title: $_("section.about.title") })}>
  <svelte:fragment slot="header">{$_("section.title")}</svelte:fragment>
  <figure class="section" bind:clientWidth={width} bind:this={figure}>
    <div class="plot" style="height: {PLOT_H}px;">
      <canvas bind:this={canvas} style="width: {width}px; height: {PLOT_H}px;" aria-label={$_("section.aria")}></canvas>
      {#if $sectionView.waiting}
        <div class="waiting" class:over={section !== null}><sl-spinner></sl-spinner></div>
      {/if}
    </div>
    {#if steps.length > 1}
      <div class="player">
        <button type="button" class="play" on:click={onPlayPause}
          aria-label={$_($sectionView.playing ? "section.pause" : "section.play")}>
          <Icon icon={$sectionView.playing ? faPause : faPlay} />
        </button>
        <time class="earliest" datetime={new Date(steps[0] * 1000).toISOString()}>{earliest}</time>
        <input type="range" min="0" max={steps.length - 1} step="1" value={index} style:--filled={filled}
          aria-label={$_("section.time")} aria-valuetext={clock}
          on:input={(event) => onSeek(steps[Number(event.currentTarget.value)])} />
        <time datetime={new Date($sectionView.step * 1000).toISOString()}>{clock}</time>
      </div>
      {#if !$smallScreen}
        <label class="sync">
          <span>{$_("section.sync")}</span>
          <input type="checkbox" role="switch" class="switch" checked={$sectionSync}
            on:change={(event) => window.settings.set("sectionSync", event.currentTarget.checked)} />
        </label>
      {/if}
    {/if}
    <figcaption style:min-height={`${captionRoom}px`}><div class="lines" bind:clientHeight={captionHeight}>
      {#if $sectionView.trouble === "gone"}
        <!-- A step older than the radars' sweeps are kept: nothing went
             wrong, so nothing to retry. -->
        <span class="failed">{$_("section.gone")}</span>
      {:else if $sectionView.unfit}
        <!-- Asking again would not help: the line has to change. -->
        <span class="failed">{$_("section.unfit", { values: { min: SECTION_MIN_M / 1000, max: SECTION_MAX_M / 1000 } })}</span>
      {:else if $sectionView.trouble === "failed"}
        <span class="failed">{$_("section.failed")}</span>
        <button type="button" class="mc-retry small" on:click={onRetry}>{$_("retry")}</button>
      {:else if section}
        {#if radars.length}
          <span>{$_("section.radars")}
            {#each radars as { code, name }, at (code)}{at ? ", " : ""}{#if name}<button type="button" class="radar"
              on:click={() => openRadar(code, name)}>{name}</button>{:else}{code.toUpperCase()}{/if}{/each}</span>
          {#if scanned}
            <span>{$_("section.latest_scan", { values: { time: scanned } })}</span>
          {/if}
        {:else}
          {$_("section.no_radar")}
        {/if}
      {:else if $sectionLine}
        {$_("section.loading")}
      {/if}
    </div></figcaption>
  </figure>
</StormPanel>
<svelte:fragment slot="page" let:page>
  {#if page.radar}
    <Lazy load={page.radar.load} let:module={[{ default: RadarInfoBody }, info]}>
      <svelte:component this={RadarInfoBody} code={page.radar.code} {info} on:explain={() => radarExplainerOpen.set(true)} />
    </Lazy>
  {:else}
    <SectionAbout />
  {/if}
</svelte:fragment>
</PanelPages>

<style>
  /* Stacked: the frame lays a figure out as a row. */
  .section { margin: 0; display: flex; flex-direction: column; }
  .plot { position: relative; width: 100%; }
  canvas { display: block; }
  .waiting {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    /* Not for a step that comes at once, or the picture blinks as it plays. */
    animation: waiting 150ms 350ms both;
  }
  @keyframes waiting { from { opacity: 0; } }
  .waiting.over { background: color-mix(in srgb, var(--mc-glass-bg, #000) 30%, transparent); }
  .waiting sl-spinner { font-size: 22px; --track-width: 2.5px; }
  figcaption {
    margin-top: 6px;
    font-size: 0.72rem;
    line-height: 1.35;
    color: var(--mc-text-2);
  }
  .lines {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: center;
  }
  .player {
    display: flex;
    align-items: center;
    width: 100%;
    gap: 12px;
    margin: 4px 0 6px;
  }
  .play {
    flex: none;
    display: grid;
    place-items: center;
    width: var(--mc-control);
    height: var(--mc-control);
    border: 0;
    border-radius: 50%;
    background: var(--mc-accent);
    color: #fff;
    font-size: 14px;
    cursor: pointer;
    transition: transform var(--mc-motion-fast) var(--mc-ease);
  }
  .play:active { transform: scale(var(--mc-press)); }
  .play:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  .player time {
    flex: none;
    color: var(--mc-text);
    font: 600 13px/1 var(--mc-font);
    font-variant-numeric: tabular-nums;
  }
  .player .earliest { color: var(--mc-text-2); font-weight: 500; }

  /* A native range, so keyboard, focus and touch come with it; only drawn. */
  .player input {
    /* To the middle of the thumb, whose ends stay inside the track. */
    --to: calc(11px + (100% - 22px) * var(--filled));
    --track: linear-gradient(to right, var(--mc-accent) var(--to), var(--mc-tint-hover) var(--to));
    flex: 1 1 auto;
    min-width: 0;
    height: 32px;
    margin: 0;
    background: transparent;
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .player input::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: 2px;
    background: var(--track);
  }
  .player input::-moz-range-track {
    height: 4px;
    border-radius: 2px;
    background: var(--track);
  }
  .player input::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 22px;
    height: 22px;
    margin-top: -9px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35), 0 0 0 0.5px rgba(0, 0, 0, 0.1);
  }
  .player input::-moz-range-thumb {
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35), 0 0 0 0.5px rgba(0, 0, 0, 0.1);
  }
  .player input:focus-visible {
    outline: 2px solid var(--mc-accent);
    outline-offset: 2px;
    border-radius: 4px;
  }
  .sync {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-height: 32px;
    margin-bottom: 4px;
    color: var(--mc-text);
    font: 500 13px/1.2 var(--mc-font);
    cursor: pointer;
  }
  .switch {
    appearance: none;
    -webkit-appearance: none;
    position: relative;
    flex: none;
    align-self: center;
    width: 38px;
    height: 23px;
    margin: 0;
    border-radius: 12px;
    background: var(--mc-hairline);
    cursor: pointer;
    transition: background-color var(--mc-motion-fast);
  }
  .switch::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 19px;
    height: 19px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
    transition: transform var(--mc-motion-fast) var(--mc-ease);
  }
  .switch:checked { background: var(--mc-accent); }
  .switch:checked::after { transform: translateX(15px); }
  .switch:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  .failed { color: var(--mc-text); }
  .radar {
    padding: 0;
    border: 0;
    background: none;
    color: var(--mc-accent-strong);
    font: inherit;
    cursor: pointer;
  }
  .radar:hover { text-decoration: underline; }
  .radar:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; border-radius: 2px; }
</style>
