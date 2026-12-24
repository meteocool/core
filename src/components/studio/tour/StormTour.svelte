<script lang="ts">
/**
 * A storm's tour: the camera flown from one part of a thunderstorm to the
 * next, the storm cut open at each, the part named where it stands, and a
 * caption saying what it is.
 *
 * What is in the storm is found from the radar's volumes
 * (lib/studio/tour/anatomy.ts), made into stops (itinerary.ts) and played
 * (player.ts); this puts each moment on the map through Studio's director,
 * and lays the labels and the drawings over it, placed again on every frame
 * the map draws.
 *
 * Three manners of thing are on the screen and never look alike: what the
 * radar measured (the storm itself, and a white label), what is estimated
 * from it (the downburst and the gust front: solid blue arrows and lines,
 * and a label that says estimated), and what is only drawn (the updraft:
 * dashed pink ribbons, and a label that says illustration). The caption
 * says which, in words, at every stop.
 *
 * Played, paused and stepped with its buttons or the keyboard (Space, the
 * arrow keys, Escape to end). Its caption is a live region, so a screen
 * reader says each stop as the tour comes to it. A reader who asked for less
 * motion gets no flights between stops and no tour that starts by itself.
 */
import { onDestroy, onMount, tick } from "svelte";
import { get } from "svelte/store";
import { _ } from "svelte-i18n";
import { faBackwardStep } from "@fortawesome/free-solid-svg-icons/faBackwardStep";
import { faForwardStep } from "@fortawesome/free-solid-svg-icons/faForwardStep";
import { faPause } from "@fortawesome/free-solid-svg-icons/faPause";
import { faPlay } from "@fortawesome/free-solid-svg-icons/faPlay";
import { faRotateLeft } from "@fortawesome/free-solid-svg-icons/faRotateLeft";
import Icon from "../../Icon.svelte";
import CloseDisc from "../../CloseDisc.svelte";
import { cloudStyle, peelLevel, peelManual, volumeQuantity } from "../../../stores";
import { currentLocale } from "../../../locale/t";
import type { Director, Stage } from "../../../lib/studio/director";
import { reflectivityAt } from "../../../lib/studio/flight/weather";
import { distanceM, wrap180 } from "../../../lib/studio/flight/geo";
import { studioFov, studioPlanes, studioSelectedPlane } from "../../../lib/studio/store";
import type { TourRequest } from "../../../lib/studio/store";
import { dissect, REACH_M, untourable } from "../../../lib/studio/tour/anatomy";
import type { Anatomy } from "../../../lib/studio/tour/anatomy";
import { itineraryOf } from "../../../lib/studio/tour/itinerary";
import type { TourLabel, TourStop } from "../../../lib/studio/tour/itinerary";
import { placeLabels } from "../../../lib/studio/tour/labels";
import { TourPlayer } from "../../../lib/studio/tour/player";
import type { TourFrame } from "../../../lib/studio/tour/player";
import { cameraOf, mixView, screenOf, viewOf } from "../../../lib/studio/tour/view";
import type { TourView } from "../../../lib/studio/tour/view";

/** The 3D map, and Studio's director, which puts a moment of the tour on it. */
export let stage: Stage;
export let director: Director;
export let request: TourRequest;
export let onexit: () => void;

/** A screen this narrow is a phone's: the caption is a sheet across its foot, and the storm is shown above it. */
const PHONE_PX = 620;
/** How far above the middle of the screen a stop's subject is shown, as a share of half its height. */
const RAISE = { phone: 0.42, desktop: 0.2 };
/** Where the camera stands while the storm is read: this far off, this steeply, looking this high into it, metres and degrees. */
const APPROACH = { distanceM: 48_000, pitch: 62, altitude: 4000, seconds: 1.4, peel: 0.55 };
/** How long the storm's volumes are waited for, and how often they are looked at, ms. */
const READ_MOST_MS = 15_000;
const READ_POLL_MS = 400;
/** How long a caption is looked at: so long, and a second for every so many letters of it, between the least and the most, seconds. */
const DWELL = { base: 4, letters: 17, least: 7, most: 16 };
/** A stop's labels and drawings come up once the flight to it is this far along. */
const SHOWN_FROM = 0.72;
/** The one plane a tour cuts with, by the id Studio's planes go by. */
const CUT_ID = 1;

