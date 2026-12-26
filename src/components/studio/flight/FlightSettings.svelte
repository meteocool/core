<script lang="ts">
/**
 * The flight's settings, docked at the side of the view so that what they
 * change is seen beside them: what the reader chooses to see while flying,
 * kept for every flight after (lib/studio/flight/settings.ts). A panel as
 * those over the 2D map are (GlassPanel.svelte): the same header and way
 * out, which stay while what is under them scrolls. Each a switch, with a line saying what
 * it shows; and how loud the music and the flight's sounds are, a slider
 * each.
 *
 * A switch gives its focus back as soon as it is flipped: while an input
 * has it, the flight's keys are the input's (controls.ts), and Space would
 * go on flipping it instead of braking.
 */
import { _ } from "svelte-i18n";
import { flightSettings, setFlightSetting } from "../../../lib/studio/flight/settings";
import { CLOUD_QUALITY_LEAST, FOV_RANGE, FRAME_LIMITS, RENDER_SCALE_LEAST, UNIT_SYSTEMS } from "../../../lib/studio/flight/settings";
import type { FlightSettings } from "../../../lib/studio/flight/settings";
import { numberSaid } from "../../../lib/studio/flight/units";
import { REAL_WIND_OFFERED } from "../../../lib/studio/flight/wind";
import CloseDisc from "../../CloseDisc.svelte";
import { FEATURES } from "../../../features";

/** Put the card away, as its button on the deck does. */
export let close: () => void;

type Switch = { [Name in keyof FlightSettings]: FlightSettings[Name] extends boolean ? Name : never }[keyof FlightSettings];
type Choice = "frameLimit" | "units";
type Level = { [Name in keyof FlightSettings]: FlightSettings[Name] extends number ? Name : never }[keyof FlightSettings];

/**
 * A setting as the card shows it: a switch, which may be something only with
 * others on (`needs`, all of them); a level slid between two numbers, shown as
 * `shown` makes of the 0 to 1 it is kept as; or one of a few choices.
 */
type Row =
  | { kind: "switch"; name: Switch; needs?: Switch[] }
  | { kind: "level"; name: Level; least: number; most: number; step: number; unit: string; shown: (kept: number) => number; kept: (shown: number) => number }
  | { kind: "choice"; name: Choice; options: readonly string[] };

const percent = (name: Level, least = 0): Row => ({
  kind: "level", name, least: least * 100, most: 100, step: 5, unit: "%", shown: (kept) => Math.round(kept * 100), kept: (shown) => shown / 100,
});
const [narrow, wide] = FOV_RANGE;

/** The settings in the order the card lists them, by what they are about. */
const SECTIONS: Array<{ id: string; rows: Row[] }> = [
  { id: "sound", rows: [percent("musicVolume"), percent("soundVolume")] },
  {
    // What the flight is and what it tells of a storm; under it, only how it looks.
    id: "flight",
    rows: [
      { kind: "choice", name: "units", options: UNIT_SYSTEMS },
      { kind: "switch", name: "placeNames" },
      { kind: "switch", name: "stormHazards" },
      ...(REAL_WIND_OFFERED ? [{ kind: "switch", name: "realWind" } as Row] : []),
      { kind: "switch", name: "radarBeams" },
      ...(FEATURES.stormScale ? [{ kind: "switch", name: "stormScale" } as Row] : []),
    ],
  },
  {
    id: "sky",
    rows: [
      { kind: "switch", name: "satelliteClouds" },
      { kind: "switch", name: "sundogs", needs: ["satelliteClouds"] },
      { kind: "switch", name: "realSun" },
      { kind: "switch", name: "realNight", needs: ["realSun"] },
      { kind: "switch", name: "aircraftLights", needs: ["realSun", "realNight"] },
      { kind: "switch", name: "sunRays" },
      { kind: "switch", name: "cloudShadows" },
      { kind: "switch", name: "wetGround" },
    ],
  },
  {
    id: "clouds",
    rows: [
      { kind: "switch", name: "fineClouds" },
      { kind: "switch", name: "puffShadows", needs: ["fineClouds"] },
      { kind: "switch", name: "cloudWisps", needs: ["fineClouds"] },
      { kind: "switch", name: "stormAnatomy", needs: ["fineClouds"] },
      { kind: "switch", name: "anvilPouches", needs: ["fineClouds"] },
    ],
  },
  {
    id: "graphics",
    rows: [
      percent("renderScale", RENDER_SCALE_LEAST),
      percent("cloudQuality", CLOUD_QUALITY_LEAST),
      {
        kind: "level", name: "fieldOfView", least: narrow, most: wide, step: 5, unit: "°",
        shown: (kept) => Math.round(narrow + (wide - narrow) * kept), kept: (shown) => (shown - narrow) / (wide - narrow),
      },
      { kind: "choice", name: "frameLimit", options: FRAME_LIMITS },
      { kind: "switch", name: "autoQuality" },
    ],
  },
];

function flip(name: Switch, event: Event): void {
  const input = event.currentTarget as HTMLInputElement;
  setFlightSetting(name, input.checked);
  input.blur();
}

/** A level as it is slid; the focus is given back once it is let go. */
function slide(row: Extract<Row, { kind: "level" }>, event: Event): void {
  setFlightSetting(row.name, row.kept(Number((event.currentTarget as HTMLInputElement).value)));
}

function choose(name: Choice, event: Event): void {
  const select = event.currentTarget as HTMLSelectElement;
  setFlightSetting(name, select.value as FlightSettings[Choice]);
  select.blur();
}
</script>

