<script lang="ts">
/**
 * meteocool Studio: the 3D map as a place to make pictures of storms.
 *
 * A mode of the 3D map, on a desktop. The map's own chrome for looking
 * (the legend, the peel's tray) steps aside for a tools panel and a
 * timeline: section planes that cut every storm where the reader puts them,
 * the standard views and lenses, the last two hours of scans on a slider,
 * and a scene of keyframes that plays, records to a video and goes into a
 * link. The map underneath is the same map; see lib/studio.
 *
 * Or the reader flies: the panel and the timeline give way to a cockpit's
 * flight deck (flight/FlightDeck.svelte), and the pilot (lib/studio/flight)
 * flies the camera over the same map.
 *
 * A flight asked for from outside (`flightRequest`: "Fly from here" on the
 * map, or a flight's link) takes off without its plan being shown: Studio
 * opens on a note while the radar's storms come in, plans the flight from
 * the start it was given, and is in the air; and when that flight ends, the
 * reader is back where they asked from, not in Studio's tools.
 *
 * Either way a flight takes off with everything it needs loaded
 * (lib/studio/flight/preload.ts): what is not there yet is waited for on a
 * loading screen (flight/FlightLoading.svelte), and the flight starts with
 * all of it at once.
 *
 * And from one of the flight's scenes to the next (its plan, its loading, the
 * flight, and back) the screen goes to black and comes up again, as a
 * simulator's does (lib/curtain.ts).
 */
import { onDestroy } from "svelte";
import { get } from "svelte/store";
import { _ } from "svelte-i18n";
import StudioPanel from "./StudioPanel.svelte";
import StudioTimeline from "./StudioTimeline.svelte";
import FlightDeck from "./flight/FlightDeck.svelte";
import Preflight from "./flight/Preflight.svelte";
import FlightLoading from "./flight/FlightLoading.svelte";
import StormTour from "./tour/StormTour.svelte";
import { Director } from "../../lib/studio/director";
import type { Stage } from "../../lib/studio/director";
import { FLIGHT_STYLE, Pilot } from "../../lib/studio/flight/pilot";
import { planHere, resumedPlan } from "../../lib/studio/flight/plan";
import type { FlightPlan } from "../../lib/studio/flight/plan";
import { distanceM } from "../../lib/studio/flight/geo";
import { stormSystems } from "../../lib/studio/flight/spawn";
import { flightReady, preloadFlight } from "../../lib/studio/flight/preload";
import { recordTrack } from "../../lib/studio/flight/trackRecorder";
import type { TrackAsked } from "../../lib/studio/flight/trackRecorder";
import type { StormTile } from "../../lib/studio/flight/spawn";
import { flightLinkUrl } from "../../lib/studio/flightLink";
import { cropOf } from "../../lib/studio/record";
import { radarMapHref } from "../../lib/studio/flightPage";
import { closeStudio } from "../../lib/studio/session";
import { STUDIO_SUPPORT } from "../../lib/studio/support";
import {
  flightPlanAsked, flightReplan, flightRequest, flightStatus, studioAspect, studioFlightOnly, studioFlying, studioPlaying, studioRecording,
  tourRequest,
} from "../../lib/studio/store";
import { strongestNear } from "../../lib/studio/tour/anatomy";
import type { FlightRequest } from "../../lib/studio/store";
import { sendLink } from "../../lib/share";
import { siteOrigin } from "../../lib/shareLink";
import { holdSideways } from "../../lib/sideways";
import { curtainDown, lower, throughBlack } from "../../lib/curtain";
import { reportNotice } from "../../lib/Toast";
import { archiveWindow } from "../../stores";
import { aircraftFor, aircraftOf } from "../../lib/studio/flight/plan";
import { boardFlight, boardSitekey } from "../../lib/studio/flight/board/config";
import { multiplayerChosen } from "../../lib/studio/flight/board/multiplayer";
import type { BoardDeck } from "./flight/board/meteoairBoard";
import type { Invitation } from "../../lib/studio/flight/board/session";
import { holdUpdates } from "../../lib/updateHold";
import { FEATURES } from "../../features";

/** The 3D map. */
export let stage: Stage;

// What the map calls of Studio's code comes with Studio, not with the map.
stage.setStudioSupport(STUDIO_SUPPORT);
const director = new Director(stage);

/** The flight under way; null when the reader is not flying. */
let pilot: Pilot | null = null;

/**
 * Whether the reader is planning a flight: the page before it
 * (flight/Preflight.svelte). On the flight's own page that is where Studio
 * opens, and what a flight comes back to.
 */