const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

let phase: "reading" | "touring" | "refused" = "reading";
let refusal: "none" | "weak" = "none";
let anatomy: Anatomy | null = null;
let stops: TourStop[] = [];
let player: TourPlayer | null = null;
/** What of the player the caption shows: changed only when one of them does. */
let at = 0;
let playing = false;
let ended = false;
/** The stop whose labels and drawings are up; null while the tour is on its way to one. */
let shown: number | null = null;

let width = 0;
let height = 0;
$: phone = width > 0 && width < PHONE_PX;
let card: HTMLElement;
let labelEls: HTMLElement[] = [];
let pathEls: SVGPathElement[] = [];
let leaderEls: SVGLineElement[] = [];
let dotEls: SVGCircleElement[] = [];

/** The map as the reader had it, put back when the tour ends. */
const before = {
  state: director.capture(),
  planes: get(studioPlanes),
  selected: get(studioSelectedPlane),
  style: get(cloudStyle),
  quantity: get(volumeQuantity),
  peel: get(peelLevel),
  manual: get(peelManual),
};
const fov = get(studioFov);
const scan = before.state?.scan ?? null;
const ground = (lon: number, lat: number) => stage.groundElevation(lon, lat);

/** Where the camera is now, as a view the tour can fly on from. */
function here(): TourView {
  const camera = stage.studioCamera();
  const viewport = stage.projection() ?? { width: Math.max(width, 1), height: Math.max(height, 1) };
  return camera
    ? viewOf(camera, viewport, ground)
    : { lon: request.lon, lat: request.lat, altitude: 0, bearing: 0, pitch: 55, distanceM: APPROACH.distanceM * 2, raise: 0 };
}

/** A moment of the tour on the map: the camera, the cut, the peel. */
function put(frame: Pick<TourFrame, "view" | "cut" | "peel">): void {
  const viewport = stage.projection();
  if (!viewport) return;
  director.apply({
    camera: cameraOf(frame.view, viewport, fov, ground),
    planes: frame.cut ? [{
      id: CUT_ID, lon: frame.cut.lon, lat: frame.cut.lat, facingDeg: frame.cut.facingDeg, slabKm: null, enabled: true,
      // Upright, or level with everything over it taken away.
      heightKm: (frame.cut.levelM ?? 0) / 1000, tiltDeg: frame.cut.levelM === undefined ? 0 : 90,
    }] : [],
    peel: frame.peel,
    scan,
    // The lit cloud in the radar's colours, which a cut shows the inside of.
    style: "cloud",
    toward: null,
  });
}

/* ---- Reading the storm ---- */

/** The camera on its way to where the storm is read from. */
let approach: { from: TourView; to: TourView; t: number } | null = null;

function begin(): void {
  director.pause();
  volumeQuantity.set("reflectivity");
  studioSelectedPlane.set(null);
  const from = here();
  const to: TourView = {
    lon: request.lon, lat: request.lat, altitude: APPROACH.altitude, bearing: from.bearing, pitch: APPROACH.pitch,
    distanceM: APPROACH.distanceM, raise: phone ? RAISE.phone : RAISE.desktop,
  };
  approach = { from, to, t: reduced ? 1 : 0 };
  put({ view: reduced ? to : from, cut: null, peel: APPROACH.peel });
  void read();
}

/**
 * Wait for the storm's volumes and take it apart. They come with the
 * camera's view, so this waits for the map's own loading to end and then for
 * the volumes round the storm to stop changing, or for so long at most.
 */
