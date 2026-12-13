<script lang="ts">
/**
 * What a cross-section shows and where it stops, as a page of its panel
 * (PanelPages), behind the "i" beside the close disc. How the radars scan is
 * RadarExplainer's.
 */
import { _ } from "svelte-i18n";
import { SECTION_MAX_M } from "../lib/section";

const PARTS = ["colours", "unseen", "radars", "limits"] as const;
</script>

<p>{$_("section.about.intro")}</p>
{#each PARTS as part (part)}
  <h3>{#if part === "unseen"}<span class="hatch" aria-hidden="true"></span>{/if}{$_(`section.about.${part}`)}</h3>
  <p>{$_(`section.about.${part}_text`, { values: { max: SECTION_MAX_M / 1000 } })}</p>
{/each}

<style>
  p {
    margin: 0;
    color: var(--mc-text-2);
    font: var(--mc-type-body);
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 14px 0 3px;
    font: 600 14px/1.3 var(--mc-font);
    color: var(--mc-text);
  }
  /* The plot's own hatching, larger. */
  .hatch {
    width: 22px;
    height: 12px;
    border-radius: 3px;
    background: repeating-linear-gradient(135deg, var(--mc-text-3) 0 1px, transparent 1px 4px);
    box-shadow: inset 0 0 0 0.5px var(--mc-separator);
  }
</style>