let planning = ($studioFlightOnly && !get(flightRequest)) || get(flightPlanAsked);
/** Studio up for the flight alone: the flight's own page, or the 3D map's Fly (`flightPlanAsked`). */
$: flightAlone = $studioFlightOnly || $flightPlanAsked;

/** Where the reader goes when the flight under way ends, for one asked for with somewhere to go back to. */
let back: (() => void) | null = null;

/** The map's track the next take-off flies again (lib/studio/flightTracks.ts); and the recording of the flight under way's. */
let trackAsked: TrackAsked | null = null;
let stopRecording: (() => void) | null = null;

/** How long the black is held at take-off while the flight's first frames come in, and at other changes of scene, ms. */
const TAKEOFF_HOLD_MS = 450;
const SCENE_HOLD_MS = 200;

/** A change of scene, through black; none while another is under way. */
function cut(change: () => void, hold = SCENE_HOLD_MS): void {
  if (curtainDown()) return;
  void throughBlack(change, hold);
}

/** The plan taken off with while what the flight needs finishes loading; null when none waits. */
let loading: FlightPlan | null = null;

/** To the flight's plan: a scene playing stops first. Not while one records. */
function plan(): void {
  if (pilot || boarding || loading || $studioRecording !== null) return;
  director.pause();
  planning = true;
}

/** Take off from the plan: a flight flown before, asked for again (`flightReplan`), is recorded onto its own track. */
function flyPlanned(flightPlan: FlightPlan): void {
  const again = get(flightReplan);
  if (again) trackAsked = again.track;
  flightReplan.set(null);
  fly(flightPlan);
}

/** Take off, as planned: at once where everything is loaded, else once it is. */
function fly(flightPlan: FlightPlan): void {
  planning = false;
  if (pilot || loading) return;
  if (flightReady(flightPlan.aircraft)) {
    takeOff(flightPlan);
    return;
  }
  loading = flightPlan;
  preloadFlight(flightPlan.aircraft).then(() => {
    if (loading !== flightPlan) return;
    void throughBlack(() => {
      if (loading !== flightPlan) return;
      loading = null;
      takeOff(flightPlan);
    }, TAKEOFF_HOLD_MS);
  }, () => undefined);
}

/** Loading failed: another try, with the same plan. */
function retry(): void {
  const waiting = loading;
  loading = null;
  if (waiting) fly(waiting);
}

/** Not flown after all: from the loading screen back where the flight was asked from, or to its plan. */
function unload(): void {
  loading = null;
  trackAsked = null;
  const going = back;
  back = null;
  if (going) going();
  else planning = true;
}

function takeOff(flightPlan: FlightPlan): void {
  pilot = new Pilot(stage, { credits, modelCredit: $_(`studio.flight.model_credit.${flightPlan.aircraft}`), onLeave: () => cut(land), onSky: changeSky, tiltTour: FEATURES.tiltTour, stormScale: FEATURES.stormScale, outflowView: FEATURES.outflowView, stormWind: FEATURES.stormWind }, flightPlan);
  pilot.start();
  stopRecording = recordTrack(pilot, trackAsked);
  trackAsked = null;
  invitation = { open: true };
  alone = false;
  joinBoard(pilot);
}

/**
 * The flight on meteoair's board, where it goes on one: a multiplayer flight
 * in this site's own weather as it is now, never one through a past moment.
 * Its code, and Turnstile's, are loaded only now (flight/board/meteoairBoard.ts),
 * and for a flight alone not at all.
 */
let scoreboard: BoardDeck | null = null;
/** What the reader may still be asked for the board, and whether they would rather fly alone: a take-off's, until the next one. */
let invitation: Invitation = { open: true };
let alone = false;
const boardKey = boardSitekey({ mode: import.meta.env.MODE, dev: import.meta.env.DEV });

function joinBoard(flying: Pilot): void {
  const { multiplayer: aircraft } = aircraftOf(flying.craft.id);
  if (alone || !boardFlight({ sitekey: boardKey, pastWindow: get(archiveWindow) !== null, multiplayer: get(multiplayerChosen), aircraft })) return;
  import("./flight/board/meteoairBoard").then(({ joinBoard: join }) => {
    // Landed while it loaded: no board for a flight that is over.
    if (pilot !== flying || !boardKey) return;
    scoreboard = join(flying, boardKey, invitation, () => {
      alone = true;
      leaveBoard();
    });
  }, () => undefined);
}

/** The flight gone into a past sky, where there is no board, or back from it into its own, and on the board again. */
function changeSky(past: boolean): void {
  if (past) leaveBoard();
  else if (pilot) joinBoard(pilot);
}

