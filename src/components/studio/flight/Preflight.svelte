<script lang="ts">
/**
 * Before a flight: its plan, on one page, for the reader to change and then
 * take off from.
 *
 * A chart with the start and the way to the storm drawn on it, which a click
 * moves, over the radar map's own radar, the ground no radar reaches darkened
 * as there, and the heavy cells and the lightning of the last minutes marked
 * on it, which is what the storms on offer are ranked by; the aircraft, turning; where and
 * how the flight begins; and a briefing that reads all of it back as a crew would be handed it. At its
 * foot, whatever the screen, everything on it that is owed a credit: what
 * the chart draws, as its layers say, and the aircraft.
 *
 * The whole screen, as a simulator's menu is: a storm turning slowly behind
 * it, lightning in its anvil (a loop the flight's own sky was recorded in,
 * public/video), and each part of the plan a pane of dark glass over it,
 * dark whatever the theme, as the sky behind it is. What the
 * flight draws is not asked: the imagery under it, its storms in the sky's
 * own style, the radar off the ground and the storms ahead marked (the
 * flight's own keys still change the last two). The plan and the briefing are lib/studio/flight/plan.ts;
 * the flight that takes it is lib/studio/flight/pilot.ts.
 *
 * A menu: the menus' music plays while it is up, with a switch for all of
 * the sound. What the flight needs (lib/studio/flight/preload.ts) is not
 * loaded meanwhile: it is large, and comes once the reader takes off, with
 * how far along it is (FlightLoading.svelte).
 */
import logo from "../../../assets/logo.svg";
import { onDestroy, onMount, tick } from "svelte";
import { fade } from "svelte/transition";
import { _ } from "svelte-i18n";
import { get } from "svelte/store";
import OlMap from "ol/Map";
import View from "ol/View";
import Feature from "ol/Feature";
import { LineString, Point } from "ol/geom";
import VectorLayer from "ol/layer/Vector";
import VectorSource from "ol/source/Vector";
import { boundingExtent } from "ol/extent";
import { fromLonLat, toLonLat } from "ol/proj";
import { EXTENT as WEB_MERCATOR_EXTENT } from "ol/proj/epsg3857";
import { Circle as CircleStyle, Fill, RegularShape, Stroke, Style, Text } from "ol/style";
import { faPlaneDeparture } from "@fortawesome/free-solid-svg-icons/faPlaneDeparture";
import { faArrowLeft } from "@fortawesome/free-solid-svg-icons/faArrowLeft";
import { faBolt } from "@fortawesome/free-solid-svg-icons/faBolt";
import { faRotateLeft } from "@fortawesome/free-solid-svg-icons/faRotateLeft";
import CloseDisc from "../../CloseDisc.svelte";
import Icon from "../../Icon.svelte";
import Segmented from "../../Segmented.svelte";
import AircraftPreview from "./AircraftPreview.svelte";
import ModelCredit from "./ModelCredit.svelte";
import SoundSwitch from "./SoundSwitch.svelte";
import { blitzortungAttribution, dwdAttribution, imprintAttribution, orderAttributions } from "../../../layers/attributions";
import { ChartRadar } from "../../../layers/chartRadar";
import { radolanOverlay, releaseOverlay } from "../../../layers/dwd";
import { NETWORKS } from "../../../layers/network";
import { labelsOnly, releaseLabels } from "../../../layers/vector";
import type RadarCapability from "../../../caps/RadarCapability";
import type { Stage } from "../../../lib/studio/director";
import { flightSettings } from "../../../lib/studio/flight/settings";
import { numberSaid, unitWords } from "../../../lib/studio/flight/units";
import { indicatedFromTrue, machOf } from "../../../lib/studio/flight/atmosphere";
import type { CloudBase } from "../../../lib/studio/flight/cloudBase";
import { cloudBaseAt } from "../../../lib/studio/flight/stationAir";
import { destination, distanceM } from "../../../lib/studio/flight/geo";
import { FLIGHT_STYLE } from "../../../lib/studio/flight/pilot";
import {
  AIRCRAFT, aircraftOf, atKnots, briefing, flightLevel, headed, inAircraft, knotsRange, levelled, planFrom, retargeted,
  startedAt, strikesFrom,
} from "../../../lib/studio/flight/plan";
import type { AircraftId, FlightPlan } from "../../../lib/studio/flight/plan";
import {
  approachTo, clearSkyStart, isHeavy, OFFERED, rankSystems, stormSystems, withStrikes,
} from "../../../lib/studio/flight/spawn";
import type { StormSystem } from "../../../lib/studio/flight/spawn";
import { sunBearing } from "../../../lib/studio/flight/sunNow";
import { FLIGHT_BASEMAP } from "../../../lib/studio/store";
import { flightLinkUrl } from "../../../lib/studio/flightLink";
import type { FlightStart } from "../../../lib/studio/flightLink";
import { cameraSnapshot, noteTakeoff } from "../../../lib/studio/flight/showcase";
import type { ShowcaseCamera } from "../../../lib/studio/flight/showcase";
import { againPlan, planHere, startOf } from "../../../lib/studio/flight/plan";
import { linkOrigin, sendLink } from "../../../lib/share";
import { chooseAircraft, chosenAircraft } from "../../../lib/studio/flight/chosenAircraft";
import { flightLoad, shareOf } from "../../../lib/studio/flight/preload";
import { claimMenuMusic } from "../../../lib/studio/flight/soundtrack";
import { shareAvailable, shareIcon } from "../../../lib/shareSupport";
import { followSideways } from "../../../lib/sideways";
import { lift } from "../../../lib/curtain";
import { archiveStep, archiveWindow, cloudsTime, shareDialog } from "../../../stores";
import { addDays, format, getHours, getMinutes, set, startOfDay } from "date-fns";
import getDfnLocale from "../../../locale/locale";
import { flightReplan, studioFlightOnly } from "../../../lib/studio/store";
import { coverageDays, startMinutes } from "../../../lib/archive";
import type { ArchiveCoverage } from "../../../lib/archive";
import { loadFlightCoverage } from "../../../lib/archiveCoverage";
import { DEFAULT_MINUTE, flyWhen, momentOn, whenOf } from "../../../lib/studio/flight/when";
import type { FlightWhen } from "../../../lib/studio/flight/when";
import { findHistoryStorm, historyStorm, historyStormBuild } from "../../../lib/studio/flight/stormOfHistory";
import { chooseMultiplayer, multiplayerChosen } from "../../../lib/studio/flight/board/multiplayer";

/** The 3D map: where the reader was looking, and the storms on the radar. */
export let stage: Stage;
export let ontakeoff: (plan: FlightPlan) => void;
export let oncancel: () => void;
/** Off the flight's plan altogether, back to meteocool's map; where given, in place of the plan's Cancel. */
export let onback: (() => void) | null = null;
/** Whether this build's live flights can be flown with others (lib/studio/flight/board/config.ts). */
export let multiplayerOffered = false;

const FEET = 3.28084;
const KNOTS = 1.943844;
/** How long the nose is drawn on the chart, km, at most: no longer than the aircraft's whole way in. */
const NOSE_KM = 28;

/** How often the radar's list of storms is looked at again while the page is up, ms. */
const LIST_MS = 1500;
/** A storm system this near where the chosen one stood is the chosen one, in a newer list, km. */
const SAME_SYSTEM_KM = 120;

const camera = stage.studioCamera();
const look = { lon: camera?.lon ?? 10, lat: camera?.lat ?? 50, bearing: camera?.bearing ?? 0 };
const ground = (lon: number, lat: number) => stage.groundElevation(lon, lat);

/**
 * The storm behind the plan, and its first frame for until it plays; or
 * instead, for a reader who asks for less motion, and in an iOS app whose
 * web view would play it full screen, over the plan, rather than in place.
 */
const SKY = `${import.meta.env?.BASE_URL ?? "/"}video/storm-loop`;
const fullScreenOnly = typeof window !== "undefined" && Boolean(window.webkit?.messageHandlers?.scriptHandler)
  && !window.nativeCapabilities?.inlineVideo;
const still = fullScreenOnly || (typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);

