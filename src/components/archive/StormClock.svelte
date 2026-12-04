<script lang="ts">
/**
 * The storm clock: a day as a 24-hour face in the reader's time, midnight at
 * the top. Inside, a bar per hour as long as its strikes, in the lightning's
 * colours; round it, an arc per storm from its birth to the last the radar
 * saw of it, in its severity's colour, with a dot at its peak. The busiest
 * hour is named in the middle, its label made smaller where a language's
 * words would not fit the hole.
 *
 * A picture with a name for assistive tech, and the same numbers in a table
 * only they read.
 */
import { tick } from "svelte";
import { _ } from "svelte-i18n";
import {
  arcPath, clockAngle, peakHour, polar, rampColour, rotateHours, secondsOfDay, sectorPath, SEVERITY_COLOURS, stormLanes,
  type ArchiveStorm,
} from "../../lib/archiveDays";
import type { ReaderClock } from "./clock";

/** Strikes per UTC hour. */
export let hours: number[];
export let storms: ArchiveStorm[] = [];
/** The UTC day. */
export let date: string;
export let clock: ReaderClock;
export let locale: string;
export let highlight: string | null = null;
export let onHighlight: (id: string | null) => void = () => {};

const C = 180;
const INNER = 46;
const OUTER = 116;
const LANE0 = 130;
const LANE = 10;
/** The label's size in the middle, and the widest it may be there: the hole's width at its line, less a margin. */
const LABEL_SIZE = 10;
const LABEL_ROOM = 76;
const LABEL_SMALLEST = 7;

$: offset = clock.offsetOf(date);
$: zone = clock.zoneOf(date);
$: local = rotateHours(hours, Math.round(offset / 60));
$: most = Math.max(0, ...local);
$: busiest = peakHour(local);
$: numbers = new Intl.NumberFormat(locale);
$: lanes = stormLanes(storms);
$: laneCount = storms.length ? Math.max(...lanes) + 1 : 0;
$: radius = Math.max(OUTER + 30, LANE0 + laneCount * LANE + 22);
$: bars = local.map((n, hour) => ({
  hour,
  n,
  path: n > 0
    ? sectorPath(C, C, INNER, INNER + (OUTER - INNER) * Math.sqrt(n / most), hour * 15 + 1.2, (hour + 1) * 15 - 1.2)
    : null,
  colour: rampColour(most ? 0.12 + 0.88 * (n / most) : 0),
}));
$: arcs = storms.map((storm, index) => {
  const r = LANE0 + lanes[index] * LANE;
  const a0 = clockAngle(secondsOfDay(storm.born_at, offset));
  const span = Math.max(0.6, ((storm.last_seen - storm.born_at) / 86_400) * 360);
  const [px, py] = polar(C, C, r, a0 + Math.min(span, ((storm.peak_at - storm.born_at) / 86_400) * 360));
  return {
    id: storm.id,
    n: index + 1,
    colour: SEVERITY_COLOURS[Math.max(0, Math.min(3, storm.severity | 0))],
    path: arcPath(C, C, r, a0, a0 + span),
    peak: [px, py],
  };
});
$: labels = [0, 6, 12, 18].map((hour) => {
  const [x, y] = polar(C, C, radius - 10, hour * 15);
  return { hour, x, y, text: clock.hour(hour) };
});
let label: SVGTextElement | null = null;
let labelSize = LABEL_SIZE;
let labelSqueeze: number | null = null;
$: void fitLabel(label, $_("archive_page.clock_busiest"));
/** The middle's label at its own size where it fits, smaller where not, and squeezed where even that is too wide. */
async function fitLabel(text: SVGTextElement | null, _words: string) {
  labelSize = LABEL_SIZE;
  labelSqueeze = null;
  await tick();
  if (!text || !text.isConnected) return;
  const wide = text.getComputedTextLength();
  if (!(wide > LABEL_ROOM)) return;
  labelSize = Math.max(LABEL_SMALLEST, (LABEL_SIZE * LABEL_ROOM) / wide);
  if ((wide * labelSize) / LABEL_SIZE > LABEL_ROOM) labelSqueeze = LABEL_ROOM;
}

$: name = busiest === null
  ? $_("archive_page.clock_label_quiet", { values: { zone } })
  : $_("archive_page.clock_label", { values: { zone, hour: clock.hour(busiest), count: local[busiest] } });
</script>

