<script lang="ts">
/**
 * The flight deck: what is drawn over the 3D map while the reader flies
 * (lib/studio/flight). In place of Studio's panel and timeline.
 *
 * The aircraft itself is the map's to draw (layers/aircraftLayer.ts): its
 * cockpit round the eye, or all of it from outside. This is what goes over
 * that: a few readouts in the corners, the warnings, the keys, and the
 * surface the mouse turns the eye by. V steps through the cockpit, the view
 * from outside, and a clean one with no aircraft and next to nothing over
 * it: the pins of the storms, the clouds and the other aircraft, which can
 * be picked there as anywhere, and a faint way to the settings.
 *
 * The cockpit's screens and lights are drawn here (cockpitScreens.ts), each
 * onto a canvas that the map stretches over its place on the model.
 *
 * Everything that moves each frame is drawn from the pilot's telemetry in a
 * callback (`Pilot.onFrame`), straight onto canvases and element styles;
 * the markup follows only `flightStatus`, which changes now and then.
 */
import { onDestroy, onMount } from "svelte";
import { format } from "date-fns";
import { _ } from "svelte-i18n";
import { faRightFromBracket } from "@fortawesome/free-solid-svg-icons/faRightFromBracket";
import { faQuestion } from "@fortawesome/free-solid-svg-icons/faQuestion";
import { faEye } from "@fortawesome/free-solid-svg-icons/faEye";
import { faGear } from "@fortawesome/free-solid-svg-icons/faGear";
import { faExpand } from "@fortawesome/free-solid-svg-icons/faExpand";
import { faCompress } from "@fortawesome/free-solid-svg-icons/faCompress";
import { faRotateLeft } from "@fortawesome/free-solid-svg-icons/faRotateLeft";
import { faRotateRight } from "@fortawesome/free-solid-svg-icons/faRotateRight";
import { faChevronDown } from "@fortawesome/free-solid-svg-icons/faChevronDown";
import { faChevronUp } from "@fortawesome/free-solid-svg-icons/faChevronUp";
import { faSatelliteDish } from "@fortawesome/free-solid-svg-icons/faSatelliteDish";
import { FEATURES } from "../../../features";
import getDfnLocale from "../../../locale/locale";
import { CUT_PUSH_KM, CUT_TURN_STEP } from "../../../lib/studio/flight/cut";
import { dbzColour } from "../../../lib/cellVolume";
import { STYLE_FIELD } from "../../../lib/cloudStyle";
import { radarColormap } from "../../../stores";
import Icon from "../../Icon.svelte";
import FlightCues from "./FlightCues.svelte";
import FlightKeys from "./FlightKeys.svelte";
import AwayPauseOption from "./AwayPauseOption.svelte";
import ModelCredit from "./ModelCredit.svelte";
import FlightSettings from "./FlightSettings.svelte";
import TouchControls from "./TouchControls.svelte";
import FlightMinimap from "./FlightMinimap.svelte";
import { FlightMap } from "./flightMap";
import FlightHorizon from "./FlightHorizon.svelte";
import FlightProfile from "./FlightProfile.svelte";
import FlightQuick from "./FlightQuick.svelte";
import FlightWhenWhere from "./FlightWhenWhere.svelte";
import CloudCard from "./CloudCard.svelte";
import PauseBanner from "./PauseBanner.svelte";
import CloseDisc from "../../CloseDisc.svelte";
import logo from "../../../assets/logo.svg";
import Segmented from "../../Segmented.svelte";
import type { InspectMode } from "../../../lib/studio/director";
import { radarColour } from "./instruments";
import { CockpitScreens } from "./cockpitScreens";
import { cloudsTime } from "../../../stores";
import { MARKS_SHOWN } from "../../../lib/studio/flight/marks";
import { CLOUD_MARKS_SHOWN, cloudName } from "../../../lib/studio/flight/cloudMarks";
import { CLOUD_SORTS } from "../../../lib/studio/flight/cloudPick";
import { overCloseUp } from "../../../lib/studio/flight/airspace/shared";
import { RAYS_MOST } from "../../../lib/studio/flight/radarRays";
import { SPINS_SHOWN } from "../../../lib/studio/flight/windView";
import { flightSettings } from "../../../lib/studio/flight/settings";
import { levelOf, numberSaid, unitWords } from "../../../lib/studio/flight/units";
import { bubbleShare } from "../../../lib/studio/flight/bubble";
import { velocityGradient } from "../../../lib/volumeVelocity";
import type { Box } from "../../../lib/studio/flight/boxes";
import { drawRays } from "./rays";
import { drawScale } from "./stormScale";
import { cameraStrip } from "../../../lib/studio/flight/cameraStrip";
import type { CameraStrip } from "../../../lib/studio/flight/cameraStrip";
import { spread, writtenM } from "../../../lib/studio/flight/stormScale";
import { drawTilts } from "./tilts";
import type { Pilot, Telemetry } from "../../../lib/studio/flight/pilot";
import { kindOf, masterLights } from "../../../lib/studio/flight/alarms";
import type { CockpitPick } from "../../../lib/studio/flight/cockpit";
import type { SeenCloud } from "../../../lib/studio/flight/cloudPick";
import { flightStatus, studioFlightOnly } from "../../../lib/studio/store";
import { fullscreen, fullscreenSupported } from "../../../lib/fullscreen";
import { shareAvailable, shareIcon } from "../../../lib/shareSupport";
import { flightMuted } from "../../../lib/studio/flight/sound";
import MusicIcon from "./MusicIcon.svelte";
import { touchCapable, touchControls } from "../../../lib/studio/flight/touch";
import { frameBox, frameDelta, pointWithin } from "../../../lib/sideways";
import { isHandheld } from "../../../lib/gpuBudget";
import type { BoardDeck } from "./board/meteoairBoard";

export let pilot: Pilot;
/** The credits the map shows, which the deck shows in its place. */
export let credits: () => string;
/** Send the link to this flight's start, from the control asked with; none where there is no way to. */
export let share: ((anchor: Element | null) => void) | null = null;
/** Whether ending the flight goes back to the map it was asked from ("Fly from here"), not to Studio or the plan. */
export let endsOnMap = false;
/** The flight on meteoair's board, for a flight that is on one (board/meteoairBoard.ts): its parts of the deck come with it. */
export let board: BoardDeck | null = null;

/** Whether the aircraft has a flight deck (lib/studio/flight/aircraft.ts): one without is flown by its speed and height alone, with no gear or flaps to show. */
const { deck: flightDeck } = pilot.craft;
/* The cockpit's screens and lights: never in the page, only on the model. */
const cockpit = flightDeck ? new CockpitScreens() : null;
if (cockpit) pilot.setScreens(cockpit.screens);
/* The radar's frames on the ground, which the navigation display paints: asked for by the screens, once a second. */
const radarTiles = () => pilot.radarTiles();

let fade: HTMLDivElement | null = null;
/* The map of the flight, which the view from outside has, where there is no navigation display to look at, and a seat without one. */
let minimap: FlightMinimap | null = null;
/* What is on it, followed in every view: the first officer's tablet shows the same map. */
const flightMap = new FlightMap(pilot);
/* Which way is up, from outside, beside the map: a seat on a flight deck has its own on the panel. */
let horizon: FlightHorizon | null = null;
let profile: FlightProfile | null = null;
let throttle: HTMLOutputElement | null = null;
/* The storms marked in the view (lib/studio/flight/marks.ts): as many labels
   as the view ever carries, each put where its storm is every frame, and
   out of sight where there is none for it. */
const MARKS = Array.from({ length: MARKS_SHOWN }, (_unused, index) => index);
/*
 * What a pilot's card (board/TrafficLabels.svelte) and a cloud's
 * (CloudCard.svelte) keep clear of: the readouts, the buttons, the cards and
 * the alerts, the bar a storm is looked into with, the chart and the
 * horizon, and under a finger the controls.
 */
const KEEP_CLEAR = [
  ".readouts > div", ":scope > .when-where", ".corner > *", ".muted", ".inspect", ".outflow-set", ".quick", ".popups > *", ".landing", ".credits", ".rec", "section.settings", ".faint",
  ":scope > .flight-minimap", ":scope > .flight-horizon", ":scope > .flight-profile", ".touch .left > *", ".touch .stick", ".touch .strip", ".touch .handle", ".touch .said",
].join(", ");
let marks: Array<HTMLElement | null> = MARKS.map(() => null);
/* And the satellite's clouds marked in it (lib/studio/flight/cloudMarks.ts), the same way. */
const CLOUD_MARKS = Array.from({ length: CLOUD_MARKS_SHOWN }, (_unused, index) => index);
let cloudMarks: Array<HTMLElement | null> = CLOUD_MARKS.map(() => null);
/* The beams from the radars that saw the storm looked into, or from the satellite that saw the cloud picked (./rays.ts), and a label at each one's far end. */
let rays: HTMLCanvasElement | null = null;
const RADARS = Array.from({ length: RAYS_MOST }, (_unused, index) => index);
let radars: Array<HTMLElement | null> = RADARS.map(() => null);
let beamsDrawn = false;
/* The tour of a radar's tilts (lib/studio/flight/tiltTour.ts): its beam and the ladder of its tilts, drawn over the view (./tilts.ts). */
let tilts: HTMLCanvasElement | null = null;
let tourDrawn = false;
/* The rotation found in a storm looked into by its wind (lib/studio/flight/windView.ts): a turning ring where each is, and what was measured of it. */
const SPINS = Array.from({ length: SPINS_SHOWN }, (_unused, index) => index);
let spins: Array<HTMLElement | null> = SPINS.map(() => null);
/* The scale of heights beside a storm cut open, with its echo tops flagged (./stormScale.ts). */
let scale: HTMLCanvasElement | null = null;
let scaleDrawn = false;
let scaleFont = "";
/* The wind's colours, toward the radar on the left: beside what they mean, in the chooser. */
const WIND_RAMP = velocityGradient();
/* Whether the settings are up, docked at the side of the view (FlightSettings.svelte). */
let settingsOpen = false;
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
/** The ways of looking into a marked storm, as the chooser offers them. */
const INSPECT: InspectMode[] = ["cut", "peel", "wind", "xray"];
/** The bubble round the aircraft is one of the ways too, and one is on at a time. */
type LookMode = InspectMode | "bubble";

/** The peel slider's track while the storm is coloured by its wind, whose colours say nothing of how far it is peeled: fainter to fuller. */
const WIND_PEEL_TRACK = "linear-gradient(to right, rgba(255, 255, 255, 0.25), rgba(255, 255, 255, 0.8))";

/** The peel slider's track: the radar's colours from the faintest echo a peeled storm shows to its core, which a full peel leaves. */
function peelTrack(coreDbz: number, colormap: string): string {
  const floor = STYLE_FIELD.cloud.floor;
  const top = Math.max(coreDbz, floor);
  return `linear-gradient(to right, ${Array.from({ length: 10 }, (_unused, i) => {
    const [r, g, b] = dbzColour(floor + ((top - floor) * i) / 9, colormap);
    return `rgb(${r}, ${g}, ${b}) ${(i / 9) * 100}%`;
  }).join(", ")})`;
}

/**
 * Whether a label that far left, up, right and down of a point of the view
 * (CSS pixels) is over the close-up of a pilot picked (board/TrafficLabels.svelte):
 * the view is drawn there, and nothing of the page's may show over it.
 */
function overPicture(x: number, y: number, left: number, up: number, right: number, down: number, width: number, height: number): boolean {
  const closeUp = board?.traffic.closeUp;
  return Boolean(closeUp && overCloseUp(closeUp, x - left / width, y - up / height, x + right / width, y + down / height));
}

/** What the view's readouts are written in: the reader's units (lib/studio/flight/units.ts). */
$: words = unitWords($flightSettings.units);
/** A distance, metres: for an aircraft a storm's length from where it is going, to the tenth. */
const miles = (metres: number) => words.distance(metres, flightDeck ? 0 : 18_520);

/** The size of what the marks lie over, kept as it changes: asked for between two marks, it has the page laid out anew for each. */
let marksWidth = 0;
let marksHeight = 0;

/** Put a mark where it is in the view, or out of sight where there is none for it or a picture is over it; false for that. */
function placeMark(element: HTMLElement, seen: { x: number; y: number; distance: number } | undefined, picked: boolean): boolean {
  if (!seen || overPicture(seen.x, seen.y, 6, 8, 170, 48, marksWidth, marksHeight)) {
    if (element.style.opacity !== "0") {
      element.style.opacity = "0";
      element.style.pointerEvents = "none";
    }
    return false;
  }
  element.style.pointerEvents = "auto";
  element.style.transform = `translate(${(seen.x * marksWidth).toFixed(1)}px, ${(seen.y * marksHeight).toFixed(1)}px)`;
  // Fainter the further off: the near ones are the ones to read.
  element.style.opacity = picked ? "1" : (0.92 - 0.5 * Math.min(1, seen.distance / 220_000)).toFixed(2);
  element.classList.toggle("inspected", picked);
  return true;
}

/** A height, metres, as tops are written: a flight level, or kilometres. */
const level = (metres: number) => words.level(metres);

function drawMarks(telemetry: Telemetry): void {
  marks.forEach((element, index) => {
    const seen = telemetry.marks[index];
    if (!element || !placeMark(element, seen, seen?.inspected)) return;
    const { mark } = seen;
    element.classList.toggle("target", seen.target);
    element.style.setProperty("--mark", radarColour(mark.peakDbz) ?? "#fff");
    const [name, detail] = element.querySelectorAll("span");
    write(name as HTMLElement, `${Math.round(mark.peakDbz)} dBZ${mark.hail ? ` · ${hail}` : ""}`);
    const parts = [miles(seen.distance)];
    if (mark.top !== null) parts.push(`${tops} ${level(mark.top)}`);
    if (mark.strikes) parts.push(`⚡ ${mark.strikes}`);
    if (mark.heading !== null && mark.speed !== null && mark.speed > 1) {
      // A storm is said by where it goes, as its motion on the map is.
      parts.push(`${COMPASS[Math.round(mark.heading / 45) % 8]} ${words.speed(mark.speed)}`);
    }
    write(detail as HTMLElement, parts.join(" · "));
  });
  cloudMarks.forEach((element, index) => {
    const seen = telemetry.cloudMarks[index];
    if (!element || !placeMark(element, seen, seen?.picked)) return;
    const { cloud } = seen.mark;
    const [name, detail] = element.querySelectorAll("span");
    write(name as HTMLElement, cloudNames[cloudName(cloud)]);
    write(detail as HTMLElement, `${miles(seen.distance)}${cloud.topM === null ? "" : ` · ${tops} ${level(cloud.topM)}`}`);
  });
}

/** Pick one of the clouds marked, or let go of it: the beam from its satellite comes down to it, and its card is beside it. */
function pickCloudMark(index: number): void {
  const seen = pilot.telemetry.cloudMarks[index];
  const cloud = pilot.pickCloudMark(index);
  if (!seen || !cloud) {
    pickedCloud = null;
    return;
  }
  // Under the mark's own two lines, and off them wherever it goes.
  const [x, y] = [seen.x * marksWidth, seen.y * marksHeight];
  pickedCloud = { ...cloud, x, y: y + 12, own: { left: x - 12, top: y - 18, width: 160, height: 36 } };
}

/** The beam to the cloud picked, as boxes along it: what its card keeps off (CloudCard.svelte). */
function beamBoxes(): Box[] {
  const { rays: drawn } = pilot.telemetry;
  if (drawn?.to !== "cloud") return [];
  return drawn.beams.flatMap(({ runs }) => runs.flat()).map(({ x, y }) => ({ left: x * marksWidth - 4, top: y * marksHeight - 4, width: 8, height: 8 }));
}

/**
 * The beams to the storm looked into or the cloud picked, and the names of
 * the radars or the satellite at their far ends. The beams end on the mark's
 * own shape, which is measured off its label rather than worked out, since
 * the label's layout puts it there.
 */