/** The lightning the storms are ranked by: every strike the map holds from the last minutes; in a past window, the minutes up to its step. */
const recentStrikes = () => stage.strikesSince(strikesFrom(get(archiveStep)));
/** The storms on the radar, each with its lightning, the best to fly at first (spawn.ts, `rankSystems`). */
const ranked = (list: typeof tiles, struck: typeof strikes) => rankSystems(withStrikes(stormSystems(list), struck), look.lon, look.lat);

let tiles = stage.stormTiles();
let strikes = recentStrikes();
let systems = ranked(tiles, strikes);

/**
 * The recorded storm the page is on, where that is a flight picked by hand
 * (lib/studio/flight/showcase.ts): flown from where it was picked to be, in
 * the airliner it was picked for.
 */
const pickedFlight = (): { start: FlightStart; camera: ShowcaseCamera } | null => {
  const storm = get(historyStorm);
  if (!storm?.picked || get(chosenAircraft) !== "a320") return null;
  return whenOf(get(archiveWindow), get(archiveStep), storm).kind === "storm" ? storm.picked : null;
};

/** The plan the flight would fly unasked, from the storms listed now: a flight picked by hand as it was picked, seen as it was picked to be. */
const proposed = (): FlightPlan => {
  const picked = pickedFlight();
  if (picked) return { ...planHere(picked.start, systems, ground, look.bearing, FLIGHT_STYLE), resume: cameraSnapshot(picked.camera) };
  const { id, wayIn } = aircraftOf(get(chosenAircraft));
  return planFrom(
    systems.length ? approachTo(systems[0], tiles, ground, sunBearing, wayIn) : clearSkyStart(look.lon, look.lat, look.bearing, ground, wayIn),
    FLIGHT_STYLE, id,
  );
};
/**
 * A flight flown before, asked for again from its track on the flight's own
 * page (`flightReplan`): the plan opens as that one took off, and says so,
 * until the reader asks for a new one.
 */
let again = get(flightReplan);
const flownAgain = (): FlightPlan | null => {
  if (!again) return null;
  const from = planHere(again.start, systems, ground, look.bearing, FLIGHT_STYLE);
  return again.start.snapshot ? againPlan(from, again.start.snapshot, systems) : from;
};
let plan: FlightPlan = flownAgain() ?? proposed();
/** Whether the reader has changed the plan: from then on it is theirs, whatever the radar lists next. A flight flown again is theirs from the start. */
let touched = again !== null;
/**
 * Whether the start is the reader's own, put on the chart (`startedAt`):
 * from then on its heading is theirs to turn. Until then the plan flies at
 * the storm chosen, from the approach chosen for it, nose on it; choosing
 * another storm makes it so again. A flight flown again starts where it did.
 */
let manual = again !== null;
/** A new flight after all: the plan the radar proposes, and nothing of the one flown before. */
function fresh(): void {
  again = null;
  flightReplan.set(null);
  touched = false;
  manual = false;
  plan = proposed();
  viewed = false;
  frame();
}
function change(next: FlightPlan): void {
  touched = true;
  plan = next;
}
/** Another aircraft, for this flight and the next ones: at the same storm, from where and how that one flies in. */
function fly(id: AircraftId): void {
  chooseAircraft(id);
  plan = touched ? inAircraft(plan, id, tiles, manual, ground, sunBearing) : proposed();
  if (!manual) {
    viewed = false;
    frame();
  }
}

/* The list of storms is each network's, and they do not all arrive at once:
   a page opened in the map's first seconds planned for a storm a country
   away while the one in front of the reader was still on its way. So the
   list is looked at again while the page is up. A plan the reader has not
   touched is made again from it; one they have keeps everything but its
   storm, which is found again in the new list where it still stands. */
/* The lightning counts by its order of magnitude, in halves: a storm whose
   count creeps up strike by strike does not remake the plan every look. */
const signature = (list: typeof tiles, struck: typeof strikes) => (
  `${list.length}:${list.reduce((sum, tile) => sum + (tile.peakDbz ?? 0), 0).toFixed(0)}:${Math.round(2 * Math.log2(1 + struck.length))}`
);
let listed = signature(tiles, strikes);
const listTimer = setInterval(() => {
  const next = stage.stormTiles();
  const struck = recentStrikes();
  if (signature(next, struck) === listed) return;
  listed = signature(next, struck);
  tiles = next;
  strikes = struck;
  systems = ranked(tiles, strikes);
  drawStorms();
  if (!touched) {
    plan = proposed();
    // Not from under a reader who is looking round the chart: it would jump back to the plan as they moved it.
    if (!viewed) frame();
    return;
  }
  const was = plan.target;
  // A flight flown again, planned before its storm was listed: at that storm once it is.
  if (!was && again) plan = { ...plan, target: flownAgain()?.target ?? null };
  if (!was) return;
  const stands = systems
    .map((system) => ({ system, km: distanceM(was.lon, was.lat, system.lon, system.lat) / 1000 }))
    .filter(({ km }) => km <= SAME_SYSTEM_KM)
    .sort((a, b) => a.km - b.km)[0];
  if (stands) plan = { ...plan, target: stands.system };
}, LIST_MS);

/* Where the clouds begin over the start, as the stations there have it; asked again once the start has moved. */
let base: CloudBase | undefined;
let baseFor = "";
function askBase(lon: number, lat: number): void {
  const where = `${lon.toFixed(1)},${lat.toFixed(1)}`;
  if (where === baseFor) return;
  baseFor = where;
  void cloudBaseAt(lon, lat).then((found) => {
    if (baseFor === where) base = found ?? undefined;
  });
}
$: askBase(plan.lon, plan.lat);
$: lines = briefing(plan, systems, $cloudsTime.newest, base, undefined, sunBearing(plan.lon, plan.lat));
$: aircraft = aircraftOf(plan.aircraft);
/** Whether it is flown by its Mach number and at flight levels, or in plain knots and feet. */
$: byMach = aircraft.cruiseMach !== null;
$: mach = machOf(plan.tas, plan.altitude);
$: speeds = knotsRange(plan.altitude, plan.aircraft);
/** The level's slider, in hundreds of feet, and its steps. */
$: levelStep = byMach ? 10 : 5;
$: level = Math.round((plan.altitude * FEET) / 100 / levelStep) * levelStep;
$: target = plan.target ? systems.indexOf(plan.target) : -1;
/** What the plan is written in, and the other system beside it. */
$: words = unitWords($flightSettings.units);
$: metric = $flightSettings.units === "metric";
$: machSaid = `M${numberSaid(mach, 2)}`;
$: knots = Math.round(indicatedFromTrue(plan.tas, plan.altitude) * KNOTS);
$: loadPercent = Math.floor(shareOf($flightLoad) * 100);

/** A storm system as the list names it: how strong, how far and which way from where the reader looked; and its lightning, as a bolt and a count. */
function named(system: StormSystem): string {
  const away = words.distance(distanceM(look.lon, look.lat, system.lon, system.lat));
  const name = $_("studio.flight.plan.system", { values: { dbz: Math.round(system.peakDbz), distance: away, across: words.distance(system.radiusKm * 2000) } });
  return system.strikes ? `${name} · ⚡ ${system.strikes}` : name;
}

/** A slider pressed by a finger that goes on to scroll the plan: back to what it was before the press moved it. */
function scrolledOver(slider: HTMLInputElement) {
  let was = slider.value;
  const press = () => { was = slider.value; };
  const cancel = () => {
    if (slider.value === was) return;
    slider.value = was;
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  };
  slider.addEventListener("pointerdown", press, true);
  slider.addEventListener("pointercancel", cancel);
  return {
    destroy() {
      slider.removeEventListener("pointerdown", press, true);
      slider.removeEventListener("pointercancel", cancel);
    },
  };
}

function setTarget(event: Event): void {
  const system = systems[Number((event.currentTarget as HTMLSelectElement).value)];
  if (!system) return;
  change(retargeted(plan, system, tiles, sunBearing));
  manual = false;
  frame();
}

/* When it is flown: on the flight's own page only, where nothing else says
   it (lib/studio/flight/when.ts); in the app's Studio, whatever the map shows. */
