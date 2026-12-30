<script lang="ts">
/**
 * How the radar is drawn, in the tool rail (ToolRail) under its products:
 * from which strength of echo up, and how strongly over the map.
 *
 * "Show from" is in dBZ, so it is greyed while an echo top or VIL is drawn,
 * unless a second map beside it draws reflectivity (BesideMap), or a single
 * radar's sweep, which it does not reach. Neither is kept
 * (stores.ts): the player's legend says which colours are left out, and the
 * folded rail says from where.
 */
import { _, locale } from "svelte-i18n";
import { besideDrawn, drawnEncoding, radarFloor, radarStrength, siteMode } from "../stores";
import { RVP6_ENCODING } from "../lib/rvp6";
import { ECHO_FLOORS, WEAKEST_RADAR } from "../lib/toolRail";

$: applies = !$siteMode && ($drawnEncoding === RVP6_ENCODING
  || ($besideDrawn?.missing === null && $besideDrawn.encoding === RVP6_ENCODING));
$: percent = Math.round($radarStrength * 100);
/** How much of the slider's track is behind its thumb. */
$: filled = ($radarStrength - WEAKEST_RADAR) / (1 - WEAKEST_RADAR);
</script>

<div class="look">
  <div role="group" aria-labelledby="rail-floor" aria-disabled={!applies} class:off={!applies}>
    <span class="group-name" id="rail-floor">{$_("tools.floor")}</span>
    <div class="options line">
      {#each ECHO_FLOORS as floor (floor)}
        <button type="button" class="option" aria-pressed={applies && $radarFloor === floor} aria-disabled={!applies}
          title={$_(applies ? "tools.floor_sub" : "tools.floor_off")}
          on:click={() => { if (applies) radarFloor.set(floor); }}>{floor === null ? $_("tools.floor_all") : `${floor} dBZ`}</button>
      {/each}
    </div>
  </div>
  <label class="strength">
    <span class="group-name">{$_("tools.strength")}</span>
    <span class="percent">{$radarStrength.toLocaleString($locale ?? "en", { style: "percent" })}</span>
    <input type="range" min={WEAKEST_RADAR * 100} max="100" step="5" value={percent} style:--filled={filled}
      on:input={(event) => radarStrength.set(Number(event.currentTarget.value) / 100)} />
  </label>
</div>

<style>
  .look { padding: 0 6px 8px; }
  .off .options { opacity: 0.5; }
  .strength {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: baseline;
  }
  .percent {
    padding-right: 4px;
    color: var(--mc-text-2);
    font: 500 11px/1.25 var(--mc-font);
    font-variant-numeric: tabular-nums;
  }
  /* A native range, as the cross-section's is (SectionPanel). */
  .strength input {
    --to: calc(9px + (100% - 18px) * var(--filled));
    --track: linear-gradient(to right, var(--mc-accent) var(--to), var(--mc-tint-active) var(--to));
    grid-column: 1 / -1;
    min-width: 0;
    height: 26px;
    margin: 0 4px;
    background: transparent;
    appearance: none;
    -webkit-appearance: none;
    cursor: pointer;
  }
  .strength input::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: var(--track); }
  .strength input::-moz-range-track { height: 4px; border-radius: 2px; background: var(--track); }
  .strength input::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 18px;
    height: 18px;
    margin-top: -7px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35), 0 0 0 0.5px rgba(0, 0, 0, 0.1);
  }
  .strength input::-moz-range-thumb {
    width: 18px;
    height: 18px;
    border: 0;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35), 0 0 0 0.5px rgba(0, 0, 0, 0.1);
  }
  .strength input:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 0; border-radius: 8px; }
</style>
