<script lang="ts">
/**
 * The aircraft model's credit, as its licence asks: its title and author,
 * the licence and that it was changed, with links to the model, the licence
 * and the list of changes.
 */
import { _ } from "svelte-i18n";
import { AIRCRAFT_FILES } from "../../../lib/studio/flight/assets";
import type { AircraftId } from "../../../lib/studio/flight/assets";

export let aircraft: AircraftId = "a320";
$: files = AIRCRAFT_FILES[aircraft];
</script>

<span class="model-credit">
  {$_(`studio.flight.model_credit.${aircraft}`)}
  (<a href={files.source} target="_blank" rel="noopener">{$_("studio.flight.model_source")}</a>,
  <a href={files.licence} target="_blank" rel="noopener">{$_("studio.flight.model_licence")}</a>,
  <a href={files.changes} target="_blank" rel="noopener">{$_("studio.flight.model_changes")}</a>)
</span>

<style>
  a { color: inherit; text-decoration: underline; }
</style>