const whenOffered = get(studioFlightOnly);
const dayOf = (ms: number) => startOfDay(ms).getTime();
const nextDay = (ms: number) => addDays(ms, 1).getTime();
const minuteOf = (ms: number) => getHours(ms) * 60 + getMinutes(ms);
const clock = (day: number, minute: number) => Math.floor(
  set(day, { hours: Math.floor(minute / 60), minutes: minute % 60, seconds: 0, milliseconds: 0 }).getTime() / 1000,
);
/** What the archive keeps, and its days, newest first. */
let coverage: ArchiveCoverage | null = null;
let days: number[] = [];
if (whenOffered) {
  void loadFlightCoverage().then((kept) => {
    coverage = kept;
    days = kept ? coverageDays(kept, dayOf, nextDay).reverse() : [];
  });
  // The history's strongest storm, offered as the recorded one.
  if (historyStormBuild) void findHistoryStorm();
}
$: when = whenOf($archiveWindow, $archiveStep, $historyStorm);
/** The moment it is flown at, the recorded storm's too: unix seconds; null for now. */
$: whenAt = when.kind === "now" ? null : $archiveStep;
$: whenDay = whenAt === null ? null : dayOf(whenAt * 1000);
$: whenValue = whenDay === null ? "now" : String(whenDay);
$: dayOptions = whenDay !== null && !days.includes(whenDay) ? [whenDay, ...days] : days;
$: whenClock = whenAt === null ? "" : format(whenAt * 1000, "HH:mm");
$: [firstMinute, lastMinute] = whenDay !== null && coverage ? startMinutes(whenDay, coverage, minuteOf, dayOf) : [0, 1435];
const hhmm = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const dayName = (day: number) => format(day, "EEE d MMM", { locale: getDfnLocale() });

/** Where the reader was looking when the plan came up: what the storms are ranked from, but for the history's. */
const looked = { lon: look.lon, lat: look.lat };

/** Flown at another time: a new sky, which the plan is made for again, unless the reader changes it after. */
function flyAt(next: FlightWhen): void {
  touched = false;
  viewed = false;
  void flyWhen(next).then((storm) => {
    // The history's storm is the one to fly at: the storms are ranked from where it stands; any other sky's, from where the reader looked.
    const from = storm ?? looked;
    look.lon = from.lon;
    look.lat = from.lat;
  });
}

/** To the recorded storm, or from it back to the radar's now. */
const toggleStorm = () => flyAt({ kind: when.kind === "storm" ? "now" : "storm" });

/* Flown with others, or alone (lib/studio/flight/board/multiplayer.ts): only
   the radar's now is shared, so in a past window, whoever opened it, it is
   off and says why, and so it is in an aircraft that flies alone; back on
   the live radar, in one that does not, it is as the reader had it. */
$: multiplayerOpen = $archiveWindow === null && aircraft.multiplayer;

function setDay(event: Event): void {
  const value = (event.currentTarget as HTMLSelectElement).value;
  if (value === "now") {
    flyAt({ kind: "now" });
    return;
  }
  // The clock already chosen, on another day; the afternoon, on the first.
  const at = momentOn(Number(value), whenAt === null ? DEFAULT_MINUTE : minuteOf(whenAt * 1000), coverage, clock);
  if (at !== null) flyAt({ kind: "past", at });
}

function setClock(event: Event): void {
  const [hours, minutes] = (event.currentTarget as HTMLInputElement).value.split(":").map(Number);
  if (whenDay === null || !Number.isFinite(hours) || !Number.isFinite(minutes)) return;
  const at = momentOn(whenDay, hours * 60 + minutes, coverage, clock);
  if (at !== null && at !== whenAt) flyAt({ kind: "past", at });
}

/* The chart. */
let chartElement: HTMLDivElement | null = null;

/*
 * On a phone the chart in the plan is too small to plan on: a look at it,
 * which a tap opens over the whole screen, and only there are the storm
 * chosen and the heading set. The one chart, moved into the larger frame
 * and back. Its first tap opens it; a tap on it open is where the flight
 * starts.
 */
let width = 0;
let height = 0;
$: phone = width > 0 && (width <= 480 || height <= 560);
/** A phone on its side, as the styles have it below: no foot under the plan, what is in it goes into the head. */
$: low = width >= 560 && height > 0 && height <= 560;
let full = false;
let fullElement: HTMLDivElement | null = null;
async function openChart(): Promise<void> {
  full = true;
  await tick();
  if (!full || !chart || !fullElement) return;
  chart.setTarget(fullElement);
  if (!viewed) frame();
}
async function closeChart(): Promise<void> {
  if (!full) return;
  chart?.setTarget(chartElement ?? undefined);
  full = false;
  await tick();
  chart?.updateSize();
  frame();
  viewed = false;
}
$: if (!phone && full) void closeChart();
/* Opened to be looked at closely, the plan on it is the reader's: a list that comes in then does not put another storm on it. */
$: if (full && plan.target) touched = true;
/** Whether the reader has moved or zoomed the chart: the plan's own framing leaves it where they put it from then on. */
let viewed = false;
let chart: OlMap | null = null;
/** What the chart's layers credit, the 3D map's own line being under the plan; the imprint's link is the foot's own. */
let chartCredits: string[] = [];
const IMPRINT_DATA = `${import.meta.env?.BASE_URL ?? "/"}imprint.html#data`;
/** Any network's radar may come onto the chart as it is moved: every one is credited. */
const RADAR_CREDITS = [dwdAttribution, ...NETWORKS.map((network) => network.attribution)];
/** The radar map's radar on the chart. */
let radar: ChartRadar | null = null;
/** The lightning of the last minutes, a spark each; and the heavy systems on offer, ringed and labelled. */
const strikeSource = new VectorSource({ attributions: blitzortungAttribution });
const heavyMarks = new VectorSource();
const route = new Feature<LineString>();
const nose = new Feature<LineString>();
const start = new Feature<Point>();
const goal = new Feature<Point>();
const MAGENTA = "#ff4fd8";
const YELLOW = "#ffd60a";

/** Edged in black, a line reads over any of the radar's colours. */
const CASING = "rgba(0, 0, 0, 0.75)";
route.setStyle([
  new Style({ stroke: new Stroke({ color: CASING, width: 5 }) }),
  new Style({ stroke: new Stroke({ color: MAGENTA, width: 2, lineDash: [8, 6] }) }),
]);
nose.setStyle([
  new Style({ stroke: new Stroke({ color: CASING, width: 5.5 }) }),
  new Style({ stroke: new Stroke({ color: YELLOW, width: 2.5 }) }),
]);
goal.setStyle(new Style({
  image: new RegularShape({ points: 4, radius: 9, stroke: new Stroke({ color: MAGENTA, width: 2.5 }) }),
}));

/** The aircraft on the chart: a dart, its point the way it flies. */
const dart = (heading: number) => new Style({
  image: new RegularShape({
    points: 3, radius: 11, scale: [0.72, 1.25], rotation: (heading * Math.PI) / 180, rotateWithView: true,
    fill: new Fill({ color: YELLOW }), stroke: new Stroke({ color: "#1a1a1a", width: 1.5 }),
  }),
});

function drawPlan(drawn: FlightPlan): void {
  const from = fromLonLat([drawn.lon, drawn.lat]);
  start.setGeometry(new Point(from));
  start.setStyle(dart(drawn.heading));
  const noseKm = Math.min(NOSE_KM, aircraftOf(drawn.aircraft).wayIn.mostKm);
  nose.setGeometry(new LineString([from, fromLonLat(destination(drawn.lon, drawn.lat, drawn.heading, noseKm * 1000))]));
  if (drawn.target) {
    const to = fromLonLat([drawn.target.lon, drawn.target.lat]);
    goal.setGeometry(new Point(to));
    route.setGeometry(new LineString([from, to]));
  } else {
    goal.setGeometry(undefined);
    route.setGeometry(undefined);
  }
}
$: drawPlan(plan);

