<script lang="ts">
/**
 * The view from the ground: what is written over the 3D map's picture while
 * the reader stands at a place and looks round its sky
 * (lib/studio/skywatch/skywatch.ts, which stands them there).
 *
 * Little, and at the edges: which way the eye looks, on a compass along the
 * top; a label at the top of each storm in the picture (how far, which way,
 * how high it reaches and how high that is over the horizon); and at the
 * foot when the radar saw what is drawn, the nearest storm with a way to
 * turn to it, or that there is none, the sun or the moon to turn to, and
 * the lightning lately. The picture is dragged to look round, or turned
 * with the arrow keys; Escape leaves.
 *
 * It says what it is: drawn from measurements that are minutes old, with
 * the clouds between them filled in, over bare ground. Not something to
 * decide by whether to take shelter.
 *
 * The compass and the labels move with every frame, so they are written
 * straight to their elements, not through the component (as the flight
 * deck's marks are); what a screen reader is told is the slower part: where
 * the eye looks once it rests, and the foot's lines.
 */
import { onDestroy, onMount } from "svelte";
import { _ } from "svelte-i18n";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { faCircleInfo } from "@fortawesome/free-solid-svg-icons/faCircleInfo";
import { faBolt } from "@fortawesome/free-solid-svg-icons/faBolt";
import Icon from "../Icon.svelte";
import { currentLocale } from "../../locale/t";
import { curtainDown, lift, lower } from "../../lib/curtain";
import { holdUpdates } from "../../lib/updateHold";
import type { Stage } from "../../lib/studio/director";
import { studioFlying } from "../../lib/studio/store";
import { MARK_REACH_KM } from "../../lib/studio/flight/marks";
import { wrap180 } from "../../lib/studio/flight/geo";
import { dragInput, keyInput } from "../../lib/studio/skywatch/inputs";
import { COMPASS_POINTS, compassPoint, towards } from "../../lib/studio/skywatch/look";
import { leaveSkywatch } from "../../lib/studio/skywatch/request";
import type { SkywatchRequest } from "../../lib/studio/skywatch/request";
import { LIGHTNING_KM, Skywatch } from "../../lib/studio/skywatch/skywatch";
import type { SkywatchFrame } from "../../lib/studio/skywatch/skywatch";

/** The 3D map, and the view asked of it. */
export let stage: Stage;
export let request: SkywatchRequest;

const watcher = new Skywatch(stage, request.spot);
const status = watcher.status;

let surface: HTMLElement;
let about = false;
/** A finger has no arrow keys to be told of. */
const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
/** Whether the reader has turned the view yet: until then, how to is said. */
let turnedOnce = false;
/** Where the eye looks, as last told to a screen reader: once it has rested. */
let resting = { point: compassPoint(0), bearing: 0, pitch: 0 };
/** Where it was on the last frame: the rest is counted from when that changed, not from every frame. */
let settling = resting;
let restTimer: ReturnType<typeof setTimeout> | null = null;

/** As many labels as a picture ever carries (skywatch.ts), made once and moved. */
const LABELS = Array.from({ length: 6 }, (_unused, index) => index);
let labels: Array<HTMLElement | null> = LABELS.map(() => null);
/** The compass's marks: every fifteen degrees, the eight points named. */
const TICKS = Array.from({ length: 24 }, (_unused, index) => index * 15);
let ticks: Array<HTMLElement | null> = TICKS.map(() => null);
let readout: HTMLElement;
let width = 0;
let height = 0;

