<script lang="ts">
  /**
   * The "new" bubble (lib/whatsNew.ts): a small accent pill with the word.
   * `corner` hangs it off the top right of a round button, half outside.
   */
  import { _ } from "svelte-i18n";

  export let corner = false;
</script>

<style>
  .newBubble {
    display: inline-block;
    box-sizing: border-box;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--mc-accent, #007aff);
    color: #fff;
    font: 700 10px/1.2 var(--mc-font);
    letter-spacing: 0.02em;
    white-space: nowrap;
    pointer-events: none;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
  }
  .corner {
    position: absolute;
    top: -4px;
    right: -8px;
  }
</style>

<span class="newBubble" class:corner aria-hidden={corner ? "true" : undefined}>{$_("chrome.new")}</span>