function drawBeams(telemetry: Telemetry): void {
  // Nothing to do while nothing is looked into, once the last beams have been cleared away.
  if (!rays || (!telemetry.rays && !beamsDrawn)) return;
  beamsDrawn = telemetry.rays !== null;
  // Out of the page while it is empty: a canvas the size of the view is laid over the map every frame, drawn on or not.
  rays.hidden = !beamsDrawn;
  const box = frameBox(rays);
  const toCloud = telemetry.rays?.to === "cloud";
  const index = toCloud ? telemetry.cloudMarks.findIndex((one) => one.picked) : telemetry.marks.findIndex((one) => one.inspected);
  const seen = (toCloud ? telemetry.cloudMarks : telemetry.marks)[index];
  const point = index >= 0 ? (toCloud ? cloudMarks : marks)[index]?.querySelector("i") : null;
  const shape = point ? frameBox(point) : null;
  const diamond = shape ? { x: shape.left + shape.width / 2 - box.left, y: shape.top + shape.height / 2 - box.top } : null;
  const anchor = seen ? { x: seen.x * box.width, y: seen.y * box.height } : null;
  drawRays(rays, telemetry.rays, telemetry.time, diamond, anchor);
  // Not over the close-up of a pilot picked: the view is drawn there.
  const closeUp = board?.traffic.closeUp;
  if (closeUp && closeUp.id !== null && closeUp.rect.w > 0) {
    rays.getContext("2d")?.clearRect(closeUp.rect.x * box.width, closeUp.rect.y * box.height, closeUp.rect.w * box.width, closeUp.rect.h * box.height);
  }
  const beams = telemetry.rays?.beams ?? [];
  const grown = telemetry.rays ? telemetry.rays.still || telemetry.time - telemetry.rays.since > 0.9 : false;
  radars.forEach((element, slot) => {
    if (!element) return;
    const beam = beams[slot];
    if (!beam?.dish || !grown || overPicture(beam.dish.x, beam.dish.y, 4, 6, 130, 26, box.width, box.height)) {
      if (element.style.opacity !== "0") element.style.opacity = "0";
      return;
    }
    const { from } = beam;
    element.style.opacity = (0.55 + 0.45 * from.strength).toFixed(2);
    element.style.transform = `translate(${(beam.dish.x * box.width).toFixed(1)}px, ${(beam.dish.y * box.height).toFixed(1)}px)`;
    const [name, detail] = element.querySelectorAll("span");
    write(name as HTMLElement, from.name);
    write(detail as HTMLElement, "beamKm" in from
      ? rayDetail(words.distance(from.distanceKm * 1000), level(from.beamKm * 1000))
      : satelliteDetail(numberSaid(from.distanceKm), Math.round(from.elevation)));
  });
}

/** A tilt's angle, and a height on its beam, as the tour writes them: radars are read in degrees and kilometres. */
const tiltAngle = (deg: number) => `${numberSaid(deg, 1)}°`;
const beamKm = (metres: number) => numberSaid(Math.max(metres, 0) / 1000, 1);

/** The tour of a radar's tilts, while the eye is at that radar: cleared once when it is left. */
function drawTour(telemetry: Telemetry): void {
  if (!tilts || (!telemetry.tilts && !tourDrawn)) return;
  tourDrawn = telemetry.tilts !== null;
  tilts.hidden = !tourDrawn;
  drawTilts(tilts, telemetry.tilts, tiltAngle);
}

/**
 * What a radar's scan misses of the storm, as the tour's bar lists it; and
 * apart from that, what is over the highest tilt of a scan that may go on
 * higher, which is not known to be missed.
 */
function tourGaps(gaps: Array<{ kind: "under" | "between" | "over"; lowM: number; highM: number }>, partial: boolean): { missed: string | null; unlisted: string | null } {
  const beyond = partial ? gaps.find((gap) => gap.kind === "over") : undefined;
  const said = gaps.filter((gap) => gap !== beyond)
    .map((gap) => $_(`studio.flight.tilts.gap_${gap.kind}`, { values: { low: beamKm(gap.lowM), high: beamKm(gap.highM) } }));
  return {
    missed: said.length ? $_("studio.flight.tilts.missed", { values: { gaps: said.join(", ") } }) : beyond ? null : $_("studio.flight.tilts.missed_none"),
    unlisted: beyond ? $_("studio.flight.tilts.gap_unlisted", { values: { low: beamKm(beyond.lowM) } }) : null,
  };
}

/** The rotations marked in the storm looked into by its wind, each a ring where it is with how fast it turns and between which heights. */
function drawSpins(telemetry: Telemetry): void {
  spins.forEach((element, slot) => {
    if (!element) return;
    const seen = telemetry.spins[slot];
    if (!seen || overPicture(seen.x, seen.y, 10, 10, 130, 26, marksWidth, marksHeight)) {
      if (element.style.opacity !== "0") element.style.opacity = "0";
      return;
    }
    element.style.opacity = "1";
    element.style.transform = `translate(${(seen.x * marksWidth).toFixed(1)}px, ${(seen.y * marksHeight).toFixed(1)}px)`;
    const { spin } = seen;
    const [name, detail] = element.querySelectorAll("span");
    write(name as HTMLElement, spin.vrot === null ? rotation : `${rotation} · ${Math.round(spin.vrot)} m/s`);
    write(detail as HTMLElement, spin.highM > spin.lowM ? `${level(spin.lowM)}–${level(spin.highM)}` : level(spin.lowM));
  });
}

/** The scale beside the storm cut open: its heights in the reader's units, as every other height here is. */
function drawStormScale(telemetry: Telemetry): void {
  // Nothing to do while no storm is cut open, once the last scale has been cleared away.
  if (!scale || (!telemetry.scale && !scaleDrawn)) return;
  scaleDrawn = telemetry.scale !== null;
  // Out of the page while it is empty, as the beams' canvas is.
  scale.hidden = !scaleDrawn;
  scaleFont ||= getComputedStyle(scale).fontFamily;
  // Finer here, and rounded first, so that the 50 dBZ top, the freezing level and the gap between them agree as written.
  const written = (metres: number) => words.fineLevel(writtenM(metres, $flightSettings.units));
  drawScale(scale, telemetry.scale, {
    level, top: (dbz, metres) => `${dbz} dBZ · ${written(metres)}`, freezing: (metres) => `0 °C · ${written(metres)}`, gap: words.gap, font: scaleFont,
  }, spread);
  // Not over the close-up of a pilot picked: the view is drawn there.
  const closeUp = board?.traffic.closeUp;
  if (closeUp && closeUp.id !== null && closeUp.rect.w > 0) {
    const box = frameBox(scale);
    scale.getContext("2d")?.clearRect(closeUp.rect.x * box.width, closeUp.rect.y * box.height, closeUp.rect.w * box.width, closeUp.rect.h * box.height);
  }
}

/** Whether the browser puts a page over the whole screen: the disc beside the way out. */
const canFullscreen = fullscreenSupported();

let readouts: Record<
  "speed" | "altitude" | "heading" | "air" | "frames" | "radio" | "rolled" | "score" | "best", HTMLElement | null
> = {
  speed: null, altitude: null, heading: null, air: null, frames: null, radio: null, rolled: null, score: null, best: null,
};

/** Air slower than this up or down is not written, m/s: 250 feet a minute. */
const DRAFT_SAID_MS = 1.27;

/** How a landing went, by how fast it came down, m/s: up to 120, 300 and 600 ft a minute, and harder. */
const landingGrade = (sink: number) => (sink < 0.6 ? "butter" : sink < 1.5 ? "smooth" : sink < 3 ? "firm" : "hard");
const FLAP_NAMES = ["0", "1", "2", "3"];

let attribution = credits();
const creditsTimer = setInterval(() => { attribution = credits(); }, 3000);
/**
 * The credits, on a card from the small "Licences" under the view, not
 * written across the view itself: the flight's own (the aircraft, the
 * thunder's recordings), the map's line as it is now, and the data sources
 * and their licences as the imprint lists them for every map
 * (imprint.html#data), read from that page as the card first opens, so the
 * two never differ. The flight is held while the card is up.
 */
let licencesOpen = false;
let dataLicences: string | null = null;
let dataLicencesFailed = false;
let pausedForLicences = false;
const IMPRINT = `${import.meta.env?.BASE_URL ?? "/"}imprint.html`;
const PRIVACY = `${import.meta.env?.BASE_URL ?? "/"}privacy.html`;

/** The imprint's "Data sources and licences": its heading's section, up to the next heading of its rank, every link opening beside the flight. */
async function loadDataLicences(): Promise<void> {
  if (dataLicences !== null) return;
  dataLicencesFailed = false;
  try {
    const response = await fetch(IMPRINT);
    if (!response.ok) throw new Error(`${response.status}`);
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    const heading = page.getElementById("data");
    if (!heading) throw new Error("no #data");
    const section = page.createElement("div");
    for (let node = heading.nextElementSibling; node && node.tagName !== "H2" && node.tagName !== "HR"; node = node.nextElementSibling) {
      section.append(node.cloneNode(true));
    }
    for (const link of section.querySelectorAll("a")) {
      const href = link.getAttribute("href") ?? "";
      if (href.startsWith("#")) link.setAttribute("href", `${IMPRINT}${href}`);
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener");
    }
    // The aircraft's credit is the card's own first line.
    section.querySelector("#aircraft-model")?.remove();
    dataLicences = section.innerHTML;
  } catch {
    dataLicencesFailed = true;
  }
}

function openLicences(): void {
  licencesOpen = true;
  void loadDataLicences();
  pausedForLicences = !status.paused;
  if (pausedForLicences) pilot.act("pause");
}

function closeLicences(): void {
  licencesOpen = false;
  if (pausedForLicences && status.paused) pilot.act("pause");
  pausedForLicences = false;
}

/*
 * The top row's buttons and the readout beside them. The readout keeps
 * clear of however wide the buttons are (`cornerRoom`). Flown by touch on a
 * phone held on its side whose screen is cut by a notch or an island
 * (`sides`), the small round buttons go into the strip on the left of the
 * view, above and below where the camera is: only the way out stays in the
 * top row, and the readouts and the bar with the next storm have the room.
 * A browser's own bars over the view push it down under the camera, which
 * leaves the strip less room above it (`stripOver`): the buttons then go
 * under it, and the last of them into the top row.
 */
let deck: HTMLDivElement | null = null;
let insetProbe: HTMLDivElement | null = null;
let cornerWidth = 0;
let outWidth = 0;
let sides = false;
/** How many of the round buttons the strip has room for above the camera: both, one, or none. */
let stripOver: CameraStrip["over"] = 2;
/** Whether the camera is a notch: longer than an island, it leaves room for two buttons under it, not three. */
let notched = false;
/*
 * Under a finger, the readouts' distance from the view's sides, as the
 * stylesheet has it (`--deck-left`, `--deck-right`); and the map's and the
 * horizon's size, CSS pixels.
 */
let edgeLeft = 16;
let edgeRight = 14;
let mapSize = 0;
let horizonSize = 0;
function measureSides(): void {
  if (!insetProbe) return;
  const style = getComputedStyle(insetProbe);
  const [left, right] = [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)];
  edgeLeft = Math.max(EDGE, left + 6);
  edgeRight = Math.max(ROW, right + 6);
  if (!deck) return;
  const strip = cameraStrip(left, deck.clientHeight, Math.min(screen.width, screen.height));
  sides = strip !== null;
  stripOver = canFullscreen ? 2 : strip?.over ?? 2;
  notched = strip?.notched ?? false;
  const own = getComputedStyle(deck);
  mapSize = parseFloat(own.getPropertyValue("--flight-minimap-size"));
  horizonSize = parseFloat(own.getPropertyValue("--flight-horizon-size"));
}
/** A round button in the top row under a finger, and the gap to the way out. */
const ROUND = 36 + 8;
$: cornerRoom = Math.max(cornerWidth, outWidth) + 10 + (sides && $touchControls && stripOver === 0 ? (notched ? 2 : 1) * ROUND : 0);

/*
 * Over a desk's view (not under a finger, whose places the stylesheet
 * gives), where the top's readouts go, from how wide each is drawn: the
 * speed on the left and the altitude between it and the buttons where they
 * fit side by side; in a narrower window the altitude under the buttons,
 * and in one narrower still the speed as well. The cards (the board, the
 * keys) and the alerts under them stand in the middle, as high as they can
 * without covering any of those.
 */
const EDGE = 16;
const ROW = 14;
const GAP = 10;
/** The cards' and alerts' highest place, CSS pixels under the status bar: where the alerts always stood. */
const POPUPS_TOP = 56;
let deckWidth = 0;
let deckHeight = 0;
let cornerHeight = 0;
let nwWidth = 0;
let nwHeight = 0;
let neWidth = 0;
let swWidth = 0;
let swHeight = 0;
/* The speed alone, which the top row's left has at least on a phone: the score goes under it where there is no room beside. */
let speedWidth = 0;
let scoreWidth = 0;
/* How high what the touch controls have at the foot is (TouchControls.svelte), for what stands over it. */
let footHeight = 0;
let neHeight = 0;
/* The readouts under the buttons, under a finger: the weather ahead stops short of them, however much they say. */
let seWidth = 168;
let seHeight = 0;
let faintHeight = 0;
let popupsWidth = 0;
let mutedWidth = 0;
let mutedHeight = 0;
$: rowBottom = ROW + cornerHeight + GAP;
$: nwUnder = nwWidth > 0 && EDGE + nwWidth + GAP > deckWidth - ROW - cornerWidth;
$: nwTop = nwUnder ? rowBottom : EDGE;
$: neBeside = !nwUnder && EDGE + nwWidth + GAP + neWidth <= deckWidth - ROW - cornerRoom;
$: neTop = neBeside ? EDGE
  : EDGE + nwWidth + GAP + neWidth + ROW <= deckWidth ? Math.max(rowBottom, nwTop) : Math.max(rowBottom, nwTop + nwHeight + GAP);
$: neRight = neBeside ? ROW + cornerRoom : ROW;
/* The sound's "off" under the buttons, or under the altitude where that is under them. */
$: mutedTop = neBeside ? ROW + cornerHeight + 8 : neTop + neHeight + 8;
$: popupsTop = status.view === "clean" ? POPUPS_TOP : [
  [deckWidth - ROW - cornerWidth, deckWidth - ROW, ROW + cornerHeight],
  [EDGE, EDGE + nwWidth, nwTop + nwHeight],
  [deckWidth - neRight - neWidth, deckWidth - neRight, neTop + neHeight],
  ...($flightMuted ? [[deckWidth - ROW - mutedWidth, deckWidth - ROW, mutedTop + mutedHeight]] : []),
].reduce((top, [left, right, bottom]) => (
  left < (deckWidth + popupsWidth) / 2 + GAP && right > (deckWidth - popupsWidth) / 2 - GAP ? Math.max(top, bottom + GAP) : top
), POPUPS_TOP);
/*
 * Under a finger on a tablet the heading is in the top row too: beside the
 * speed and the score, however wide those are, and under them where the
 * altitude would have no room left. The map, the horizon and the weather
 * ahead start under all of it. The edges are the stylesheet's
 * (`--deck-left`, `--deck-right`), and on a phone so is all of this.
 */
const SW_ALONG = 180;
const MAPS_DOWN = 112;
$: swAlong = Math.max(SW_ALONG, nwWidth + GAP);
$: swUnder = EDGE + swAlong + swWidth + GAP + neWidth > deckWidth - ROW - cornerRoom;
$: swDown = swUnder ? nwHeight + GAP : 0;
$: mapsDown = swUnder ? Math.max(MAPS_DOWN, swDown + swHeight + GAP) : MAPS_DOWN;
/*
 * The room between the top's readouts for when and where it is
 * (FlightWhenWhere.svelte): none in a window that has put any of them under
 * the buttons.
 */
$: whenLeft = EDGE + ($touchControls && !swUnder ? swAlong + swWidth : nwWidth) + GAP;
$: whenRight = $touchControls ? deckWidth - ROW - cornerRoom - neWidth - GAP
  : neBeside ? deckWidth - neRight - neWidth - GAP : whenLeft;
/*
 * Under a finger on a phone on its side, the bar with the next storm and the
 * next view is in the top row too, beside the altitude, where that leaves
 * the speed its room and the bar the next storm's name and some of the
 * view's; the heading then goes under the altitude. Else it is over the
 * strip (TouchControls.svelte), as it is on a phone held upright, a tablet,
 * and a phone with no strip beside the view for the buttons.
 */