function leaveBoard(): void {
  scoreboard?.leave();
  scoreboard = null;
}

/** A tour of the strongest storm the camera is looking at (lib/studio/tour); a word where there is none. Not while a scene records. */
function tour(): void {
  if (pilot || boarding || loading || $studioRecording !== null) return;
  const camera = stage.studioCamera();
  const seed = camera && strongestNear(stage.stormTiles(), camera);
  if (!seed) {
    reportNotice($_("studio.tour.studio_none"));
    return;
  }
  director.pause();
  tourRequest.set({ ...seed, alone: false });
}

/** The tour is over: back to Studio's tools, or out of Studio where it was up for the tour alone, to the storm it was asked from. */
function endTour(): void {
  const request = get(tourRequest);
  if (!request?.alone) {
    tourRequest.set(null);
    return;
  }
  closeStudio();
  request.back?.();
}

/** Put the plan away: back to Studio's tools, or off the flight's own page's map altogether. */
function cancel(): void {
  planning = false;
  flightReplan.set(null);
  if (flightAlone) closeStudio();
}

/** Back to meteocool's map: from the flight's own page, the page the map is on; from the 3D map's Fly, the 3D map. */
function backToMap(): void {
  if ($studioFlightOnly) {
    if (curtainDown()) return;
    void lower().then(() => {
      window.location.href = radarMapHref();
    });
    return;
  }
  cut(cancel);
}

/**
 * Back to Studio, the map and its tools as they were; on the flight's own
 * page, to the plan; from a flight asked for elsewhere, to where it was asked.
 */
function land(): void {
  const flying = pilot;
  pilot = null;
  leaveBoard();
  // Written down before the flight lets go of what it ended as.
  stopRecording?.();
  stopRecording = null;
  flying?.stop();
  const going = back;
  back = null;
  if (flying && going) going();
  else if (flying && flightAlone) planning = true;
}

/* A flight asked for from outside: the radar's storms waited for, then off.
   Their list is each network's and comes in over the 3D map's first seconds
   (as Preflight knows), and a flight planned from the first of it would fly
   at a storm a country away while the one in front of the reader was on its
   way. So it is looked at until it stops changing, with the storms round the
   start in it, or for so long at most. A list that holds still can still be
   only the far networks' (the near one's tiles come with the camera's view,
   a moment later): a tile this near the start is what says the near ones are
   in. Where there is no weather near at all, the flight waits the longest. */
const BOARD_POLL_MS = 750;
/** How many looks in a row the list has to stay the same for. */
const BOARD_SETTLED = 2;
const BOARD_MOST_MS = 10_000;
/** A storm tile this near the start, km, says the storms round it have come in. */
const BOARD_NEAR_KM = 150;

/** The flight asked for, while its storms are waited for; null when there is none. */
let boarding: FlightRequest | null = null;
let boardTimer: ReturnType<typeof setTimeout> | null = null;

const signature = (tiles: readonly StormTile[]) => `${tiles.length}:${tiles.reduce((sum, tile) => sum + (tile.peakDbz ?? 0), 0).toFixed(0)}`;

function board(request: FlightRequest): void {
  boarding = request;
  planning = false;
  director.pause();
  // Loaded while the storms come in.
  preloadFlight(aircraftFor(request.start)).catch(() => undefined);
  const began = performance.now();
  let last = signature(stage.stormTiles());
  let same = 0;
  const look = () => {
    boardTimer = null;
    if (boarding !== request) return;
    const tiles = stage.stormTiles();
    const now = signature(tiles);
    same = now === last ? same + 1 : 0;
    last = now;
    const near = tiles.some((tile) => distanceM(request.start.lon, request.start.lat, tile.lon, tile.lat) <= BOARD_NEAR_KM * 1000);
    if (!(near && same >= BOARD_SETTLED) && performance.now() - began < BOARD_MOST_MS) {
      boardTimer = setTimeout(look, BOARD_POLL_MS);
      return;
    }
    // A past moment the archive holds no storms for: said, not flown into
    // empty sky as though the sky had been clear.
    if (!tiles.length && get(archiveWindow)) reportNotice(get(_)("studio.flight.share.past_empty"));
    const camera = stage.studioCamera();
    const systems = stormSystems(tiles);
    const planned = planHere(
      request.start, systems, (lon, lat) => stage.groundElevation(lon, lat), camera?.bearing ?? 0, FLIGHT_STYLE,
    );
    // A link shared in flight takes off from the moment it was shared, not from a start of its own (lib/studio/flightLink.ts).
    const flightPlan = request.start.snapshot ? resumedPlan(planned, request.start.snapshot, systems) : planned;
    boarding = null;
    back = request.back ?? null;
    trackAsked = request.track ?? null;
    flightRequest.set(null);
    void throughBlack(() => fly(flightPlan), TAKEOFF_HOLD_MS);
  };
  boardTimer = setTimeout(look, BOARD_POLL_MS);
}

