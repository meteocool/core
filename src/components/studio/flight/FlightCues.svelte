<script lang="ts">
/**
 * The flight deck's cues: on each control that does something, a bubble
 * with its name and its key, joined to it by a line (lib/studio/flight/cues.ts).
 * Up from takeoff, in place of the keys' card, and with that card when it
 * is asked for.
 *
 * Placed every frame, as the head turns: a control in the view has its
 * bubble beside it; those out of it are said by one bubble at the edge
 * they are past, with an arrow the way the head has to turn. Bubbles that
 * would cover each other are pushed apart.
 */
import { onMount } from "svelte";
import { fade } from "svelte/transition";
import { _ } from "svelte-i18n";
import type { CockpitControlName } from "../../../lib/studio/flight/cockpit";
import { CUES } from "../../../lib/studio/flight/cues";
import type { Pilot } from "../../../lib/studio/flight/pilot";

export let pilot: Pilot;
/** The controls with a cue up. */
export let cues: CockpitControlName[];
/** How far in from the view's top and bottom the bubbles keep, CSS pixels: clear of the readouts there. */
export let top = 64;
export let bottom = 124;

/** How far off its control a bubble's middle stands, for a `side` of one, CSS pixels. */
const REACH = 70;
/** How near the view's sides a bubble comes, and how near each other two of them, CSS pixels. */
const EDGE = 12;
const APART = 6;

let root: HTMLDivElement | null = null;

/** The ways a control can be out of the view, and the arrow that points each way. */
const WAYS = { down: "↓", left: "←", right: "→", up: "↑" } as const;
type Way = keyof typeof WAYS;
const ways = Object.keys(WAYS) as Way[];
/** The bubble at each edge, for the controls past it. */
const more: Partial<Record<Way, HTMLElement>> = {};

/** A bubble being placed: its box, and for a control's own the control it is joined to. */
interface Placed { bubble: HTMLElement; x: number; y: number; w: number; h: number; to?: { cue: HTMLElement; x: number; y: number } }

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

function place(): void {
  if (!root) return;
  const places = new Map(pilot.cuePlaces().map((at) => [at.name, at]));
  const [width, height] = [root.clientWidth, root.clientHeight];
  root.hidden = places.size === 0;
  if (!places.size) return;
  const placed: Placed[] = [];
  /** Where the controls past each edge are, along it: the sum of it, and how many. */
  const past: Record<Way, [number, number]> = { down: [0, 0], left: [0, 0], right: [0, 0], up: [0, 0] };
  for (const cue of root.children as unknown as HTMLElement[]) {
    const at = places.get(cue.dataset.name as CockpitControlName);
    // One on its way out stays where it was; and the edges' own bubbles are placed below.
    if (!at) continue;
    const [ax, ay] = [at.x * width, at.y * height];
    const [overX, overY] = [ax < 0 ? ax : Math.max(ax - width, 0), ay < 0 ? ay : Math.max(ay - height, 0)];
    cue.classList.toggle("out", overX !== 0 || overY !== 0);
    if (overX !== 0 || overY !== 0) {
      // Past the edge it is furthest past, measured in views.
      const sideways = Math.abs(overX) / width > Math.abs(overY) / height;
      const group = past[sideways ? (overX < 0 ? "left" : "right") : (overY < 0 ? "up" : "down")];
      group[0] += sideways ? ay : ax;
      group[1] += 1;
      continue;
    }
    const bubble = cue.lastElementChild as HTMLElement;
    const [w, h] = [bubble.offsetWidth, bubble.offsetHeight];
    const [sx, sy] = CUES[at.name]?.side ?? [0, -1];
    placed.push({
      bubble, w, h, to: { cue, x: ax, y: ay },
      x: clamp(ax + sx * REACH - w / 2, EDGE, width - EDGE - w), y: clamp(ay + sy * REACH - h / 2, top, height - bottom - h),
    });
  }
  for (const way of ways) {
    const bubble = more[way];
    if (!bubble) continue;
    const [sum, count] = past[way];
    bubble.hidden = count === 0;
    if (!count) continue;
    const [w, h] = [bubble.offsetWidth, bubble.offsetHeight];
    const along = sum / count;
    const sideways = way === "left" || way === "right";
    placed.push({
      bubble, w, h,
      x: sideways ? (way === "left" ? EDGE : width - EDGE - w) : clamp(along - w / 2, EDGE, width - EDGE - w),
      y: sideways ? clamp(along - h / 2, top, height - bottom - h) : (way === "up" ? top : height - bottom - h),
    });
  }
  // Pushed apart where two overlap, the way that takes the least: a few rounds settle a cluster.
  for (let round = 0; round < 6; round += 1) {
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        const [a, b] = [placed[i], placed[j]];
        const overX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + APART;
        const overY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + APART;
        if (overX <= 0 || overY <= 0) continue;
        if (overY <= overX) {
          const way = a.y + a.h / 2 <= b.y + b.h / 2 ? -1 : 1;
          a.y = clamp(a.y + (way * overY) / 2, top, height - bottom - a.h);
          b.y = clamp(b.y - (way * overY) / 2, top, height - bottom - b.h);
        } else {
          const way = a.x + a.w / 2 <= b.x + b.w / 2 ? -1 : 1;
          a.x = clamp(a.x + (way * overX) / 2, EDGE, width - EDGE - a.w);
          b.x = clamp(b.x - (way * overX) / 2, EDGE, width - EDGE - b.w);
        }
      }
    }
  }
  for (const { bubble, x, y, w, h, to } of placed) {
    bubble.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    if (!to) continue;
    const [dot, line] = to.cue.children as unknown as HTMLElement[];
    // The line runs from the control to the nearest point of its bubble's edge.
    const [dx, dy] = [clamp(to.x, x, x + w) - to.x, clamp(to.y, y, y + h) - to.y];
    dot.style.transform = `translate(${to.x.toFixed(1)}px, ${to.y.toFixed(1)}px)`;
    line.style.width = `${Math.hypot(dx, dy).toFixed(1)}px`;
    line.style.transform = `translate(${to.x.toFixed(1)}px, ${to.y.toFixed(1)}px) rotate(${Math.atan2(dy, dx).toFixed(4)}rad)`;
  }
}
onMount(() => pilot.onFrame(place));
</script>