async function read(): Promise<void> {
  const began = performance.now();
  const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
  while (approach && approach.t < 1 && !gone) await wait(50);
  await stage.stageScan(scan).catch(() => false);
  let last = -1;
  let same = 0;
  let found: Anatomy | null = null;
  while (!gone) {
    const volumes = stage.heldVolumes().filter(({ header }) => distanceM(request.lon, request.lat, header.lon, header.lat) <= REACH_M * 3);
    const bytes = volumes.reduce((sum, volume) => sum + volume.voxels.byteLength, 0);
    same = bytes === last ? same + 1 : 0;
    last = bytes;
    if ((same >= 2 && volumes.length) || performance.now() - began > READ_MOST_MS) {
      found = dissect(
        (lon, lat, altitude) => reflectivityAt(volumes, lon, lat, altitude), ground, request,
        stage.trackedCells().map((cell) => ({ lon: cell.lon, lat: cell.lat, hail: cell.hail, heading: cell.heading })),
      );
      break;
    }
    await wait(READ_POLL_MS);
  }
  if (gone) return;
  const why = untourable(found);
  if (why || !found) {
    refusal = why ?? "none";
    phase = "refused";
    return;
  }
  anatomy = found;
  const viewport = stage.projection() ?? { width, height };
  stops = itineraryOf(found, { viewport, fov, raise: phone ? RAISE.phone : RAISE.desktop, bearing: here().bearing });
  player = new TourPlayer(stops, stops.map((stop) => dwellOf(captionOf(stop, found).text)), here(), reduced);
  approach = null;
  phase = "touring";
  sync();
  put(player.frame());
}

/* ---- The words ---- */