/** Not flown after all: Escape while the storms are waited for, back to where it was asked. */
function unboard(): void {
  const request = boarding;
  boarding = null;
  if (boardTimer !== null) clearTimeout(boardTimer);
  boardTimer = null;
  flightRequest.set(null);
  if (request?.back) request.back();
  else closeStudio();
}

const asked = get(flightRequest);
if (asked) board(asked);

/**
 * Send this moment of the flight under way: where the aircraft is and
 * everything about it, for the link to take off from again. The flight is
 * held while the reader sends it.
 */
function share(anchor: Element | null): void {
  if (!pilot) return;
  const start = pilot.shareable();
  if (!get(flightStatus).paused && !get(flightStatus).leaving) pilot.act("pause");
  void sendLink({ url: flightLinkUrl(siteOrigin(window.location.origin), start), title: $_("studio.flight.share.friend_text") }, anchor,
    { note: $_("studio.flight.share.moment_note") });
}

// The map can end a flight itself: when the 3D map is put away under it.
$: if (!$studioFlying && pilot) land();
// The page's own chrome goes while flying; see global.css.
$: document.documentElement.classList.toggle("mc-flying", $studioFlying);

/* In the apps, whose web view stays upright, the flight is drawn on its
   side from its plan to its end, and their buttons are put away; see
   lib/sideways.ts. */
let releaseSideways: (() => void) | null = null;
$: aboard = Boolean(boarding || loading || planning || $studioFlying);
// Aboard, nothing is text to select (global.css), and no selection starts: iOS's loupe comes with one on a long press.
const noSelection = (event: Event) => event.preventDefault();
$: document.documentElement.classList.toggle("mc-aboard", aboard);
$: if (aboard) document.addEventListener("selectstart", noSelection);
else document.removeEventListener("selectstart", noSelection);
onDestroy(() => {
  document.documentElement.classList.remove("mc-aboard");
  document.removeEventListener("selectstart", noSelection);
});
$: if (aboard && !releaseSideways) releaseSideways = holdSideways();
$: if (!aboard && releaseSideways) {
  releaseSideways();
  releaseSideways = null;
}
onDestroy(() => releaseSideways?.());

/* Aboard, no new build comes in: it would reload the page under the flight,
   or take away the chunks a flight still loading needs (lib/updateHold.ts). */
let releaseUpdates: (() => void) | null = null;
$: if (aboard && !releaseUpdates) releaseUpdates = holdUpdates();
$: if (!aboard && releaseUpdates) {
  releaseUpdates();
  releaseUpdates = null;
}
onDestroy(() => releaseUpdates?.());

onDestroy(() => {
  if (boardTimer !== null) clearTimeout(boardTimer);
  boarding = null;
  loading = null;
  land();
  document.documentElement.classList.remove("mc-flying");
  director.dispose();
});