<figure class="clock">
  <svg viewBox="{C - radius} {C - radius} {radius * 2} {radius * 2}" role="img" aria-label={name}
    class:focused={highlight !== null}>
    <!-- The face: the hours' ring and a tick at each hour, longer every six. -->
    <circle class="ring" cx={C} cy={C} r={INNER - 4} />
    <circle class="ring faint" cx={C} cy={C} r={OUTER} />
    {#each Array.from({ length: 24 }, (_tick, h) => h) as h (h)}
      {@const [x0, y0] = polar(C, C, OUTER + 3, h * 15)}
      {@const [x1, y1] = polar(C, C, OUTER + (h % 6 ? 6 : 10), h * 15)}
      <line class="tick" x1={x0} y1={y0} x2={x1} y2={y1} />
    {/each}
    {#each bars as bar (bar.hour)}
      {#if bar.path}<path d={bar.path} fill={bar.colour} class:busiest={bar.hour === busiest} />{/if}
    {/each}
    {#each arcs as arc (arc.id)}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <g class="arc" class:lit={highlight === arc.id}
        on:pointerenter={() => onHighlight(arc.id)} on:pointerleave={() => onHighlight(null)}>
        <path class="hit" d={arc.path} />
        <path class="life" d={arc.path} stroke={arc.colour} />
        <circle cx={arc.peak[0]} cy={arc.peak[1]} r="3.4" fill="#fff" stroke={arc.colour} stroke-width="2" />
      </g>
    {/each}
    {#each labels as label (label.hour)}
      <text class="hour" x={label.x} y={label.y}>{label.text}</text>
    {/each}
    {#if busiest !== null}
      <text class="centre big" x={C} y={C - 2}>{clock.hour(busiest)}</text>
      <text class="centre small" x={C} y={C + 14} bind:this={label} style="font-size: {labelSize}px"
        textLength={labelSqueeze ?? undefined} lengthAdjust={labelSqueeze ? "spacingAndGlyphs" : undefined}>{$_("archive_page.clock_busiest")}</text>
    {/if}
  </svg>

  <!-- What the face shows, for assistive tech. -->
  <div class="mc-visually-hidden">
  <table>
    <caption>{name}</caption>
    <thead><tr><th scope="col">{$_("archive_page.clock_hour", { values: { zone } })}</th><th scope="col">{$_("archive_page.stat_strikes")}</th></tr></thead>
    <tbody>
      {#each local as n, hour (hour)}
        <tr><th scope="row">{clock.hour(hour)}</th><td>{numbers.format(n)}</td></tr>
      {/each}
    </tbody>
  </table>
  {#if storms.length}
    <table>
      <thead>
        <tr>
          <th scope="col">{$_("archive_page.clock_storm")}</th>
          <th scope="col">{$_("archive_page.clock_from")}</th>
          <th scope="col">{$_("archive_page.clock_to")}</th>
        </tr>
      </thead>
      <tbody>
        {#each storms as storm, index (storm.id)}
          <tr>
            <th scope="row">{$_("archive_page.storm_number", { values: { n: index + 1 } })}</th>
            <td>{clock.timeOn(storm.born_at, date)}</td>
            <td>{clock.timeOn(storm.last_seen, date)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
  </div>
</figure>

<style>
  .clock { position: relative; margin: 0; }
  svg { display: block; width: 100%; height: auto; overflow: visible; }
  .ring { fill: none; stroke: rgba(255, 255, 255, 0.1); stroke-width: 1; }
  .ring.faint { stroke-dasharray: 2 4; stroke: rgba(255, 255, 255, 0.12); }
  .tick { stroke: rgba(255, 255, 255, 0.22); stroke-width: 1; }
  .busiest { stroke: #fff; stroke-width: 1.2; }
  .hour {
    fill: rgba(244, 246, 248, 0.6);
    font: 600 11.5px/1 var(--mc-font);
    font-variant-numeric: tabular-nums;
    text-anchor: middle;
    dominant-baseline: central;
  }
  .centre { text-anchor: middle; fill: var(--ink); font-family: var(--mc-font); font-variant-numeric: tabular-nums; }
  .centre.big { font-size: 20px; font-weight: 700; letter-spacing: -0.02em; }
  .centre.small { fill: rgba(244, 246, 248, 0.6); text-transform: uppercase; letter-spacing: 0.06em; font-weight: 650; }
  .life { fill: none; stroke-width: 5; stroke-linecap: round; }
  .hit { fill: none; stroke: transparent; stroke-width: 12; }
  .arc { cursor: default; transition: opacity var(--mc-motion-base, 200ms); }
  .focused .arc:not(.lit) { opacity: 0.3; }
  .arc.lit .life { stroke-width: 7; }
  .mc-visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }
</style>
