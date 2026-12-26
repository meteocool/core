<script lang="ts">
/**
 * What the cloud clicked on in the view is (lib/studio/flight/cloudPick.ts),
 * beside where it was clicked: its sort, the satellite's class of it, how
 * high its top is, unless it is a haze, how sure its name is and what that name was made out
 * from, and which satellite saw it, when. It goes by itself, and lets every press through to the view.
 */
import { onDestroy, tick } from "svelte";
import { _ } from "svelte-i18n";
import { frameBox } from "../../../lib/sideways";
import { besidePlace, type Box } from "../../../lib/studio/flight/boxes";
import { CLOUD_CERTAINTIES, cloudCertainty, isHaze, type CloudCertainty, type PickedCloud, type SeenCloud } from "../../../lib/studio/flight/cloudPick";
import { FEET } from "./instruments";

/** The cloud, where in the view it was clicked, CSS pixels, and the box of its mark or of the click; null for none. */
export let picked: (SeenCloud & { x: number; y: number; own: Box }) | null = null;
/** What on the deck the card keeps clear of: a selector, matched within the deck. */
export let keepClear = "";
/** And what else it does, as it is a moment after the cloud was picked: the beam from its satellite. */
export let beam: () => Box[] = () => [];
/** Its time is up. */
export let close: () => void;

const SHOWN_MS = 7000;
/** By then the first of the beam has been worked out, a frame after the cloud was picked. */
const BEAM_MS = 40;
const metres = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

let area: HTMLElement | null = null;
let card: HTMLElement | null = null;
/** Where the card is, once it is known: it is as high as what it says, and is not shown until it has been measured. */
let place: { left: number; top: number } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function shownFor(cloud: typeof picked): void {
  if (timer !== null) clearTimeout(timer);
  timer = cloud ? setTimeout(close, SHOWN_MS) : null;
}
$: shownFor(picked);
onDestroy(() => shownFor(null));

/** The card's place, clear of what else is up as it comes. It does not follow the view, and is gone before that matters. */
async function lay(cloud: typeof picked): Promise<void> {
  place = null;
  if (!cloud) return;
  await tick();
  await new Promise((done) => { setTimeout(done, BEAM_MS); });
  if (!area || !card || picked !== cloud) return;
  const deck = frameBox(area);
  const up = keepClear && area.parentElement ? [...area.parentElement.querySelectorAll(keepClear)] : [];
  const clear = up.map(frameBox).filter((box) => box.width >= 1 && box.height >= 1);
  place = besidePlace(
    deck, { width: card.offsetWidth, height: card.offsetHeight }, cloud, cloud.own,
    [...clear.map((box) => ({ left: box.left - deck.left, top: box.top - deck.top, width: box.width, height: box.height })), ...beam()],
  );
}
$: void lay(picked);
$: certainty = picked && cloudCertainty(picked);
$: sure = certainty ? CLOUD_CERTAINTIES.indexOf(certainty) + 1 : 0;
/** What the name was made out from. */
function madeOutFrom({ type, topM }: PickedCloud, how: CloudCertainty): string {
  if (how === "measured" || how === "likely") return "classified";
  if (topM === null) return "hidden";
  return type ? "measured" : "estimated";
}
/** To the nearest hundred, as finely as the satellite tells it. */
const round = (value: number) => metres.format(Math.round(value / 100) * 100);
/** A time as a chart gives it, hours and minutes UTC. */
const utc = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 16);
</script>

<div class="cloud-card" role="status" bind:this={area}>
  {#if picked}
    <section class="glass glass-tray" bind:this={card} class:placed={place !== null} style:transform={`translate(${Math.round(place?.left ?? 0)}px, ${Math.round(place?.top ?? 0)}px)`}>
      <h2>{$_(picked.sort ? `studio.flight.cloud.sort.${picked.sort}` : "studio.flight.cloud.thick")}</h2>
      {#if picked.type}<p>{$_(`studio.flight.cloud.type.${picked.type}`)}</p>{/if}
      {#if !isHaze(picked.sort)}
        <p>
          {picked.topM === null
            ? $_("studio.flight.cloud.top_hidden")
            : $_("studio.flight.cloud.top", { values: { metres: round(picked.topM), feet: round(picked.topM * FEET) } })}
        </p>
      {/if}
      {#if certainty}
        <!-- How sure the name is: so many bars of four, and in a word. -->
        <p class="certainty">
          <span>{$_("studio.flight.cloud.certainty.title")}</span>
          <span class="bars" aria-hidden="true">{#each CLOUD_CERTAINTIES as step, at (step)}<i class:lit={at < sure}></i>{/each}</span>
          <b>{$_(`studio.flight.cloud.certainty.${certainty}`)}</b>
        </p>
        <p class="source">{$_(`studio.flight.cloud.${madeOutFrom(picked, certainty)}`)}</p>
      {/if}
      {#if picked.satellite && picked.seenAt !== null}
        <p class="source">{$_("studio.flight.cloud.seen", { values: { satellite: picked.satellite, time: utc(picked.seenAt) } })}</p>
      {/if}
    </section>
  {/if}
</div>

<style>
  .cloud-card { position: absolute; inset: 0; pointer-events: none; }
  section {
    position: absolute;
    top: 0;
    left: 0;
    box-sizing: border-box;
    max-width: min(280px, 100%);
    padding: 10px 14px 12px;
    color: var(--mc-text);
  }
  section:not(.placed) { opacity: 0; }
  h2 { margin: 0 0 4px; font: var(--mc-type-heading); }
  p { margin: 0; font: 500 13px/1.4 var(--mc-font); }
  .certainty { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; margin-top: 8px; }
  .certainty b { font-weight: 700; }
  .bars { display: inline-flex; align-items: flex-end; gap: 2px; }
  .bars i { width: 4px; height: 12px; border-radius: 1px; background: var(--mc-text); opacity: 0.25; }
  .bars i:nth-child(1) { height: 5px; }
  .bars i:nth-child(2) { height: 7px; }
  .bars i:nth-child(3) { height: 10px; }
  .bars i.lit { opacity: 1; }
  .source { margin-top: 4px; color: var(--mc-text-2); font-size: 12px; }
</style>
