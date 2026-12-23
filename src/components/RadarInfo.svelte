<script lang="ts">
/**
 * One radar's page in a panel of its own, opened from the "i" in the open
 * radar's tray (SiteSweepTray), on a phone from "About this radar" in the
 * sheet that tray opens (SiteQuantitySheet), or from a greyed radar's mark,
 * which has no tray; what it says is RadarInfoBody's. Broad where there is a
 * photo for the facts to stand beside.
 */
import { createEventDispatcher } from "svelte";
import { _ } from "svelte-i18n";
import GlassPanel from "./GlassPanel.svelte";
import RadarInfoBody from "./RadarInfoBody.svelte";
import { radarSite } from "../lib/radarSites";
import type { RadarInfo } from "../lib/radarInfo";

export let code: string;
export let info: RadarInfo | null;
/** A greyed mark's radar, which has no sweeps to open: the page says so first. */
export let unavailable = false;

const dispatch = createEventDispatcher<{ close: void }>();
let pictured = Boolean(info?.photo);

$: name = radarSite(code)?.name ?? code.toUpperCase();
</script>

<GlassPanel title={$_("site.title", { values: { name } })} broad={pictured} on:close={() => dispatch("close")}>
  <RadarInfoBody {code} {info} {unavailable} bind:pictured on:explain />
</GlassPanel>
