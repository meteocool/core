<script lang="ts">
/**
 * The step between choosing "Cross-section from here" and having a line: the
 * first end is placed and the map is waiting for the second.
 *
 * A map with one disc on it does not say what the next tap will do, so this
 * does, in the dock above the tray where the storm hint and the strips go,
 * and offers the way out of it. The bar is the affordance: closing it
 * forgets the first end. A tap, or the mouse, further from the first end
 * than a section goes turns it into the reason nothing is placed there.
 */
import { onDestroy } from "svelte";
import { fly, fade } from "svelte/transition";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { _ } from "svelte-i18n";
import Icon from "./Icon.svelte";
import { openHintCount, sectionTooFar } from "../stores";
import { SECTION_MAX_M } from "../lib/section";

export let onCancel: () => void;

openHintCount.update((n) => n + 1);
onDestroy(() => openHintCount.update((n) => n - 1));
</script>

<div class="hint-dock" in:fly={{ y: 12, duration: 220 }} out:fade={{ duration: 160 }}>
  <div class="hint glass" class:refused={$sectionTooFar} role="status">
    <span class="disc" aria-hidden="true">A</span>
    <span class="what">
      <b>{$_($sectionTooFar ? "section.placing.too_far" : "section.placing.title")}</b>
      <span class="sub">
        {$sectionTooFar
          ? $_("section.placing.too_far_sub", { values: { max: SECTION_MAX_M / 1000 } })
          : $_("section.placing.sub")}
      </span>
    </span>
    <button type="button" class="close" aria-label={$_("section.placing.cancel")} on:click={onCancel}>
      <Icon icon={faXmark} />
    </button>
  </div>
</div>

<style>
  .hint-dock {
    position: absolute;
    left: var(--mc-gutter);
    right: var(--mc-gutter);
    bottom: calc(
      max(var(--bottom-toolbar-height, 0px), var(--mc-safe-bottom))
      + var(--mc-tray-gap) + var(--mc-site-float-h)
      + var(--open-strips, 0) * (var(--mc-strip-h) + var(--mc-tray-gap))
    );
    height: var(--mc-hint-h);
    transition: bottom var(--mc-motion-spring) var(--mc-ease-spring);
    z-index: var(--mc-z-pill);
  }
  .hint {
    height: 100%;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 2px 0 12px;
    color: var(--mc-text);
    font: 500 13px/1.3 var(--mc-font);
  }
  .disc {
    flex: 0 0 auto;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: #2a6fdb;
    color: #fff;
    font: 600 11px/20px var(--mc-font);
    text-align: center;
    transition: background-color 120ms;
  }
  .refused .disc { background: #d1373f; }
  .what {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .what b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .what .sub { color: var(--mc-text-2); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .close {
    flex: 0 0 auto;
    width: 40px;
    height: 40px;
    border: 0;
    background: transparent;
    color: var(--mc-text-2);
    cursor: pointer;
    display: grid;
    place-items: center;
  }
</style>