const km = (metres: number) => (metres / 1000).toLocaleString(currentLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** A speed in m/s as km/h, to the nearest five: neither model is surer than that. */
const kmh = (ms: number) => Math.round((ms * 3.6) / 5) * 5;

function captionOf(stop: TourStop, storm: Anatomy): { title: string; text: string } {
  const say = get(_);
  const title = say(`studio.tour.stop.${stop.id}.title`);
  const { hail, updraft, downburst, front } = storm;
  switch (stop.id) {
    case "storm":
      return { title, text: say("studio.tour.stop.storm.text", { values: { km: km(storm.top.altitude), dbz: Math.round(storm.peakDbz) } }) };
    case "hail": {
      if (!hail) break;
      const values = { dbz: Math.round(hail.dbz), low: km(hail.baseM), high: km(hail.topM), km: km(hail.at.altitude) };
      const key = hail.strong ? (hail.flagged ? "text_flag_too" : "text") : "text_flag_only";
      return { title, text: say(`studio.tour.stop.hail.${key}`, { values }) };
    }
    case "updraft":
      return { title, text: say(`studio.tour.stop.updraft.text_${updraft?.by ?? "top"}`) };
    case "downburst":
      return { title, text: say("studio.tour.stop.downburst.text", { values: { kmh: kmh(downburst?.speed ?? 0) } }) };
    case "front":
      return { title, text: say("studio.tour.stop.front.text", { values: { km: km(front?.beyondM ?? 0), kmh: kmh(front?.speed ?? 0) } }) };
    default:
  }
  return { title, text: say(`studio.tour.stop.${stop.id}.text`) };
}

/** What a label says after its name: the number the storm gave it, where it has one. */
function valueOf(label: TourLabel, storm: Anatomy): string {
  const say = get(_);
  switch (label.id) {
    case "hail": return storm.hail ? say("studio.tour.value.hail", { values: { dbz: Math.round(storm.hail.dbz) } }) : "";
    case "downburst": return storm.downburst ? say("studio.tour.value.downburst", { values: { kmh: kmh(storm.downburst.speed) } }) : "";
    case "front": return storm.front ? say("studio.tour.value.front", { values: { kmh: kmh(storm.front.speed) } }) : "";
    default: return "";
  }
}

const dwellOf = (text: string) => Math.min(Math.max(DWELL.base + text.length / DWELL.letters, DWELL.least), DWELL.most);

$: stop = stops[at] ?? null;
$: caption = stop && anatomy ? captionOf(stop, anatomy) : null;
$: labels = shown !== null && stops[shown] ? stops[shown].labels : [];
$: sketches = shown !== null && stops[shown] ? stops[shown].sketches : [];

/* ---- Playing it ---- */

/** What of the player the caption shows, read back from it. */
function sync(): void {
  if (!player) return;
  if (at !== player.stop) at = player.stop;
  if (playing !== player.playing) playing = player.playing;
  if (ended !== player.ended) ended = player.ended;
}

/** Whether the map is the tour's this frame, and what it last put there while it was not. */
let directed = false;
let held = "";
let gone = false;
let frameId = 0;
let lastTime: number | null = null;

function step(time: number): void {
  frameId = requestAnimationFrame(step);
  const dt = lastTime === null ? 0 : Math.min((time - lastTime) / 1000, 0.1);
  lastTime = time;
  if (approach && approach.t < 1) {
    approach.t = Math.min(approach.t + dt / APPROACH.seconds, 1);
    const eased = approach.t * approach.t * (3 - 2 * approach.t);
    put({ view: mixView(approach.from, approach.to, eased), cut: null, peel: APPROACH.peel });
    return;
  }
  if (!player || phase !== "touring") return;
  player.tick(dt);
  sync();
  const frame = player.frame();
  const { moving } = player;
  // Its moves are acted on now and then while it flies, as a scene's are, and once more where it stops.
  if (moving !== directed) {
    directed = moving;
    stage.setDirected(moving);
  }
  const next = frame.arrived >= SHOWN_FROM ? frame.stop : null;
  if (next !== shown) {
    shown = next;
    // The labels' own elements, once they are there to be placed.
    void tick().then(layout);
  }
  if (moving) {
    held = "";
    put(frame);
    return;
  }
  // Standing still, the map is the reader's to turn: the stop is put on it once.
  const key = `${frame.stop}:${player.phase}`;
  if (key === held) return;
  held = key;
  put(frame);
}

/** Whether the reader has turned the map away from the stop the tour stands at. */
function turned(): boolean {
  if (!player || player.phase !== "dwell") return false;
  const viewport = stage.projection() ?? { width, height };
  // The stop as the map has it, through the same camera: a view steepened over a mountain is still the stop's.
  const [now, wanted] = [here(), viewOf(cameraOf(player.frame().view, viewport, fov, ground), viewport, ground)];
  return distanceM(now.lon, now.lat, wanted.lon, wanted.lat) > 200 || Math.abs(wrap180(now.bearing - wanted.bearing)) > 1
    || Math.abs(now.pitch - wanted.pitch) > 1 || Math.abs(Math.log(now.distanceM / wanted.distanceM)) > 0.03;
}

function toggle(): void {
  if (!player) return;
  if (player.playing) player.pause();
  else player.play(here(), turned());
  sync();
}

function go(by: 1 | -1): void {
  if (!player) return;
  if (by > 0) player.next(here());
  else player.previous(here());
  held = "";
  sync();
}

/* ---- The labels and the drawings, placed on every frame of the map ---- */

function layout(): void {
  const projection = stage.projection();
  if (!projection || shown === null || !stops[shown]) return;
  const current = stops[shown];
  current.sketches.forEach((sketch, index) => {
    const path = pathEls[index];
    if (!path) return;
    // A run for each stretch in front of the eye.
    let d = "";
    let pen = false;
    for (const point of sketch.points) {
      const on = screenOf(projection, point);
      if (!on) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${on.x.toFixed(1)} ${on.y.toFixed(1)}`;
      pen = true;
    }
    if (sketch.closed && d) d += "Z";
    path.setAttribute("d", d);
  });
  const cardTop = card ? card.getBoundingClientRect().top - (card.offsetParent?.getBoundingClientRect().top ?? 0) : projection.height;
  // Clear of the map's own buttons down its right side, and of the caption.
  const room = { left: 10, top: 64, right: projection.width - 64, bottom: Math.max(cardTop - 10, 120) };
  const boxes = current.labels.map((label, index) => {
    const on = screenOf(projection, label.at);
    const element = labelEls[index];
    return on && element ? { x: on.x, y: on.y, width: element.offsetWidth, height: element.offsetHeight } : null;
  });
  const seen = boxes.filter((box) => box !== null);
  const placed = placeLabels(seen, room);
  let next = 0;
  boxes.forEach((box, index) => {
    const [element, leader, dot] = [labelEls[index], leaderEls[index], dotEls[index]];
    if (!element || !leader || !dot) return;
    // Behind the eye, or off the screen: neither the label nor its line.
    const away = !box || box.x < 0 || box.y < 0 || box.x > projection.width || box.y > projection.height;
    const spot = box ? placed[next++] : null;
    element.style.visibility = away ? "hidden" : "visible";
    leader.style.visibility = away ? "hidden" : "visible";
    dot.style.visibility = away ? "hidden" : "visible";
    if (away || !box || !spot) return;
    element.style.transform = `translate(${spot.left.toFixed(1)}px, ${spot.top.toFixed(1)}px)`;
    dot.setAttribute("cx", box.x.toFixed(1));
    dot.setAttribute("cy", box.y.toFixed(1));
    // From the point to the nearest place on the label's edge.
    const toX = Math.min(Math.max(box.x, spot.left), spot.left + box.width);
    const toY = Math.min(Math.max(box.y, spot.top), spot.top + box.height);
    leader.setAttribute("x1", box.x.toFixed(1));
    leader.setAttribute("y1", box.y.toFixed(1));
    leader.setAttribute("x2", toX.toFixed(1));
    leader.setAttribute("y2", toY.toFixed(1));
  });
}

let unframe: (() => void) | null = null;

/** What had the keyboard's focus before the tour took it. */
let focused: HTMLElement | null = null;

onMount(() => {
  focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.documentElement.classList.add("mc-touring");
  unframe = stage.onFrame(layout);
  begin();
  frameId = requestAnimationFrame(step);
  card?.focus({ preventScroll: true });
});

onDestroy(() => {
  gone = true;
  cancelAnimationFrame(frameId);
  unframe?.();
  document.documentElement.classList.remove("mc-touring");
  stage.setDirected(false);
  // The map as the reader had it: their planes, their peel and style, what the storms were coloured by.
  studioPlanes.set(before.planes);
  studioSelectedPlane.set(before.selected);
  if (get(cloudStyle) !== before.style) cloudStyle.set(before.style);
  volumeQuantity.set(before.quantity);
  // Out of Studio altogether, the peel is put back by Studio's own closing.
  if (!request.alone) {
    peelLevel.set(before.peel);
    peelManual.set(before.manual);
  }
  // And where they were looking from.
  if (before.state) stage.setStudioCamera(before.state.camera);
  // The keyboard is back where it was, if that is still there.
  if (focused?.isConnected) focused.focus({ preventScroll: true });
});

function keydown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    onexit();
    return;
  }
  if (phase !== "touring") return;
  const target = event.target as HTMLElement | null;
  if (target?.closest("input, select, textarea, [contenteditable]")) return;
  if (event.key === " ") {
    // A button with the focus is pressed by Space itself.
    if (target?.closest("button")) return;
    event.preventDefault();
    event.stopPropagation();
    toggle();
  } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    // Not the map's, which would pan under the tour.
    event.preventDefault();
    event.stopPropagation();
    go(event.key === "ArrowRight" ? 1 : -1);
  }
}
</script>

<svelte:window on:keydown|capture={keydown} />

<div class="tour" class:phone bind:clientWidth={width} bind:clientHeight={height}>
  <!-- The drawings and the labels are a picture over the map: what they say is in the caption, in words. -->
  <svg class="over" aria-hidden="true">
    <defs>
      {#each ["estimated", "illustrated"] as manner (manner)}
        <marker id="tour-arrow-{manner}" class={manner} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" />
        </marker>
      {/each}
    </defs>
    {#each sketches as sketch, index (index)}
      <path bind:this={pathEls[index]} class="sketch {sketch.manner}" class:ring={sketch.closed}
        marker-end={sketch.arrow ? `url(#tour-arrow-${sketch.manner})` : undefined} />
    {/each}
    {#each labels as label, index (label.id)}
      <line bind:this={leaderEls[index]} class="leader {label.manner}" />
      <circle bind:this={dotEls[index]} class="dot {label.manner}" r="4.5" />
    {/each}
  </svg>
  <div class="labels" class:compact={phone && labels.length > 2} aria-hidden="true">
    {#each labels as label, index (label.id)}
      <p bind:this={labelEls[index]} class="label {label.manner}" data-label={label.id}>
        <strong>{$_(`studio.tour.name.${label.id}`)}</strong>
        {#if anatomy && valueOf(label, anatomy)}<span class="value">{valueOf(label, anatomy)}</span>{/if}
        <em>{$_(`studio.tour.tag.${label.manner}`)}</em>
      </p>
    {/each}
  </div>

  <section class="card glass glass-tray glass-reading" aria-label={$_("studio.tour.label")} tabindex="-1" bind:this={card}>
    {#if phase === "reading"}
      <p class="reading" role="status"><span class="spinner" aria-hidden="true"></span>{$_("studio.tour.loading")}</p>
      <div class="end"><CloseDisc label={$_("studio.tour.exit")} on:click={onexit} /></div>
    {:else if phase === "refused"}
      <div class="words" role="status">
        <h2>{$_("studio.tour.refused.title")}</h2>
        <p class="text">{$_(`studio.tour.refused.${refusal}`)}</p>
      </div>
      <div class="controls">
        <button type="button" class="chip wide" on:click={onexit}>{$_("studio.tour.refused.close")}</button>
      </div>
    {:else if stop && caption}
      <div class="end"><CloseDisc label={$_("studio.tour.exit")} on:click={onexit} /></div>
      <!-- Said by a screen reader as the tour comes to each stop: where it is, what it is, how it is known. -->
      <div class="words" aria-live="polite" aria-atomic="true">
        <p class="count">{$_("studio.tour.stop_of", { values: { n: at + 1, of: stops.length } })}</p>
        <h2>{caption.title}</h2>
        {#if stop.manner}
          <p class="manner {stop.manner}"><span class="key" aria-hidden="true"></span>{$_(`studio.tour.manner.${stop.manner}`)}</p>
        {/if}
        <p class="text">{caption.text}</p>
      </div>
      <div class="controls" role="group" aria-label={$_("studio.tour.label")} title={$_("studio.tour.keys")}>
        <button type="button" class="chip icon" on:click={() => go(-1)} disabled={at === 0}
          aria-label={$_("studio.tour.previous")} title={$_("studio.tour.previous")}>
          <Icon icon={faBackwardStep} />
        </button>
        <button type="button" class="chip play" on:click={toggle} aria-keyshortcuts="Space">
          {#if playing}
            <Icon icon={faPause} /> {$_("studio.tour.pause")}
          {:else if ended}
            <Icon icon={faRotateLeft} /> {$_("studio.tour.again")}
          {:else}
            <Icon icon={faPlay} /> {$_("studio.tour.play")}
          {/if}
        </button>
        <button type="button" class="chip icon" on:click={() => go(1)} disabled={at >= stops.length - 1}
          aria-label={$_("studio.tour.next")} title={$_("studio.tour.next")}>
          <Icon icon={faForwardStep} />
        </button>
        <ol class="dots" aria-hidden="true">
          {#each stops as each, index (each.id)}<li class:on={index === at} class:done={index < at}></li>{/each}
        </ol>
      </div>
    {/if}
  </section>
</div>

<style>
  .tour {
    --measured: #ffffff;
    --estimated: #7fd4ff;
    --illustrated: #ff9ecb;
    position: absolute;
    inset: 0;
    pointer-events: none !important;
    overflow: hidden;
    font: var(--mc-type-body);
  }

  .over {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    /* Dark round every line, so it reads over a white core and over the ground alike. */
    filter: drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.9)) drop-shadow(0 0 3px rgba(0, 0, 0, 0.5));
  }
  .sketch {
    fill: none;
    stroke-width: 2.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .sketch.estimated { stroke: var(--estimated); }
  .sketch.estimated.ring { stroke-width: 3; }
  /* The drawing that is only a drawing: broken lines, streaming the way the air is taken to go. */
  .sketch.illustrated {
    stroke: var(--illustrated);
    stroke-dasharray: 9 8;
    animation: tour-stream 1.1s linear infinite;
  }
  @keyframes tour-stream { to { stroke-dashoffset: -17; } }
  marker.estimated path { fill: var(--estimated); }
  marker.illustrated path { fill: var(--illustrated); }
  .leader { stroke-width: 1.5; }
  .dot { stroke: rgba(0, 0, 0, 0.6); stroke-width: 1; }
  .leader.measured, .dot.measured { stroke: var(--measured); }
  .dot.measured { fill: var(--measured); }
  .leader.estimated { stroke: var(--estimated); }
  .dot.estimated { fill: var(--estimated); }
  .leader.illustrated { stroke: var(--illustrated); stroke-dasharray: 4 3; }
  .dot.illustrated { fill: var(--illustrated); }

  .labels { position: absolute; inset: 0; }
  .label {
    position: absolute;
    top: 0;
    left: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 6px 10px 7px;
    border: 1.5px solid var(--measured);
    border-radius: 10px;
    background: rgba(8, 10, 14, 0.78);
    color: #f4f6f8;
    font: 600 13px/1.15 var(--mc-font);
    white-space: nowrap;
    visibility: hidden;
    animation: tour-in 0.35s ease-out both;
  }
  .label .value { font-weight: 500; font-variant-numeric: tabular-nums; }
  /* A phone with every part named at once: the names and how each is known, the numbers left to the stops that gave them. */
  .labels.compact .label { padding: 4px 8px 5px; font-size: 12px; }
  .labels.compact .value { display: none; }
  .label em {
    font: 700 10px/1 var(--mc-font);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .label.measured em { color: var(--measured); opacity: 0.75; }
  .label.estimated { border-color: var(--estimated); }
  .label.estimated em { color: var(--estimated); }
  .label.illustrated { border-color: var(--illustrated); border-style: dashed; }
  .label.illustrated em { color: var(--illustrated); }
  @keyframes tour-in { from { opacity: 0; } }

  .card {
    position: absolute;
    left: 50%;
    bottom: calc(18px + env(safe-area-inset-bottom, 0px));
    box-sizing: border-box;
    width: min(560px, calc(100% - 24px));
    padding: 14px 16px 12px;
    border-radius: 18px;
    color: var(--mc-text);
    transform: translateX(-50%);
    pointer-events: auto;
  }
  /* Focused by the tour itself, so the keys are its own from the start: not a control, and no ring. */
  .card:focus, .card:focus-visible { outline: none; }
  .tour.phone .card {
    bottom: 0;
    width: 100%;
    padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
    border-radius: 18px 18px 0 0;
  }
  .end { position: absolute; top: 10px; right: 10px; }
  .words { padding-right: 40px; }
  .count {
    margin: 0 0 2px;
    color: var(--mc-text-2);
    font: var(--mc-type-label);
  }
  h2 {
    margin: 0;
    font: var(--mc-type-title);
    letter-spacing: -0.02em;
  }
  .manner {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    margin: 6px 0 0;
    font: 600 12px/1.2 var(--mc-font);
  }
  .manner .key {
    width: 18px;
    height: 0;
    border-top: 3px solid var(--mc-text);
    border-radius: 2px;
  }
  .manner.estimated .key { border-top-color: #2f9bd6; }
  .manner.illustrated .key { border-top: 3px dashed #e0559a; }
  .text {
    margin: 8px 0 0;
    /* As tall as the longest caption is on most screens, so the buttons under it stay where they are from stop to stop. */
    min-height: 4.2em;
    line-height: 1.4;
  }
  .reading {
    display: flex;
    align-items: center;
    gap: 9px;
    margin: 4px 40px 4px 0;
    font-weight: 600;
  }
  .spinner {
    width: 12px;
    height: 12px;
    border: 2px solid var(--mc-tint);
    border-top-color: var(--mc-accent);
    border-radius: 50%;
    animation: tour-turn 0.9s linear infinite;
  }
  @keyframes tour-turn { to { transform: rotate(360deg); } }

  .controls {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    min-width: 44px;
    height: 44px;
    padding: 0 16px;
    border: none;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
    color: var(--mc-text);
    font: 600 14px/1 var(--mc-font);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: background-color var(--mc-motion-fast), transform var(--mc-motion-fast) var(--mc-ease);
  }
  .chip:hover { background: var(--mc-tint-hover); }
  .chip:active { transform: scale(var(--mc-press)); }
  .chip:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  .chip:disabled { cursor: default; opacity: 0.4; }
  .chip.icon { padding: 0; }
  .chip.play { min-width: 128px; background: var(--mc-accent-tint); color: var(--mc-accent); }
  .chip.wide { flex: 1; }
  .chip :global(svg) { width: 13px; height: 13px; }
  .dots {
    display: flex;
    gap: 6px;
    margin: 0 4px 0 auto;
    padding: 0;
    list-style: none;
  }
  .dots li {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--mc-text-2);
    opacity: 0.35;
  }
  .dots li.done { opacity: 0.7; }
  .dots li.on { background: var(--mc-accent); opacity: 1; }

  @media (prefers-reduced-motion: reduce) {
    .sketch.illustrated, .label, .spinner { animation: none; }
  }
</style>
