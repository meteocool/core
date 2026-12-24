<script lang="ts">
/**
 * What the rain does next at the player's point, in one line: the first thing
 * in the tray, with the place it is about on the row under it.
 *
 * lib/rainHeadline.ts decides what there is to say; the words are here, in
 * the voice of the dry outlook's title ("Rain likely in 5 hours",
 * "No rain in the next 7 days"), which takes over from this line on a dry day.
 * Null draws the row empty: a point has been tapped and its answer is on
 * the way.
 *
 * The second part ("heavy for 30 min") is dropped whole where
 * the line is too narrow for it, so the first always stands on its own.
 */
import { _ } from "svelte-i18n";
import { LIKELY_FROM_MIN, type RainOutlook } from "../lib/rainHeadline";
import type { Translate } from "../locale/t";

export let outlook: RainOutlook | null;

function headlineOf(rain: RainOutlook, t: Translate): string {
  const say = (key: string, minutes: number) => t(`rain_headline.${key}`, { values: { minutes } });
  switch (rain.kind) {
    case "stops": return say("stops", rain.minutes);
    case "pauses": return say("pauses", rain.minutes);
    case "lasts": return say(rain.broken ? "on_and_off" : "lasts", rain.horizon);
    case "starts": return say(rain.minutes >= LIKELY_FROM_MIN ? "likely" : "starts", rain.minutes);
    case "dry": return say(rain.trace ? "trace" : "dry", rain.horizon);
  }
}

function detailOf(rain: RainOutlook, t: Translate): string | null {
  if (rain.kind === "pauses") return t("rain_headline.back", { values: { minutes: rain.backIn } });
  if (rain.kind === "lasts") return rain.heavy ? t("rain_headline.heavy") : null;
  if (rain.kind !== "starts") return null;
  if (rain.heavyFor !== null) return t("rain_headline.heavy_for", { values: { minutes: rain.heavyFor } });
  if (rain.lasting === null) return rain.light ? t("rain_headline.light") : null;
  return t(`rain_headline.${rain.light ? "light_for" : "for"}`, { values: { minutes: rain.lasting } });
}

$: headline = outlook ? headlineOf(outlook, $_) : null;
$: detail = outlook ? detailOf(outlook, $_) : null;
</script>

<p class="headline" aria-busy={outlook === null}>
  {#if headline}
    <span class="what">{headline}</span>
    {#if detail}<span class="detail">· {detail}</span>{/if}
  {/if}
</p>

<style>
  /* One line high, and wrapping: a detail that does not fit beside the
     headline goes to a second line, which is cut off. */
  .headline {
    flex: 0 0 auto;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 5px;
    box-sizing: border-box;
    height: 20px;
    margin: 0;
    /* In line with the place name under it, clear of the tray's corner. */
    padding: 0 8px;
    overflow: hidden;
    font: 700 15px/20px var(--mc-font);
    letter-spacing: -0.015em;
    color: var(--mc-text);
    white-space: nowrap;
  }
  .what {
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .detail {
    font-weight: 500;
    font-size: 13px;
    letter-spacing: -0.01em;
    color: var(--mc-text-2);
  }
</style>