const TOP_GAP = 6;
/** The lowest view with room for the map over the lever, and how wide the lever and the brakes beside it are, CSS pixels. */
const SHORT = 350;
const LEVERS = 140;
/** A readout's padding on a phone, both sides, and the least of the view's name worth showing with its icon, CSS pixels. */
const READOUT_PADDING = 18;
const VIEW_LEAST = 76;
let quickWidth = 0;
let quickNext = 0;
$: quickRight = edgeRight + cornerRoom + neWidth + TOP_GAP;
$: quickRoom = deckWidth - quickRight - TOP_GAP - edgeLeft - speedWidth - READOUT_PADDING;
$: quickTop = $touchControls && deckHeight <= 520 && quickRoom >= quickNext + VIEW_LEAST ? { right: quickRight, room: quickRoom } : null;
/* The speed and the score side by side there, or one over the other: as wide as they are drawn, not as the row lets them be. */
$: nwStacked = quickTop !== null && speedWidth + 10 + scoreWidth + READOUT_PADDING > deckWidth - quickRight - quickWidth - TOP_GAP - edgeLeft;
/* The settings, docked on the right: under the buttons and what is under those, down to the readouts at the foot. */
$: clean = status.view === "clean";
/* Whether there is a storm to look into: with none about, the bar has the bubble alone. */
let stormMarked = false;
$: stormOffered = status.inspecting !== null || stormMarked;
$: inspectOptions = [
  ...(stormOffered ? INSPECT.filter((mode) => mode !== "wind" || FEATURES.stormWind || status.inspecting === "wind") : [])
    .map((mode) => ({ value: mode as LookMode, label: $_(`studio.flight.inspect.${mode}`) })),
  { value: "bubble" as LookMode, label: $_("studio.flight.bubble.title"), title: $_("studio.flight.keys.bubble") },
];
let lookedBy: LookMode;
$: lookedBy = status.inspecting ?? "bubble";
function inspectBy(mode: LookMode): void {
  if (mode === "bubble") pilot.bubble(true);
  else pilot.inspectAs(mode);
}
/*
 * The bar at the top: what a storm is looked into with, and the bubble's
 * size; how high it is, for what stands clear of it. On a tour of a radar's
 * tilts the bar is the tour's.
 */
$: bubbleBar = status.bubble !== null && !status.landing && !(status.inspecting && status.tilts);
let barHeight = 0;
let barWidth = 0;
/*
 * Under a finger, where that bar goes: under the top's readouts, whatever
 * those take, in the middle or as near it as the map and the horizon on the
 * left leave room, and on a small phone the thumb's controls; under those
 * too on a tablet too narrow for it beside them. A phone held upright puts
 * the two away for it (`mapUp`).
 * The rows are the touch layout's in the stylesheet: the heading under the
 * altitude on a phone with no room for it beside that, the thrust 46px under
 * the buttons, and all of it 60px down where the buttons have a row of their
 * own.
 */
$: low = deckHeight <= 520;
$: upright = !low && deckWidth <= 560;
/* A phone on its side with a browser's bars over the view: the lever reaches up to the map's place, which is then beside the lever and the brakes. */
$: short = $touchControls && deckHeight <= SHORT;
$: headingUnder = upright || (low && (deckWidth <= 760 || quickTop !== null));
$: headingFoot = !mapUp && headingUnder ? neHeight + 6 + swHeight : 0;
$: readoutsFoot = upright ? 60 + Math.max(nwHeight, headingFoot)
  : low ? Math.max(36, nwHeight, headingFoot)
  : Math.max(nwHeight, 46 + seHeight);
$: leftTaken = upright ? 0 : mapUp ? (short ? LEVERS + mapSize : mapSize + 8 + horizonSize) + GAP
  : low ? (deckWidth <= 760 ? 2 * 60 + 12 + 8 : 0) : swUnder ? swWidth + GAP : 0;
$: barUnder = !low && !upright && edgeLeft + leftTaken + barWidth + edgeRight > deckWidth;
$: barDown = barUnder ? (mapUp ? mapsDown + mapSize : swDown + swHeight) + GAP : readoutsFoot + 8;
$: barMiddle = upright || barUnder ? deckWidth / 2
  : Math.min(Math.max(deckWidth / 2, edgeLeft + leftTaken + barWidth / 2), deckWidth - edgeRight - barWidth / 2);
$: dockTop = clean ? ROW + faintHeight + GAP
  : Math.max(rowBottom, neBeside ? 0 : neTop + neHeight + GAP, $flightMuted ? mutedTop + mutedHeight + GAP : 0);
$: dockFoot = clean ? 32 : 32 + seHeight + GAP;
let sidesObserver: ResizeObserver | null = null;
onMount(() => {
  measureSides();
  if (typeof ResizeObserver !== "undefined" && deck) {
    sidesObserver = new ResizeObserver(measureSides);
    sidesObserver.observe(deck);
  }
});
onDestroy(() => sidesObserver?.disconnect());

$: status = $flightStatus;
/*
 * Paused by the reader (P, the strip's button, the page out of sight): the
 * view with nothing over it but the way on and whether to pause away, a
 * faint way to the next view, the licences at the foot, and on the flight's
 * own page a banner with the way back to the radar map. Not while the flight
 * is only held for a question or for the licences' card.
 */
$: pauseScreen = status.paused && !pausedForLicences && !status.leaving && !status.asking;
/* Gone on from a flight that ended, by the button under why it did: that goes at once, and is back with the next end. */
let movedOn = false;
$: if (!status.crash) movedOn = false;
/* The next storm's and the next view's buttons put away in the clean view, for as long as this deck is up; the other views keep them. */
let quickHidden = false;
/* The banner closed for more of the view: back with the next pause. */
let bannerClosed = false;
$: if (!pauseScreen) bannerClosed = false;
/* The weather along the track, large: drawn at once as it comes up, since a paused flight has no frame coming. */
$: profileUp = status.section && status.view !== "clean" && !status.landing;
/*
 * The round map and the horizon: a phone or a tablet has the room for the
 * weather ahead or for these two, not for both; nor has a phone held upright
 * for them and the bar a storm is looked into with.
 */
$: mapUp = (status.view === "outside" || (!flightDeck && status.view === "cockpit"))
  && !($touchControls && (profileUp || (upright && (status.inspecting !== null || bubbleBar))));
$: profile?.draw(pilot.telemetry);
$: hail = $_("studio.flight.mark.hail");
$: tops = $_("studio.flight.mark.tops");
$: rotation = $_("studio.flight.mark.rotation");
/* How a radar saw the storm: how far from it, and how high its lowest beam is over it. */
function rayDetail(distance: string, level: string): string {
  return $_("studio.flight.ray.detail", { values: { distance, level } });
}
/* And where the satellite that saw a cloud is: how far from it, and how high in its sky. */
function satelliteDetail(distance: string, elevation: number): string {
  return $_("studio.flight.ray.satellite", { values: { distance, elevation } });
}
/* What each sort of cloud is called, looked up once and not by a frame. */
$: cloudNames = Object.fromEntries([...CLOUD_SORTS.map((sort) => [sort, $_(`studio.flight.cloud.sort.${sort}`)]), ["thick", $_("studio.flight.cloud.thick")]]);

/** Write a text only when it changed: most frames it has not. */
function write(element: HTMLElement | null, value: string): void {
  if (element && element.textContent !== value) element.textContent = value;
}

function frame(telemetry: Telemetry): void {
  const { state } = telemetry;
  if (fade) fade.style.opacity = String(telemetry.fade);
  if (stormMarked !== telemetry.marks.length > 0) stormMarked = telemetry.marks.length > 0;
  drawMarks(telemetry);
  drawBeams(telemetry);
  drawTour(telemetry);
  drawSpins(telemetry);
  drawStormScale(telemetry);
  flightMap.follow(telemetry);
  if (status.view === "clean") return;
  if (status.view === "cockpit") cockpit?.draw(telemetry, { status, scan: $cloudsTime.shown ?? $cloudsTime.newest, brakes: pilot.brakes, others: board?.traffic?.traffic.list, colormap: $radarColormap, radarTiles, map: flightMap });
  write(throttle, `${Math.round(state.throttle * 100)}%`);
  write(readouts.speed, `${words.speed(telemetry.ias)}${flightDeck ? ` · M${numberSaid(telemetry.mach, 2)}` : ""}`);
  // A flight level is a crew's way of saying it: not beside metres.
  write(readouts.altitude, `${words.height(state.altitude)}${flightDeck && $flightSettings.units === "aviation" ? ` · ${levelOf(state.altitude)}` : ""}`);
  // Low down, how high over the ground.
  write(readouts.radio, words.radio(telemetry.radarAltitude ?? 0));
  write(readouts.rolled, `${numberSaid(Math.round(telemetry.rolled / 10) * 10)} m`);
  write(readouts.heading, `${String(Math.round(state.heading) % 360).padStart(3, "0")}°`);
  const { score } = telemetry;
  write(readouts.score, `${numberSaid(Math.floor(score.points))}${score.rate ? ` · +${numberSaid(score.rate)}/s` : ""}`);
  readouts.score?.classList.toggle("earning", score.rate > 0);
  write(readouts.best, numberSaid(Math.floor(telemetry.best)));
  // The air outside, and what it is doing: its temperature, and how fast it is carrying the aircraft up or down.
  const { draft } = telemetry;
  write(readouts.air, `${Math.round(telemetry.temperature)} °C${Math.abs(draft) >= DRAFT_SAID_MS ? ` · ${draft > 0 ? "↑" : "↓"} ${words.climb(draft)}` : ""}`);
  // How fast the flight is drawn, and at what share of its sharpness where it has had to give some up.
  write(readouts.frames, `${Math.round(telemetry.fps)} fps${telemetry.quality < 0.99 ? ` · ${Math.round(telemetry.quality * 100)}%` : ""}`);
  minimap?.draw(telemetry);
  horizon?.draw(telemetry);
  profile?.draw(telemetry);
}

/* The mouse turns the eye: a drag anywhere on the view, the head in its
   seat or the eye round the aircraft; twice clicked, it looks ahead again;
   the wheel stands it nearer or further off, outside, and looks closer
   from the seat. Pressed, the wheel turns the eye too, wherever the mouse
   is: it takes hold of no control and clicks on nothing.

   From the seat the mouse is also the hand on the flight deck's own
   controls (lib/studio/flight/cockpit.ts). Over one, a note beside it says
   what it is, how it stands and what a hand does there. A press that goes
   nowhere is a click: a lever moved, a button pushed. And the stick, the
   pedals and the thrust levers are held: they are the mouse's from the
   press to its release, and it is they that move, not the eye. */
let turning = false;
/** A press under way: where it began, how far it has gone since, and whether it took hold of a control. */
let pressed: { x: number; y: number; moved: number; holding: boolean } | null = null;
/** Where the mouse is over the view, and the control of the flight deck it is over there. */
let pointer: { x: number; y: number } | null = null;
let over: CockpitPick | null = null;
let note: HTMLElement | null = null;
/** The satellite's cloud whose pin was clicked, and where in the view that is: its card (CloudCard.svelte). */
let pickedCloud: (SeenCloud & { x: number; y: number; own: Box }) | null = null;
/* Seen from elsewhere the pin is not where it was clicked: the card goes with the view. */
$: dropCard(status.view);
function dropCard(_view: typeof status.view): void {
  pickedCloud = null;
}
/** A press that goes no further than this is a click, CSS pixels. */
const CLICK_PX = 4;

/** What kind of hand a control takes, for the pointer over it: a click, or what it holds. */
$: hand = over && !turning ? pilot.craft.controls[over.name]?.hold ?? "press" : null;

/** Where a mouse's event is in the view, CSS pixels from its top left: in the picture as drawn, on its side in the apps (lib/sideways.ts). */
function within(event: MouseEvent): [number, number] {
  return pointWithin(event, event.currentTarget as HTMLElement);
}