<div class="cues" bind:this={root} aria-hidden="true" hidden>
  {#each cues as name (name)}
    <div class="cue" data-name={name} in:fade={{ duration: 250 }} out:fade={{ duration: 350 }}>
      <i class="dot"></i>
      <i class="line"></i>
      <p class="bubble">
        <span>{$_(`studio.flight.cockpit.${name}.name`)}</span>
        {#each CUES[name]?.keys ?? [] as key (key)}<kbd>{key}</kbd>{/each}
      </p>
    </div>
  {/each}
  <!-- The controls out of the view, said once for each edge they are past: the way to turn the head for them. -->
  {#each ways as way (way)}
    <p class="bubble more" bind:this={more[way]} hidden><span>{$_("studio.flight.cockpit.more")}</span><b>{WAYS[way]}</b></p>
  {/each}
</div>

<style>
  .cues {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .cue > * {
    position: absolute;
    top: 0;
    left: 0;
    margin: 0;
    will-change: transform;
  }
  /* On the control itself: a ring that breathes, so the eye finds it. */
  .dot {
    width: 10px;
    height: 10px;
    margin: -5px 0 0 -5px;
    box-sizing: border-box;
    border: 2px solid #fff;
    border-radius: 50%;
    background: rgba(5, 7, 10, 0.5);
    box-shadow: 0 0 0 0 rgba(255, 255, 255, 0.55);
    animation: breathe 2.2s ease-out infinite;
  }
  @keyframes breathe {
    to { box-shadow: 0 0 0 9px rgba(255, 255, 255, 0); }
  }
  .line {
    height: 1.5px;
    margin-top: -0.75px;
    background: rgba(255, 255, 255, 0.85);
    box-shadow: 0 0 2px rgba(0, 0, 0, 0.6);
    transform-origin: 0 50%;
  }
  .bubble {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 5px 9px 5px 11px;
    border: 1px solid rgba(255, 255, 255, 0.28);
    border-radius: 999px;
    background: rgba(5, 7, 10, 0.78);
    color: #fff;
    font: 600 12px/1.3 var(--mc-font);
    white-space: nowrap;
  }
  .bubble span { margin-right: 3px; }
  kbd {
    display: inline-grid;
    place-items: center;
    min-width: 19px;
    height: 19px;
    padding: 0 4px;
    box-sizing: border-box;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.18);
    box-shadow: inset 0 -1px 0 rgba(0, 0, 0, 0.35);
    font: 700 11px/1 var(--mc-font);
  }
  /* Out of the view: said by its edge's bubble instead. */
  .cue:global(.out) { visibility: hidden; }
  .more {
    position: absolute;
    top: 0;
    left: 0;
    margin: 0;
    padding-right: 11px;
    will-change: transform;
  }
  .more[hidden] { display: none; }
  .more b { color: #9fd0ff; font-size: 14px; line-height: 1; }
  @media (prefers-reduced-motion: reduce) {
    .dot { animation: none; }
  }
</style>