/** The chart on the start and the storm, with room round both. */
function frame(): void {
  const view = chart?.getView();
  if (!view) return;
  const points = [fromLonLat([plan.lon, plan.lat])];
  if (plan.target) points.push(fromLonLat([plan.target.lon, plan.target.lat]));
  else points.push(fromLonLat(destination(plan.lon, plan.lat, plan.heading, 120_000)));
  // Room for the marks and what is written by them, less of it in a small chart, and at its foot for the line over it.
  const [across, down] = chart?.getSize() ?? [400, 400];
  const [x, y] = [Math.min(70, across * 0.2), Math.min(70, down * 0.24)];
  // Full screen, clear of the controls over its foot and the button over its top.
  view.fit(boundingExtent(points), { padding: full ? [80, 50, 150, 50] : [y, x, Math.max(y, 36), x], maxZoom: 9 });
}

const SPARK = new Style({
  image: new CircleStyle({ radius: 2.6, fill: new Fill({ color: YELLOW }), stroke: new Stroke({ color: "rgba(20, 20, 20, 0.85)", width: 1 }) }),
});

/** A heavy system's mark: a ring round its towers, with its strongest echo and its strikes beside it where that is `written`. */
const heavyMark = (system: StormSystem, written: boolean) => new Style({
  image: new CircleStyle({ radius: 14, stroke: new Stroke({ color: "#ffffff", width: 2 }), fill: new Fill({ color: "rgba(255, 69, 58, 0.18)" }) }),
  text: !written ? undefined : new Text({
    text: `${Math.round(system.peakDbz)} dBZ${system.strikes ? `  ⚡ ${system.strikes}` : ""}`,
    font: "600 12px system-ui, sans-serif", offsetY: -24,
    fill: new Fill({ color: "#ffffff" }), stroke: new Stroke({ color: "rgba(0, 0, 0, 0.8)", width: 3 }),
  }),
});

/**
 * The storms marked on the chart, over the radar: the lightning of the last
 * minutes; and each heavy system of those on offer ringed, with what makes
 * it heavy written by it.
 */
function drawStorms(): void {
  strikeSource.clear();
  strikeSource.addFeatures(strikes.map((strike) => {
    const feature = new Feature(new Point(fromLonLat([strike.lon, strike.lat])));
    feature.setStyle(SPARK);
    return feature;
  }));
  heavyMarks.clear();
  heavyMarks.addFeatures(systems.slice(0, OFFERED).filter(isHeavy).map((system) => {
    const feature = new Feature(new Point(fromLonLat([system.lon, system.lat])));
    // A phone's look at the chart has no room for it: the line at its foot says it of the storm flown at.
    feature.setStyle(heavyMark(system, !phone || full));
    return feature;
  }));
}
$: redraw(phone, full);
function redraw(..._sizes: boolean[]): void {
  if (chart) drawStorms();
}

onDestroy(claimMenuMusic());

/* The chart's two layers that are kept up to date from outside it, let go of with it. */
const labels = labelsOnly();
const wash = radolanOverlay({ networks: true, forecast: false });
// Over the basemap, the radar and the lines raised over it, and under the place names.
wash.setZIndex(89);

onMount(() => {
  drawStorms();
  chart = new OlMap({
    target: chartElement ?? undefined,
    layers: [
      window.lm.baseLayerFactory(FLIGHT_BASEMAP),
      wash,
      labels,
      new VectorLayer({ source: strikeSource, zIndex: 110 }),
      new VectorLayer({ source: heavyMarks, zIndex: 115, declutter: true }),
      new VectorLayer({ source: new VectorSource({ features: [route, nose, goal, start] }), zIndex: 120 }),
    ],
    controls: [],
    view: new View({
      center: fromLonLat([plan.lon, plan.lat]), zoom: 7, enableRotation: false,
      // One world, and nothing past its edges, not for a moment either: nothing is drawn there.
      extent: WEB_MERCATOR_EXTENT, smoothExtentConstraint: false,
    }),
  });
  const view = chart.getView();
  chartCredits = orderAttributions([...new Set([...RADAR_CREDITS, ...chart.getAllLayers().flatMap((layer) => layer.getAttributions(view))])])
    .filter((credit) => credit !== imprintAttribution);
  const shown = window.lm.getCapability("radar") as RadarCapability | undefined;
  if (shown) radar = new ChartRadar(chart, shown);
  // Read in the picture as drawn, on its side in the apps (lib/sideways.ts).
  followSideways(chart);
  // A click is where the flight starts, nose on the storm most nearly ahead; the plan the reader's from then on.
  chart.on("singleclick", (event) => {
    const [lon, lat] = toLonLat(event.coordinate);
    manual = true;
    change(startedAt(plan, lon, lat, systems.slice(0, OFFERED)));
  });
  frame();
  // Another size, as when the phone is turned: framed for it, unless the reader has moved it.
  chart.on("change:size", () => { if (!viewed) frame(); });
  // Up from the black it was come to through (lib/curtain.ts).
  lift();
});

onDestroy(() => {
  clearInterval(listTimer);
  chart?.setTarget(undefined);
  radar?.destroy();
  radar = null;
  chart?.removeLayer(wash);
  chart?.removeLayer(labels);
  releaseOverlay(wash);
  releaseLabels(labels);
  chart = null;
});

/**
 * Off, with where the storms were ranked from: N in flight goes on down this
 * list. Kept that the reader has flown, and which recorded flight if it was
 * one, for the next to be another.
 */
function takeOff(): void {
  noteTakeoff(when.kind === "storm" ? $historyStorm?.picked?.id ?? null : null);
  ontakeoff({ ...plan, look: { lon: look.lon, lat: look.lat } });
}

function keydown(event: KeyboardEvent): void {
  // The plan's link being shared: the keys are that dialog's.
  if (get(shareDialog)) return;
  if (event.key === "Escape") {
    event.stopPropagation();
    if (full) void closeChart();
    else oncancel();
  } else if (event.key === "Enter" && !(event.target as HTMLElement | null)?.closest("select, button, a")) {
    event.preventDefault();
    takeOff();
  }
}
</script>

<svelte:window on:keydown|capture={keydown} />

