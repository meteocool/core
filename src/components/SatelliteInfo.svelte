<script lang="ts">
/**
 * The satellites behind the clouds' map, for the reader who asks: each one
 * turning slowly beside what it is in numbers, why it stands still over the
 * equator, how it measures clouds, and what it cannot see. Opened from the
 * "i" in the map's legend (BottomToolbar), as a chunk of its own, on the
 * satellite the map in view is seen by.
 *
 * Both diagrams are worked out from their numbers (lib/weatherSatellites.ts):
 * the orbit is to scale, and the example of a cloud's height is read off the
 * standard atmosphere.
 */
import { createEventDispatcher } from "svelte";
import { _, locale } from "svelte-i18n";
import GlassPanel from "./GlassPanel.svelte";
import SatelliteModel from "./SatelliteModel.svelte";
import Segmented from "./Segmented.svelte";
import {
  EARTH_KM, HEIGHT_KM, SEES_DEG, WEATHER_SATELLITES, airAt, heightOf, type SatelliteId, type WeatherSatellite,
} from "../lib/weatherSatellites";

/** The one it opens on. */
export let first: SatelliteId;

const dispatch = createEventDispatcher<{ close: void }>();
const options = WEATHER_SATELLITES.map(({ id, name }) => ({ value: id, label: name }));

let chosen: SatelliteId = first;
let failed = false;
$: satellite = WEATHER_SATELLITES.find(({ id }) => id === chosen) ?? WEATHER_SATELLITES[0];
$: language = $locale ?? "en";