/** The credits on the map, for a recording to carry: what its own line of them reads. */
function credits(): string {
  const line = stage.canvas()?.closest(".maplibregl-map")?.querySelector(".maplibregl-ctrl-attrib-inner");
  return (line?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/* What a recording frames, drawn over the map while a shape other than the
   whole window is chosen: the part outside it is dimmed. */
let width = 0;
let height = 0;
$: frame = $studioAspect === "window" ? null : cropOf(width, height, $studioAspect);

function keydown(event: KeyboardEvent) {
  if (boarding && !$studioFlying) {
    if (event.key === "Escape") {
      event.stopPropagation();
      unboard();
    }
    return;
  }
  // The flight has keys of its own (lib/studio/flight/controls.ts), and so have its plan, its loading, and a storm's tour.
  if ($studioFlying || planning || loading || $tourRequest) return;
  const target = event.target as HTMLElement | null;
  // A control with the focus keeps its own keys: Space presses a button.
  if (target?.closest("input, select, textarea, button, [role='radio'], [contenteditable]")) return;
  if (event.key === " ") {
    event.preventDefault();
    if ($studioPlaying) director.pause();
    else void director.play();
  } else if (event.key === "k" || event.key === "K") {
    director.addKeyframe();
  } else if (event.key === "Escape" && ($studioPlaying || $studioRecording !== null)) {
    event.stopPropagation();
    director.pause();
  }
}
</script>

<svelte:window on:keydown={keydown} />

<div class="studio" class:flying={$studioFlying} class:planning bind:clientWidth={width} bind:clientHeight={height}>
  {#if $studioFlying && pilot}
    <FlightDeck {pilot} {credits} {share} board={scoreboard} endsOnMap={back !== null} />
  {:else if loading}
    <FlightLoading onretry={retry} onback={() => cut(unload)} />
  {:else if boarding}
    <!-- A flight asked for from the map or a link, waiting for its storms: a word, and nothing else in the way. -->
    <p class="boarding" role="status">
      <span class="spinner" aria-hidden="true"></span>{$_("studio.flight.boarding")}
    </p>
  {:else if planning}
    <!-- On the flight's own page its plan is that page's way in: put away, it is meteocool's map, not the page's words again. -->
    <Preflight {stage} multiplayerOffered={boardKey !== null} ontakeoff={(flightPlan) => cut(() => flyPlanned(flightPlan), TAKEOFF_HOLD_MS)}
      oncancel={$studioFlightOnly ? backToMap : () => cut(cancel)} onback={flightAlone ? backToMap : null} />
  {:else if $tourRequest}
    <!-- A storm's tour, in place of the tools; keyed, so another storm's is another tour. -->
    {#key $tourRequest}
      <StormTour {stage} {director} request={$tourRequest} onexit={endTour} />
    {/key}
  {:else if !flightAlone}
  {#if frame && width && height}
    <div
      class="frame"
      class:recording={$studioRecording !== null}
      style:left={`${frame.x}px`}
      style:top={`${frame.y}px`}
      style:width={`${frame.width}px`}
      style:height={`${frame.height}px`}
      aria-hidden="true">
      <span>{$studioAspect}</span>
    </div>
  {/if}
  <StudioPanel {director} onclose={closeStudio} onfly={() => cut(plan)} ontour={tour} />
  <StudioTimeline {director} {credits} />
  {#if $studioRecording !== null}
    <p class="rec" role="status">{$_("studio.recording_note")}</p>
  {/if}
  {/if}
</div>

<style>
  .studio {
    --studio-accent: var(--mc-orange);
    position: absolute;
    inset: 0;
    z-index: var(--mc-z-chrome);
    pointer-events: none;
    /* What the flight's components size themselves by, upright or on its side (lib/sideways.ts). */
    container: mc-frame / size;
  }
  .studio > :global(*) { pointer-events: auto; }
  /* The flight deck covers the page's own chrome, over which it is drawn. */
  .studio.flying { z-index: var(--mc-z-frame); }
  /* And so does the flight's plan, full screen over it too. */
  .studio.planning { z-index: var(--mc-z-frame); }
  .studio.flying > :global(*) { pointer-events: none; }

  /* The frame: a hairline with everything outside it dimmed by one large shadow. */
  .studio > .frame {
    position: absolute;
    box-sizing: border-box;
    border: 1px solid color-mix(in srgb, var(--studio-accent) 70%, transparent);
    box-shadow: 0 0 0 100vmax rgba(0, 0, 0, 0.28);
    pointer-events: none;
  }
  .frame.recording { border-color: #ff453a; }
  .frame span {
    position: absolute;
    top: 6px;
    right: 8px;
    color: color-mix(in srgb, var(--studio-accent) 85%, transparent);
    font: 600 11px/1 var(--mc-font);
  }
  .studio > .boarding {
    position: absolute;
    top: calc(var(--mc-top-stack) + var(--mc-control-lg) + var(--mc-gutter));
    left: 50%;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 7px 14px;
    border-radius: var(--mc-radius-pill);
    background: rgba(5, 7, 10, 0.62);
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
    color: #f2f4f7;
    font: 600 12px/1 var(--mc-font);
    white-space: nowrap;
    transform: translateX(-50%);
    pointer-events: none;
  }
  .boarding .spinner {
    width: 10px;
    height: 10px;
    border: 2px solid rgba(242, 244, 247, 0.3);
    border-top-color: var(--studio-accent);
    border-radius: 50%;
    animation: boarding-turn 0.9s linear infinite;
  }
  @keyframes boarding-turn { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .boarding .spinner { animation: none; border-color: var(--studio-accent); }
  }
  .studio > .rec {
    position: absolute;
    top: calc(var(--mc-top-stack) + var(--mc-control-lg) + var(--mc-gutter));
    left: 50%;
    margin: 0;
    padding: 6px 12px;
    border-radius: var(--mc-radius-pill);
    background: #ff453a;
    color: #fff;
    font: 600 12px/1 var(--mc-font);
    transform: translateX(-50%);
    pointer-events: none;
  }
</style>