const number = (value: number, digits = 0) => value.toLocaleString(currentLocale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
const km = (value: number) => number(value, value < 10 ? 1 : 0);
const bearing = (degrees: number) => String(Math.round(degrees) % 360).padStart(3, "0");
/** A written line set only when it changes: the page is not laid out anew for a number that stayed. */
function write(element: Element | null | undefined, text: string): void {
  if (element && element.textContent !== text) element.textContent = text;
}

/** The last frame told, for what is written of it more slowly. */
let latest: SkywatchFrame | null = null;

function draw(frame: SkywatchFrame): void {
  latest = frame;
  const { look, fov, storms } = frame;
  const point = compassPoint(look.heading);
  write(readout, `${$_(`skywatch.compass.${point}`)} ${bearing(look.heading)}°`);
  // The compass: each mark where its bearing is in the picture along the horizon, through the same lens.
  const half = Math.tan((fov * Math.PI) / 360) * (width / Math.max(height, 1));
  ticks.forEach((element, index) => {
    if (!element) return;
    const off = wrap180(TICKS[index] - look.heading);
    const across = Math.abs(off) < 80 ? Math.tan((off * Math.PI) / 180) / half : 2;
    const shown = Math.abs(across) < 0.98;
    element.style.display = shown ? "" : "none";
    if (shown) element.style.transform = `translateX(${((0.5 + across / 2) * width).toFixed(1)}px)`;
  });
  labels.forEach((element, index) => {
    if (!element) return;
    const label = storms.labels[index];
    if (!label) {
      element.style.display = "none";
      return;
    }
    element.style.display = "";
    element.style.transform = `translate(${(label.x * width).toFixed(1)}px, ${(label.y * height).toFixed(1)}px)`;
    const [where, top] = [element.children[1].children[0], element.children[1].children[1]];
    write(where, $_("skywatch.label_where", {
      values: { km: km(label.sight.km), point: $_(`skywatch.compass.${compassPoint(label.sight.bearing)}`), bearing: bearing(label.sight.bearing) },
    }));
    // A top the radar did not measure is where the label stands, and is not said.
    write(top, label.measured
      ? $_("skywatch.label_top", { values: { km: number(label.top / 1000, 1), degrees: number(label.sight.elevation) } })
      : "");
  });
  // Told to a screen reader once the eye has rested there a moment, not sixty times a second.
  const [round, up] = [Math.round(look.heading) % 360, Math.round(look.pitch)];
  if (round === settling.bearing && up === settling.pitch) return;
  settling = { point, bearing: round, pitch: up };
  if (restTimer !== null) clearTimeout(restTimer);
  restTimer = setTimeout(() => {
    restTimer = null;
    resting = settling;
  }, 700);
}

/** The storms in the picture, in words, for a screen reader: the labels themselves move too often to be read. Said anew when the eye rests. */
const spoken = (frame: SkywatchFrame | null) => (frame?.storms.labels ?? []).map((label) => $_("skywatch.label_spoken", {
  values: {
    km: km(label.sight.km), point: $_(`skywatch.compass_long.${compassPoint(label.sight.bearing)}`),
    top: label.measured ? number(label.top / 1000, 1) : "?", degrees: number(label.sight.elevation),
  },
}));
let inView: string[] = [];
$: if (resting || $status) inView = spoken(latest);

function leave(): void {
  if (curtainDown()) return;
  void lower().then(() => {
    watcher.stop();
    leaveSkywatch();
    lift();
  });
}

function toNearest(): void {
  const nearest = $status.nearest;
  if (nearest) watcher.lookTo(towards(nearest.bearing, nearest.elevation, watcher.lens()));
}

/** The light in the sky to turn to: the sun while it is up, else the moon while it is. */
$: light = $status.sun.elevation > 0 ? { name: "sun", ...$status.sun }
  : $status.moon && $status.moon.elevation > 0 ? { name: "moon", ...$status.moon } : null;
function toLight(): void {
  if (light) watcher.lookTo(towards(light.azimuth, light.elevation, watcher.lens()));
}

/** When the radar saw what is drawn, as the reader's clock has it; with its date for a past moment. */
$: seenAt = $status.scan === null ? null : new Date($status.scan * 1000).toLocaleString(currentLocale(), $status.past
  ? { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }
  : { hour: "2-digit", minute: "2-digit" });

/** The credits on the map, whose own line of them is put away with its controls: what that line reads, as the sources change. */
let credits = "";
function readCredits(): void {
  const line = stage.canvas()?.closest(".maplibregl-map")?.querySelector(".maplibregl-ctrl-attrib-inner");
  credits = (line?.textContent ?? "").replace(/\s+/g, " ").trim();
}
$: if ($status) readCredits();

// The curtain lowered on the way here goes up once the eye stands on its ground: before that the picture is of nowhere.
let lifted = false;
$: if ($status.standing && !lifted) {
  lifted = true;
  lift();
}

function keydown(event: KeyboardEvent): void {
  if (event.key.startsWith("Arrow")) turnedOnce = true;
  if (event.key !== "Escape" || event.defaultPrevented) return;
  event.stopPropagation();
  if (about) about = false;
  else leave();
}

let releaseUpdates: (() => void) | null = null;
const noSelection = (event: Event) => event.preventDefault();

onMount(() => {
  watcher.start();
  const stopFrames = watcher.onFrame(draw);
  watcher.watch(dragInput(surface, () => watcher.lens()));
  watcher.watch(keyInput());
  surface.addEventListener("pointerdown", () => { turnedOnce = true; }, { once: true });
  // The page's own chrome steps aside, nothing on it is text to select, and no new build comes in under it (as in a flight).
  document.documentElement.classList.add("mc-flying", "mc-aboard", "mc-skywatch");
  document.addEventListener("selectstart", noSelection);
  releaseUpdates = holdUpdates();
  draw(watcher.snapshot());
  return stopFrames;
});

// The map can end the view itself: when the 3D map is put away under it.
let wasUp = false;
$: if ($studioFlying) wasUp = true;
$: if (wasUp && !$studioFlying) leaveSkywatch();

onDestroy(() => {
  if (restTimer !== null) clearTimeout(restTimer);
  watcher.stop();
  document.documentElement.classList.remove("mc-flying", "mc-aboard", "mc-skywatch");
  document.removeEventListener("selectstart", noSelection);
  releaseUpdates?.();
});
</script>

<svelte:window on:keydown={keydown} />

<section class="skywatch" aria-label={$_("skywatch.region")} bind:clientWidth={width} bind:clientHeight={height}>
  <!-- What is dragged to look round: the whole picture, under everything written over it. -->
  <div class="surface" bind:this={surface} aria-hidden="true"></div>

  <div class="compass" aria-hidden="true">
    <div class="tape">
      {#each TICKS as tick, index (tick)}
        <span class="tick" class:point={tick % 45 === 0} bind:this={ticks[index]}>
          {#if tick % 45 === 0}{$_(`skywatch.compass.${COMPASS_POINTS[tick / 45]}`)}{/if}
        </span>
      {/each}
    </div>
    <span class="needle"></span>
    <span class="readout" bind:this={readout}></span>
  </div>

  <div class="labels" aria-hidden="true">
    {#each LABELS as index (index)}
      <div class="label" bind:this={labels[index]} style:display="none"><i></i><p><b></b><span></span></p></div>
    {/each}
  </div>

  <button type="button" class="round leave" on:click={leave} aria-label={$_("skywatch.leave")} title={$_("skywatch.leave")}>
    <Icon icon={faXmark} />
  </button>
  <button type="button" class="round about" on:click={() => { about = !about; }} aria-expanded={about}
    aria-label={$_("skywatch.about")} title={$_("skywatch.about")}>
    <Icon icon={faCircleInfo} />
  </button>

  {#if about}
    <div class="card" role="dialog" aria-label={$_("skywatch.about")}>
      <h2>{$_("skywatch.about_title")}</h2>
      <p>{$_("skywatch.about_drawn")}</p>
      <p>{$_("skywatch.about_limits")}</p>
      <p>{$_("skywatch.about_safety")}</p>
      {#if request.own}<p>{$_("skywatch.about_location")}</p>{/if}
      <button type="button" class="text" on:click={() => { about = false; }}>{$_("close")}</button>
    </div>
  {/if}

  <div class="foot">
    {#if !$status.standing}
      <p class="line" role="status"><span class="spinner" aria-hidden="true"></span>{$_("skywatch.arriving")}</p>
    {:else}
      {#if !turnedOnce}
        <p class="hint">{$_(touch ? "skywatch.hint_touch" : "skywatch.hint")}</p>
      {/if}
      <div class="line" role="status">
        <span class="when">
          {#if seenAt === null}
            {$_("skywatch.radar_waiting")}
          {:else if $status.past}
            {$_("skywatch.radar_past", { values: { time: seenAt } })}
          {:else}
            {$_("skywatch.radar_now", { values: { time: seenAt, minutes: $status.minutesOld ?? 0 } })}
          {/if}
        </span>
        {#if $status.looked}
          {#if $status.nearest}
            <button type="button" class="chip" on:click={toNearest} title={$_("skywatch.turn_to_storm")}>
              {$_("skywatch.nearest", {
                values: { km: km($status.nearest.km), point: $_(`skywatch.compass.${compassPoint($status.nearest.bearing)}`) },
              })}
            </button>
          {:else if $status.under > 0}
            <span>{$_("skywatch.storms_under", { values: { km: MARK_REACH_KM } })}</span>
          {:else}
            <span>{$_("skywatch.no_storms", { values: { km: MARK_REACH_KM } })}</span>
          {/if}
        {/if}
        {#if $status.strikes > 0}
          <span class="strikes"><Icon icon={faBolt} />{$_("skywatch.strikes", { values: { count: $status.strikes, km: LIGHTNING_KM } })}</span>
        {/if}
        {#if $status.raining}<span>{$_("skywatch.raining")}</span>{/if}
        {#if light}
          <button type="button" class="chip" on:click={toLight} title={$_(`skywatch.turn_to_${light.name}`)}>
            {$_(`skywatch.${light.name}`, { values: { point: $_(`skywatch.compass.${compassPoint(light.azimuth)}`), degrees: number(light.elevation) } })}
          </button>
        {/if}
      </div>
    {/if}
    <p class="drawn">{$_("skywatch.drawn")}{#if credits}<span class="credits"> · {credits}</span>{/if}</p>
  </div>

  <!-- For a screen reader: where the eye looks, and what is in the picture, once it has come to rest. -->
  <p class="spoken" aria-live="polite">
    {$_("skywatch.looking", {
      values: {
        point: $_(`skywatch.compass_long.${resting.point}`), bearing: resting.bearing,
        pitch: Math.abs(resting.pitch), way: resting.pitch < 0 ? "down" : "up",
      },
    })}
    {inView.join(" ")}
  </p>
</section>

<style>
  .skywatch {
    position: absolute;
    inset: 0;
    z-index: var(--mc-z-frame);
    overflow: hidden;
    color: #f2f4f7;
    font: 500 12px/1.3 var(--mc-font);
    /* A drag is the view's, not the page's to scroll or to go back by. */
    touch-action: none;
    overscroll-behavior: none;
    --ink: rgba(5, 7, 10, 0.58);
    --edge: calc(var(--mc-gutter) + 4px);
  }
  .surface { position: absolute; inset: 0; cursor: grab; touch-action: none; }
  .surface:active { cursor: grabbing; }

  /* The compass: a strip along the top, its marks sliding under a fixed needle. */
  .compass {
    position: absolute;
    top: calc(var(--mc-safe-top, 0px) + var(--edge));
    left: 0;
    right: 0;
    height: 44px;
    pointer-events: none;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8);
  }
  .tape { position: absolute; inset: 0 0 auto; height: 18px; }
  .tick {
    position: absolute;
    top: 0;
    left: 0;
    width: 0;
    display: flex;
    justify-content: center;
    padding-top: 9px;
    font: 600 11px/1 var(--mc-font);
    white-space: nowrap;
    will-change: transform;
  }
  .tick::before {
    content: "";
    position: absolute;
    top: 0;
    width: 1px;
    height: 5px;
    background: rgba(242, 244, 247, 0.7);
    box-shadow: 0 0 2px rgba(0, 0, 0, 0.8);
  }
  .tick.point::before { height: 7px; width: 2px; }
  .needle {
    position: absolute;
    top: -3px;
    left: 50%;
    width: 2px;
    height: 12px;
    margin-left: -1px;
    border-radius: 1px;
    background: var(--mc-orange, #ff9f0a);
  }
  .readout {
    position: absolute;
    top: 24px;
    left: 50%;
    padding: 4px 10px;
    border-radius: var(--mc-radius-pill);
    background: var(--ink);
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
    font: 700 13px/1 var(--mc-font);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    transform: translateX(-50%);
    text-shadow: none;
  }

  .labels { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  /* A label hangs over its point: a small ring on the storm's top, a stem, and two lines above it. */
  .label { position: absolute; top: 0; left: 0; width: 0; height: 0; will-change: transform; }
  .label i {
    position: absolute;
    left: -4px;
    top: -4px;
    width: 6px;
    height: 6px;
    border: 1.5px solid #fff;
    border-radius: 50%;
    box-shadow: 0 0 3px rgba(0, 0, 0, 0.9);
  }
  .label::before {
    content: "";
    position: absolute;
    left: -0.5px;
    bottom: 5px;
    width: 1px;
    height: 14px;
    background: rgba(255, 255, 255, 0.8);
    box-shadow: 0 0 2px rgba(0, 0, 0, 0.9);
  }
  .label p {
    position: absolute;
    left: 0;
    bottom: 20px;
    margin: 0;
    padding: 4px 8px;
    border-radius: 8px;
    background: var(--ink);
    white-space: nowrap;
    transform: translateX(-50%);
    text-align: center;
  }
  .label b { display: block; font: 700 12px/1.25 var(--mc-font); }
  .label span { display: block; font: 500 11px/1.25 var(--mc-font); opacity: 0.86; }
  .label span:empty { display: none; }

  .round {
    position: absolute;
    top: calc(var(--mc-safe-top, 0px) + var(--edge) + 40px);
    display: grid;
    place-items: center;
    width: var(--mc-control-lg, 44px);
    height: var(--mc-control-lg, 44px);
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: var(--ink);
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
    color: inherit;
    font-size: 17px;
    cursor: pointer;
  }
  .leave { left: calc(env(safe-area-inset-left, 0px) + var(--edge)); }
  .about { right: calc(env(safe-area-inset-right, 0px) + var(--edge)); }
  .round:focus-visible, .chip:focus-visible, .text:focus-visible { outline: 2px solid var(--mc-orange, #ff9f0a); outline-offset: 2px; }

  .card {
    position: absolute;
    top: calc(var(--mc-safe-top, 0px) + var(--edge) + 92px);
    right: calc(env(safe-area-inset-right, 0px) + var(--edge));
    width: min(340px, calc(100% - 2 * var(--edge)));
    box-sizing: border-box;
    padding: 14px 16px 10px;
    border-radius: 16px;
    background: rgba(5, 7, 10, 0.82);
    -webkit-backdrop-filter: blur(14px);
    backdrop-filter: blur(14px);
    font: 400 13px/1.45 var(--mc-font);
  }
  .card h2 { margin: 0 0 6px; font: 700 15px/1.25 var(--mc-font); }
  .card p { margin: 0 0 8px; }
  .text {
    display: block;
    margin-left: auto;
    padding: 6px 4px;
    border: 0;
    background: none;
    color: var(--mc-orange, #ff9f0a);
    font: 600 13px/1 var(--mc-font);
    cursor: pointer;
  }

  .foot {
    position: absolute;
    left: 0;
    right: 0;
    bottom: calc(env(safe-area-inset-bottom, 0px) + var(--edge));
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 0 var(--edge);
    pointer-events: none;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 4px 12px;
    max-width: 100%;
    box-sizing: border-box;
    margin: 0;
    padding: 6px 14px;
    border-radius: 18px;
    background: var(--ink);
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
    font: 600 12px/1.3 var(--mc-font);
    font-variant-numeric: tabular-nums;
    pointer-events: auto;
  }
  .when { opacity: 0.9; }
  .strikes { display: inline-flex; align-items: center; gap: 5px; color: #ffe27a; }
  .chip {
    padding: 5px 10px;
    border: 1px solid rgba(242, 244, 247, 0.35);
    border-radius: var(--mc-radius-pill);
    background: rgba(242, 244, 247, 0.1);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .hint {
    margin: 0;
    padding: 5px 12px;
    border-radius: var(--mc-radius-pill);
    background: var(--ink);
    font: 500 12px/1.2 var(--mc-font);
  }
  .drawn {
    max-width: 100%;
    box-sizing: border-box;
    margin: 0;
    padding: 2px 10px;
    border-radius: var(--mc-radius-pill);
    background: rgba(5, 7, 10, 0.4);
    overflow: hidden;
    font: 400 10px/1.3 var(--mc-font);
    text-align: center;
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0.8;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
  }
  .spinner {
    width: 10px;
    height: 10px;
    border: 2px solid rgba(242, 244, 247, 0.3);
    border-top-color: var(--mc-orange, #ff9f0a);
    border-radius: 50%;
    animation: skywatch-turn 0.9s linear infinite;
  }
  @keyframes skywatch-turn { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .spinner { animation: none; border-color: var(--mc-orange, #ff9f0a); }
  }
  /* A past window's own frame stands where the compass does, and the foot says the moment: put away for as long as the view is up. */
  :global(html.mc-skywatch .archive-frame) { display: none !important; }
  /* Read, not seen. */
  .spoken {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