/** Numbers and dates as the reader's language writes them. */
const numberIn = (tag: string) => (value: number) => value.toLocaleString(tag, { maximumFractionDigits: 1 });
$: num = numberIn(language);
const dateIn = (tag: string, date: string, parts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(tag, { ...parts, timeZone: "UTC" }).format(new Date(date));

type Fact = [label: string, value: string];
function factsOf(of: WeatherSatellite, tr: typeof $_, tag: string): Fact[] {
  const n = numberIn(tag);
  const values = (key: string, given: Record<string, string>) => tr(`satellites.${key}`, { values: given });
  const size = of.size.map(n).join(" × ");
  return [
    ["operator", of.operator],
    ["builder", of.builder],
    ["launched", `${dateIn(tag, of.launched, { day: "numeric", month: "long", year: "numeric" })}, ${of.rocket}, ${of.site}`],
    ["service", dateIn(tag, `${of.service}-15`, { month: "long", year: "numeric" })],
    ["place", tr(`satellites.over.${of.id}`)],
    ["mass", values("mass_value", { mass: n(of.massT), fuel: n(of.fuelT) })],
    ["size", of.folded ? values("size_folded", { size }) : `${size} m`],
    ["power", `${n(of.powerKw)} kW`],
    ["camera", values("camera_value", { name: of.camera, count: n(of.channels) })],
    ["detail", values("detail_value", { fine: n(of.detailKm[0]), coarse: n(of.detailKm[1]) })],
    ["every", of.areaEveryMin === null
      ? values("every_value", { minutes: n(of.everyMin) })
      : values("every_area", { minutes: n(of.everyMin), area: n(of.areaEveryMin) })],
    ["lightning", values("lightning_value", { count: n(of.lightningHz) })],
    ["life", values("life_value", { years: n(of.lifeYears) })],
  ].map(([label, value]) => [tr(`satellites.${label}`), value]);
}
$: facts = factsOf(satellite, $_, language);

/* ------------------------------------------------ the orbit, from over the North Pole, to scale */

const ORBIT = { x: 200, y: 158, earth: 21 };
const orbitR = (ORBIT.earth * (EARTH_KM + HEIGHT_KM)) / EARTH_KM;
/** A place at a longitude, `r` from the earth's middle: Greenwich to the right of straight down, so both satellites are in view, and east anticlockwise. */
function round(lon: number, r: number): { x: number; y: number } {
  const angle = ((lon - 52) * Math.PI) / 180;
  return { x: ORBIT.x + Math.cos(angle) * r, y: ORBIT.y - Math.sin(angle) * r };
}
const posts = WEATHER_SATELLITES.map(({ id, name, lon }) => {
  const [at, west, east] = [round(lon, orbitR), round(lon - SEES_DEG, ORBIT.earth), round(lon + SEES_DEG, ORBIT.earth)];
  return { id, name, at, cone: `M${at.x},${at.y} L${west.x},${west.y} L${east.x},${east.y} Z`, left: at.x < ORBIT.x };
});
/** The height, measured off on the free side. */
const [ground, post] = [round(130, ORBIT.earth), round(130, orbitR)];

/* ------------------------------------------------ a cloud's height from its warmth */

const AIR = { left: 46, right: 330, top: 32, bottom: 212, km: 12, cold: -60, warm: 20 };
const ax = (celsius: number) => AIR.left + ((celsius - AIR.cold) / (AIR.warm - AIR.cold)) * (AIR.right - AIR.left);
const ay = (km: number) => AIR.bottom - (km / AIR.km) * (AIR.bottom - AIR.top);
const TOP_C = -40;
const topKm = heightOf(TOP_C);
const air = [0, 11, 12].map((km) => `${ax(airAt(km))},${ay(km)}`).join(" ");
/** A cloud, its foot at 1.4 km and its top where the reading meets the air's line. */
const [foot, head] = [ay(1.4), ay(topKm)];
const cloud = [
  `M300,${foot} H360 a14,14 0 0 0 9,-25 a17,17 0 0 0 -5,-32 a18,18 0 0 0 -8,-${foot - 57 - head - 18}`,
  `A28,24 0 0 0 303,${head + 18} a18,18 0 0 0 -9,${foot - 57 - head - 18} a17,17 0 0 0 -4,32 A14,14 0 0 0 300,${foot} Z`,
].join(" ");
const minus = (value: number) => num(value).replace("-", "−");
</script>

<GlassPanel title={$_("satellites.title")} broad on:close={() => dispatch("close")}>
  <div class="satellites">
    <div class="pick">
      <Segmented {options} bind:value={chosen} label={$_("satellites.pick")} stretch />
    </div>

    <div class="top">
      {#if !failed}
        <figure class="portrait">
          <div class="window">
            <SatelliteModel satellite={chosen} label={$_("satellites.model_alt", { values: { name: satellite.name } })}
              on:failed={() => { failed = true; }} />
          </div>
          <figcaption>
            {#if chosen === "goes-19"}
              <a href="/models/goes-19/LICENCE.txt" target="_blank" rel="noopener noreferrer">{$_("satellites.model_nasa")}</a>
            {:else}
              {$_("satellites.model_ours")}
            {/if}
          </figcaption>
        </figure>
      {/if}
      <div class="about">
        <p>{$_(`satellites.about.${chosen}`)}</p>
        <dl>
          {#each facts as [label, value] (label)}
            <dt>{label}</dt>
            <dd>{value}</dd>
          {/each}
        </dl>
      </div>
    </div>

    <section>
      <div class="words">
        <h3>{$_("satellites.orbit.title")}</h3>
        <p>{$_("satellites.orbit.p1", { values: { height: num(HEIGHT_KM) } })}</p>
        <p>{$_("satellites.orbit.p2")}</p>
      </div>
      <figure>
        <svg viewBox="0 0 400 316" role="img" aria-label={$_("satellites.orbit.caption")}>
          <circle class="orbit" cx={ORBIT.x} cy={ORBIT.y} r={orbitR} />
          {#each posts as one (one.id)}
            <path class="cone" class:chosen={one.id === chosen} d={one.cone} />
          {/each}
          <circle class="earth" cx={ORBIT.x} cy={ORBIT.y} r={ORBIT.earth} />
          <line class="measure" x1={ground.x} y1={ground.y} x2={post.x} y2={post.y} />
          <text class="small" x={(ground.x + post.x) / 2 + 9} y={(ground.y + post.y) / 2 - 4}>{num(HEIGHT_KM)} km</text>
          {#each posts as one (one.id)}
            <circle class="craft" class:chosen={one.id === chosen} cx={one.at.x} cy={one.at.y} r="5" />
            <text class="label" x={one.at.x + (one.left ? -10 : 10)} y={one.at.y + 14} text-anchor={one.left ? "end" : "start"}>{one.name}</text>
          {/each}
        </svg>
        <figcaption>{$_("satellites.orbit.caption")}</figcaption>
      </figure>
    </section>

    <section>
      <div class="words">
        <h3>{$_("satellites.measure.title")}</h3>
        <p>{$_("satellites.measure.p1")}</p>
        <ul>
          {#each ["cloud", "height", "thin", "type"] as step (step)}
            <li><strong>{$_(`satellites.measure.${step}`)}</strong> {$_(`satellites.measure.${step}_how`)}</li>
          {/each}
        </ul>
      </div>
      <figure>
        <svg viewBox="0 0 400 262" role="img" aria-label={$_("satellites.measure.caption")}>
          {#each [0, 4, 8, 12] as km (km)}
            <line class="grid" x1={AIR.left} y1={ay(km)} x2={AIR.right + 50} y2={ay(km)} />
            <text class="small" x={AIR.left - 8} y={ay(km) + 4} text-anchor="end">{km}</text>
          {/each}
          {#each [-60, -40, -20, 0, 20] as celsius (celsius)}
            <text class="small" x={ax(celsius)} y={AIR.bottom + 18} text-anchor="middle">{minus(celsius)}</text>
          {/each}
          <text class="small" x={AIR.left - 8} y={AIR.top - 13} text-anchor="end">km</text>
          <text class="small" x={AIR.right + 50} y={AIR.bottom + 18} text-anchor="end">°C</text>
          <text class="small" x={(AIR.left + AIR.right) / 2} y={AIR.bottom + 38} text-anchor="middle">{$_("satellites.measure.axis")}</text>
          <!-- A cloud whose top is where the reading meets the air's line. -->
          <path class="cloud" d={cloud} />
          <polyline class="air" points={air} />
          <line class="reading" x1={ax(TOP_C)} y1={AIR.bottom} x2={ax(TOP_C)} y2={ay(topKm)} />
          <line class="reading" x1={ax(TOP_C)} y1={ay(topKm)} x2={328} y2={ay(topKm)} />
          <circle class="mark" cx={ax(TOP_C)} cy={ay(topKm)} r="4.5" />
        </svg>
        <figcaption>{$_("satellites.measure.caption", { values: { celsius: minus(TOP_C), km: num(topKm) } })}</figcaption>
      </figure>
    </section>

    <section class="limits">
      <h3>{$_("satellites.limits.title")}</h3>
      <ul>
        {#each ["below", "slant", "age"] as limit (limit)}
          <li><strong>{$_(`satellites.limits.${limit}`)}</strong> {$_(`satellites.limits.${limit}_how`)}</li>
        {/each}
      </ul>
    </section>

    <p class="sources">
      <strong>{$_("satellites.sources")}</strong>
      {#each satellite.sources as source (source.url)}
        <a href={source.url} target="_blank" rel="noopener noreferrer">{source.label}</a>
      {/each}
    </p>
  </div>
</GlassPanel>

<style>
  /* Its own width decides the layout, not the screen's: a phone's sheet or a desktop's floating panel. */
  .satellites {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    gap: 22px;
    padding-bottom: 4px;
    font: var(--mc-type-body);
    line-height: 1.5;
  }
  .pick { max-width: 22rem; width: 100%; margin-inline: auto; }
  .top, section { display: grid; gap: 14px; }
  figure { margin: 0; min-width: 0; }
  .window { aspect-ratio: 16 / 10; }
  figcaption {
    margin-top: 6px;
    color: var(--mc-text-2);
    font: 12px/1.4 var(--mc-font);
  }
  .portrait figcaption {
    color: var(--mc-text-3);
    font-size: 11px;
    text-align: center;
  }
  a {
    color: inherit;
    text-decoration-color: color-mix(in srgb, currentColor 40%, transparent);
    text-underline-offset: 2px;
  }
  p { margin: 0; }
  h3 {
    margin: 0;
    font: var(--mc-type-heading);
    letter-spacing: -0.01em;
  }
  .about, .words { display: grid; gap: 10px; align-content: start; min-width: 0; }
  dl {
    display: grid;
    grid-template-columns: max-content minmax(0, 1fr);
    gap: 5px 14px;
    margin: 0;
    line-height: 1.35;
  }
  dt { color: var(--mc-text-2); }
  dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
  li strong { font-weight: 600; }

  @container (min-width: 600px) {
    .top, section:not(.limits) {
      grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
      align-items: start;
      gap: 20px;
    }
    .window { aspect-ratio: 1 / 1; }
  }

  svg {
    display: block;
    width: 100%;
    max-width: 440px;
    height: auto;
    margin-inline: auto;
    box-sizing: border-box;
    border-radius: var(--mc-radius-inner);
    background: var(--mc-tint);
  }
  svg text { font-family: var(--mc-font); }
  .small { fill: var(--mc-text-2); font-size: 12px; font-variant-numeric: tabular-nums; }
  .label { fill: var(--mc-text); font-size: 13px; font-weight: 600; }
  .orbit { fill: none; stroke: var(--mc-text-3); stroke-dasharray: 3 4; }
  .earth { fill: var(--mc-accent); }
  .cone { fill: var(--mc-tint); stroke: var(--mc-text-3); stroke-width: 0.75; }
  .cone.chosen { fill: var(--mc-accent-tint); stroke: var(--mc-accent); }
  .craft { fill: var(--mc-text-2); }
  .craft.chosen { fill: var(--mc-orange); }
  .measure { stroke: var(--mc-text-2); stroke-width: 1; }
  .grid { stroke: var(--mc-separator); }
  .air { fill: none; stroke: var(--mc-accent); stroke-width: 2.5; stroke-linejoin: round; }
  .cloud { fill: var(--mc-tint-active); }
  .reading { stroke: var(--mc-orange); stroke-width: 1.5; stroke-dasharray: 4 3; }
  .mark { fill: var(--mc-orange); }

  .sources {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    color: var(--mc-text-3);
    font: 12px/1.45 var(--mc-font);
  }
  .sources strong { color: var(--mc-text-2); font-weight: 600; }
</style>
