<script lang="ts">
  /** Label to hex-colour, in the order they are drawn. */
  export let steps: Record<string, string>;
  export let title = "";
  export let valueFormat: ((value: string) => string) | null = null;

  $: entries = Object.entries(steps).map(([name, colour]) => ({ name: valueFormat ? valueFormat(name) : name, colour }));
</script>

<style>
  /* Same strip and label recipe as ScaleLine, so the two legends match in weight. */
  .wrapper {
    display: flex;
    gap: 10px;
    align-items: center;
    justify-content: space-around;
  }

  .legend-label {
    height: auto;
    color: var(--mc-text-2);
    font: 600 10px/1.2 var(--mc-font);
    text-align: right;
    word-break: break-word;
  }

  /* A column a step, its colour over its name: equal shares, but never
     narrower than the name's longest word, which would run into the next. */
  .scale {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: repeat(var(--steps), minmax(min-content, 1fr));
    align-content: start;
    /* The strip and one line of names, with 6px of air under them before the
       freshness line; taller where a name wraps. */
    min-height: 34px;
    padding-top: 2px;
    box-sizing: border-box;
  }

  .step {
    height: 10px;
    box-sizing: border-box;
    border: solid var(--mc-hairline);
    border-width: 1px 0;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.25);
    background: var(--colour);
  }
  .step.first {
    border-left-width: 1px;
    border-radius: var(--mc-radius-pill) 0 0 var(--mc-radius-pill);
  }
  .step.last {
    border-right-width: 1px;
    border-radius: 0 var(--mc-radius-pill) var(--mc-radius-pill) 0;
  }

  .name {
    grid-row: 2;
    padding: 5px 1px 0;
    color: var(--mc-text);
    font: 600 10px/1 var(--mc-font);
    text-align: center;
  }

  @media only screen and (max-width: 620px) {
    .legend-label {
      display: none;
    }
  }
</style>

<div class="wrapper">
    <div class="legend-label">{@html title}</div>
    <div class="scale" style:--steps={entries.length}>
        {#each entries as { colour }, i (i)}
            <div class="step" class:first={i === 0} class:last={i === entries.length - 1} style:--colour={`#${colour}`}></div>
        {/each}
        {#each entries as { name }, i (i)}
            <div class="name">{@html name}</div>
        {/each}
    </div>
</div>
