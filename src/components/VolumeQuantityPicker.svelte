<script lang="ts">
/**
 * What a storm's volume is coloured by: its reflectivity, the radial wind
 * one radar measured in it, or that wind less the storm's own motion
 * (lib/volumeVelocity.ts). One choice for every picture of every storm, the
 * panels' and the 3D map's clouds alike (`volumeQuantity`), so a reader
 * makes it once and finds it made wherever they look next.
 *
 * Under it, while the wind is shown, one line on what the colours mean and
 * whose they are. Green and red are toward and away from one radar, so the
 * line names it, with how fast a wind it measures before the reading folds
 * and whether the folds were undone: a fold looks exactly like a couplet.
 * For storm-relative velocity, what was taken out, or that nothing was.
 * Without a velocity radar, that none reaches the storm, which is why it is
 * grey.
 */
import { _ } from "svelte-i18n";
import Segmented from "./Segmented.svelte";
import { srvMotionInUse, volumeQuantity } from "../stores";
import { showsVelocity, velocityCaption, VOLUME_QUANTITIES } from "../lib/volumeVelocity";
import type { VolumeQuantity } from "../lib/volumeVelocity";
import type { VelocityHeader } from "../lib/cellCutaway";

/**
 * The opened volume's velocity radar, as its velocity object says; null for a
 * volume known to have none; undefined until either is known, not asked for
 * yet or still on its way, and then no line.
 */
export let velocity: VelocityHeader | null | undefined = undefined;

/** The names site mode gives the same three, so a reader meets one word for each. */
const LABELS: Record<VolumeQuantity, string> = {
  reflectivity: "site.quantity.reflectivity",
  velocity: "site.quantity.velocity",
  srv: "site.quantity.srv",
};

$: options = VOLUME_QUANTITIES.map((value) => ({ value, label: $_(LABELS[value]) }));
$: line = showsVelocity($volumeQuantity) && velocity !== undefined
  ? velocityCaption(velocity, $volumeQuantity, $srvMotionInUse.srv.motion, $_).join(" · ")
  : null;
/** Storm-relative with nothing to take out: the way to a motion, whole, where the line has it short. */
$: hint = $volumeQuantity === "srv" && $srvMotionInUse.srv.motion.speedMs === 0 ? $_("site.srv_hint") : undefined;
</script>

<Segmented stretch {options} value={$volumeQuantity} label={$_("storm.volume.velocity.group")}
  on:change={(event) => volumeQuantity.set(event.detail)} />
{#if line}
  <p class="legend" title={hint}>{line}</p>
{/if}

<style>
  .legend {
    margin: 6px 0 0;
    font: 400 12px/1.35 var(--mc-font);
    color: var(--mc-text-2);
  }
</style>