function pointerdown(event: PointerEvent): void {
  const byWheel = event.button === 1;
  if (event.button !== 0 && !byWheel) return;
  const [x, y] = within(event);
  // A finger's moves on the view are the touch controls' to read (a look, a pinch), and never reach here: it holds
  // nothing, and whether it clicked is told from where it lifts. A second finger down is a pinch, and no click at all.
  const finger = event.pointerType === "touch";
  pressed = { x, y, moved: byWheel || (finger && pressed) ? Infinity : 0, holding: !finger && !byWheel && pilot.hold(x, y) };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
/** The browser's own use of a pressed wheel, scrolling by the mouse's way from there: not over the view. */
function mousedown(event: MouseEvent): void {
  if (event.button === 1) event.preventDefault();
}
function pointermove(event: PointerEvent): void {
  const [x, y] = within(event);
  pointer = { x, y };
  if (!pressed) {
    point();
  } else if (pressed.holding) {
    pilot.moveHeld(x - pressed.x, y - pressed.y);
  } else {
    const [dx, dy] = frameDelta(event.movementX, event.movementY);
    pressed.moved += Math.abs(dx) + Math.abs(dy);
    if (!turning && pressed.moved <= CLICK_PX) return;
    turning = true;
    over = null;
    pilot.lookBy(dx, dy);
  }
}
function pointerup(event: PointerEvent): void {
  const press = pressed;
  pressed = null;
  if (press && event.pointerType === "touch") {
    const [x, y] = within(event);
    press.moved += Math.abs(x - press.x) + Math.abs(y - press.y);
  }
  if (press?.holding) pilot.release();
  else if (press && !turning && press.moved <= CLICK_PX && event.type === "pointerup") {
    pilot.press(press.x, press.y);
    // A cloud is asked about by its pin alone (`pickCloudMark`): a click beside them is over with the one that was.
    pilot.letGoOfCloudAt(press.x, press.y);
    pickedCloud = null;
  }
  turning = false;
  // A finger lifted is over nothing; a mouse is still where it was.
  if (event.pointerType !== "mouse") pointer = null;
  point();
}
function pointerleave(): void {
  if (pressed) return;
  pointer = null;
  point();
}
function dblclick(event: MouseEvent): void {
  // Twice on a control is two clicks on it, not a look ahead.
  if (!pilot.controlAt(...within(event))) pilot.recentre();
  point();
}
/** How much of a step of the zoom one turn of the wheel is, half that from the seat: a trackpad sends dozens a second. */
const WHEEL_STEP = 0.25;
function wheel(event: WheelEvent): void {
  event.preventDefault();
  pilot.zoomBy(Math.sign(event.deltaY) * (status.view === "cockpit" ? WHEEL_STEP / 2 : WHEEL_STEP));
  point();
}

/**
 * Look again for the control under the mouse, and say what it is: the mouse
 * has moved, or the view has under it. Every frame as well, as a lever
 * under the mouse may be moving. A control held stays the one.
 */
function point(): void {
  if (!pressed) {
    const found = pointer ? pilot.controlAt(pointer.x, pointer.y) : null;
    // The markup follows the control, not every pixel across it: only the lever's two halves do different things.
    const same = (a: CockpitPick | null, b: CockpitPick | null) => a?.name === b?.name && a?.face === b?.face
      && (a?.down ?? 0) < 0.5 === (b?.down ?? 0) < 0.5;
    if (!same(found, over)) over = found;
  }
  say();
}

/** How the control under the mouse stands, if that is something to say, and what a hand does there. */
function told(pick: CockpitPick): [string | null, string] {
  const t = (key: string) => $_(`studio.flight.cockpit.${key}`);
  const onOff = (on: boolean) => t(on ? "on" : "off");
  const side = pick.face === 0 ? "left" : "right";
  switch (pick.name) {
    case "flaps": return [FLAP_NAMES[status.flaps] ?? $_("studio.flight.flaps.full"), t(pick.down < 0.5 ? "flaps.in" : "flaps.out")];
    case "speedBrake": return [status.spoilers === "in" ? t("speedBrake.in") : $_(`studio.flight.spoilers.${status.spoilers}`), t("speedBrake.hint")];
    case "gear": return [t(`gear.${status.gear}`), t(status.onGround ? "gear.ground" : "gear.hint")];
    case "thrust": return [
      `${Math.round(pilot.telemetry.state.throttle * 100)}%${status.reverse ? " · REV" : ""}`, t(status.onGround ? "thrust.ground" : "thrust.hint"),
    ];
    case "sidestick": return [null, t("sidestick.hint")];
    case "elevatorLever": return [null, t("elevatorLever.hint")];
    case "pedals": return [null, t(`pedals.${side}`)];
    case "rudderTrim": return [null, t(`rudderTrim.${side}`)];
    case "engine1":
    case "engine2": return [onOff(status.engines[pick.name === "engine1" ? 0 : 1]), t("engine1.hint")];
    case "autopilot": return [onOff(status.autopilot), t(status.onGround ? "autopilot.ground" : "autopilot.hint")];
    case "autobrake": return [pilot.brakes.autobrake ? t("autobrake.armed") : t("off"), t("autobrake.hint")];
    case "parkingBrake": return [pilot.brakes.parking ? t("parkingBrake.set") : t("off"), t(status.onGround ? "parkingBrake.hint" : "parkingBrake.air")];
    case "masterWarning":
    case "masterCaution": {
      const lit = masterLights(status.alarms, status.silenced)[pick.name === "masterWarning" ? "warning" : "caution"];
      return [lit ? t("masterWarning.lit") : t("off"), t("masterWarning.hint")];
    }
    default: return [onOff(status.section), t("ahead.hint")];
  }
}

/** Write the note and put it beside the mouse, clear of the view's edge. */
function say(): void {
  if (!note) return;
  const shown = over !== null && pointer !== null && status.view === "cockpit";
  note.hidden = !shown;
  if (!over || !pointer || !shown) return;
  const [state, does] = told(over);
  const [title, hint] = note.children as unknown as [HTMLElement, HTMLElement];
  write(title, `${$_(`studio.flight.cockpit.${over.name}.name`)}${state === null ? "" : ` · ${state}`}`);
  write(hint, does);
  const deck = note.parentElement!;
  const [width, height] = [note.offsetWidth, note.offsetHeight];
  const left = pointer.x + 18 + width > deck.clientWidth ? pointer.x - 12 - width : pointer.x + 18;
  const top = pointer.y + 22 + height > deck.clientHeight ? pointer.y - 12 - height : pointer.y + 22;
  note.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}
onMount(() => pilot.onFrame(point));

let unlisten: (() => void) | null = null;
onMount(() => {
  unlisten = pilot.onFrame(frame);
});
onDestroy(() => {
  unlisten?.();
  pilot.setScreens([]);
  cockpit?.dispose();
  flightMap.dispose();
  clearInterval(creditsTimer);
});

const WARNINGS = {
  terrain: "studio.flight.terrain", stall: "studio.flight.stall", overspeed: "studio.flight.overspeed", ice: "studio.flight.ice",
  gear: "studio.flight.gear_low", sink: "studio.flight.sink", bank: "studio.flight.bank",
  flapsJammed: "studio.flight.flaps_jammed", gearJammed: "studio.flight.gear_jammed", windshear: "studio.flight.windshear",
  engine1Off: "studio.flight.engine1_off", engine2Off: "studio.flight.engine2_off", enginesOff: "studio.flight.engines_off",
} as const;
</script>

<div class="flight-deck view-{status.view}"
  class:barred={status.inspecting !== null || bubbleBar} class:touch={$touchControls} class:sides={sides && $touchControls}
  class:strip-one={stripOver === 1} class:strip-none={stripOver === 0} class:notched
  class:fullscreen-able={canFullscreen} class:paused={pauseScreen}
  class:solid={isHandheld()} class:mapped={mapUp} class:quick-up={quickTop !== null} class:short class:nw-stacked={nwStacked}
  style:--corner-room={`${cornerRoom}px`} style:--out-width={`${outWidth}px`} style:--levers={`${LEVERS}px`} style:--nw-top={`${nwTop}px`} style:--ne-top={`${neTop}px`} style:--ne-right={`${neRight}px`}
  style:--nw-height={`${nwHeight}px`} style:--ne-width={`${neWidth}px`} style:--ne-height={`${neHeight}px`} style:--sw-width={`${swWidth}px`}
  style:--se-width={`${seWidth}px`} style:--muted-top={`${mutedTop}px`} style:--popups-top={`${popupsTop}px`}
  style:--sw-along={`${swUnder ? 0 : swAlong}px`} style:--sw-down={`${swDown}px`} style:--maps-down={`${mapsDown}px`} style:--foot-height={`${footHeight}px`}
  style:--bar-down={`${barDown}px`} style:--bar-middle={`${barMiddle}px`} style:--bar-height={`${barHeight}px`} style:--dock-top={`${dockTop}px`} style:--dock-foot={`${dockFoot}px`}
  bind:this={deck} bind:clientWidth={deckWidth} bind:clientHeight={deckHeight} aria-label={$_("studio.flight.aria")} role="region">
  <!-- Measures the strips a notch or an island cuts off either side (`sides`). -->
  <div class="inset-probe" aria-hidden="true" bind:this={insetProbe}></div>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="look"
    class:turning
    data-hand={hand}
    title={over ? undefined : $_("studio.flight.look_title")}
    on:pointerdown={pointerdown}
    on:mousedown={mousedown}
    on:pointermove={pointermove}
    on:pointerup={pointerup}
    on:pointercancel={pointerup}
    on:pointerleave={pointerleave}
    on:dblclick={dblclick}
    on:wheel={wheel}></div>
  <!-- What the mouse is over on the flight deck, from the seat: written and placed as it moves (`say`). -->
  <p class="hand-note" bind:this={note} role="tooltip" hidden><b></b><span></span></p>
  {#if status.view === "cockpit" && !$touchControls}
    <!-- What each control of the flight deck is and its key, on the control: under a finger the touch controls say it themselves. -->
    <FlightCues {pilot} cues={status.cues} />
  {/if}

  <div class="marks" bind:clientWidth={marksWidth} bind:clientHeight={marksHeight}>
    <!-- Drawn every frame, and nothing to point at: what is under it is the storms' marks and the map. -->
    <canvas class="rays" bind:this={rays} aria-hidden="true" hidden></canvas>
    <!-- Said by the storm's mark too, as far as its top goes: this shows how high the rest of it stands. -->
    <canvas class="rays storm-scale" bind:this={scale} aria-hidden="true" hidden></canvas>
    <!-- Said in words in the tour's bar: this draws where. -->
    <canvas class="rays" bind:this={tilts} aria-hidden="true" hidden></canvas>
    {#each RADARS as index (index)}
      <div class="radar" bind:this={radars[index]} aria-hidden="true"><i></i><span></span><span></span></div>
    {/each}
    <!-- Said in words in the chooser too (`wind_rotation`): these only show where. -->
    {#each SPINS as index (index)}
      <div class="spin" bind:this={spins[index]} aria-hidden="true"><i></i><span></span><span></span></div>
    {/each}
    {#each CLOUD_MARKS as index (index)}
      <button type="button" class="mark cloud" tabindex="-1" title={$_("studio.flight.cloud.mark_title")}
        bind:this={cloudMarks[index]} on:click={() => pickCloudMark(index)}><i></i><span></span><span></span></button>
    {/each}
    {#each MARKS as index (index)}
      <button type="button" class="mark" tabindex="-1" title={$_("studio.flight.inspect.mark_title")}
        bind:this={marks[index]} on:click={() => pilot.inspect(index)}><i></i><span></span><span></span></button>
    {/each}
  </div>
  {#if board}
    <!-- The callsigns over the other aircraft near, from the board's airspace. -->
    <svelte:component this={board.Labels} {board} {pilot} keepClear={KEEP_CLEAR} />
  {/if}
  <CloudCard picked={pickedCloud} keepClear={KEEP_CLEAR} beam={beamBoxes} close={() => { pickedCloud = null; }} />
  {#if status.view !== "clean"}
    <dl class="readouts">
      <div class="corner-nw" bind:clientWidth={nwWidth} bind:clientHeight={nwHeight}>
        <div class="pair" bind:clientWidth={speedWidth}><dt>{$_("studio.flight.readout.speed")}</dt><dd bind:this={readouts.speed}></dd></div>
        <!-- The score: earned in a storm's cloud, faster the stronger its echo, and lit while it is; and the best flown here. -->
        <!-- On the board, the one score, and where it stands there. -->
        <div class="pair" bind:clientWidth={scoreWidth}>
          <dt class="score">{$_("studio.flight.readout.score")}</dt>
          <dd class="score"><span class="score" bind:this={readouts.score}></span>{#if board}<svelte:component this={board.Readout} {board} />{/if}</dd>
        </div>
        <dt class="best">{$_("studio.flight.readout.best")}</dt><dd class="best" bind:this={readouts.best}></dd>
      </div>
      <div class="corner-ne" class:beside-screen={canFullscreen} bind:clientWidth={neWidth} bind:clientHeight={neHeight}>
        <dt>{$_("studio.flight.readout.altitude")}</dt><dd bind:this={readouts.altitude}></dd>
        <!-- Low down the height over the ground reads out with it; hidden, not gone, so the frame has somewhere to write. -->
        <dt hidden={!status.low || status.onGround}>{$_("studio.flight.readout.radio")}</dt>
        <dd hidden={!status.low || status.onGround} bind:this={readouts.radio}></dd>
      </div>
      <div class="corner-sw" bind:clientWidth={swWidth} bind:clientHeight={swHeight}>
        <dt>{$_("studio.flight.readout.heading")}</dt><dd bind:this={readouts.heading}></dd>
        <dt>{$_("studio.flight.readout.air")}</dt><dd bind:this={readouts.air}></dd>
        <dt>{$_("studio.flight.readout.frames")}</dt><dd bind:this={readouts.frames}></dd>
      </div>
      <div class="corner-se" bind:clientWidth={seWidth} bind:clientHeight={seHeight}>
        <dt>THR</dt><dd><output class="throttle" bind:this={throttle} aria-label={$_("studio.flight.throttle")}>0%</output></dd>
        {#if status.reverse}
          <dt>{$_("studio.flight.reverse")}</dt><dd class="surface out">REV</dd>
        {/if}
        {#if status.flaps > 0 || status.flapsMoving}
          <!-- Where the lever is; lit while the flaps are still on their way there. -->
          <dt>{$_("studio.flight.flaps.label")}</dt>
          <dd class="surface" class:moving={status.flapsMoving} aria-label={$_("studio.flight.flaps.label")}>
            {FLAP_NAMES[status.flaps] ?? $_("studio.flight.flaps.full")}
          </dd>
        {/if}
        {#if status.spoilers !== "in"}
          <dt>{$_("studio.flight.spoilers.label")}</dt>
          <dd class="surface out">{$_(`studio.flight.spoilers.${status.spoilers}`)}</dd>
        {/if}
        {#if flightDeck && status.gear !== "up"}
          <!-- The landing gear, as the panel shows it: three greens down and locked, three reds on the way; nothing up. -->
          <dt>{$_("studio.flight.gear.label")}</dt>
          <dd class="gear {status.gear}" role="img" aria-label={$_(`studio.flight.gear.${status.gear}`)}><i></i><i></i><i></i></dd>
        {/if}
      </div>
    </dl>
    <!-- The bar a storm is looked into with stands there while it is up. -->
    {#if status.inspecting === null && !bubbleBar}
      <FlightWhenWhere {pilot} left={whenLeft} right={whenRight} middle={deckWidth / 2} />
    {/if}
  {/if}

  {#if mapUp}
    <FlightMinimap {pilot} map={flightMap} traffic={board?.traffic ?? null} bind:this={minimap} />
    <FlightHorizon bind:this={horizon} />
  {/if}

  {#if profileUp}
    <FlightProfile bind:this={profile} />
  {/if}
  {#if status.landing && status.view !== "clean"}
    <!-- A landing, as it was made: how hard, how fast, and how far it has rolled. -->
    <section class="landing glass glass-tray" aria-label={$_("studio.flight.landing.title")}>
      <h2>{$_(status.landing.stopped ? "studio.flight.landing.title" : "studio.flight.landing.rolling")}
        <span class="grade {landingGrade(status.landing.sink)}">{$_(`studio.flight.landing.${landingGrade(status.landing.sink)}`)}</span></h2>
      <p>
        <b>−{words.sink(status.landing.sink)}</b>
        <b>{words.speed(status.landing.speed)}</b>
        <b>{numberSaid(status.landing.load, 1)} g</b>
        <span>{$_("studio.flight.landing.rolled")} <b bind:this={readouts.rolled}></b></span>
      </p>
      {#if status.landing.runway}
        <p class="runway">{$_("studio.flight.landing.runway", { values: { name: status.landing.runway.name } })}{status.landing.runway.airport ? ` · ${status.landing.runway.airport}` : ""}</p>
      {/if}
      {#if status.landing.stopped}
        <p class="again">{$_($touchControls ? "studio.flight.touch.again" : "studio.flight.landing.again")}</p>
      {/if}
    </section>
  {/if}

  {#if status.view !== "clean"}
    <div class="corner" bind:clientWidth={cornerWidth} bind:clientHeight={cornerHeight}>
      <!-- The controls, on a card: H is the same; under a finger, the only way to them. -->
      <button type="button" class="leave full help glass glass-pill" tabindex="-1" on:click={() => pilot.act("help")}
        title={$_("studio.flight.help_title")} aria-label={$_("studio.flight.help")} aria-pressed={status.keys}>
        <Icon icon={faQuestion} />
      </button>
      <!-- What the reader chooses to see while flying, kept for every flight. -->
      <button type="button" class="leave full settings glass glass-pill" tabindex="-1" on:click={() => { settingsOpen = !settingsOpen; }}
        title={$_("studio.flight.settings.title")} aria-label={$_("studio.flight.settings.title")} aria-pressed={settingsOpen}>
        <Icon icon={faGear} />
      </button>
      {#if $touchControls}
        <!-- Under a finger the foot of the screen is the thumbs': the credits' way in is up here, under the settings. -->
        <button type="button" class="licences-link in-corner" tabindex="-1" aria-haspopup="dialog" aria-expanded={licencesOpen}
          on:click={() => (licencesOpen ? closeLicences() : openLicences())}>{$_("studio.flight.licences")}</button>
      {/if}
      <!-- The music on or off, the flight's own sounds staying: M, and the menus' switch, are the same. -->
      <button type="button" class="leave full music glass glass-pill" tabindex="-1" on:click={() => pilot.act("mute")}
        title={$_($flightMuted ? "studio.flight.sound.off_title" : "studio.flight.sound.on_title")}
        aria-label={$_("studio.flight.sound.on")} aria-pressed={!$flightMuted}>
        <MusicIcon off={$flightMuted} />
      </button>
      {#if share && $shareAvailable}
        <!-- This moment of the flight as a link: the flight is held while it is sent. -->
        <button type="button" class="leave full share glass glass-pill" tabindex="-1" on:click={(event) => share?.(event.currentTarget)}
          title={$_("studio.flight.share.moment_title")} aria-label={$_("studio.flight.share.moment")}>
          <Icon icon={shareIcon()} />
        </button>
      {/if}
      {#if canFullscreen}
        <button type="button" class="leave full screen glass glass-pill" tabindex="-1" on:click={() => pilot.act("fullscreen")}
          title={$_($fullscreen ? "studio.flight.fullscreen_exit" : "studio.flight.fullscreen")}
          aria-label={$_($fullscreen ? "studio.flight.fullscreen_exit" : "studio.flight.fullscreen")} aria-pressed={$fullscreen}>
          <Icon icon={$fullscreen ? faCompress : faExpand} />
        </button>
      {/if}
      <button type="button" class="leave out glass glass-pill" bind:clientWidth={outWidth} on:click={() => pilot.act("leave")}
        title={$_(endsOnMap ? "studio.flight.leave_title_map" : $studioFlightOnly ? "studio.flight.leave_title_plan" : "studio.flight.leave_title")}>
        <Icon icon={faRightFromBracket} /> {$_("studio.flight.leave")}
      </button>
    </div>
  {/if}
  {#if status.view === "clean"}
    <!-- All there is of the deck here, and hardly seen: the way to the settings, and whose view it is. -->
    <button type="button" class="faint to-settings" tabindex="-1" bind:clientHeight={faintHeight} on:click={() => { settingsOpen = !settingsOpen; }}
      title={$_("studio.flight.settings.title")} aria-label={$_("studio.flight.settings.title")} aria-pressed={settingsOpen}>
      <Icon icon={faGear} />
    </button>
    <span class="faint brand"><img src={logo} alt="" />meteocool</span>
  {/if}
  {#if $flightMuted && status.view !== "clean"}
    <span class="muted" bind:clientWidth={mutedWidth} bind:clientHeight={mutedHeight} title={$_("studio.flight.muted_title")}><MusicIcon off /> {$_("studio.flight.muted")}</span>
  {/if}
  {#if status.inspecting && status.tilts}
    {@const tour = status.tilts}
    <!-- The storm from one of its radars (lib/studio/flight/tiltTour.ts): which radar, its beam stepped up and down, and what its scan misses. -->
    <div class="inspect cutting tilt-set glass glass-pill" role="group" aria-label={$_("studio.flight.tilts.title")}
      bind:clientWidth={barWidth} bind:clientHeight={barHeight}>
      <div class="modes">
        <b>{$_("studio.flight.tilts.title")}</b>
        {#if tour.radar !== null}
          <span class="from">{$_("studio.flight.tilts.radar", { values: { radar: tour.radar, distance: tour.km } })}{
            tour.radars > 1 ? ` · ${tour.at + 1}/${tour.radars}` : ""}</span>
          {#if tour.radars > 1}
            <button type="button" title={$_("studio.flight.tilts.next_radar_title")} on:click={() => pilot.tourRadar(1)}>{$_("studio.flight.tilts.next_radar")}</button>
          {/if}
        {/if}
        <CloseDisc label={$_("studio.flight.tilts.close")} on:click={() => pilot.tiltTour(false)} />
      </div>
      {#if tour.radar !== null}
        <div class="step">
          <button type="button" class="turn" title={$_("studio.flight.tilts.lower")} aria-label={$_("studio.flight.tilts.lower")}
            disabled={tour.tilt <= 0} on:click={() => pilot.tourTilt(-1)}><Icon icon={faChevronDown} /></button>
          <button type="button" class="turn" title={$_("studio.flight.tilts.higher")} aria-label={$_("studio.flight.tilts.higher")}
            disabled={tour.tilt >= tour.count - 1} on:click={() => pilot.tourTilt(1)}><Icon icon={faChevronUp} /></button>
          <output>{$_("studio.flight.tilts.tilt", { values: { n: tour.tilt + 1, count: tour.count, angle: tiltAngle(tour.deg) } })}</output>
          <span role="status">{tour.over
            ? $_("studio.flight.tilts.beam_over", { values: { low: beamKm(tour.lowM), top: beamKm(tour.topM) } })
            : $_("studio.flight.tilts.beam", { values: { low: beamKm(tour.lowM), high: beamKm(tour.highM) } })}</span>
        </div>
        {@const gaps = tourGaps(tour.gaps, tour.partial)}
        {#if gaps.missed}
          <p class="missed" role="status"><i></i><span>{gaps.missed}{tour.listed || tour.asking ? "" : ` · ${$_("studio.flight.tilts.typical")}`}</span></p>
        {/if}
        {#if gaps.unlisted}
          <p class="missed unlisted" role="status"><i></i><span>{gaps.unlisted}</span></p>
        {/if}
      {:else}
        <p class="missed" role="status"><span>{$_("studio.flight.tilts.none")}</span></p>
      {/if}
    </div>
  {/if}
  {#if (status.inspecting && !status.tilts) || bubbleBar}
    <div class="inspect glass glass-pill" class:cutting={status.cut !== null || status.peel !== null || bubbleBar} role="group" aria-label={$_("studio.flight.inspect.title")}
      bind:clientWidth={barWidth} bind:clientHeight={barHeight}>
      <div class="modes">
        <Segmented label={$_("studio.flight.inspect.title")} options={inspectOptions} value={lookedBy} on:change={(event) => inspectBy(event.detail)} />
        {#if FEATURES.tiltTour && stormOffered}
          <button type="button" class="tour" title={$_("studio.flight.tilts.start_title")} aria-label={$_("studio.flight.tilts.start_title")}
            on:click={() => pilot.tiltTour(true)}><Icon icon={faSatelliteDish} /></button>
        {/if}
        {#if status.inspecting}
          <CloseDisc on:click={() => pilot.inspectAs(null)} />
        {:else}
          <CloseDisc label={$_("studio.flight.bubble.close")} on:click={() => pilot.bubble(false)} />
        {/if}
      </div>
      {#if status.cut}
        <!-- The cut is drawn where it stands (an orange sheet); here it is moved, as a section plane in Studio is. -->
        <div class="cut-set" role="group" aria-label={$_("studio.flight.inspect.cut_set")}>
          <button type="button" class="turn" title={$_("studio.flight.inspect.cut_left")} aria-label={$_("studio.flight.inspect.cut_left")}
            on:click={() => pilot.moveCut({ turnDeg: -CUT_TURN_STEP })}><Icon icon={faRotateLeft} /></button>
          <button type="button" class="turn" title={$_("studio.flight.inspect.cut_right")} aria-label={$_("studio.flight.inspect.cut_right")}
            on:click={() => pilot.moveCut({ turnDeg: CUT_TURN_STEP })}><Icon icon={faRotateRight} /></button>
          <label class="depth" title={$_("studio.flight.inspect.cut_depth_title")}>
            <span>{$_("studio.flight.inspect.cut_depth")}</span>
            <input type="range" min={-status.cut.nearestKm} max={CUT_PUSH_KM} step="0.5" tabindex="-1" value={status.cut.pushKm}
              on:input={(event) => pilot.moveCut({ pushTo: Number(event.currentTarget.value) })} on:change={(event) => event.currentTarget.blur()} />
            <output>{status.cut.pushKm > 0 ? "+" : ""}{numberSaid(status.cut.pushKm, 1)} km</output>
          </label>
          <button type="button" class="face" title={$_("studio.flight.inspect.cut_face_title")}
            on:click={() => pilot.moveCut({ face: true })}>{$_("studio.flight.inspect.cut_face")}</button>
        </div>
      {/if}
      {#if status.peel}
        <!-- As the 3D map's own peel (PeelSlider.svelte), but for one storm: the track is the palette, from the faintest echo drawn to the storm's core. -->
        <label class="peel-set" title={$_("studio.flight.inspect.peel_title")}>
          <span>{$_("studio.flight.inspect.peel_level")}</span>
          <input type="range" min="0" max="1" step="0.01" tabindex="-1" value={status.peel.level}
            style:--track={status.wind ? WIND_PEEL_TRACK : peelTrack(status.peel.coreDbz, $radarColormap)}
            on:input={(event) => pilot.peelTo(Number(event.currentTarget.value))} on:change={(event) => event.currentTarget.blur()} />
          <output>{Math.round(status.peel.level * 100)}%</output>
        </label>
      {/if}
      {#if status.wind}
        <!-- What the colours mean, which is nothing without the radar they are toward and away from. -->
        <p class="wind-says" role="status">
          {#if status.wind.radar}
            <i style:background={WIND_RAMP}></i>
            <span>{$_("studio.flight.inspect.wind_from", { values: { radar: status.wind.radar } })}{
              status.wind.relative ? ` · ${$_("studio.flight.inspect.wind_relative")}` : ""}{
              status.wind.rotations ? ` · ${$_("studio.flight.inspect.wind_rotation", { values: { count: status.wind.rotations } })}` : ""}</span>
          {:else}
            <span>{$_("studio.flight.inspect.wind_none")}</span>
          {/if}
        </p>
      {/if}
      {#if bubbleBar && status.bubble}
        <!-- The bubble (lib/studio/flight/bubble.ts): how wide it is, and what it costs. -->
        <div class="bubble-set" role="group" aria-label={$_("studio.flight.bubble.title")}>
          <!-- Let go, it gives the focus back, as the cut's and the peel's do: with it, the flight's keys would be the slider's. By key it is sized with − and +. -->
          <input type="range" min="0" max="1" step="0.005" tabindex="-1" value={bubbleShare(status.bubble.radius, status.bubble.least)}
            title={$_("studio.flight.keys.bubble_size")} aria-label={$_("studio.flight.bubble.size")}
            aria-valuetext={words.reach(status.bubble.radius * 2)}
            on:input={(event) => pilot.bubbleAlong(Number(event.currentTarget.value))} on:change={(event) => event.currentTarget.blur()} />
          <output>⌀ {words.reach(status.bubble.radius * 2)}</output>
          <span class="costs">{$_("studio.flight.bubble.no_score")}</span>
        </div>
      {/if}
    </div>
  {/if}
  {#if status.outflow && !clean && !$touchControls && !status.landing}
    <!-- A storm's downburst and gust front drawn (lib/studio/flight/outflowView.ts): what each colour is, and how fast the air goes. Under a finger, the strip's key. -->
    <div class="outflow-set glass glass-pill" role="group" aria-label={$_("studio.flight.outflow.title")}>
      <b>{$_("studio.flight.outflow.title")}</b>
      {#if status.outflow.down > 0 || status.outflow.out > 0}
        <span class="sort"><i class="falling"></i>{$_("studio.flight.outflow.falling")} <output>{status.outflow.down} m/s</output></span>
        <span class="sort"><i class="spreading"></i>{$_("studio.flight.outflow.spreading")} <output>{status.outflow.out} m/s</output></span>
        <span class="sort"><i class="rising"></i>{$_("studio.flight.outflow.front")}</span>
      {:else}
        <span class="none" role="status">{$_("studio.flight.outflow.none")}</span>
      {/if}
      {#if !status.outflow.felt}
        <span class="costs">{$_("studio.flight.outflow.not_felt")}</span>
      {/if}
      <CloseDisc label={$_("studio.flight.outflow.close")} on:click={() => pilot.outflow(false)} />
    </div>
  {/if}
  {#if !$touchControls}
    <!-- Under a finger, the touch controls have it, over their strip. -->
    <FlightQuick {pilot} raised={profileUp} bind:hidden={quickHidden} />
  {/if}
  {#if status.recording}
    <span class="rec" aria-hidden="true">REC</span>
  {/if}
  {#if touchCapable()}
    <!-- A phone's stick, lever and buttons: over the readouts, under the question below. -->
    <TouchControls {pilot} {quickTop} bind:footHeight bind:quickWidth bind:quickNext />
  {/if}
  <!-- The cards and the alerts, in the middle under the top's readouts (`popupsTop`); under a finger each where it stands. -->
  <div class="popups" bind:clientWidth={popupsWidth}>
    {#if board && status.view !== "clean"}
      <!-- The day's board, on a card from the board's readout. -->
      <svelte:component this={board.Card} {board} />
    {/if}
    {#if status.keys && status.view !== "clean" && !$touchControls}
      <!-- Asked for with H; under a finger, shown on the controls themselves instead (TouchControls.svelte). -->
      <FlightKeys {flightDeck} close={() => pilot.act("help")} />
    {/if}
    <div class="alerts" role="status">
      {#if status.crash}
        <p class="warning steady">{$_(`studio.flight.crash.${status.crash}`)}</p>
        {#if !movedOn}
          <!-- That flight is over, however long it still falls or burns: on to the next storm at once, with nothing left to ask about. -->
          <button type="button" class="on glass-pill" tabindex="-1" on:click={() => { movedOn = true; pilot.act("next"); }}>
            {$_("studio.flight.next_ask.go")}{#if !$touchControls} <kbd>N</kbd>{/if}
          </button>
        {/if}
      {/if}
      {#if status.lost.length && !status.crash}
        <!-- What has come off the aircraft, in the order it went: outside, the one place it is said besides the cockpit's alarms. -->
        <p class="warning" class:silenced={status.lost.every((part) => status.silenced.includes(`lost.${part}`))}>
          {$_("studio.flight.lost.title", { values: { parts: status.lost.map((part) => $_(`studio.flight.lost.${part}`)).join(", ") } })}
        </p>
      {/if}
      {#each status.warnings as warning (warning)}
        <!-- A caution in amber; one the reader has silenced stays, dimmed and still. -->
        <p class="warning" class:caution={kindOf(warning).level === "caution"} class:silenced={status.silenced.includes(warning)}>{$_(WARNINGS[warning])}</p>
      {/each}
      {#if status.alphaFloor && status.view !== "clean"}
        <p class="note caution">{$_("studio.flight.alpha_floor")}</p>
      {:else if status.thrustLocked && status.view !== "clean"}
        <p class="note caution">{$_($touchControls ? "studio.flight.touch.thrust_locked" : "studio.flight.thrust_locked")}</p>
      {:else if status.speedHint && status.view !== "clean"}
        <!-- Near the speed limits: how to come off them, before the overspeed sounds or once it has. -->
        <p class="note caution">{$_(`studio.flight.speed_hint.${status.speedHint}${$touchControls ? "_touch" : ""}`)}</p>
      {/if}
      {#if status.clearSky && status.view !== "clean"}
        <p class="note">{$_("studio.flight.clear_sky")}</p>
      {/if}
      <!-- Under a finger the touch controls' own button says it, and resumes. -->
      {#if status.feat && status.view !== "clean"}
        <!-- A bonus earned: what for, and how much. -->
        {#key status.feat}
          <p class="note feat">{$_(`studio.flight.feat.${status.feat.feat}`)} · +{numberSaid(status.feat.points)}</p>
        {/key}
      {/if}
      {#if status.paused && !$touchControls}
        <p class="note paused-note">{$_("studio.flight.paused")}</p>
        <AwayPauseOption />
      {/if}
      {#if board && status.view !== "clean"}
        <svelte:component this={board.Note} {board} />
      {/if}
    </div>
    {#if board}
      <!-- The check the board may ask of the reader, in every view: unanswered, the flight is not on the board. -->
      <svelte:component this={board.Check} {board} />
    {/if}
  </div>
  {#if settingsOpen}
    <!-- At the side, in every view: what they change is seen beside them. -->
    <FlightSettings close={() => { settingsOpen = false; }} />
  {/if}
  {#if status.leaving}
    <!-- Asked before a flight ends: Escape alone does not end one. -->
    <div class="ask" role="alertdialog" aria-modal="true" aria-labelledby="flight-leave-title">
      <section class="glass glass-tray">
        <h2 id="flight-leave-title">{$_("studio.flight.leave_ask.title")}</h2>
        <p>{$_(endsOnMap ? "studio.flight.leave_ask.text_map" : $studioFlightOnly ? "studio.flight.leave_ask.text_plan" : "studio.flight.leave_ask.text")}</p>
        <div class="choices">
          <button type="button" class="glass-pill" on:click={() => pilot.stay()}>{$_("studio.flight.leave_ask.stay")} <kbd>Esc</kbd></button>
          <button type="button" class="glass-pill end" on:click={() => pilot.leave()}>{$_("studio.flight.leave_ask.end")} <kbd>↵</kbd></button>
        </div>
        {#if share && $shareAvailable}
          <!-- The link to this moment of the flight, while it is held: where it has got to, and all of the aircraft as it is. -->
          <button type="button" class="share" on:click={(event) => share?.(event.currentTarget)}>
            <Icon icon={shareIcon()} /> {$_("studio.flight.share.moment")}
          </button>
        {/if}
      </section>
    </div>
  {/if}

  {#if status.asking}
    <!-- Asked before a flight starts again or goes on to the next storm, from a phone's strip: a thumb finds those too easily. -->
    <div class="ask" role="alertdialog" aria-modal="true" aria-labelledby="flight-ask-title">
      <section class="glass glass-tray">
        <h2 id="flight-ask-title">{$_(`studio.flight.${status.asking}_ask.title`)}</h2>
        <p>{$_(`studio.flight.${status.asking}_ask.text`)}</p>
        <div class="choices">
          <button type="button" class="glass-pill" on:click={() => pilot.answer(false)}>{$_("studio.flight.leave_ask.stay")} <kbd>Esc</kbd></button>
          <button type="button" class="glass-pill end" on:click={() => pilot.answer(true)}>{$_(`studio.flight.${status.asking}_ask.go`)} <kbd>↵</kbd></button>
        </div>
      </section>
    </div>
  {/if}

  {#if pauseScreen && $studioFlightOnly && !bannerClosed}
    <PauseBanner close={() => { bannerClosed = true; }} share={share && $shareAvailable ? share : null}
      resume={$touchControls ? null : () => pilot.act("pause")} />
  {/if}
  {#if pauseScreen}
    <!-- The still picture seen from elsewhere, as V does it: the clean view's eye under a finger, as faint, in one place in every view. -->
    <button type="button" class="faint next-view" tabindex="-1" title={$_("studio.flight.keys.view")} aria-label={$_("studio.flight.keys.view")}
      on:click={() => pilot.act("view")}>
      <Icon icon={faEye} />
    </button>
  {/if}
  <!-- The credits are owed, not read while flying: a small way to them, as the map has; paused, under a finger too. -->
  {#if !$touchControls || pauseScreen}
    <div class="credits">
      <button type="button" class="licences-link" tabindex="-1" aria-haspopup="dialog" aria-expanded={licencesOpen}
        on:click={() => (licencesOpen ? closeLicences() : openLicences())}>{$_("studio.flight.licences")}</button>
    </div>
  {/if}
  {#if licencesOpen}
    <!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
    <div class="licences-scrim" on:click|self={closeLicences}>
      <div class="licences glass glass-tray" role="dialog" aria-modal="true" aria-labelledby="flight-licences-title">
        <header>
          <h2 id="flight-licences-title">{$_("studio.flight.licences_title")}</h2>
          <CloseDisc on:click={closeLicences} />
        </header>
        <div class="licences-body">
          <h3>{$_("studio.flight.licences_flight")}</h3>
          <ul>
            <li><ModelCredit aircraft={pilot.craft.id} /></li>
            <li>{$_("studio.flight.licences_thunder")}</li>
            {#if attribution}<li>{$_("studio.flight.licences_map")} {attribution}</li>{/if}
          </ul>
          <h3>{$_("studio.flight.licences_data")}</h3>
          {#if dataLicences}
            <!-- The imprint's own list: this app's page, the same for every map. -->
            {@html dataLicences}
          {:else if dataLicencesFailed}
            <p>{$_("studio.flight.licences_failed")}</p>
          {:else}
            <p>{$_("studio.flight.licences_loading")}</p>
          {/if}
          <!-- The imprint and the privacy policy: the pause banner leaves them to this card. -->
          <p class="all">
            <a href={IMPRINT} target="_blank" rel="noopener">{$_("studio.flight.licences_all")}</a> ·
            <a href={PRIVACY} target="_blank" rel="noopener">{$_("studio.flight.page.privacy")}</a>
          </p>
        </div>
      </div>
    </div>
  {/if}
  <div class="fade" bind:this={fade} aria-hidden="true">
    <!-- On the way to another time's storms: which time. Back in the sky's now, its newest scan once that is in; the one it was left at until then. -->
    {#if status.sky}
      {@const when = format((status.sky.live ? Math.max(status.sky.at, $cloudsTime.newest ?? 0) : status.sky.at) * 1000, "EEE d MMM, HH:mm", { locale: getDfnLocale() })}
      {#key status.sky}
        <p>
          {#if status.sky.live}<span>{$_("studio.flight.live_weather")}</span>{/if}
          <time data-when={when}>{when}</time>
        </p>
      {/key}
    {/if}
  </div>
</div>

<style>
  .flight-deck {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    color: #f2f4f7;
    font: 13px/1.3 var(--mc-font);
  }
  /* On a phone the glass is solid: over a picture that is new every frame each pane is blurred anew every frame, and
     hardly any of it is seen through panes this dark. */
  .flight-deck.solid {
    --mc-glass-backdrop: none;
    --mc-glass-fill: var(--mc-glass-fill-solid);
    --mc-glass-fill-strong: var(--mc-glass-fill-solid);
  }
  .flight-deck > :global(*) { pointer-events: none; }
  /* The pause screen (`pauseScreen`): the rest hidden, not taken out, so nothing measured for where it stands moves. */
  .flight-deck.paused > :global(:not(.look, .popups, .credits, .licences-scrim, .ask, .fade, .inset-probe, .touch, .pause-banner, .next-view)) { visibility: hidden; }
  .flight-deck.paused .popups > :global(:not(.alerts, .board-check)) { display: none; }
  .flight-deck.paused .alerts > :global(:not(.paused-note, .away)) { display: none; }
  .fade {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
  }
  .fade { display: grid; place-items: center; background: #000; }
  /* The time it is on the way to: up out of the black, lit from behind, the light swelling and settling, and gone with the last of the black. */
  .fade p {
    display: grid;
    gap: 6px;
    margin: 0;
    text-align: center;
    color: #fff;
    font: 600 24px/1.3 var(--mc-font);
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    animation: when-in 0.6s ease-out both;
  }
  .fade p span { color: #b9c6d6; font-size: 14px; letter-spacing: 0.06em; }
  .fade time { position: relative; text-shadow: 0 0 10px rgba(190, 220, 255, 0.45); }
  /* The light behind it: the same words, blurred, so only its strength moves and nothing is drawn anew. */
  .fade time::before {
    content: attr(data-when);
    position: absolute;
    inset: 0;
    color: #8fc3ff;
    filter: blur(14px);
    animation: when-glow 2.6s ease-in-out both;
  }
  /*
   * On a screen that goes brighter than white, the words do too, at up to two
   * and a half times it: no CSS colour gets there, so they are cut out of a
   * white picture with an HDR gain map. Anywhere else they stay plain white.
   */
  @media (dynamic-range: high) {
    .fade time::after {
      content: attr(data-when);
      position: absolute;
      inset: 0;
      color: transparent;
      text-shadow: none;
      background: url("../../../assets/hdr-white.jpg") center / cover;
      -webkit-background-clip: text;
      background-clip: text;
    }
  }
  @keyframes when-in { from { opacity: 0; transform: scale(0.97); } }
  @keyframes when-glow {
    0% { opacity: 0; }
    45% { opacity: 1; }
    100% { opacity: 0.45; }
  }
  /* What the mouse turns the eye by: the whole view, under everything else here. */
  .flight-deck > .look {
    position: absolute;
    inset: 0;
    pointer-events: auto;
    cursor: grab;
    touch-action: none;
  }
  .flight-deck > .look.turning { cursor: grabbing; }
  /* Over a control of the flight deck: a finger for one that is clicked or pushed, and the way the others are dragged. */
  .flight-deck > .look[data-hand="press"], .flight-deck > .look[data-hand="rudder"] { cursor: pointer; }
  .flight-deck > .look[data-hand="thrust"] { cursor: ns-resize; }
  .flight-deck > .look[data-hand="stick"] { cursor: move; }
  /* The note beside the mouse: the control's name and how it stands, and under it what a hand does there. */
  .hand-note {
    position: absolute;
    top: 0;
    left: 0;
    margin: 0;
    padding: 6px 10px 7px;
    border-radius: 8px;
    background: rgba(5, 7, 10, 0.8);
    font: 500 12px/1.4 var(--mc-font);
    white-space: nowrap;
    will-change: transform;
  }
  .hand-note b { display: block; font-weight: 700; font-variant-numeric: tabular-nums; }
  .hand-note span { color: #c9d0d8; }

  /* The readouts: four in the corners, over the view. */
  .readouts { margin: 0; }
  .readouts > div {
    position: absolute;
    display: grid;
    grid-template-columns: auto auto;
    gap: 2px 10px;
    padding: 8px 12px;
    border-radius: 10px;
    background: rgba(5, 7, 10, 0.55);
    font-variant-numeric: tabular-nums;
  }
  /* A name and its value: in the grid's columns, or kept together on a phone's one line. */
  .readouts .pair { display: contents; }
  /* Global within the readouts: the board's (board/BoardReadout.svelte) are drawn among them. */
  .readouts :global(dt) { color: #9aa3ad; font: 600 11px/1.4 var(--mc-font); text-transform: uppercase; letter-spacing: 0.05em; }
  .readouts :global(dd) { margin: 0; font: 700 14px/1.3 var(--mc-font); }
  .readouts .throttle { color: inherit; font: inherit; }
  .readouts .gear { display: flex; align-items: center; gap: 4px; }
  .gear i {
    width: 0;
    height: 0;
    border: 6px solid transparent;
    border-top: 9px solid #3ddc84;
    border-bottom-width: 0;
  }
  .gear.moving i { border-top-color: #ff453a; }
  .surface { color: #3ddc84; }
  .surface.moving { color: #7fd4ff; }
  .surface.out { color: #ffb340; }

  /* The landing, as it was made: low in the middle, out of the way of the view ahead. */
  .landing {
    position: absolute;
    left: 50%;
    bottom: 84px;
    padding: 10px 16px 12px;
    color: var(--mc-text);
    text-align: center;
    transform: translateX(-50%);
    pointer-events: none;
  }
  .landing h2 { margin: 0 0 6px; font: var(--mc-type-heading); }
  .landing p { display: flex; gap: 14px; justify-content: center; margin: 0; font: 600 13px/1.3 var(--mc-font); }
  .landing .again { margin-top: 8px; color: var(--mc-text-2); font-weight: 500; }
  .landing .runway { margin-top: 6px; }
  .grade {
    margin-left: 8px;
    padding: 2px 8px;
    border-radius: var(--mc-radius-pill);
    font: 700 11px/1.4 var(--mc-font);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .grade.butter, .grade.smooth { background: rgba(61, 220, 132, 0.25); color: #3ddc84; }
  .grade.firm { background: rgba(255, 179, 64, 0.25); color: #ffb340; }
  .grade.hard { background: rgba(255, 69, 58, 0.25); color: #ff453a; }
  /* Every top clear of the status bar, a phone's clock and all, where there is one; each where it fits (`neBeside`). */
  .corner-nw { top: calc(var(--mc-safe-top) + var(--nw-top, 16px)); left: 16px; }
  .corner-ne { top: calc(var(--mc-safe-top) + var(--ne-top, 16px)); right: var(--ne-right, 246px); }
  .corner-sw { bottom: 32px; left: 16px; }
  .corner-se { bottom: 32px; right: 16px; }

  /* The map of the flight, from outside: on the left over the readouts there, clear of the corners and the middle. */
  .flight-deck > :global(.flight-minimap) {
    position: absolute;
    left: 16px;
    bottom: 124px;
  }
  /* The horizon over it, on the same edge: the two read together, as a pilot's eye goes from one to the other. */
  .flight-deck { --flight-minimap-size: 196px; --flight-horizon-size: 132px; --quick-room: 0px; }
  .flight-deck:has(> :global(.quick.over-profile)) { --quick-room: 54px; }
  .flight-deck > :global(.flight-horizon) {
    position: absolute;
    left: 16px;
    bottom: calc(124px + var(--flight-minimap-size) + 12px);
  }
  /* The weather along the track: low in the middle, between the readouts in the corners. */
  .flight-deck > :global(.flight-profile) {
    position: absolute;
    left: 50%;
    bottom: 32px;
    width: min(760px, calc(100% - 352px));
    height: 116px;
    transform: translateX(-50%);
  }
  /* A narrow window has no room between its corners: over them, the width of the window, and beside the chart from outside. */
  @container mc-frame (max-width: 900px) {
    .flight-deck > :global(.flight-profile) {
      left: 16px;
      right: 16px;
      bottom: 124px;
      width: auto;
      transform: none;
    }
    .flight-deck > :global(.quick.over-profile) { bottom: 252px; }
    .flight-deck.view-outside > :global(.flight-profile) { left: calc(16px + var(--flight-minimap-size) + 12px); }
  }
  /* Under a finger the bottom is the controls': up where the chart and the horizon stand without it, short of the readouts on the right. */
  .flight-deck.touch > :global(.flight-profile) {
    top: calc(var(--deck-top) + var(--maps-down));
    bottom: auto;
    left: var(--deck-left);
    right: calc(var(--deck-right) + var(--se-width) + 8px);
    width: auto;
    height: 84px;
    transform: none;
  }
  /* A low window has less room between its corners. */
  @container mc-frame (max-height: 560px) {
    .flight-deck { --flight-minimap-size: 144px; --flight-horizon-size: 104px; }
  }

  /* A storm's mark: a small diamond over it on a thin stem, and two lines of
     small print beside it. Quiet: it is a note on the view, not part of it. */
  .marks { position: absolute; inset: 0; overflow: hidden; }
  .rays { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  /* A radar a beam comes from: its name and how it saw the storm, beside where it stands, smaller than a storm's mark. */
  .radar {
    position: absolute;
    top: 0;
    left: 0;
    display: grid;
    grid-template-columns: auto auto;
    column-gap: 6px;
    align-items: center;
    width: max-content;
    margin: -6px 0 0 -4px;
    opacity: 0;
    color: #e2faff;
    font: 600 10px/1.25 var(--mc-font);
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    text-shadow: 0 0 3px rgba(0, 0, 0, 0.85);
    pointer-events: none;
    transition: opacity 0.4s;
    will-change: transform;
  }
  .radar i { grid-row: 1 / span 2; width: 8px; }
  .radar span { justify-self: start; padding: 0 4px; border-radius: 3px; background: rgba(6, 22, 30, 0.4); }
  .radar span:last-child { font-weight: 500; opacity: 0.8; }
  /* A rotation in the storm looked into by its wind: a ring that turns where it is, with what was measured of it beside it. */
  .spin {
    position: absolute;
    top: 0;
    left: 0;
    display: grid;
    grid-template-columns: auto auto;
    column-gap: 6px;
    align-items: center;
    width: max-content;
    margin: -9px 0 0 -9px;
    opacity: 0;
    color: #fff;
    font: 700 11px/1.25 var(--mc-font);
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    text-shadow: 0 0 3px rgba(0, 0, 0, 0.85);
    pointer-events: none;
    transition: opacity 0.4s;
    will-change: transform;
  }
  .spin i {
    grid-row: 1 / span 2;
    width: 18px;
    height: 18px;
    box-sizing: border-box;
    border: 2px dashed #fff;
    border-radius: 50%;
    box-shadow: 0 0 4px rgba(0, 0, 0, 0.7);
    animation: spin 4s linear infinite;
  }
  .spin span { justify-self: start; padding: 0 4px; border-radius: 3px; background: rgba(6, 22, 30, 0.45); }
  .spin span:last-child { font-weight: 500; opacity: 0.85; }
  @keyframes spin { to { transform: rotate(-360deg); } }
  .mark {
    position: absolute;
    top: 0;
    left: 0;
    display: grid;
    grid-template-columns: auto auto;
    column-gap: 7px;
    align-items: center;
    width: max-content;
    margin: -5px 0 0 -5px;
    opacity: 0;
    color: #fff;
    font: 600 11px/1.25 var(--mc-font);
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.02em;
    text-shadow: 0 0 3px rgba(0, 0, 0, 0.85), 0 1px 1px rgba(0, 0, 0, 0.6);
    transition: opacity 0.25s;
    will-change: transform;
  }
  .mark i {
    grid-row: 1 / span 2;
    position: relative;
    width: 8px;
    height: 8px;
    border: 1.5px solid var(--mark, #fff);
    box-shadow: 0 0 3px rgba(0, 0, 0, 0.7);
    transform: rotate(45deg);
  }
  /* The stem, down towards the storm: from the diamond's lower corner, fading. */
  .mark i::after {
    content: "";
    position: absolute;
    top: 100%;
    left: 100%;
    width: 1px;
    height: 44px;
    background: linear-gradient(rgba(255, 255, 255, 0.7), rgba(255, 255, 255, 0));
    transform: rotate(-45deg);
    transform-origin: top left;
  }
  /* A faint plate behind each line: the label is white, and so is the cloud it floats over. */
  .mark span {
    justify-self: start;
    padding: 0 4px;
    border-radius: 3px;
    background: rgba(8, 12, 18, 0.34);
  }
  .mark span:last-child { font-weight: 500; opacity: 0.85; }
  /* A button, to look into its storm; drawn as the note it is. */
  .mark {
    padding: 0;
    border: 0;
    background: none;
    text-align: left;
    cursor: pointer;
    pointer-events: none;
  }
  .mark:hover i, .mark.inspected i { background: color-mix(in srgb, var(--mark, #fff) 55%, transparent); }
  .mark.inspected i { box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.35), 0 0 3px rgba(0, 0, 0, 0.7); }
  /* A cloud the satellite saw, no storm: a ring, not a diamond, and its stem from its foot. */
  .mark.cloud i { border-radius: 50%; }
  .mark.cloud i::after { left: calc(50% + 3.5px); top: calc(50% + 3.5px); height: 34px; }
  /* In the clean view a mark is as little as says what it is; the rest under the pointer, or once it is picked. */
  .view-clean .mark span { background: none; }
  .view-clean .mark:not(:hover, .inspected) span:last-child { display: none; }
  .view-clean .mark:not(:hover, .inspected) span { opacity: 0.8; }
  /* What else is over it: hardly there until it is looked for. */
  .faint {
    position: absolute;
    display: flex;
    align-items: center;
    color: #fff;
    opacity: 0.32;
    filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.6));
    transition: opacity 0.2s;
  }
  :is(.to-settings, .next-view) {
    /* Out in the corner, into what a notch or an island cuts off beside the view: they are halfway down it. */
    top: calc(max(var(--mc-safe-top), 0px) + 10px);
    right: 10px;
    justify-content: center;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    background: none;
    font-size: 17px;
    cursor: pointer;
    pointer-events: auto !important;
  }
  .to-settings:is(:hover, :focus-visible, [aria-pressed="true"]), .next-view:is(:hover, :focus-visible) { opacity: 0.9; }
  :is(.to-settings, .next-view):focus-visible { outline: 2px solid var(--mc-accent); outline-offset: -4px; }
  /* As the map's own (Logo.svelte), without its glass. */
  .brand {
    bottom: max(14px, var(--mc-safe-bottom));
    /* Into the strip beside the view, as far as the screen's round corner leaves it whole. */
    left: clamp(16px, var(--mc-safe-left), 26px);
    gap: 7px;
    font: 600 15px/1 var(--mc-font);
    letter-spacing: -0.01em;
  }
  .brand img { width: 22px; height: 22px; }

  /* How the storm looked into is opened: a bar at the top, in the middle, large enough to hit while flying. */
  .flight-deck > .inspect {
    position: absolute;
    top: var(--bar-top);
    left: 50%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px 6px 8px;
    transform: translateX(-50%);
    pointer-events: auto;
    /* Over the view the bar's writing is light in either theme: the chosen one's lens is a lighter glass, not a white card. */
    --mc-sheet-card: rgba(255, 255, 255, 0.26);
  }
  .flight-deck > .inspect :global(*) { pointer-events: auto; }
  .flight-deck > .inspect > .modes { display: flex; align-items: center; gap: 10px; }
  /* Cut open, it has a second row: where the cut stands. */
  .flight-deck > .inspect.cutting {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    border-radius: 22px;
  }
  .cut-set {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 4px 2px;
    color: var(--mc-text);
    font-size: 14px;
    font-weight: 600;
  }
  .cut-set button {
    height: 34px;
    min-width: 34px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-sheet-card);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .cut-set button:hover { background: rgba(255, 255, 255, 0.38); }
  .cut-set button.turn { padding: 0; }
  .cut-set .depth {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  /* A track of its own: a browser's is lost on the glass. The thumb in Studio's accent, which the cut's sheet is drawn in. */
  .cut-set input[type="range"] {
    flex: 1;
    min-width: 80px;
    height: 4px;
    margin: 0;
    border-radius: 2px;
    background: rgba(255, 255, 255, 0.4);
    appearance: none;
    cursor: pointer;
  }
  .cut-set input[type="range"]::-webkit-slider-thumb {
    width: 18px;
    height: 18px;
    border: 2px solid #fff;
    border-radius: 50%;
    background: #ff9e1c;
    appearance: none;
  }
  .cut-set input[type="range"]::-moz-range-thumb {
    width: 14px;
    height: 14px;
    border: 2px solid #fff;
    border-radius: 50%;
    background: #ff9e1c;
  }
  /* The way to one of the storm's radars, beside the ways of looking into it: a disc, as the one that lets go of it. */
  .inspect .tour {
    flex: none;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: var(--mc-sheet-card);
    color: var(--mc-text);
    font-size: 16px;
    cursor: pointer;
  }
  .inspect .tour:hover { background: rgba(255, 255, 255, 0.38); }
  /* The tour's bar: the radar, the tilt stepped, and what the scan misses, a row each. */
  .tilt-set { min-width: min(600px, calc(100vw - 24px)); color: var(--mc-text); font-size: 14px; font-weight: 600; }
  .tilt-set .modes { justify-content: space-between; padding-left: 8px; }
  .tilt-set .modes b { font-size: 16px; }
  .tilt-set .modes .from { flex: 1; min-width: 0; overflow: hidden; color: var(--mc-text-2); white-space: nowrap; text-overflow: ellipsis; }
  .tilt-set .step { display: flex; align-items: center; gap: 8px; padding: 0 4px; }
  .tilt-set .step output { font-variant-numeric: tabular-nums; }
  .tilt-set .step span { flex: 1; text-align: right; color: var(--mc-text-2); font-variant-numeric: tabular-nums; }
  .tilt-set button {
    height: 34px;
    min-width: 34px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--mc-radius-pill);
    background: var(--mc-sheet-card);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .tilt-set button.turn { padding: 0; }
  .tilt-set button:hover:not(:disabled) { background: rgba(255, 255, 255, 0.38); }
  .tilt-set button:disabled { opacity: 0.4; cursor: default; }
  .tilt-set .missed { display: flex; align-items: center; gap: 8px; margin: 0; padding: 0 8px 4px; font-weight: 500; }
  /* The colour the storm has where no beam passes (lib/tiltLight.ts, `TILT_UNSEEN`). */
  .tilt-set .missed.unlisted i { background: rgb(102, 115, 140); }
  .tilt-set .missed i { flex: none; width: 14px; height: 14px; border-radius: 4px; background: rgb(158, 51, 107); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25); }
  /* On to the next storm and the next view (FlightQuick.svelte): at the foot in the middle, over the weather along the track where that is up. */
  .flight-deck > :global(.quick) {
    position: absolute;
    left: 50%;
    bottom: calc(max(var(--mc-safe-bottom), 0px) + 32px);
    transform: translateX(-50%);
  }
  .flight-deck > :global(.quick.over-profile) { bottom: 160px; }
  /* The bubble's row in the bar at the top. */
  .bubble-set {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 0 0 8px;
    color: var(--mc-text);
    font: 600 14px/1.2 var(--mc-font);
    white-space: nowrap;
  }
  .bubble-set output { min-width: 66px; font-variant-numeric: tabular-nums; }
  .bubble-set .costs { color: var(--mc-text-2); font-weight: 500; }
  .bubble-set input {
    flex: 1;
    min-width: 120px;
    height: 28px;
    margin: 0;
    background: transparent;
    appearance: none;
    cursor: pointer;
  }
  /* A film's colours along it: what it is the size of. */
  .bubble-set input::-webkit-slider-runnable-track {
    height: 8px;
    border-radius: 4px;
    background: linear-gradient(to right, #9fe3ff, #d9c2ff, #ffd0e6, #c6ffe6);
    box-shadow: inset 0 0 0 1px var(--mc-hairline);
  }
  .bubble-set input::-moz-range-track {
    height: 8px;
    border-radius: 4px;
    background: linear-gradient(to right, #9fe3ff, #d9c2ff, #ffd0e6, #c6ffe6);
    box-shadow: inset 0 0 0 1px var(--mc-hairline);
  }
  .bubble-set input::-webkit-slider-thumb {
    width: 20px;
    height: 20px;
    margin-top: -6px;
    border: 2px solid #fff;
    border-radius: 50%;
    background: rgba(160, 225, 255, 0.55);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
    appearance: none;
  }
  .bubble-set input::-moz-range-thumb {
    width: 16px;
    height: 16px;
    border: 2px solid #fff;
    border-radius: 50%;
    background: rgba(160, 225, 255, 0.55);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
  }
  /* A narrow window has no room for what it costs: the board says that. */
  @container mc-frame (max-width: 900px) {
    .bubble-set .costs { display: none; }
  }
  /* What a storm's outflow is drawn in: low in the middle, over those and the weather along the track where that is up. */
  .flight-deck > .outflow-set {
    position: absolute;
    left: 50%;
    bottom: calc(160px + var(--quick-room));
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 8px 6px 14px;
    color: var(--mc-text);
    font: 600 13px/1.2 var(--mc-font);
    white-space: nowrap;
    transform: translateX(-50%);
    pointer-events: auto;
  }
  .flight-deck > .outflow-set :global(*) { pointer-events: auto; }
  .outflow-set .sort { display: flex; align-items: center; gap: 6px; font-weight: 500; }
  .outflow-set output { font-weight: 600; font-variant-numeric: tabular-nums; }
  .outflow-set .none, .outflow-set .costs { color: var(--mc-text-2); font-weight: 500; }
  /* The colours it is drawn in (layers/weatherPass.ts). */
  .outflow-set i { flex: none; width: 18px; height: 6px; border-radius: 3px; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25); }
  .outflow-set i.falling { background: #4da8ff; }
  .outflow-set i.spreading { background: #b8fff0; }
  .outflow-set i.rising { background: #ffa838; }
  /* A window not wide enough for it beside the scope has what it says of the hazards on a line of its own. */
  @container mc-frame (max-width: 1100px) {
    .flight-deck > .outflow-set { flex-wrap: wrap; justify-content: center; row-gap: 4px; border-radius: 20px; }
    .outflow-set .costs { order: 9; flex-basis: 100%; text-align: center; }
  }
  @container mc-frame (max-width: 900px) {
    .flight-deck > .outflow-set { bottom: calc(252px + var(--quick-room)); }
  }
  /* Under the chooser while the storm is coloured by its wind: the palette, and whose wind it is. */
  .wind-says {
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: min(84vw, 460px);
    margin: 0;
    padding: 0 6px 2px;
    color: var(--mc-text);
    font-size: 13px;
    font-weight: 600;
    line-height: 1.3;
  }
  .wind-says i { flex: none; width: 54px; height: 8px; border-radius: 4px; box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25); }
  .peel-set {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 6px 2px;
    color: var(--mc-text);
    font-size: 14px;
    font-weight: 600;
  }
  .peel-set input {
    flex: 1;
    min-width: 80px;
    height: 28px;
    margin: 0;
    background: transparent;
    appearance: none;
    cursor: pointer;
  }
  .peel-set input::-webkit-slider-runnable-track {
    height: 8px;
    border-radius: 4px;
    background: var(--track);
    box-shadow: inset 0 0 0 1px var(--mc-hairline);
  }
  .peel-set input::-moz-range-track {
    height: 8px;
    border-radius: 4px;
    background: var(--track);
    box-shadow: inset 0 0 0 1px var(--mc-hairline);
  }
  .peel-set input::-webkit-slider-thumb {
    width: 22px;
    height: 22px;
    margin-top: -7px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
    appearance: none;
  }
  .peel-set input::-moz-range-thumb {
    width: 22px;
    height: 22px;
    border: 0;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
  }
  .peel-set output,
  .cut-set output {
    min-width: 4.6em;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .flight-deck > .inspect :global(.segmented button) {
    height: 40px;
    padding: 0 20px;
    font-size: 16px;
    font-weight: 600;
  }
  /* The cards and the warnings, and a recording's mark, stand clear of it, however many rows it has. */
  .flight-deck :is(.inspect, .popups, .rec) { --bar-top: calc(var(--mc-safe-top) + 14px); }
  .flight-deck.barred .popups { top: max(calc(var(--mc-safe-top) + var(--popups-top)), calc(var(--bar-top) + var(--bar-height) + 16px)); }
  .flight-deck.barred .alerts { top: max(13%, calc(var(--bar-top) + var(--bar-height) + 16px)); }
  .flight-deck.barred .rec { top: calc(var(--bar-top) + var(--bar-height) + 10px); }
  /* In a window too narrow for it between the speed and the altitude, it goes under them. */
  @container mc-frame (max-width: 1100px) {
    .flight-deck :is(.inspect, .popups, .rec) { --bar-top: calc(var(--mc-safe-top) + 60px); }
  }
  .mark.target i { border-color: #ff4fd8; }
  .mark.target span:first-of-type { color: #ffc2f1; }

  /*
   * The cards and the alerts: one column in the middle, under the top's
   * readouts (`popupsTop`), as wide as its widest card; the board's card
   * scrolls where it would reach the readouts at the foot. Under a finger,
   * not a column: each stands where the touch layout puts it.
   */
  .popups {
    position: absolute;
    top: calc(var(--mc-safe-top) + var(--popups-top, 56px));
    left: 0;
    right: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: max-content;
    max-width: calc(100% - 32px);
    margin: 0 auto;
  }
  .popups > :global(*) { flex: none; max-width: 100%; }
  .flight-deck:not(.touch) .popups > :global(.board-card) { max-height: calc(100cqh - var(--mc-safe-top) - var(--popups-top, 56px) - 120px); }
  .flight-deck.touch .popups { display: contents; }
  /* The settings, at the right: between the buttons they are opened from and the readouts at the foot (`dockTop`), and most of the view left to see. */
  .flight-deck > :global(section.settings) {
    position: absolute;
    top: calc(var(--mc-safe-top) + var(--dock-top));
    right: 14px;
    width: min(320px, calc(100% - 28px));
    max-height: calc(100% - var(--mc-safe-top) - var(--dock-top) - var(--dock-foot));
    pointer-events: auto;
  }
  /* Its top is the touch layout's, as are those for a storm looked into above: in the column, it has none. */
  .alerts {
    top: max(13%, calc(var(--mc-safe-top) + 56px));
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }
  .flight-deck.touch .alerts {
    position: absolute;
    left: 8px;
    right: 8px;
  }
  .alerts p { margin: 0; }
  .warning {
    padding: 6px 16px;
    border: 2px solid #ff453a;
    border-radius: 6px;
    background: rgba(10, 0, 0, 0.6);
    color: #ff453a;
    font: 800 20px/1 var(--mc-font);
    letter-spacing: 0.08em;
    white-space: pre;
    animation: blink 0.9s steps(2, start) infinite;
  }
  .alerts .on {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: var(--mc-pill-h);
    padding: 0 16px;
    border: 0;
    background: var(--mc-accent);
    color: #fff;
    font: 600 14px/1 var(--mc-font);
    white-space: nowrap;
    cursor: pointer;
    pointer-events: auto;
    touch-action: manipulation;
  }
  .flight-deck.touch .alerts .on { height: 44px; padding: 0 20px; }
  .alerts .on:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .alerts .on kbd { opacity: 0.7; font: 600 11px/1 var(--mc-font); }
  .note {
    padding: 6px 14px;
    border-radius: var(--mc-radius-pill);
    background: rgba(5, 7, 10, 0.6);
    font: 600 13px/1.2 var(--mc-font);
  }
  /* The question before a flight ends: over everything, the view dimmed behind it. */
  .ask {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: rgba(5, 7, 10, 0.45);
    pointer-events: auto;
  }
  .ask section { max-width: 340px; padding: 18px 20px; color: var(--mc-text); text-align: center; }
  .ask h2 { margin: 0 0 6px; font: var(--mc-type-heading); }
  .ask p { margin: 0 0 14px; color: var(--mc-text-2); font: 13px/1.4 var(--mc-font); }
  .ask .choices { display: flex; gap: 10px; justify-content: center; }
  .ask button {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: var(--mc-pill-h);
    padding: 0 14px;
    border: 1px solid color-mix(in srgb, var(--mc-text) 25%, transparent);
    background: transparent;
    color: var(--mc-text);
    font: 600 13px/1 var(--mc-font);
    cursor: pointer;
    pointer-events: auto;
  }
  .ask button.end { border-color: transparent; background: var(--mc-accent); color: #fff; }
  .ask button:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  .ask kbd { opacity: 0.7; font: 600 11px/1 var(--mc-font); }
  /* Quieter than the answers: a link-like line under them. */
  .ask button.share { margin: 12px auto 0; height: auto; padding: 4px 8px; border: 0; color: var(--mc-text-2); font-size: 12px; }
  .ask button.share:hover { color: var(--mc-text); }
  .ask button.share :global(svg) { width: 11px; height: 11px; }
  .warning.steady { animation: none; letter-spacing: 0.02em; white-space: normal; }
  .warning.caution { border-color: #ffb340; background: rgba(10, 6, 0, 0.6); color: #ffb340; }
  .warning.silenced { opacity: 0.45; animation: none; }
  .note.caution { color: #ffb340; font-weight: 700; }
  .note.feat { border: 1px solid rgba(191, 140, 255, 0.7); color: #e2ccff; font-weight: 700; animation: feat 0.35s ease-out; }
  @keyframes feat { from { opacity: 0; transform: scale(0.85); } }
  .readouts .score.earning { color: #d9b8ff; }
  @keyframes blink { to { visibility: hidden; } }
  @media (prefers-reduced-motion: reduce) {
    .warning, .note.feat, .spin i, .fade p, .fade time::before { animation: none; }
  }

  /* The way out and the whole screen, side by side in the corner. */
  .corner {
    position: absolute;
    top: calc(var(--mc-safe-top) + 14px);
    right: 14px;
    display: flex;
    gap: 8px;
  }
  .leave.full { width: var(--mc-pill-h); padding: 0; justify-content: center; }
  .leave {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: var(--mc-pill-h);
    padding: 0 12px;
    border: 0;
    color: var(--mc-text);
    font: 600 12px/1 var(--mc-font);
    cursor: pointer;
    pointer-events: auto !important;
  }
  .leave :global(svg) { width: 12px; height: 12px; }
  .leave:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 2px; }
  .rec {
    position: absolute;
    top: calc(var(--mc-safe-top) + 20px);
    left: 50%;
    padding: 4px 10px;
    border-radius: var(--mc-radius-pill);
    background: #ff453a;
    color: #fff;
    font: 700 11px/1 var(--mc-font);
    transform: translateX(-50%);
  }
  /* The sound off, M: small, under the way out, as it stays for the flight. */
  .muted {
    position: absolute;
    top: calc(var(--mc-safe-top) + var(--muted-top, 50px));
    right: 14px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border-radius: var(--mc-radius-pill);
    background: rgba(5, 7, 10, 0.55);
    color: #c9d0d8;
    font: 600 11px/1 var(--mc-font);
  }
  .muted :global(svg) { width: 11px; height: 11px; }
  .credits {
    position: absolute;
    right: 8px;
    bottom: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
  }
  .licences-link {
    min-height: 24px;
    padding: 4px 8px;
    border: 0;
    background: none;
    color: rgba(255, 255, 255, 0.72);
    font: 500 10px/1.3 var(--mc-font);
    text-shadow: 0 0 3px rgba(0, 0, 0, 0.9);
    cursor: pointer;
    pointer-events: auto !important;
  }
  .licences-link:focus-visible { outline: 2px solid var(--mc-accent); outline-offset: 1px; }
  /* The licences: a card in the middle, over a scrim that closes it, its list scrolling inside it. */
  .licences-scrim {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    padding: max(12px, var(--mc-safe-top)) max(16px, var(--mc-safe-right)) max(12px, var(--mc-safe-bottom)) max(16px, var(--mc-safe-left));
    background: rgba(0, 0, 0, 0.35);
    pointer-events: auto !important;
  }
  .licences {
    display: flex;
    flex-direction: column;
    width: min(560px, 100%);
    max-height: 100%;
    min-height: 0;
    box-sizing: border-box;
    color: var(--mc-text);
    pointer-events: auto;
  }
  .licences header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 12px 6px 18px; }
  .licences h2 { margin: 0; font: var(--mc-type-heading); }
  .licences-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    touch-action: pan-y;
    overscroll-behavior: contain;
    padding: 0 18px 16px;
    font: 12px/1.45 var(--mc-font);
    color: var(--mc-text-2);
    -webkit-user-select: text;
    user-select: text;
  }
  .licences-body :global(h3) { margin: 12px 0 4px; color: var(--mc-text); font: 600 13px/1.3 var(--mc-font); }
  .licences-body :global(ul) { margin: 0; padding-left: 18px; }
  .licences-body :global(li + li) { margin-top: 4px; }
  .licences-body :global(p) { margin: 6px 0 0; }
  .licences-body :global(a) { color: var(--mc-accent); }
  .licences-body .all { margin-top: 12px; }
  .inset-probe {
    position: absolute;
    visibility: hidden;
    padding-left: var(--mc-safe-left);
    padding-right: var(--mc-safe-right);
    pointer-events: none;
  }

  /* Flown by touch (TouchControls.svelte), the foot of the screen is the
     thumbs': the stick on the right, the lever on the left, the strip of
     buttons between them. What stood there stands along the top instead, and
     inside whatever a phone's screen cuts off its corners and its edges. */
  .flight-deck.touch {
    --deck-left: max(16px, calc(var(--mc-safe-left) + 6px));
    --deck-right: max(14px, calc(var(--mc-safe-right) + 6px));
    --deck-top: max(12px, calc(var(--mc-safe-top) + 4px));
    /* Where the strip and what is over it stand (TouchControls.svelte): down to the foot of the screen, clear of the bar a
       phone is swiped home by only as far as a press needs. */
    --foot-bottom: max(6px, calc(var(--mc-safe-bottom) - 10px));
  }
  .flight-deck.touch .corner-nw { top: var(--deck-top); left: var(--deck-left); }
  /* Beside the speed and the score, or under them (`swUnder`). */
  .flight-deck.touch .corner-sw { top: calc(var(--deck-top) + var(--sw-down)); bottom: auto; left: calc(var(--deck-left) + var(--sw-along)); }
  /* Beside the top row's buttons, however many there are and however wide the way out is said. */
  .flight-deck.touch .corner-ne, .flight-deck.touch .corner-ne.beside-screen { top: var(--deck-top); right: calc(var(--deck-right) + var(--corner-room)); }
  .flight-deck.touch .corner-se { top: calc(var(--deck-top) + 46px); bottom: auto; right: var(--deck-right); }
  .flight-deck.touch .corner { top: calc(var(--deck-top) - 2px); right: var(--deck-right); }
  /*
   * On its side, on a phone whose notch or island cuts a strip off the left
   * of the view (`sides`): the round buttons in that strip, from the top and
   * from the foot, where they stay clear of the screen's rounded corners and
   * of the island halfway down; the way out alone in the top row. The strip
   * on the right is the stick's.
   */
  .flight-deck.touch.sides .corner { display: contents; }
  .flight-deck.touch.sides .corner > .leave { position: absolute; }
  .flight-deck.touch.sides .corner > .out { top: calc(var(--deck-top) - 2px); right: var(--deck-right); }
  .flight-deck.touch.sides .corner > .full { left: max(4px, calc((var(--mc-safe-left) - 36px) / 2)); }
  .flight-deck.touch.sides .corner > .help { top: 22px; }
  .flight-deck.touch.sides .corner > .settings { top: 62px; }
  .flight-deck.touch.sides .corner > .music { bottom: 62px; }
  .flight-deck.touch.sides .corner > .share { bottom: 22px; }
  .flight-deck.touch.sides .corner > .screen { top: 102px; }
  /* The credits' way in under the settings button, out of the row, which it would widen into the readouts beside it;
     on its side, under the settings in the strip on the left. */
  .flight-deck.touch .corner > .licences-link {
    position: absolute;
    top: calc(100% + 2px);
    /* The middle of the second button: the help button and the row's gap before it, and half of it (36px under a finger). */
    left: calc(36px + 8px + 18px);
    white-space: nowrap;
    transform: translateX(-50%);
  }
  .flight-deck.touch.sides .corner > .licences-link {
    position: absolute;
    top: 102px;
    transform: none;
    white-space: normal;
    left: max(0px, calc((var(--mc-safe-left) - 52px) / 2));
    width: 52px;
    padding: 4px 0;
    text-align: center;
  }
  .flight-deck.touch.sides.fullscreen-able .corner > .licences-link { top: 142px; }
  /* Under a browser's bars (`stripOver`): three of the buttons under the island, and over it the help and the link, or the link alone. */
  .flight-deck.touch.sides:is(.strip-one, .strip-none) .corner > .settings { top: auto; bottom: 94px; }
  .flight-deck.touch.sides:is(.strip-one, .strip-none) .corner > .music { bottom: 54px; }
  .flight-deck.touch.sides:is(.strip-one, .strip-none) .corner > .share { bottom: 14px; }
  .flight-deck.touch.sides.strip-one .corner > .help { top: 8px; }
  .flight-deck.touch.sides.strip-one .corner > .licences-link { top: 44px; }
  .flight-deck.touch.sides.strip-none .corner > .help { top: calc(var(--deck-top) - 2px); right: calc(var(--deck-right) + var(--out-width) + 8px); left: auto; }
  .flight-deck.touch.sides.strip-none.notched .corner > .settings {
    top: calc(var(--deck-top) - 2px);
    right: calc(var(--deck-right) + var(--out-width) + 8px + 44px);
    bottom: auto;
    left: auto;
  }
  .flight-deck.touch.sides.strip-none .corner > .licences-link { top: 4px; }
  /* The top row's music button says whether the sound is off. */
  .flight-deck.touch .muted { display: none; }
  /* Over the strip, opened or not, and the bar over that. */
  .flight-deck.touch .landing { bottom: calc(var(--foot-bottom) + var(--foot-height) + 8px); }
  /* The settings on the left, over the lever, which stays where it is put: the stick is still there to fly by. */
  .flight-deck.touch > :global(section.settings) {
    top: calc(var(--deck-top) + 46px);
    right: auto;
    left: var(--deck-left);
    width: min(320px, 46%);
    max-height: calc(100% - var(--deck-top) - 46px - max(10px, var(--mc-safe-bottom)));
  }
  /* The map from outside: under the readouts on the left, over the lever. */
  .flight-deck.touch > :global(.flight-minimap) {
    top: calc(var(--deck-top) + var(--maps-down));
    bottom: auto;
    left: var(--deck-left);
  }
  .flight-deck.touch > :global(.flight-horizon) {
    top: calc(var(--deck-top) + var(--maps-down));
    bottom: auto;
    left: calc(var(--deck-left) + var(--flight-minimap-size) + 8px);
  }
  /* No keys to answer with. */
  .flight-deck.touch .ask kbd { display: none; }
  .flight-deck.touch .ask button { height: 44px; padding: 0 18px; }
  .flight-deck.touch .leave { height: 36px; }
  .flight-deck.touch .leave.full { width: 36px; }

  /* Held upright a phone has its strip over the thumbs, and the bar with the next storm and the next view between them; a landing is said lower. */
  @container mc-frame (orientation: portrait) and (max-width: 700px) {
    .flight-deck.touch { --foot-bottom: calc(max(14px, calc(var(--mc-safe-bottom) + 4px)) + clamp(128px, 39cqh, 188px) + 62px); }
    /* An alert, or the bar a storm is looked into with, goes before the word about turning the phone: there is room for one of them. */
    .flight-deck.touch:is(.barred, :has(.alerts > :global(p))) :global(.said.turn) { visibility: hidden; }
    .flight-deck.touch .landing { bottom: calc(max(14px, var(--mc-safe-bottom)) + 100px); }
  }
  /* The bar a storm is looked into with, where there is room for it (`barDown`, `barMiddle`), and under it the alerts and the weather ahead. */
  .flight-deck.touch :is(.inspect, .popups, .rec) { --bar-top: calc(var(--deck-top) + var(--bar-down)); }
  .flight-deck.touch > .inspect { left: var(--bar-middle); width: max-content; max-width: calc(100% - 16px); box-sizing: border-box; }
  /* A tablet held upright: the alerts under the map and the horizon, or the weather ahead, which reach the middle. */
  @container mc-frame (min-width: 561px) and (max-width: 900px) and (min-height: 521px) {
    .flight-deck.touch.mapped .alerts { top: calc(var(--deck-top) + var(--maps-down) + var(--flight-minimap-size) + 10px); }
  }
  @container mc-frame (min-width: 561px) and (min-height: 521px) {
    .flight-deck.touch:has(> :global(.flight-profile)) .alerts { top: calc(var(--deck-top) + var(--maps-down) + 94px); }
  }
  .flight-deck.touch.barred .alerts { top: calc(var(--bar-top) + var(--bar-height) + 12px); }

  /* A phone: less of everything, and only what a flight is flown by. */
  @container mc-frame (max-height: 520px) or (max-width: 560px) {
    .flight-deck.touch .readouts > div { gap: 1px 8px; padding: 5px 9px; }
    .flight-deck.touch .readouts :global(dt) { font-size: 10px; }
    .flight-deck.touch .readouts :global(dd) { font-size: 13px; }
    /* The heading stays; the air outside and the frames a second are a desk's to read. */
    .flight-deck.touch .corner-sw :is(dt, dd):nth-of-type(n + 2) { display: none; }
    /* The speed and the score on one line, or on two where what else is in the row leaves no room. The best score is a desk's to read. */
    .flight-deck.touch .corner-nw {
      display: flex;
      flex-wrap: wrap;
      gap: 1px 10px;
      max-width: calc(100% - var(--deck-left) - var(--deck-right) - var(--corner-room) - var(--ne-width) - var(--sw-width) - 12px);
      box-sizing: border-box;
    }
    .flight-deck.touch .corner-nw .pair { display: flex; align-items: start; gap: 6px; white-space: nowrap; }
    .flight-deck.touch .corner-nw .best { display: none; }
    /* The heading beside the altitude, which stays where it is however long the score gets. */
    .flight-deck.touch .corner-sw { top: var(--deck-top); left: auto; right: calc(var(--deck-right) + var(--corner-room) + var(--ne-width) + 6px); }
    /* With the map up, the heading is a pill on it. */
    .flight-deck.touch.mapped .corner-sw { display: none; }
    .flight-deck.touch > :global(.flight-minimap .heading) { display: flex; }
    /* The thrust and the surfaces: too much of a small view to cover. The lever and the strip say the rest of it. */
    .flight-deck.touch .corner-se { display: none; }
    .flight-deck.touch { --flight-minimap-size: 104px; --flight-horizon-size: 80px; }
    .flight-deck.touch > :global(:is(.flight-minimap, .flight-horizon, .flight-profile)) { top: calc(var(--deck-top) + 46px); }
  }
  /* On its side there is no room left between the top row's readouts. */
  @container mc-frame (max-height: 520px) {
    /* The map and the horizon under the readouts on the left, not over them, and clear of the lever under both: a little smaller. */
    .flight-deck.touch { --flight-minimap-size: 88px; --flight-horizon-size: 68px; }
    .flight-deck.touch > :global(:is(.flight-minimap, .flight-horizon, .flight-profile)) { top: calc(var(--deck-top) + var(--nw-height) + 8px); }
    /* The weather ahead leaves the right of the view open, and stops short of the licences, which hang under the buttons
       where there are no strips beside the view for them. */
    .flight-deck.touch > :global(.flight-profile) { right: calc(var(--deck-right) + 200px); }
    .flight-deck.touch:not(.sides) > :global(.flight-profile) { right: calc(var(--deck-right) + var(--corner-room)); }
    .flight-deck.touch .alerts { top: calc(var(--deck-top) + var(--bar-down)); }
    .flight-deck.touch .warning { padding: 5px 12px; font-size: 16px; }
    .flight-deck.touch .landing { padding: 8px 12px 9px; }
    .flight-deck.touch .landing p { gap: 10px; font-size: 12px; }
    .flight-deck.touch > .inspect { gap: 6px; padding: 4px 6px; }
    .flight-deck.touch > .inspect :global(.segmented button) { height: 34px; padding: 0 14px; font-size: 14px; }
  }
  /* With a browser's bars over it (`short`): the map beside the lever and the brakes, and no horizon, which would be in the middle of the view. */
  .flight-deck.touch.short > :global(.flight-minimap) { left: calc(var(--deck-left) + var(--levers)); }
  .flight-deck.touch.short > :global(.flight-horizon) { display: none; }
  /* The alerts in the middle, or from the map on where they are too long for that. */
  .flight-deck.touch.short.mapped .alerts {
    --beside-map: calc(var(--deck-left) + var(--levers) + var(--flight-minimap-size) + 10px);
    right: var(--beside-map);
    left: var(--beside-map);
    align-items: safe center;
    white-space: nowrap;
  }
  /* With the bar of the next storm and the next view in the top row (`quickTop`): the heading under the altitude, and the score under the
     speed once the two are too long for what is left. */
  @container mc-frame (max-height: 520px) {
    .flight-deck.touch.quick-up .corner-nw { flex-wrap: nowrap; max-width: none; }
    .flight-deck.touch.nw-stacked .corner-nw { flex-direction: column; }
    .flight-deck.touch.quick-up .corner-sw { top: calc(var(--deck-top) + var(--ne-height) + 6px); right: calc(var(--deck-right) + var(--corner-room)); }
  }
  /* A small phone on its side: the heading goes under the altitude. */
  @container mc-frame (max-height: 520px) and (max-width: 760px) {
    .flight-deck.touch .corner-nw { max-width: calc(100% - var(--deck-left) - var(--deck-right) - var(--corner-room) - var(--ne-width) - 6px); }
    .flight-deck.touch .corner-sw { top: calc(var(--deck-top) + var(--ne-height) + 6px); right: calc(var(--deck-right) + var(--corner-room)); }
    .flight-deck.touch > :global(.flight-profile) { top: calc(var(--deck-top) + 68px); }
    .flight-deck.touch > .inspect :global(.segmented button) { padding: 0 9px; font-size: 13px; }
    .flight-deck.touch .cut-set { gap: 6px; font-size: 13px; }
  }
  /* Held upright, the readouts go under the buttons and the licences under those, and the heading under the altitude. */
  @container mc-frame (max-width: 560px) {
    .flight-deck.touch .corner-nw { top: calc(var(--deck-top) + 60px); max-width: calc(100% - var(--deck-left) - var(--deck-right) - var(--ne-width) - 6px); }
    .flight-deck.touch .corner-ne, .flight-deck.touch .corner-ne.beside-screen { top: calc(var(--deck-top) + 60px); right: var(--deck-right); }
    .flight-deck.touch .corner-sw { top: calc(var(--deck-top) + 60px + var(--ne-height) + 6px); right: var(--deck-right); }
    .flight-deck.touch > :global(:is(.flight-minimap, .flight-horizon)) { top: calc(var(--deck-top) + 60px + var(--nw-height) + 8px); }
    /* Under the alerts, the width of the screen. */
    .flight-deck.touch > :global(.flight-profile) { top: calc(var(--deck-top) + 202px); right: var(--deck-right); height: 72px; }
    .flight-deck.touch .alerts { top: calc(var(--deck-top) + 150px); }
    /* As many ways of looking into a storm as there are fit across it, or go on in a second row. */
    .flight-deck.touch > .inspect { padding: 4px; }
    .flight-deck.touch > .inspect > .modes { flex-wrap: wrap; justify-content: center; gap: 4px 6px; }
    .flight-deck.touch > .inspect :global(button.edge) { margin: 0; }
    .flight-deck.touch > .inspect :global(.segmented button) { height: 34px; padding: 0 7px; font-size: 13px; }
    .flight-deck.touch > .inspect .tour { width: 34px; height: 34px; }
    /* No room beside anything: the lower half, and the view over it. */
    .flight-deck.touch > :global(section.settings) {
      top: 50%;
      right: 14px;
      left: 14px;
      width: auto;
      max-height: calc(50% - max(10px, var(--mc-safe-bottom)));
    }
  }
  /* Whatever the size, the weather ahead is under the bar a storm is looked into with, and an alert under both. */
  .flight-deck.touch.barred > :global(.flight-profile) { top: calc(var(--deck-top) + var(--bar-down) + var(--bar-height) + 12px); }
  .flight-deck.touch.barred:has(> :global(.flight-profile)) .alerts { top: calc(var(--bar-top) + var(--bar-height) + 106px); }
</style>