<section class="preflight" class:low class:footless={low && !again} aria-label={$_("studio.flight.plan.title")} bind:clientWidth={width} bind:clientHeight={height}>
  <video class="sky" src={still ? undefined : `${SKY}.mp4`} poster={`${SKY}.jpg`} autoplay muted loop playsinline
    disablepictureinpicture aria-hidden="true" tabindex="-1"></video>
  <header>
    <h2 class="title glass glass-pill"><Icon icon={faPlaneDeparture} /> {$_("studio.flight.plan.title")}</h2>
    <p class="brand"><img src={logo} alt="" /><span><b>meteoair</b> <small>by meteocool.com</small></span></p>
    <div class="head-tools">
      <SoundSwitch look="chip" />
      {#if low}
        {@render shareChip()}
        {@render goChip()}
      {/if}
      <!-- On a phone the one way back: the foot has no room for a second. -->
      <CloseDisc label={phone && onback ? $_("studio.flight.plan.back") : null} on:click={oncancel} />
    </div>
  </header>

  <div class="panes">
    <!-- The chart, and under it which storm it is drawn for. -->
    <div class="chart-col">
      <div class="pane chart glass glass-tray">
        <div class="map" bind:this={chartElement} aria-label={$_("studio.flight.plan.chart")} role="application"
          on:pointerdown={() => { viewed = true; }} on:wheel={() => { viewed = true; }}></div>
        {#if phone}
          <!-- On a phone, a look at the chart: the whole of it a way into the larger one. -->
          <button type="button" class="open-chart" on:click={openChart} aria-label={$_("studio.flight.plan.chart_open")}></button>
          <p class="hint">{plan.target ? named(plan.target) : $_("studio.flight.plan.chart_open")}</p>
        {:else}
          <p class="hint">{$_("studio.flight.plan.chart_hint")}</p>
        {/if}
      </div>
      {#if whenOffered}
        <div class="field when glass glass-tray">
          <label for="preflight-when">{$_("studio.flight.plan.when")}</label>
          <div class="when-pick">
            <select id="preflight-when" class:dated={whenAt !== null} value={whenValue} on:change={setDay}>
              <option value="now">{$_("studio.flight.plan.when_now")}</option>
              {#each dayOptions as day (day)}
                <option value={String(day)}>{dayName(day)}</option>
              {/each}
            </select>
            {#if whenAt !== null}
              <input type="time" step="300" min={hhmm(firstMinute)} max={hhmm(lastMinute)} value={whenClock}
                aria-label={$_("studio.flight.plan.when_time")} on:change={setClock} />
            {/if}
            {#if $historyStorm}
              <!-- The history's strongest, one press away rather than among the days; pressed again, the radar's now. -->
              <button type="button" class="chip storm-pick" aria-pressed={when.kind === "storm"} on:click={toggleStorm}>
                <Icon icon={faBolt} /> {$_("studio.flight.plan.when_storm")}
              </button>
            {/if}
          </div>
        </div>
      {/if}
      {#if multiplayerOffered}
        <div class="field multiplayer glass glass-tray">
          <label for="preflight-multiplayer">{$_("studio.flight.plan.multiplayer")}</label>
          <div class="check">
            <input id="preflight-multiplayer" type="checkbox" checked={multiplayerOpen && $multiplayerChosen} disabled={!multiplayerOpen}
              aria-describedby="preflight-multiplayer-note" on:change={(event) => chooseMultiplayer(event.currentTarget.checked)} />
            <p id="preflight-multiplayer-note" class:off={!multiplayerOpen} role="status">
              {$_(multiplayerOpen ? "studio.flight.plan.multiplayer_note"
                : aircraft.multiplayer ? "studio.flight.plan.multiplayer_past" : "studio.flight.plan.multiplayer_alone", { values: { name: aircraft.name } })}
            </p>
          </div>
        </div>
      {/if}
      {#if !phone}
        {@render stormField("preflight-target")}
      {/if}
    </div>

    <div class="pane aircraft glass glass-tray">
      <div class="preview">
        {#key aircraft.id}
          <AircraftPreview aircraft={aircraft.id} label={$_("studio.flight.plan.preview", { values: { name: aircraft.name } })} />
        {/key}
      </div>
      <div class="about">
        <h3>{$_("studio.flight.plan.aircraft")}</h3>
        <div class="choose">
          <Segmented label={$_("studio.flight.plan.aircraft")} compact
            options={AIRCRAFT.map(({ id, short, name }) => ({ value: id, label: short, title: name }))}
            value={aircraft.id} on:change={(event) => fly(event.detail)} />
        </div>
        <p class="name">{aircraft.name} <span>{aircraft.flownBy}</span></p>
        <p class="specs">
          {$_(aircraft.firstFlown ? "studio.flight.plan.specs_first" : "studio.flight.plan.specs", { values: {
            length: numberSaid(aircraft.length, 1), span: numberSaid(aircraft.span, 1), mach: numberSaid(aircraft.cruiseMach ?? 0, 2),
            ceiling: metric ? words.height((aircraft.ceiling ?? 0) / FEET) : flightLevel((aircraft.ceiling ?? 0) / FEET),
            speed: words.speed(aircraft.cruiseKnots / KNOTS),
            first: aircraft.firstFlown ? format(new Date(`${aircraft.firstFlown}T12:00`), "d MMMM yyyy", { locale: getDfnLocale() }) : "",
          } })}
        </p>
      </div>
    </div>

    <!-- The flight, a pane of glass for each of what it asks. -->
    <div class="fields" role="group" aria-label={$_("studio.flight.plan.flight")}>
      <div class="field glass glass-tray">
        <label for="preflight-level">{$_("studio.flight.plan.level")}</label>
        <div class="slider">
          <input id="preflight-level" type="range" use:scrolledOver min={Math.round((aircraft.levels[0] * FEET) / 100)}
            max={Math.round((aircraft.levels[1] * FEET) / 100)} step={levelStep} value={level}
            on:input={(event) => change(levelled(plan, (Number(event.currentTarget.value) * 100) / FEET))} />
          <output for="preflight-level">
            {#if metric}
              <b>{words.height(plan.altitude)}</b>
              <small>{byMach ? flightLevel(plan.altitude) : unitWords("aviation").height(plan.altitude)}</small>
            {:else if byMach}
              <b>{flightLevel(plan.altitude)}</b>
              <small>{words.height(plan.altitude)}</small>
            {:else}
              <b>{words.height(plan.altitude)}</b>
              <small>{unitWords("metric").height(plan.altitude)}</small>
            {/if}
          </output>
        </div>
      </div>

      <div class="field glass glass-tray">
        <label for="preflight-speed">{$_("studio.flight.plan.speed")}</label>
        <div class="slider">
          <!-- Indicated knots, as a crew sets it, which a new level keeps; only the speeds the level allows:
               never one that stalls the wing or tears the surfaces off it. -->
          <input id="preflight-speed" type="range" use:scrolledOver min={Math.round(speeds[0])} max={Math.round(speeds[1])} step={byMach ? 5 : 1} value={knots}
            on:input={(event) => change(atKnots(plan, Number(event.currentTarget.value)))} />
          <output for="preflight-speed">
            <b>{words.speed(knots / KNOTS)}</b>
            <small>{byMach ? `${machSaid} · ` : ""}{metric ? unitWords("aviation").speed(knots / KNOTS) : unitWords("metric").speed(plan.tas)}</small>
          </output>
        </div>
      </div>

      {#if !phone}
        {@render headingField("preflight-heading")}
      {/if}
    </div>

    <div class="pane briefing glass glass-tray">
      <h3>{$_("studio.flight.plan.briefing")}</h3>
      <dl>
        {#each lines as line (line.item)}
          <div>
            <dt>{$_(`studio.flight.plan.brief.${line.item}`)}</dt>
            <dd class:caution={line.caution}>{line.text}</dd>
          </div>
        {/each}
      </dl>
    </div>

    <!-- Owed on every screen, so not in the briefing, which a small one leaves out. Every link opens beside the plan. -->
    <section class="credits" aria-label={$_("studio.flight.licences")}>
      <p>
        {$_("studio.flight.licences_map")} {@html chartCredits.join(" · ")} · <ModelCredit aircraft={aircraft.id} /> ·
        <a href={IMPRINT_DATA} target="_blank" rel="noopener">{$_("studio.flight.licences_data")}</a>
      </p>
      <!-- What the flight is not: said once, here before take-off, not over the flight. -->
      <p class="disclaimer">{$_("studio.flight.keys.disclaimer")}</p>
    </section>
  </div>

  {#snippet stormField(id: string)}
    <div class="field storm glass glass-tray">
      <label for={id}>{$_("studio.flight.plan.target")}</label>
      {#if systems.length}
        <select {id} value={String(target)} on:change={setTarget}>
          {#each systems.slice(0, OFFERED) as system, i (i)}
            <option value={String(i)}>{named(system)}</option>
          {/each}
        </select>
      {:else}
        <span class="value">{$_("studio.flight.clear_sky")}</span>
      {/if}
    </div>
  {/snippet}

  {#snippet headingField(id: string)}
    <!-- Turned by the reader only once the start is theirs (`manual`): until then the nose is on the storm. -->
    <div class="field glass glass-tray" class:auto={!manual}>
      <label for={id}>{$_("studio.flight.plan.heading")}</label>
      <div class="slider">
        <input {id} type="range" use:scrolledOver min="0" max="359" step="1" value={Math.round(plan.heading) % 360} disabled={!manual}
          title={manual ? undefined : $_("studio.flight.plan.heading_auto")}
          on:input={(event) => change(headed(plan, Number(event.currentTarget.value)))} />
        <output for={id}>{String(Math.round(plan.heading) % 360).padStart(3, "0")}°</output>
        {#if manual && plan.target}
          <button type="button" class="chip" disabled={plan.aimed} on:click={() => change(headed(plan, null))}>
            {$_("studio.flight.plan.aim")}
          </button>
        {/if}
      </div>
      {#if !manual}
        <p class="field-note">{$_(phone ? "studio.flight.plan.heading_auto_touch" : "studio.flight.plan.heading_auto")}</p>
      {/if}
    </div>
  {/snippet}

  {#if full}
    <!-- The chart over the whole screen, on a phone: where the flight starts, at which storm, which way. -->
    <div class="chart-full" transition:fade={{ duration: 160 }}>
      <div class="map" bind:this={fullElement} aria-label={$_("studio.flight.plan.chart")} role="application"
        on:pointerdown={() => { viewed = true; }}></div>
      <div class="full-top">
        <p class="hint">{$_("studio.flight.plan.chart_hint_touch")}</p>
        <button type="button" class="chip go" on:click={closeChart}>{$_("studio.flight.plan.chart_done")}</button>
      </div>
      <div class="full-controls">
        {@render stormField("preflight-target-full")}
        {@render headingField("preflight-heading-full")}
      </div>
    </div>
  {/if}

  {#snippet shareChip()}
    {#if $shareAvailable}
      <!-- A link that takes off from this plan, over the weather of whenever it is opened; in a past window, over that window's step. -->
      <button type="button" class="chip glass glass-pill share"
        title={$_($archiveStep === null ? "studio.flight.share.plan_title" : "studio.flight.share.plan_title_past")}
        on:click={(event) => sendLink(
          {
            url: flightLinkUrl(linkOrigin(), {
              ...startOf(plan, systems), ...($archiveStep === null ? {} : { at: $archiveStep }),
            }),
            title: $_("studio.flight.share.title"),
          },
          event.currentTarget, { note: $_($archiveStep === null ? "studio.flight.share.note" : "studio.flight.share.note_past") },
        )}>
        <Icon icon={shareIcon()} /> <span>{$_("studio.flight.share.plan")}</span>
      </button>
    {/if}
  {/snippet}

  {#snippet goChip()}
    <!-- What the flight needs, where it is loading already (a flight asked for again): along the button's foot until it is in. -->
    <button type="button" class="chip go" on:click={takeOff}
      title={$flightLoad.state === "loading" ? $_("studio.flight.page.loading_title", { values: { percent: loadPercent } }) : undefined}>
      <Icon icon={faPlaneDeparture} /> {$_("studio.flight.plan.takeoff")}
      {#if $flightLoad.state === "loading"}
        <span class="load" style:width={`${loadPercent}%`} aria-hidden="true"></span>
      {/if}
    </button>
  {/snippet}

  {#if again || !low}
  <footer>
    {#if again}
      <!-- The plan is a flight flown before, from the map of the flight's own page: said, with the way to a new one. -->
      <p class="again" role="status">
        <Icon icon={faRotateLeft} />
        <span>{$_("studio.flight.plan.again")}</span>
        <button type="button" on:click={fresh}>{$_("studio.flight.plan.again_fresh")}</button>
      </p>
    {/if}
    {#if !low}
      {@render shareChip()}
      {#if phone}
        <!-- The ✕ is the way back there. -->
      {:else if onback}
        <!-- meteocool's own way home, as on the flight's page (components/meteoair/Landing.svelte). -->
        <button type="button" class="chip home" on:click={onback}>
          <Icon icon={faArrowLeft} /><img src={logo} alt="" />{$_("studio.flight.plan.back")}
        </button>
      {:else}
        <button type="button" class="chip glass glass-pill" on:click={oncancel}>{$_("studio.flight.plan.cancel")}</button>
      {/if}
      {@render goChip()}
    {/if}
  </footer>
  {/if}
</section>

<style>
  /* The whole screen: the map behind blurred out of reading, the plan in panes over it. */
  .preflight {
    --gap: clamp(8px, 1.4cqw, 14px);
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: var(--gap);
    box-sizing: border-box;
    --pad-left: max(clamp(10px, 2.4cqw, 32px), calc(var(--mc-safe-left, 0px) + 8px));
    --pad-right: max(clamp(10px, 2.4cqw, 32px), calc(var(--mc-safe-right, 0px) + 8px));
    --pad-top: max(clamp(10px, 2.4cqh, 28px), calc(var(--mc-safe-top, 0px) + 6px));
    --pad-bottom: max(clamp(10px, 2.4cqh, 28px), calc(var(--mc-safe-bottom, 0px) + 8px));
    padding: var(--pad-top) var(--pad-right) var(--pad-bottom) var(--pad-left);
    overflow: hidden;
    background: #0b1018;
    color: var(--mc-text);
    font: 13px/1.35 var(--mc-font);
    pointer-events: auto;
    /* Dark glass whatever the theme: the storm behind it is a dark sky, and a
       light theme's ink and controls on dark panes read as neither. */
    color-scheme: dark;
    --mc-text: #f2f2f7;
    --mc-text-2: rgba(235, 235, 245, 0.72);
    --mc-chrome-text: #ffffff;
    --mc-chrome-text-2: rgba(235, 235, 245, 0.8);
    --mc-chrome-text-3: rgba(235, 235, 245, 0.6);
    --mc-chrome-tint: rgba(255, 255, 255, 0.13);
    --mc-chrome-tint-hover: rgba(255, 255, 255, 0.2);
    --mc-chrome-tint-active: rgba(255, 255, 255, 0.28);
    --mc-chrome-separator: rgba(255, 255, 255, 0.16);
    /* The same for what stands on the sky itself, on no pane: the head's buttons. */
    --mc-tint: var(--mc-chrome-tint);
    --mc-tint-hover: var(--mc-chrome-tint-hover);
    --mc-tint-active: var(--mc-chrome-tint-active);
    --mc-separator: var(--mc-chrome-separator);
    --mc-drawer-edge: rgba(255, 255, 255, 0.12);
    --mc-chrome-hairline: rgba(255, 255, 255, 0.26);
    --mc-chrome-accent: #0a84ff;
    --mc-chrome-accent-strong: #409cff;
    --mc-sheet-card: #3a3f47;
    --mc-glass-fill: rgba(18, 22, 30, 0.56);
    --mc-glass-fill-strong: rgba(18, 22, 30, 0.72);
    --mc-glass-edge: rgba(255, 255, 255, 0.16);
    --mc-glass-highlight: inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 0 0 0.5px rgba(255, 255, 255, 0.1);
    --mc-glass-ring: var(--mc-glass-highlight), 0 2px 10px rgba(0, 0, 0, 0.35);
    --mc-glass-ring-lg: var(--mc-glass-highlight), 0 10px 30px rgba(0, 0, 0, 0.4);
    --mc-glass-backdrop: blur(14px) saturate(1.2);
  }
  /* The storm: under everything, darkened a little and only just softened,
     so it is seen but not read; drawn in close on the cloud, which stands a
     little right of the loop's middle and above it, the sea and the sky
     round it mostly out of the picture. */
  .sky {
    position: absolute;
    inset: 0;
    z-index: -1;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: 53% 46%;
    filter: blur(2px) brightness(0.62) saturate(0.9);
    transform: scale(1.45);
    transform-origin: 53% 46%;
    pointer-events: none;
  }
  .preflight { isolation: isolate; }
  /* The raindrop in the middle, or as near it as what is either side leaves it. */
  header {
    display: grid;
    grid-template-columns: minmax(max-content, 1fr) auto minmax(max-content, 1fr);
    align-items: center;
    gap: 12px;
  }
  header .title { justify-self: start; }
  header .head-tools { justify-self: end; }
  /* meteocool's, in the middle of the plan's head: the raindrop and the name. */
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    color: #fff;
    font: 600 14px/1 var(--mc-font);
    text-shadow: 0 1px 8px rgba(0, 0, 0, 0.45);
  }
  .brand span { display: flex; align-items: baseline; gap: 8px; white-space: nowrap; }
  .brand b { font: 700 23px/1 var(--mc-font); letter-spacing: -0.02em; }
  .brand small { font-size: 14px; color: rgba(235, 235, 245, 0.78); }
  .brand img { width: 38px; height: 38px; filter: drop-shadow(0 1px 4px rgba(0, 0, 0, 0.45)); }
  .title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 9px 16px;
    font: 700 16px/1.2 var(--mc-font);
    white-space: nowrap;
  }
  .title :global(svg) { width: 15px; height: 15px; color: var(--mc-orange); }
  .head-tools { display: flex; align-items: center; gap: 10px; }
  /* In line with the panes under it: a sheet's disc hangs out of its corner on a phone, and there is no sheet here. */
  .head-tools :global(button.edge) { margin: 0; }

  .panes {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(330px, 1fr);
    /* The chart's column, its storm under it, beside the aircraft and the
       fields and as tall as what is left of the screen, the aircraft taking
       up what the fields leave of it; the briefing the
       whole width under them, or, where it would not fit, not at all: the
       plan is not scrolled on a desktop. The credits last. */
    grid-template-rows: minmax(auto, 1fr) auto auto auto;
    grid-template-areas:
      "chart aircraft"
      "chart fields"
      "brief brief"
      "credits credits";
    gap: var(--gap);
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
    /* Out to the screen's sides, for the panes' shadows not to be cut off beside them. */
    margin: calc(-1 * var(--gap)) calc(-1 * var(--pad-right)) calc(-1 * var(--gap)) calc(-1 * var(--pad-left));
    padding: var(--gap) var(--pad-right) var(--gap) var(--pad-left);
    /* Scrolled, what goes under the head or the foot fades out before it. */
    --fade: linear-gradient(to bottom, transparent, #000 var(--gap), #000 calc(100% - var(--fade-foot, var(--gap))), transparent);
    -webkit-mask-image: var(--fade);
    mask-image: var(--fade);
  }
  .pane { box-sizing: border-box; min-width: 0; }
  h3 {
    margin: 0 0 6px;
    color: var(--mc-text-2, inherit);
    font: 700 11px/1.2 var(--mc-font);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .chart-col {
    grid-area: chart;
    display: flex;
    flex-direction: column;
    gap: calc(var(--gap) * 0.75);
    min-width: 0;
  }
  /* What gives way where the column is short is the chart: a field squeezed has the next one over its controls. */
  .chart-col .field { flex: none; }
  .chart {
    flex: 1 1 auto;
    position: relative;
    min-height: 200px;
    overflow: hidden;
    background: #10151b;
  }
  .map { position: absolute; inset: 0; cursor: crosshair; }
  .hint {
    position: absolute;
    left: 10px;
    bottom: 8px;
    margin: 0;
    padding: 4px 9px;
    border-radius: var(--mc-radius-pill);
    background: rgba(5, 7, 10, 0.62);
    color: #f2f4f7;
    font: 600 11px/1.2 var(--mc-font);
    pointer-events: none;
  }

  /* On a phone, the look at the chart is one button into the larger one. */
  .open-chart {
    position: absolute;
    inset: 0;
    z-index: 1;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .open-chart:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -2px; }
  /* The chart over the whole plan, its controls over its foot, clear of a phone's notch and corners. */
  .chart-full {
    position: absolute;
    inset: 0;
    z-index: 5;
    background: #10151b;
  }
  .chart-full .map { cursor: crosshair; }
  .full-top {
    position: absolute;
    top: max(10px, calc(var(--mc-safe-top, 0px) + 6px));
    left: max(10px, calc(var(--mc-safe-left, 0px) + 8px));
    right: max(10px, calc(var(--mc-safe-right, 0px) + 8px));
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    pointer-events: none;
  }
  .full-top .hint { position: static; font-size: 12px; padding: 6px 11px; }
  .full-top .chip { pointer-events: auto; height: 40px; padding: 0 22px; font-size: 13px; }
  .full-controls {
    position: absolute;
    left: max(10px, calc(var(--mc-safe-left, 0px) + 8px));
    right: max(10px, calc(var(--mc-safe-right, 0px) + 8px));
    bottom: max(10px, calc(var(--mc-safe-bottom, 0px) + 8px));
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 8px;
  }
  .full-controls .field { background: rgba(10, 14, 20, 0.82); }
  /* The heading while the nose is on the storm: shown, not turned, with how to make it the reader's. */
  .field-note {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--mc-text-2);
    font-size: 11.5px;
    line-height: 1.35;
  }
  .field.auto .slider input { opacity: 0.45; }

  .aircraft {
    grid-area: aircraft;
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    padding: 10px;
  }
  .preview {
    position: relative;
    height: 132px;
    border-radius: calc(var(--mc-radius-tray) - 6px);
    overflow: hidden;
    background: linear-gradient(#2c66b8, #9fc4e8 78%, #d7e6f4);
  }
  /* Out of the pane's own measure, which it would otherwise grow by its pixels. */
  .preview :global(canvas) { position: absolute; inset: 0; }
  .choose { display: flex; margin: 0 0 8px; }
  .name { margin: 0; font: 700 15px/1.25 var(--mc-font); }
  .name span { display: block; font-weight: 600; color: var(--mc-text-2, inherit); }
  .specs { margin: 6px 0 0; font-size: 12px; color: var(--mc-text-2, inherit); }

  .fields {
    grid-area: fields;
    align-self: start;
    display: flex;
    flex-direction: column;
    gap: calc(var(--gap) * 0.75);
    min-width: 0;
  }
  .field {
    display: grid;
    grid-template-columns: 88px minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    min-height: 50px;
    box-sizing: border-box;
    padding: 8px 12px 8px 16px;
  }
  .field > label { font-weight: 700; }
  .field .value { color: var(--mc-text-2, inherit); }
  select {
    min-width: 0;
    height: var(--mc-pill-h);
    padding: 0 8px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
    color: var(--mc-text);
    font: 600 12px/1 var(--mc-font);
  }
  .when-pick { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }
  /* First to what room there is, and as wide as its longest words, which are now's: on a day it need not be. */
  .when-pick select { flex: 100 1 auto; }
  .when-pick select.dated { flex-basis: 100px; }
  /* Named beside its first row, where the storm's button has gone under it. */
  .field.when { --pick-h: var(--mc-pill-h); align-items: start; }
  .field.when > label { line-height: var(--pick-h); }
  .storm-pick { flex: none; }
  .storm-pick[aria-pressed="true"],
  .storm-pick[aria-pressed="true"]:hover { background: var(--mc-orange); color: #1a1205; }
  .when-pick input {
    flex: none;
    height: var(--mc-pill-h);
    box-sizing: border-box;
    padding: 0 10px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
    color: var(--mc-text);
    font: 600 12px/1 var(--mc-font);
    font-variant-numeric: tabular-nums;
  }
  .check { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .check input { flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--mc-orange); cursor: pointer; }
  .check input:disabled { cursor: default; }
  .check p { margin: 0; color: var(--mc-text-2, inherit); font-size: 12px; line-height: 1.35; }
  /* Off because of when it is flown: said in the briefing's colour for a caution. */
  .check p.off { color: #ffb340; }
  .slider {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  /* A height of its own: the page's stylesheet takes every range's away (global.css), which leaves the thumb with no track. */
  .slider input { flex: 1; min-width: 60px; height: 24px; accent-color: var(--mc-orange); }
  .slider output {
    display: grid;
    justify-items: end;
    gap: 3px;
    /* The widest said beside any of them, for the sliders to be one length. */
    min-width: 100px;
    font: 600 12px/1 var(--mc-font);
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }
  .slider output b { font-weight: 700; font-size: 13px; }
  .slider output small { color: var(--mc-text-2); font-size: 11px; font-weight: 600; }
  /* The way back onto the storm: never squeezed below its words. */
  .slider .chip { flex: none; }

  /* The briefing: the crew's printout, dark glass whatever the theme. */
  .briefing {
    grid-area: brief;
    padding: 12px 16px;
    background: rgba(5, 7, 10, 0.7);
    color: #dfe5ec;
  }
  .briefing h3 { color: #9aa3ad; }
  .briefing dl {
    margin: 0;
    column-gap: 40px;
    font: 12px/1.45 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  }
  .briefing dl > div {
    display: grid;
    grid-template-columns: 9ch minmax(0, 1fr);
    gap: 14px;
    padding: 1.5px 0;
    break-inside: avoid;
  }
  .briefing dt { color: #7fd4e4; }
  .briefing dd { margin: 0; }
  .briefing dd.caution { color: #ffb340; }
  /* The credits: small print on the sky, as a map's are on the map. */
  .credits {
    grid-area: credits;
    min-width: 0;
    padding: 0 6px;
    color: rgba(235, 235, 245, 0.78);
    font: 500 10.5px/1.4 var(--mc-font);
    text-shadow: 0 0 3px rgba(0, 0, 0, 0.85), 0 1px 2px rgba(0, 0, 0, 0.7);
  }
  .credits p { margin: 0; }
  .credits .disclaimer { margin-top: 3px; }
  .credits :global(a) { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .credits :global(a:focus-visible) { outline: 2px solid #fff; outline-offset: 2px; }

  footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: var(--mc-pill-h);
    box-sizing: border-box;
    padding: 0 12px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-tint);
    color: var(--mc-text);
    font: 600 12px/1 var(--mc-font);
    white-space: nowrap;
    cursor: pointer;
  }
  .chip.glass { background: var(--mc-glass-fill); border: 1px solid var(--mc-glass-edge); }
  .chip:hover { background: var(--mc-tint-hover); }
  .chip.glass:hover { background: color-mix(in srgb, var(--mc-glass-fill) 80%, var(--mc-text) 8%); }
  .chip:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  .chip:disabled { cursor: default; opacity: 0.45; }
  .chip :global(svg) { width: 12px; height: 12px; }
  footer .chip { height: 40px; padding: 0 18px; font-size: 13px; }
  /* A flight flown again: said at the foot, left of the ways off, in the colour its track is drawn in. */
  .again {
    display: flex;
    align-items: center;
    gap: 9px;
    flex: 1 1 240px;
    min-width: 0;
    margin: 0 auto 0 0;
    color: rgba(244, 246, 248, 0.86);
    font: 500 12.5px/1.35 var(--mc-font);
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  }
  .again :global(svg) { flex: none; width: 13px; height: 13px; color: #ff4fd8; }
  .again button {
    flex: none;
    padding: 0;
    border: 0;
    background: none;
    color: #fff;
    font: inherit;
    font-weight: 650;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .again button:focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
  .chip.go { position: relative; overflow: hidden; padding: 0 24px; background: var(--mc-orange); color: #1a1205; box-shadow: 0 6px 20px rgba(0, 0, 0, 0.3); }
  .chip.go .load {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 3px;
    background: rgba(26, 18, 5, 0.55);
    transition: width 0.2s ease;
  }
  .chip.go:hover { background: color-mix(in srgb, var(--mc-orange) 88%, #fff); }
  .chip.home {
    gap: 8px;
    padding: 0 18px 0 14px;
    background: #0a84ff;
    color: #fff;
    box-shadow: 0 6px 20px rgba(10, 132, 255, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.28);
    transition: transform 0.12s ease, background-color 0.12s ease;
  }
  .chip.home img { width: 24px; height: 24px; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.3)); }
  .chip.home:hover { background: #409cff; transform: translateY(-1px); }
  .chip.home:active { transform: translateY(0) scale(0.98); }
  .chip.home:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }

  /* Its glow, a halo behind it that breathes: slowly, and barely. */
  .chip.home { position: relative; isolation: isolate; }
  .chip.home::before {
    content: "";
    position: absolute;
    inset: -4px;
    z-index: -1;
    border-radius: inherit;
    background: #0a84ff;
    filter: blur(14px);
    opacity: 0.42;
    pointer-events: none;
    animation: home-breathe 5.2s ease-in-out infinite alternate;
  }
  @keyframes home-breathe {
    from { opacity: 0.3; transform: scale(0.97); }
    to { opacity: 0.55; transform: scale(1.03); }
  }
  @media (prefers-reduced-motion: reduce) {
    .chip.home::before { animation: none; }
  }

  /* The chart beside it: the aircraft as tall as its pane, which takes up what the chart's column is the taller by. */
  @container mc-frame (min-width: 901px) and (min-height: 561px) {
    .preview { align-self: stretch; height: auto; min-height: 132px; }
  }
  /* Tall: the aircraft over what is said of it, as wide as its pane. */
  @container mc-frame (min-width: 901px) and (min-height: 1000px) {
    .aircraft { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; }
  }
  /* Wide: the briefing in two columns, in half the height. */
  @container mc-frame (min-width: 1200px) {
    .briefing dl { columns: 2; }
  }
  /* Too short for the briefing under the rest without scrolling: none. */
  @container mc-frame (min-width: 901px) and (max-width: 1199px) and (max-height: 860px) {
    .briefing { display: none; }
  }
  @container mc-frame (min-width: 1200px) and (max-height: 750px) {
    .briefing { display: none; }
  }
  /* Narrower: one column, scrolled, the way off always at its foot. */
  @container mc-frame (max-width: 900px) {
    .panes {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto;
      grid-template-areas: "chart" "aircraft" "fields" "brief" "credits";
    }
    .chart { min-height: 260px; }
  }
  @container mc-frame (max-width: 760px) {
    .brand small { display: none; }
  }
  @container mc-frame (max-width: 560px) {
    .brand span { display: none; }
    header { gap: 8px; }
  }
  @container mc-frame (max-width: 350px) {
    .brand { display: none; }
    header { grid-template-columns: minmax(0, 1fr) auto; }
  }
  /* A phone on its side is wide enough for the chart beside the rest again,
     which leaves a thumb somewhere to scroll the plan by that is not the chart.
     The chart's column is as tall as what is seen of the plan, or as its fields
     need, scrolled with the rest then. */
  @container mc-frame (min-width: 560px) and (max-height: 560px) {
    .panes {
      /* Measured, for the chart to be as tall as what is seen of it. */
      container: plan-panes / size;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
      grid-template-rows: auto auto auto;
      grid-template-areas: "chart aircraft" "chart fields" "chart credits";
    }
    .chart-col { align-self: start; gap: 8px; min-height: 100cqh; }
    .chart { min-height: 90px; }
    .aircraft { padding: 8px; gap: 10px; }
    .field { grid-template-columns: 64px minmax(0, 1fr); gap: 8px; min-height: 44px; padding: 6px 10px 6px 12px; }
    /* A longer name than the others' column is wide. */
    .field.multiplayer, .field.when { grid-template-columns: auto minmax(0, 1fr); gap: 12px; }
    .slider { gap: 8px; }
    .slider input { min-width: 40px; }
    .chip.storm-pick { flex: 1 1 auto; min-width: 0; padding: 0 8px; }
  }
  @container mc-frame (max-height: 560px) {
    .preview { height: 96px; }
    .title { padding: 7px 14px; font-size: 14px; }
  }
  /* On its side with nothing at its foot: what is there on a taller screen is in the head, and the plan goes on to the
     screen's own edge, its last pane clear of a phone's bar. */
  .low .brand small { display: none; }
  .low .head-tools .share { width: 40px; height: 40px; padding: 0; }
  .low .head-tools .share span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .low .head-tools .go { height: 40px; padding: 0 20px; font-size: 13px; }
  .footless { grid-template-rows: auto minmax(0, 1fr); }
  .footless .panes { --fade-foot: 0px; margin-bottom: calc(-1 * var(--pad-bottom)); padding-bottom: var(--pad-bottom); }
  @container mc-frame (max-width: 640px) {
    .low .brand span { display: none; }
  }
  /* A phone, either way up: no room to read a briefing in, and the plan says it all already. */
  @container mc-frame (max-width: 480px) or (max-height: 560px) {
    .briefing { display: none; }
  }
  /* Under a finger, what is pressed is a finger's size. */
  @media (pointer: coarse) {
    .chip, select, .when-pick input { height: 40px; }
    .chip { padding: 0 16px; font-size: 13px; }
    .chip.go { padding: 0 22px; }
    .slider input { height: 32px; }
    .field.when { --pick-h: 40px; }
    .head-tools :global(button.edge) { width: 40px; height: 40px; }
  }
  /* A phone held upright: a field's name over its control, and the numbers beside a slider take less of its row. */
  @container mc-frame (max-width: 480px) {
    .field { grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 10px 14px; }
    .field.when > label { line-height: inherit; }
    .chip.storm-pick { flex: 1 1 auto; min-width: 0; padding: 0 8px; }
    .slider { flex-wrap: wrap; row-gap: 2px; }
    .aircraft { grid-template-columns: minmax(0, 1fr); }
    /* One row of it: the way off the larger, and what is said of a flight flown again over them. */
    footer { flex-wrap: wrap; }
    footer .chip { flex: 1 1 0; padding: 0 12px; }
    footer .chip.go { flex-grow: 2; }
    footer .again { flex-basis: 100%; }
  }
</style>
