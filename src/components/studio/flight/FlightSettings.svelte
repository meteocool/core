<script lang="ts">
/**
 * The flight's settings, as a card under the deck's buttons: what the
 * reader chooses to see while flying, kept for every flight after
 * (lib/studio/flight/settings.ts). Each a switch, with a line saying what
 * it shows; and how loud the music and the flight's sounds are, a slider
 * each.
 *
 * A switch gives its focus back as soon as it is flipped: while an input
 * has it, the flight's keys are the input's (controls.ts), and Space would
 * go on flipping it instead of braking.
 */
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { _ } from "svelte-i18n";
import { flightSettings, setFlightSetting } from "../../../lib/studio/flight/settings";
import { CLOUD_QUALITY_LEAST, FOV_RANGE, FRAME_LIMITS, RENDER_SCALE_LEAST } from "../../../lib/studio/flight/settings";
import type { FlightSettings, FrameLimit } from "../../../lib/studio/flight/settings";
import Icon from "../../Icon.svelte";

/** Put the card away, as its button on the deck does. */
export let close: () => void;

type Switch = { [Name in keyof FlightSettings]: FlightSettings[Name] extends boolean ? Name : never }[keyof FlightSettings];
type Level = { [Name in keyof FlightSettings]: FlightSettings[Name] extends number ? Name : never }[keyof FlightSettings];

/**
 * A setting as the card shows it: a switch, which may be something only with
 * another one on (`needs`); a level slid between two numbers, shown as
 * `shown` makes of the 0 to 1 it is kept as; or one of a few choices.
 */
type Row =
  | { kind: "switch"; name: Switch; needs?: Switch }
  | { kind: "level"; name: Level; least: number; most: number; step: number; unit: string; shown: (kept: number) => number; kept: (shown: number) => number }
  | { kind: "choice"; name: "frameLimit"; options: readonly FrameLimit[] };

const percent = (name: Level, least = 0): Row => ({
  kind: "level", name, least: least * 100, most: 100, step: 5, unit: "%", shown: (kept) => Math.round(kept * 100), kept: (shown) => shown / 100,
});
const [narrow, wide] = FOV_RANGE;

/** The settings in the order the card lists them, by what they are about. */
type Section = { id: string; rows: Row[] };
const SOUND: Section = { id: "sound", rows: [percent("musicVolume"), percent("soundVolume")] };
const REST: Section[] = [
  {
    id: "sky",
    rows: [
      { kind: "switch", name: "radarBeams" }, { kind: "switch", name: "satelliteClouds" },
      { kind: "switch", name: "realSun" }, { kind: "switch", name: "cloudShadows" },
    ],
  },
  {
    id: "clouds",
    rows: [
      { kind: "switch", name: "fineClouds" },
      { kind: "switch", name: "puffShadows", needs: "fineClouds" },
      { kind: "switch", name: "cloudWisps", needs: "fineClouds" },
      { kind: "switch", name: "stormAnatomy", needs: "fineClouds" },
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
      { kind: "switch", name: "reuseClouds" },
    ],
  },
];

const [SKY, CLOUDS, GRAPHICS] = REST;
/** Side by side where the card is wide enough for two columns, each about as long as the other; one under the other where it is not. */
const COLUMNS: Section[][] = [[SOUND, GRAPHICS], [SKY, CLOUDS]];

function flip(name: Switch, event: Event): void {
  const input = event.currentTarget as HTMLInputElement;
  setFlightSetting(name, input.checked);
  input.blur();
}

/** A level as it is slid; the focus is given back once it is let go. */
function slide(row: Extract<Row, { kind: "level" }>, event: Event): void {
  setFlightSetting(row.name, row.kept(Number((event.currentTarget as HTMLInputElement).value)));
}

function choose(name: "frameLimit", event: Event): void {
  const select = event.currentTarget as HTMLSelectElement;
  setFlightSetting(name, select.value as FrameLimit);
  select.blur();
}
</script>

<section class="settings glass glass-tray" aria-label={$_("studio.flight.settings.title")}>
  <h2>{$_("studio.flight.settings.title")}</h2>
  <button type="button" class="close" tabindex="-1" aria-label={$_("studio.flight.settings.close")} title={$_("studio.flight.settings.close")}
    on:click={close}>
    <Icon icon={faXmark} />
  </button>
  <div class="sections">
    {#each COLUMNS as column, index (index)}
      <div class="column">
      {#each column as section (section.id)}
      <section class="group">
        <h3>{$_(`studio.flight.settings.section.${section.id}`)}</h3>
        <ul>
          {#each section.rows as row (row.name)}
            {#if row.kind === "level"}
              <li class="level">
                <label>
                  <span class="name">{$_(`studio.flight.settings.${row.name}`)}</span>
                  <output>{row.shown($flightSettings[row.name])}{row.unit}</output>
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
                    disabled={row.needs !== undefined && !$flightSettings[row.needs]}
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
    {/each}
  </div>
</section>

<style>
  /* Where it stands is the deck's to say (FlightDeck.svelte). */
  .settings {
    position: relative;
    width: 640px;
    /* Longer than a short window is high: it scrolls, where the deck gives it a height (FlightDeck.svelte). */
    overflow-y: auto;
    overscroll-behavior: contain;
    max-width: 100%;
    box-sizing: border-box;
    padding: 14px 16px 14px;
    color: var(--mc-text);
    font: 13px/1.3 var(--mc-font);
  }
  /* The deck lets presses through what is on it to the view (FlightDeck.svelte); not on this card, which is all switches. */
  :global(.flight-deck) .settings { pointer-events: auto; }
  h2 {
    margin: 0 32px 10px 0;
    font: var(--mc-type-heading);
  }
  .close {
    position: absolute;
    top: 6px;
    right: 6px;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: transparent;
    color: var(--mc-text-2);
    font-size: 14px;
    cursor: pointer;
  }
  .close:hover,
  .close:focus-visible {
    color: var(--mc-text);
    background: var(--mc-tint-hover);
  }
  /* Two columns of them, each group whole in one; a card too narrow for two has one. */
  .sections {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
    gap: 0 24px;
    align-items: start;
  }
  .group { margin: 0 0 14px; }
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
