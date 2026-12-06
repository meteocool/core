<script lang="ts">
/**
 * The aircraft model's credit, as its licence asks: its title and author,
 * the licence and that it was changed, with links to the model, the licence
 * and the list of changes.
 */
import { _ } from "svelte-i18n";
import { AIRCRAFT_CHANGES, AIRCRAFT_LICENCE, AIRCRAFT_SOURCE } from "../../../lib/studio/flight/assets";
</script>

<span class="model-credit">
  {$_("studio.flight.model_credit")}
  (<a href={AIRCRAFT_SOURCE} target="_blank" rel="noopener">{$_("studio.flight.model_source")}</a>,
  <a href={AIRCRAFT_LICENCE} target="_blank" rel="noopener">{$_("studio.flight.model_licence")}</a>,
  <a href={AIRCRAFT_CHANGES} target="_blank" rel="noopener">{$_("studio.flight.model_changes")}</a>)
</span>

<style>
  a { color: inherit; text-decoration: underline; }
</style>