<section class="settings glass glass-tray glass-reading" aria-label={$_("studio.flight.settings.title")}>
  <header>
    <h2>{$_("studio.flight.settings.title")}</h2>
    <CloseDisc material="chrome" label={$_("studio.flight.settings.close")} on:click={close} />
  </header>
  <div class="body">
    {#each SECTIONS as section (section.id)}
      <section class="group">
        <h3>{$_(`studio.flight.settings.section.${section.id}`)}</h3>
        <ul>
          {#each section.rows as row (row.name)}
            {#if row.kind === "level"}
              <li class="level">
                <label>
                  <span class="name">{$_(`studio.flight.settings.${row.name}`)}</span>
                  <output>{numberSaid(row.shown($flightSettings[row.name]))}{row.unit}</output>
                  <input type="range" min={row.least} max={row.most} step={row.step} tabindex="-1" value={row.shown($flightSettings[row.name])}
                    on:input={(event) => slide(row, event)} on:change={(event) => event.currentTarget.blur()} />
                  {#if row.name !== "musicVolume" && row.name !== "soundVolume"}
                    <span class="hint">{$_(`studio.flight.settings.${row.name}_hint`)}</span>
                  {/if}
                </label>
              </li>
            {:else if row.kind === "choice"}
              <li>
                <label>
                  <span class="name">{$_(`studio.flight.settings.${row.name}`)}</span>
                  <select tabindex="-1" value={$flightSettings[row.name]} on:change={(event) => choose(row.name, event)}>
                    {#each row.options as option (option)}
                      <option value={option}>{$_(`studio.flight.settings.${row.name}_${option}`)}</option>
                    {/each}
                  </select>
                  <span class="hint">{$_(`studio.flight.settings.${row.name}_hint`)}</span>
                </label>
              </li>
            {:else}
              <li>
                <label>
                  <span class="name">{$_(`studio.flight.settings.${row.name}`)}</span>
                  <input type="checkbox" role="switch" class="switch" tabindex="-1" checked={$flightSettings[row.name]}
                    disabled={row.needs?.some((needed) => !$flightSettings[needed])}
                    on:change={(event) => flip(row.name, event)} />
                  <span class="hint">{$_(`studio.flight.settings.${row.name}_hint`)}</span>
                </label>
              </li>
            {/if}
          {/each}
        </ul>
      </section>
    {/each}
  </div>
</section>

<style>
  /* Where it stands, and how high it may be, is the deck's to say (FlightDeck.svelte). */
  .settings {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    color: var(--mc-text);
    font: 13px/1.3 var(--mc-font);
  }
  /* The map's panels' header and body, as GlassPanel.svelte has them: only the body scrolls, fading out at both ends. */
  header {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 14px 14px 6px var(--mc-drawer-pad);
  }
  h2 {
    flex: 1 1 auto;
    margin: 0;
    font: var(--mc-type-title);
    letter-spacing: -0.02em;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    touch-action: pan-y;
    overscroll-behavior: contain;
    padding: var(--mc-fade-top) var(--mc-drawer-pad) var(--mc-fade-bottom);
    -webkit-mask-image: linear-gradient(to bottom,
      transparent, #000 var(--mc-fade-top),
      #000 calc(100% - var(--mc-fade-bottom)), transparent);
    mask-image: linear-gradient(to bottom,
      transparent, #000 var(--mc-fade-top),
      #000 calc(100% - var(--mc-fade-bottom)), transparent);
  }
  .group { margin: 0 0 18px; }
  .group:last-child { margin-bottom: 0; }
  h3 {
    margin: 0 0 8px;
    padding-bottom: 4px;
    border-bottom: 1px solid var(--mc-tint-hover);
    color: var(--mc-text-2);
    font: 600 11px/1.2 var(--mc-font);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  select {
    padding: 3px 6px;
    border: 1px solid var(--mc-tint-hover);
    border-radius: 6px;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  ul {
    display: grid;
    gap: 10px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* Its name with the switch beside it, as the map's settings have them, and what it shows under both. */
  label {
    display: grid;
    grid-template-columns: 1fr auto;
    column-gap: 12px;
    row-gap: 3px;
    align-items: center;
    cursor: pointer;
  }
  .name { font-weight: 600; }
  .hint {
    grid-column: 1 / -1;
    color: var(--mc-text-2);
    font-size: 12px;
    line-height: 1.35;
  }
  /* The map's own switch (SettingsDialog.svelte). */
  .switch {
    appearance: none;
    -webkit-appearance: none;
    position: relative;
    width: 46px;
    height: 28px;
    margin: 0;
    border-radius: 14px;
    background: var(--mc-hairline);
    cursor: pointer;
    transition: background-color var(--mc-motion-fast);
  }
  .switch::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
    transition: transform var(--mc-motion-fast) var(--mc-ease);
  }
  .switch:checked { background: var(--mc-accent); }
  .switch:disabled { opacity: 0.4; }
  .switch:checked::after { transform: translateX(18px); }
  /* A level: its name and how much, the slider the card's width under them. */
  .level output {
    color: var(--mc-text-2);
    font: 600 12px/1 var(--mc-font);
    font-variant-numeric: tabular-nums;
  }
  .level input {
    grid-column: 1 / -1;
    width: 100%;
    height: 28px;
    margin: 0;
    accent-color: var(--mc-orange);
    cursor: pointer;
  }
</style>
