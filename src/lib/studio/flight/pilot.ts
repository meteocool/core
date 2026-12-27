/**
 * Flies the aircraft of Studio's flight over the 3D map: the flight's
 * counterpart of the director, which plays a scene.
 *
 * Each frame it reads the keys, asks the map for the ground and the weather
 * where the aircraft is, steps the physics (physics.ts), and stands the
 * camera in the cockpit. What the instruments show it writes into one
 * telemetry object, which the flight deck reads every frame; the few things
 * that change now and then (the view, the warnings, a pause) go to
 * `flightStatus`, a store, which the deck's markup follows.
 *
 * Starting a flight borrows Studio's storm style, peel, lens and scan, and
 * leaving hands them back; the map's own changes are `Stage.setFlying`'s.
 */
import { get } from "svelte/store";
import { archiveStep, archiveWindow, cloudStyle, cloudsTime, peelLevel, peelManual, rotationSignatures } from "../../../stores";
import { isMapStyle, mapStyleOf } from "../../cloudStyle";
import { isHandheld } from "../../gpuBudget";
import type { CloudDeck } from "../../cloudDeck";
import type { CloudStyle } from "../../cloudStyle";
import { captionOf, recordStage, saveRecording } from "../director";
import type { FlightCut, InspectMode, Stage, StormTileInfo } from "../director";
import type { Recording } from "../record";
import { FLIGHT_VIEWS, flightStatus, INITIAL_FLIGHT_STATUS, nextFlightView, studioFlightOnly, studioFlying, studioFov, studioOpen } from "../store";
import type { ArchiveWindow } from "../../archive";
import type { FlightCrash, FlightStatus, FlightView, FlightWarning } from "../store";
import { indicatedFromTrue, machOf } from "./atmosphere";
import { Keys } from "./controls";
import { flightPausesAway } from "./awayPause";
import type { FlightAction } from "./controls";
import { FLAPS_MOST, IDLE_SPOOL, levelFlight, MAX_DT, moveGear, overspeed, SPEEDBRAKE, speedsFor, step, terrainAhead } from "./physics";
import type { AircraftState, Environment } from "./physics";
import { AIRCRAFT_SPECS } from "./aircraft";
import type { AircraftSpec } from "./aircraft";
import { aircraftOf, approachOf, cruiseSpeed, snapshotPart, strikesFrom } from "./plan";
import type { FlightPlan } from "./plan";
import type { FlightSnapshot, FlightStart } from "../flightLink";
import { leavesSky, PastSkies } from "./skies";
import { chooseApproach, offeredSystems, towards, wayInAt } from "./spawn";
import type { Approach, StormTile, Strike } from "./spawn";
import { historyStormBuild, listedSkies, pastSkyOf } from "./stormOfHistory";
import { baseMoved, USUAL_BASE_KM } from "./cloudBase";
import { cloudBaseAt } from "./stationAir";
import { CloudCover } from "./cloudCover";
import type { PickedCloud, SeenCloud } from "./cloudPick";
import { CLEAR_DECK, deckAirAt } from "./deckShape";
import { throughWindows } from "./cockpit";
import { flightSupport } from "./support";
import { coresOf, echoTop, flatOffset, MARK_APART_KM, MARK_REACH_KM, markAltitude, marksNear, MARKS_SHOWN } from "./marks";
import { bearingDeg, destination, distanceM, offsetM, wrap360 } from "./geo";
import { nearestAirport, runwayAt } from "./airports";
import type { AirportFix, Runway } from "./airports";
import { airportWorld, CHART_REACH } from "./airportWorld";
import { touchControls, touchFirst } from "./touch";
import { CUT_PUSH_STEP, CUT_TURN_STEP, cutNearest, cutThrough, facingFrom, moved, UNSET_CUT } from "./cut";
import type { CutSetting } from "./cut";
import { INSPECTION_KEY, markFor, readInspection } from "./inspection";
import type { SharedInspection } from "./inspection";
import type { RouteSection } from "./routeSection";
import type { StormMark } from "./marks";
import { pathRuns, radarAt, radarsOf, rayRuns } from "./radarRays";
import { motionOf, radarName, spinsNear, windPaint, windSiteOf } from "./windView";
import type { Spin } from "./windView";
import { alongCut, beginTops, freezingOver, besideKm, hasTops, readTops, scaleBeside, scaleSeen } from "./stormScale";
import type { ScaleSeen, StormScale, StormTop, TopsReading } from "./stormScale";
import { BEAM_WIDTH_DEG } from "../../tiltLight";
import { radarSite } from "../../radarSites";
import { scanOf } from "./tiltScan";
import { radarStepped, scanPartial, tiltAt, tiltStepped, TOUR_BEYOND_M, TOUR_FOV, TOUR_TOP_M, tourRadars, tourSaid, tourSpan, tourStand, TYPICAL_SCAN_DEG, typicalScan } from "./tiltTour";
import type { TourSeen } from "./tiltTour";
import { flightLight, lightOf, PAINTED_LIGHT, SUN_STEP, sunMoved, trailTint } from "./light";
import { nightLightOf } from "./night";
import { beamOverGround, darkness, groundBeam, lampsInCloud, lampsNow, lampsShown } from "./aircraftLights";
import { unitsNow } from "./units";
import type { UnitSystem } from "./settings";
import { CLOUD_QUALITY_LEAST, flightSettings, fovOf, framesMost, RENDER_SCALE_LEAST } from "./settings";
import { REAL_WIND_OFFERED, FlightWind, overGround, type Wind } from "./wind";
import { freezingLevelAloft, windCell } from "./windAloft";
import { sunReaching } from "./shade";
import { sunApart, type SunPlace } from "./sun";
import { skyTime, sunBearing, sunNow } from "./sunNow";
import type { Ray, RayRadar } from "./radarRays";
import { cloudMarks, inSight, measured, pinAltitude } from "./cloudMarks";
import type { CloudMark } from "./cloudMarks";
import { beamToSatellite, satelliteOf, satelliteSeen } from "./satellites";
import { cockpitEye, inAircraft, outsideEye, seenFrom, standingEye } from "./view";
import type { Attitude as FlightAttitude, Eye, Look, Vec3 } from "./view";
import { VERTICAL_SCALE } from "../../../layers/terrain";
import { toggleFullscreen } from "../../fullscreen";
import { airAt, noise, roughAir } from "./weather";
import { advance, BLAST_FROM, broken, harmed, intact, shown, shudder, surfacesLost } from "./damage";
import type { Damage, DamageEvent } from "./damage";
import {
  boltBrightness, boltPaths, boltThickness, buriedOf, CHARGE_ABOVE_BASE_M, CLOUD_FLASH_GLASS, cutBelow, FLASH_S, flicker, glare, hiddenBelow, LEADER_S, leaderReach,
  nearEye, THROUGH_M, THUNDER_M, thunderDelay,
} from "./lightning";
import type { BoltForm, Through } from "./lightning";
import { airframe, flexOf, step as flexStep } from "./airframe";
import { vapourOf } from "./vapour";
import { blend, DRY, fallingOf, sheltered } from "./precipitation";
import {
  BUBBLE_M, BUBBLE_STRUCK_S, MURK_S, bubbleAt, bubbleFace, bubbleGrown, bubbleHolds, bubbleLeast, bubbleNextSize, bubbleOffered, bubbleRung,
  bubbleSize, bubbleStepped, bubbleStruckFrom,
} from "./bubble";
import type { BubbleNow } from "./bubble";
import type { CellFlags, Falling } from "./precipitation";
import { precipitationClassAt } from "./precipitationNow";
import { chargeOf, daylightOf, glassWeather, glazed, wetted } from "./glass";
import { bestScore, FEATS, keepBest, landedScore, NO_SCORE, scored, synced } from "./score";
import { Sharpness } from "./sharpness";
import { FramePace } from "./framePace";
import type { Feat, FlightScore } from "./score";
import type { Bolt } from "../../../layers/weatherPass";
import { FlightSound } from "./sound";
import { alarmsOf, alarmStep, NO_ALARMS, silence, silencedOf } from "./alarms";
import type { AlarmMemory } from "./alarms";
import type { AircraftScreen, TrafficPass } from "../../../layers/aircraftLayer";
import { toneLevel } from "../../../layers/aircraftRenderer";
import type { AircraftEffects } from "../../../layers/aircraftRenderer";
import { controlAlong, onQuad, touchAlong } from "./cockpit";
import type { CockpitControl, CockpitControlName, CockpitPick, ScreenTouch } from "./cockpit";
import { chartStorms } from "./efb";
import { merged } from "./controls";
import { NO_INPUT } from "./physics";
import type { ControlInput } from "./physics";
import { lookedAlong } from "./view";
import { COLUMNS_OUT, NO_SHEAR, OUTFLOW_TOP_M, outflowAt, shearStep } from "./outflow";
import type { OutflowAir, OutflowField, ShearMemory } from "./outflow";
import { beginReading, drawOutflow, outflowLife, outflowRun, outflowSaid, outflowShown, outflowStale, readOn, sameOutflow, STREAK_FLOATS } from "./outflowView";
import type { OutflowDrawn, OutflowNow, OutflowRead, OutflowReading } from "./outflowView";
import { cracked, hailDose, SCREENS_OUT_S, STRIKE_DAMAGE, STRIKE_DROPS_AP, strikeChance, strikeNow } from "./hazards";
import { cueOfAction, cueOfControl, cuePlaces, cuesOf, cuesOfInput } from "./cues";
import type { CuePlace } from "./cues";
import { easeLevers, leverTargets, LEVERS_AT_REST } from "./levers";
import { FAN_EXPOSURE_S, fanSpeed, fanTurn } from "./model";
import type { Levers } from "./levers";

/** A marked storm's lightning: the strikes this near it, km, in this long, ms. */
const STRIKES_ROUND_KM = 14;
const STRIKES_LATELY_MS = 5 * 60_000;

/** How far round the aircraft lightning is looked for, km. */
const LIGHTNING_KM = 110;

/**
 * The sharpness a phone or a tablet is meant to have: the clouds coarser,
 * the map at all of its pixels still. Its GPU and its memory are a fraction
 * of a desktop's (lib/gpuBudget.ts); it is given more once its frames have
 * been plenty for a while, as any flight is.
 */
const HANDHELD_QUALITY = 0.45;
/** And how much of that it gives up again for smooth frames, once it is too warm to draw them at it (sharpness.ts). */
const HANDHELD_STOPS = [HANDHELD_QUALITY, 0.3, 0.2] as const;
/** Where a phone's first flight begins: the way down from more was three seconds at half the frames on a warm one, and the way up is not seen. */
const HANDHELD_START = HANDHELD_STOPS[1];
/** From this sharpness up, the water on the windshield is drawn in full; below it, more cheaply (aircraftRenderer.ts). */
const GLASS_FINE_QUALITY = 0.7;

/** The sharpness the last flight settled at: the next one on this machine starts there, not at the top again. */
let settledQuality: number = isHandheld() ? HANDHELD_START : 1;

/** A flight's sharpness from `quality` on: a phone gives up what it has over its first flight's for smooth frames, and some of that too. */
const sharpnessFrom = (quality: number): Sharpness => new Sharpness(quality, isHandheld() ? HANDHELD_STOPS : []);

/** How often the cloud base is asked for again, seconds flown: the aircraft has come to other air by then. */
const BASE_S = 120;

/** The ways of looking into a storm, in the order the key takes them. */
const INSPECT_MODES: InspectMode[] = ["xray", "cut", "peel", "wind"];
/** The ways that peel it, to where the reader has said. */
const peels = (mode: InspectMode | undefined): boolean => mode === "peel" || mode === "wind";
/**
 * How far a storm looked into is peeled until the reader says otherwise, as
 * the map draws one with none given (`Stage.inspectStorm`); and by how much
 * a key peels it more or less.
 */
const INSPECT_PEEL = 0.72;
const PEEL_STEP = 0.05;
/** How far a storm toured from one of its radars is peeled: little, since what a radar sees of it is its faint edge as much as its core. */
const TOUR_PEEL = 0.2;
/** How far the eye of a tour is turned from the storm by a drag, degrees. */
const TOUR_LOOK: { yaw: [number, number]; pitch: [number, number] } = { yaw: [-60, 60], pitch: [-25, 40] };
/** How long a flight from a link looks for the storm that link had looked into, seconds flown: long enough for the radar's storms to come in. */
const WANTED_S = 30;

/** A storm's top for a tour of its radars' tilts, true metres: its own where the radar says, a usual one otherwise. */
const tourTop = (mark: StormMark): number => mark.top ?? TOUR_TOP_M;

/** How fast rain falls, m/s: next to nothing beside an aircraft's speed, and what makes it slant. */
const FALL_M_S = 7;

/** The room a mark's label takes on the screen, CSS pixels across and down: no other is put in it. */
const MARK_ROOM: [number, number] = [120, 46];
/** A mark this near the middle of the storm system flown at is that system's, m. */
const MARK_TARGET_M = 45_000;
/** How often the airports round the aircraft are looked for, and the nearest found again, seconds flown. */
const AIRPORTS_EVERY_S = 1;
/** How often the weather ahead is read for the navigation display alone, seconds. */
const SECTION_EVERY_S = 1;
/** The runways the flight deck sends an airliner to, where there is one near: the long, lit ones. */
const forAirliner = (runway: Runway) => runway.lighting === "full";

/** The lens from the cockpit, degrees: a wide one, as a windshield is. */
export const FLIGHT_FOV = 60;

/** The storm style a flight is planned in unless the reader says otherwise: white cloud, as it is seen from an aircraft. */
export const FLIGHT_STYLE: CloudStyle = "sky";
/** The styles `C` steps through. */
const STYLES: CloudStyle[] = ["sky", "tinted", "cloud", "glow", "points"];

/** How far the head turns in its seat, and the eye round the aircraft, degrees. */
const HEAD_YAW = 150;
const HEAD_PITCH: [number, number] = [-70, 75];
const ORBIT_PITCH: [number, number] = [-80, 80];

/** How far off through thick cloud an aircraft seen from outside is two thirds gone, metres; and through heavy rain. */
const CLOUD_SEEN_M = 45;
const RAIN_SEEN_M = 320;

/** The lens from the seat as the wheel narrows it, degrees: down to one that reads a button's lettering. */
const COCKPIT_FOV_RANGE: [number, number] = [9, FLIGHT_FOV];

/** How far a pixel of mouse turns the eye, degrees. */
const LOOK_PER_PX = 0.16;

/** How far the mouse drags the stick for it to be all the way over, or the thrust levers for them to move as fast as they go, CSS pixels. */
const HAND_FULL_PX = 90;
/** The mouse moved no further than this on the tablet is a tap, CSS pixels; and a second click this soon after one is another, ms. */
const TOUCH_STILL_PX = 4;
const TOUCH_TWICE_MS = 500;
/** From how strong an echo on a storm's cloud is taken to hide what is behind it from a click, dBZ: well inside where its cloud is drawn (weather.ts). */
const STORM_HIDES_DBZ = 15;
/** How often the clouds to mark are chosen again, seconds. */
const PINS_EVERY_S = 2;

const clamp = (value: number, [low, high]: readonly [number, number]) => Math.min(Math.max(value, low), high);

/** How many times the ground distance Shift covers. */
export const WARP = 4;

/** Below this height over the ground, the radar altimeter reads out: 2,500 ft. */
const LOW_M = 762;

/** How far ahead the ground's slope is taken over, metres, and below what height it is asked for at all. */
const SLOPE_RUN_M = 40;
const SLOPE_BELOW_M = 60;
/** Throttled up this far after a landing has stopped, the pilot is taking off again. */
const TAKING_OFF_AGAIN = 0.15;
/** Gear up this low and this slow, the aircraft says so: metres, and m/s indicated. */
const GEAR_WARNING = { below: 150, slower: 98 };
/** Banked steeper than this in the air, degrees, it says so. */
const BANK_WARNING = 45;
/**
 * How near the limits the speed hints come up: within this of the Mach
 * limit, and of the indicated one, m/s (about 14 kt), or this share of it
 * where that is less, as it is for a slow aircraft.
 */
const NEAR_MACH = 0.025;
const NEAR_IAS_MS = 7;
const NEAR_IAS_SHARE = 0.1;
/** Coming down faster than this, m/s (about 1,600 ft a minute), or that share of the limit, the aircraft is diving: out of that first. */
const DIVING_MS = 8;
/** The lever at or under this is at idle. */
const IDLE_THROTTLE = 0.05;
/** Near the limits this long, seconds, with the thrust back and out of the dive: the speed brake. */
const STILL_FAST_S = 4;
/**
 * Seen from the cockpit, something about to come off the aircraft is shown
 * from outside, as a film cuts to it: out to the usual outside view this
 * long before it is reckoned to go, seconds, held this long after it went,
 * and back in; or back in this long after cutting out where, slowed in
 * time, nothing went.
 */
const SHOW_BREAK = { lead: 0.8, after: 3.2, gaveUp: 2.5 };
/** How long the reason a flight ended stays up into the next one, seconds. */
const CRASH_SHOWN_S = 5;
/**
 * A flight that has ended on the ground is not cut at once: its wreck is
 * watched until it has stopped sliding and this much longer, seconds, and
 * this long after anything last blew up, which is how long that is heard
 * for; for at least this long, and no longer than that.
 */
const WRECK_WATCHED_S = { after: 2.8, blast: 5, least: 6, most: 11 };
/**
 * From where: as far off as the aircraft is watched from (`AircraftSpec.look`),
 * from this far above, degrees. And from ahead of the wreck and to one side,
 * looking back (so many degrees round from the way it was going): the
 * smoke of a wreck that slides blows away from there, and what is thrown
 * from one comes on into the picture. Where the ground rises in the way of
 * that, from the next
 * place round, and where it does all round, from steeply above.
 */
const WRECK_EYE = { pitch: -20, round: [145, -145, 40, -40], steep: -45 } as const;
/** How long the gear takes to fold under a wreck, seconds. */
const GEAR_FOLDS_S = 0.4;
/** How much of a rough air's shaking a fast roll over the ground is, at most. */
const ROLL_SHAKE = 0.3;

/**
 * What a press does that flies the aircraft: the first of them, or the
 * first key held or finger on a control, puts the keys card away.
 */
const FLYING: ReadonlySet<FlightAction> = new Set<FlightAction>([
  "autopilot", "gear", "flapsOut", "flapsIn", "speedbrake", "autobrake", "parkingBrake", "engine1", "engine2",
]);

/** What a press does on a flight deck only: an aircraft without one (`AircraftSpec.deck`) has none of it to move. */
const ON_DECK: ReadonlySet<FlightAction> = new Set<FlightAction>([
  "gear", "flapsOut", "flapsIn", "speedbrake", "autobrake", "parkingBrake", "silence", "engine1", "engine2",
]);

/** How often the tops of the storm being cut open are read again from the map's volumes, ms. */
const TOPS_EVERY_MS = 3000;
/** A freezing level that was not to be had is asked for again after so long, ms. */
const FREEZING_AGAIN_MS = 60_000;
/** How long the cues not yet used stay up once the aircraft is first flown, seconds of the flight. */
const CUES_LINGER_S = 45;

/** How far a stopped engine's fan goes round in the air, as a share of an idling one's. */
const WINDMILL = 0.3;

/** How a cut fades: out, then in, seconds. To a new start under this sky, at once; to another time's, slowly, as a film goes from one night to another. */
interface FadePace { out: number; in: number }
const CUT_FADE: FadePace = { out: 0.35, in: 0.6 };
const SKY_FADE: FadePace = { out: 0.8, in: 1.2 };
/**
 * How long the view stays black on the way to another time's sky, saying
 * which, seconds: long enough to be read, and used, as that sky and its
 * ground are loaded from the moment it is black. What has not come by then
 * comes in while it is flown.
 */
const SKY_SHOWN_S = 1.5;
/** A fade's way, 0 to 1: gently off, and gently home. */
const eased = (share: number): number => share * share * (3 - 2 * share);

/** How often the map's slower answers are asked again, seconds: the ground ahead, the storm list, the strikes. */
const SLOW_S = 0.25;
/** How often the columns of rain an aircraft flies in are read again over the same ground, seconds. */
const OUTFLOW_READ_S = 2;
/** How long after a paused flight has gone on to another storm its picture is still made again, seconds: the storm's clouds and marks come in meanwhile. */
const SETTLE_S = 15;

/** What the instruments draw, rewritten every frame. */
export interface Telemetry {
  state: AircraftState;
  /** Where the cut through the storm being cut open stands; null with none. */
  cut: FlightCut | null;
  /** Indicated airspeed, m/s, and Mach number. */
  ias: number;
  mach: number;
  /** The ground under the aircraft, true metres, and the height over it; null where the map has none. */
  ground: number | null;
  radarAltitude: number | null;
  /** The storm system flown at: which way, how far (m), how long at this speed (s); null with none. */
  target: { bearing: number; distance: number; seconds: number; peakDbz: number } | null;
  /** The nearest airport and the runway of it to land on from here (airports.ts), looked for once a second; null with none known near. */
  airport: AirportFix | null;
  /** The reflectivity where the aircraft is, and what it makes of the view: cloud, rain, rough air, 0 to 1. */
  dbz: number | null;
  cloud: number;
  rain: number;
  turbulence: number;
  /** How much rougher again the air is than rough, 0 to 1: nothing short of a storm's core (weather.ts). */
  severity: number;
  /**
   * The wind carrying the aircraft over the ground, m/s to the east and to
   * the north (wind.ts): null with none, as in still air, and so always
   * with the reader's `realWind` off.
   */
  wind: Wind | null;
  /** Hail and ice crystals going past, 0 to 1 each; ice built up on the glass, 0 to 1. */
  hail: number;
  ice: number;
  frost: number;
  /**
   * The weather on the windshield and the light on the flight deck
   * (glass.ts), 0 to 1 each: how wet the glass is, how much St Elmo's fire
   * there is on it, how much of the sun gets in, and how light the sky is.
   */
  wet: number;
  charge: number;
  sun: number;
  sky: number;
  /** How fast the air itself rises or sinks, m/s, and its temperature, degrees C. */
  draft: number;
  temperature: number;
  /** Frames a second, as the flight is being drawn, and the share of its full sharpness it is drawn at to keep them. */
  fps: number;
  quality: number;
  /** Every listed storm tile, for the weather radar. */
  storms: StormTileInfo[];
  /**
   * The storms marked in the view, each where it is on the screen (0 to 1
   * across and down) and how far off, m; which is the one flown at, and
   * which the one being looked into.
   */
  marks: Array<{ mark: StormMark; x: number; y: number; distance: number; target: boolean; inspected: boolean }>;
  /** And the satellite's clouds marked in it (cloudMarks.ts), each where its pin is; which of them is picked. */
  cloudMarks: Array<{ mark: CloudMark; x: number; y: number; distance: number; picked: boolean }>;
  /**
   * The radars that saw the storm being looked into, each as a beam to its
   * mark (radarRays.ts): the beam's runs on the screen, and where the radar
   * itself is on it, if it is; or, to the pin of the cloud that is picked,
   * the beam from the satellite that measured it, down from where that
   * stands in the sky (satellites.ts). Since when the one or the other has
   * been looked into, seconds of the flight's clock, for the beams to grow
   * out from it; and whether they should hold still. Null while neither is.
   */
  rays: { to: "storm" | "cloud"; beams: Ray[]; since: number; still: boolean } | null;
  /**
   * The rotation found in the storm being looked into by its wind
   * (windView.ts), each where it is on the screen, half way up what turns.
   */
  spins: Array<{ spin: Spin; x: number; y: number }>;
  /** The scale of heights beside the storm being cut open, with its echo tops flagged (stormScale.ts), as it is on the screen; null with none. */
  scale: ScaleSeen | null;
  /** The tour of a radar's tilts as the eye at that radar sees it (tiltTour.ts): the lit beam and the ladder of tilts at the storm. Null with no tour. */
  tilts: TourSeen | null;
  /**
   * What the captain's tablet charts (efb.ts): the storms round the
   * aircraft, the marked ones with what was measured of them; and the
   * system flown at, its middle and how far it reaches, km.
   */
  chart: { storms: StormMark[]; target: { lon: number; lat: number; radiusKm: number } | null };
  /** The section along the track (`Stage.sectionAhead`), while the flight deck's profile of the weather ahead is up, and from the seat, for the navigation display. */
  section: RouteSection | null;
  /** A cut to black and back, 0 to 1; a lightning flash, 0 to 1. */
  fade: number;
  flash: number;
  /** Whether the spoilers are up at all: the speed brake's in the air, all of them after a landing. */
  brake: boolean;
  /** How far the landing gear is down, 0 up to 1 down: on its way between (G). */
  gear: number;
  /** Where the flap lever is, 0 to 4 (J out, U in); the flaps follow at their own pace (`state.flaps`). */
  flapLever: number;
  /** How far the aircraft has rolled since it last touched down, metres. */
  rolled: number;
  /** This flight's score (score.ts), and the best one flown in this browser, this one included. */
  score: FlightScore;
  best: number;
  /** Seconds flown. */
  time: number;
  /**
   * Which of this take-off's flights it is (a new one after every start
   * again, next storm, or crash), and the seconds of flight flown in it:
   * what its score counts, faster under warp and still while it is paused
   * or out of sight.
   */
  flight: number;
  flown: number;
  /**
   * The bubble of clear air round the aircraft (bubble.ts): how far it
   * reaches now, metres, none at 0; and whether this flight has had one up,
   * from when on it earns nothing and is not the board's.
   */
  bubble: { radius: number; used: boolean };
  /**
   * A storm's downburst and gust front drawn (outflowView.ts): how much of
   * it is shown, 0 to 1; how many streaks it is drawn in; and the fastest
   * its air comes down and runs out, m/s. Nothing of the last three with no
   * downburst near.
   */
  outflowView: { shown: number; streaks: number; down: number; out: number };
}

/**
 * How the eye sees the world this frame, for what else is drawn into the
 * same picture: the other aircraft of the airspace (layers/trafficPass.ts).
 * Written by every frame in place; the aircraft's frame is the one
 * `modelView` takes to the camera (the seat's, shaken by rough air).
 */
export interface Sight {
  /** Where the aircraft is, and how its frame is turned in the world's. */
  lon: number;
  lat: number;
  altitude: number;
  attitude: FlightAttitude;
  /** Its frame to the camera's (see `Eye.modelView`), and the lens, degrees. */
  modelView: ArrayLike<number>;
  fov: number;
  /** The view as it is seen (a wreck is watched from outside). */
  view: FlightView;
  /** Whether the seat is in the open, with nothing round it to see the world through. */
  open: boolean;
  /** Towards the sun, north, east and down. */
  sun: Vec3;
  /** How much of the sun reaches the aircraft, how light the sky is, 0 to 1; the cloud round the eye, 0 to 1, and its rain. */
  sunlight: number;
  daylight: number;
  /** What colour the sun's light is, and the sky's (light.ts). */
  sunTone: Vec3;
  skyTone: Vec3;
  cloud: number;
  rain: number;
  /** The outside air's temperature, degrees C, and the share of its full sharpness the flight is drawn at. */
  temperature: number;
  quality: number;
  /** Whether the flight is on a phone or a tablet. */
  handheld: boolean;
  /** How dark it is for aircraft's own lights, 0 to 1 (aircraftLights.ts): none by day, or with them off. */
  lamps?: number;
}

/** How long a bonus earned is said, seconds. */
const FEAT_SHOWN_S = 3;

const prefersReducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A sky's storm tiles and its lightning, which its storms are chosen from. */
interface Weather {
  tiles: StormTile[];
  strikes: Strike[];
}

/** A change of time on its way: the window opened, null for the radar's now, and the moment its scans are of, unix seconds. */
interface SkyChange {
  window: ArchiveWindow | null;
  at: number;
  /** Whether it is one of the past skies, or the flight's own again. */
  past: boolean;
  /** How long it has been written on the black, seconds. */
  shown: number;
}

/** A snapshot's numbers to as many places as matter, so a link stays short: a centimetre of position, a hundred-thousandth of the rest. */
function rounded(value: unknown, key = ""): unknown {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const places = key === "lon" || key === "lat" ? 1e7 : 1e5;
    return Math.round(value * places) / places;
  }
  if (Array.isArray(value)) return value.map((item) => rounded(item));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, rounded(item, name)]));
  }
  return value;
}

export class Pilot {
  readonly telemetry: Telemetry;
  /** The aircraft flown (aircraft.ts). */
  readonly craft: AircraftSpec;
  private readonly listeners = new Set<(telemetry: Telemetry) => void>();
  private readonly keys: Keys;
  private approach: Approach;
  /** The speed an approach starts at, m/s: the plan's, and the flight's own for a storm picked on the way. */
  private tas: number;
  private autopilot: number | null = null;
  /**
   * Whether the reader has asked for the gear down (G); it gets there at its own
   * pace. A flight starts in the air, gear up; an aircraft on skids has them down always.
   */
  private gearDown: boolean;
  /** Whether the speed brake's lever is pulled (B). */
  private speedbrake = false;
  /** Until when the reason the flight ended is shown, seconds flown. */
  private crashUntil = -Infinity;
  /** The flight's own clock, seconds: real time, four times over while time runs faster. The rough air keeps it. */
  private airTime = 0;
  /** What the airframe has been through, and what has come off it (damage.ts); and how many flights there have been, which is its chance's seed. */
  private damage: Damage = intact();

  /** What has happened to the airframe, as it is now: for what is said of it to others (lib/studio/flight/airspace/look.ts). */
  get airframe(): Readonly<Damage> {
    return this.damage;
  }

  /** How the eye sees the world this frame; null before the first. */
  sight: Sight | null = null;

  /** Draw other aircraft into the flight's picture, under its own (layers/aircraftLayer.ts); none for null. */
  setTraffic(traffic: TrafficPass | null): void {
    this.stage.setTraffic(traffic);
  }
  private flights = 1;
  /**
   * A wreck being watched before the cut: since when and until when,
   * seconds flown, and where from (the way the eye looks, how far off it
   * stands, how far down it looks), which stays put while the wreck swings
   * round.
   */
  private wreck: { since: number; until: number; stopped: boolean; bearing: number; distance: number; pitch: number } | null = null;

  /** Cut out of the cockpit to show something coming off: since when, and when it went; see `SHOW_BREAK`. */
  private showing: { since: number; went: number | null } | null = null;

  /**
   * An aircraft broken up in the air, followed down from outside: the way
   * the eye looked when it broke, as a bearing, and the orbit then. The eye
   * keeps that bearing however the hull tumbles, turning only as the reader
   * turns it, so the picture does not spin with the wreckage.
   */
  private fallen: { bearing: number; yaw: number } | null = null;
  private paused = false;
  /** The thrust left at full by the floor, until the lever is moved (`FlightStatus.thrustLocked`). */
  private thrustLocked = false;
  /** A strike's glare on the glass as it is, for the score: also for a reader who asked for less motion, who is not shown it. */
  private glare = 0;
  /** Until when the last bonus is said, seconds of flight. */
  private featUntil = -Infinity;
  /** Whether the aircraft is off again after a landing it stopped from, on the ground still: no landing to show. */
  private leavingLanding = false;
  /** The best score flown here before this flight: what this one's has to beat. */
  private bestBefore = bestScore();
  /** When the airports round the aircraft were last looked for, seconds of the flight's clock. */
  private airportsAt = -Infinity;
  /**
   * The flight paused when the page goes out of sight: another tab, another
   * app, the screen locked. It stays paused on coming back, for the reader
   * to go on when they are ready, not mid-storm the moment it is seen.
   * Unless the reader asked, on the pause screen, for it to fly on.
   */
  private readonly away = (): void => {
    if (this.stopped || this.paused || this.held() || !get(flightPausesAway)) return;
    this.act("pause");
  };
  private readonly hidden = (): void => {
    if (document.hidden) this.away();
  };
  private frame: number | null = null;
  private last: number | null = null;
  private slowAt = -Infinity;
  /** The frame's length, seconds, for what `place` moves by it. */
  private dt = 0;
  /** Where the clouds begin, km above the sea, and how much warmer than standard the air is, degrees; see `findBase`. */
  private baseKm = USUAL_BASE_KM;
  private baseFound = false;
  private warmer = 0;
  /** How far the air has gone past the aircraft since take-off, metres in its frame: what carries the rain past the eye. */
  private travel: [number, number, number] = [0, 0, 0];
  /** How far the engines' fans are shown turned, degrees, round and round. */
  private fanAngle = 0;
  private fanAngleLeft = 0;
  /** Lightning under way: where, when it began (seconds flown), whether it reaches the ground, and whether it goes through the aircraft. */
  private flashes: Array<{
    lon: number; lat: number; born: number; seed: number; ground: boolean; through: boolean;
    /** The height the ground between hides it below, metres (lightning.ts `hiddenBelow`): worked out once, when it is first drawn. */
    hidden?: number;
  }> = [];
  /** What is falling at the aircraft, smoothed over a moment (precipitation.ts), and what it is worked out from: the radar's class and the nearest cell. */
  private falling: Falling = DRY;
  /** How much clear ice freezing rain has built up on the glass, 0 to 1 (glass.ts `glazed`). */
  private glaze = 0;
  private klass: number | null = null;
  private cellFlags: CellFlags | null = null;
  /** What a close strike has left on the eye, 0 to 1: it fades over a few seconds. */
  private dazzle = 0;
  /** The strikes already seen, by when each struck: a strike flashes once. Null before the first look. */
  private struck: Set<number> | null = null;
  private thunder: Array<ReturnType<typeof setTimeout>> = [];
  /** How sharply the flight is drawn, kept to what the machine can draw fast enough (sharpness.ts). */
  private sharpness = new Sharpness(1);
  /** Which of the screen's frames are the flight's: no more than it is worth drawing (framePace.ts). */
  private pace = new FramePace();
  /** When the cloud base was last asked for, seconds flown; see `findBase`. */
  private baseAt = 0;
  /** The satellite's cloud cover round the aircraft, drawn as a deck under the radar's clouds. */
  private readonly cloudCover = new CloudCover((deck) => {
    this.deck = deck;
    this.stage.setCloudDeck(deck);
  });
  /** The wind round the aircraft (wind.ts), asked for while the reader has it on (settings.ts `realWind`). */
  private readonly wind = new FlightWind();
  private realWind = false;
  /**
   * Storms acting on the flight (settings.ts `stormHazards`): the columns of
   * rain round the aircraft, from where and when they were read, a reading
   * under way, and the outflow they make where it is (outflow.ts); the windshear warning's memory; the
   * last lightning strike on the aircraft, when (seconds flown) and its
   * number; and the hail met so far (hazards.ts).
   */
  private stormHazards = false;
  private outflowField: OutflowField | null = null;
  private outflowFlown: OutflowRead | null = null;
  private outflowFlying: OutflowReading | null = null;
  private outflowNow: OutflowAir | null = null;
  private shear: ShearMemory = NO_SHEAR;
  private struckAt: { time: number; seed: number } | null = null;
  /**
   * The bubble of clear air round the aircraft (bubble.ts): whether it is
   * up, how far it is asked to reach and how far it reaches now, metres;
   * the rain, hail and charge outside it, eased as the aircraft's own are; and a
   * strike it took in the aircraft's place.
   */
  private bubbleUp = false;
  private bubbleAsked: number = BUBBLE_M.usual;
  /** Its smallest, metres: the aircraft just fits in it. */
  private bubbleLeast: number = BUBBLE_M.least;
  private bubbleNow = 0;
  private bubbleOutside = { rain: 0, hail: 0, charge: 0 };
  private bubbleStruck: { time: number; from: Vec3; seed: number } | null = null;
  private shearWarning = false;
  /**
   * A storm's downburst and gust front drawn (outflowView.ts; Z): whether it
   * is asked for, and how much of it is shown yet; from where and when its
   * columns were last read, the same columns as are flown in and more round
   * them, and a reading of them under way; the ground where they stand,
   * kept, which costs more to ask than all the rest; what was read and what
   * was made of it to draw; and how far its rings have run, metres, by
   * when, seconds.
   */
  private outflowSeen = false;
  private outflowShownNow = 0;
  private outflowRead: OutflowRead | null = null;
  private outflowReading: OutflowReading | null = null;
  private readonly outflowGround = new Map<string, number>();
  private outflowGroundOf: number | null = null;
  private outflowLooked: OutflowField | null = null;
  private outflowDrawn: OutflowDrawn | null = null;
  private outflowRan = { by: 0, at: 0 };
  private hailMet = 0;
  /** The satellite's cloud deck as it is drawn, for what the aircraft meets of it (deckShape.ts); null for none. */
  private deck: CloudDeck | null = null;
  /** How much of the deck's cloud it is in, eased. */
  private deckCloud = 0;
  /** How much of a storm's cloud the aircraft is in, 0 to 1, eased: the radar's alone, which is what a score is earned in. */
  private stormCloud = 0;
  /** How thick the cloud, the rain or the hail outside is, 0 to 1, over a second or so: what a bubble is offered by (bubble.ts). */
  private murk = 0;
  private terrain = false;
  /** Where a fade is: seconds into it, how dark it began, whether the aircraft has been put back yet, and the sky it stays black for until that is in. */
  private fading: { at: number; from: number; pace: FadePace; moved: boolean; sky?: SkyChange } | null = null;
  /** The past skies N goes on to (skies.ts); null for a flight that stays in its own. */
  private skies: PastSkies | null = null;
  /** How many of this sky's storms have been flown at, the one now included. */
  private flownHere = 1;
  /** The sky the flight took off in while it is in another: what it was, and which of its storms was last, to go on from there. */
  private home: (Weather & { window: ArchiveWindow | null; at: number; target: Approach["target"] }) | null = null;
  /** Where a past sky's storms are ranked from: the one it was gone to for. */
  private skyLook = { lon: 0, lat: 0 };
  private recording: Recording | null = null;
  /**
   * Whether the cues up are still those of the takeoff, each of which the
   * first use of its control puts away, and the rest a while after the
   * aircraft is first flown (`cuesUntil`, in the flight's seconds). Asked
   * for with the keys card, they stay as the card does: there to look
   * something up while doing it.
   */
  private cuesFromTakeoff = true;
  private cuesUntil = Infinity;
  private stopped = false;
  private readonly reducedMotion = prefersReducedMotion();
  /** How a metal airframe gives and rings (airframe.ts): stepped with the flight, bent by in the renderer. */
  private readonly structure = airframe();
  /** What the flight borrowed of Studio, to give back. */
  private readonly before: { style: CloudStyle; peel: number; manual: boolean; fov: number; scan: number | null };
  private readonly look: { lon: number; lat: number; bearing: number };
  /** How many times N has gone on to another storm: each start is at another height (spawn.ts `wayInAt`). */
  private turns = 0;
  /** Where the eye looks, from the seat and from outside, and how far off it stands there. */
  private head: Look;
  private orbit: Look;
  private distance: number;
  /** The lens from the seat, degrees: the wheel narrows it, to look closely at the panel. */
  private zoomed = FLIGHT_FOV;
  /** How wide the view is from outside, and at its widest from the seat, degrees (settings.ts `fieldOfView`). */
  private wide = FLIGHT_FOV;
  /** Whether the flight's sharpness is left to how fast it is drawn (settings.ts `autoQuality`). */
  private autoQuality = true;
  /** The lens this frame is drawn with: the seat's own, the flight's from outside. */
  private fov = FLIGHT_FOV;
  /** What the surfaces the stick and pedals move stand at, -1 to 1: they follow what is asked of them at their own pace. */
  private surfaces = { ailerons: 0, elevator: 0, rudder: 0 };
  /** Where the flight deck's stick, levers, pedals and handles stand; see `moveLevers`. */
  private levers: Levers = { ...LEVERS_AT_REST };
  /** The stick, pedals and lever as last read. */
  private input: ReturnType<Keys["read"]> | null = null;
  /** The cockpit's live screens, which the deck draws, and a hand uses where one has a `touch`; see `setScreens`. */
  private screens: Array<AircraftScreen & { touch?: ScreenTouch }> = [];
  /** The storms marked in the view, chosen now and then (`slow`) and placed every frame (`seen`). */
  private marked: StormMark[] = [];
  /** The storm being looked into, and how; see `inspect`. */
  private inspected: { mark: StormMark; mode: InspectMode } | null = null;
  /** The storm looked into when the bubble went up in its place. */
  private lastInspected: StormMark | null = null;
  /** The radars the storm looked into was built from, and when it was first looked into, for its beams. */
  private rayRadars: RayRadar[] = [];
  private raysSince = 0;
  /** The rotation in the storm looked into by its wind, found now and then (`applyInspection`). */
  private spins: Spin[] = [];
  /**
   * The scale of heights beside the storm being cut open (stormScale.ts),
   * stood now and then (`applyInspection`); whether the reader has it at all
   * (settings.ts); the storm's tops as last read, where its mark was and
   * when (ms); and a reading of them under way (`topsOn`).
   */
  private scale: StormScale | null = null;
  /** What its ticks are in: it is stood again when the reader changes that. */
  private units: UnitSystem = "metric";
  private stormScale = true;
  private tops: { lon: number; lat: number; at: number; tops: StormTop[] | null } | null = null;
  private topsReading: TopsReading | null = null;
  /** How high the air is at freezing over the storm being cut open, metres: which cell and hour it is for, when it was asked, and the answer once there is one. */
  private freezing: { key: string; at: number; heightM: number | null } | null = null;

  /**
   * The tour of the storm looked into from its radars (tiltTour.ts): which
   * of them the eye stands at, that one's tilts and whether they are its
   * own as listed, or that is being asked still, and the tilt lit. And how
   * far the reader has turned the eye from the storm, and how much nearer
   * its lens looks.
   */
  private tour: { radars: RayRadar[]; radar: number; tilts: number[]; listed: boolean; asking: boolean; lit: number } | null = null;
  private tourLook: Look & { zoom: number } = { yaw: 0, pitch: 0, zoom: 1 };
  /** The satellite's clouds marked in the view, chosen now and then (`pinClouds`), when they last were, and the one picked (`pickCloudMark`). */
  private pins: CloudMark[] = [];
  private pinsAt = -Infinity;
  private pickedPin: CloudMark | null = null;
  /** Whether the reader has the beams drawn at all (settings.ts), and letting go of the settings at landing. */
  private radarBeams = false;
  /** Whether the satellite's cloud deck is asked for and drawn (settings.ts). */
  private satelliteClouds = false;
  /** Whether the sun is the real one, and the clouds throw shadows (settings.ts). */
  private realSun = false;
  /** And whether that sun is let set (night.ts). */
  private realNight = false;
  private cloudShadows = false;
  private fineClouds: string | null = null;
  /** Whether the aircraft's own lights come on in the dark (aircraftLights.ts). */
  private aircraftLights = false;
  /** Where the real sun stood when the light was last made for it; null for the painted one. */
  private litBy: SunPlace | null = null;
  /** How much of the sun the clouds between it and the aircraft let through, 0 to 1; see `slow`. */
  private shade = 1;
  private unsubscribeSettings: (() => void) | null = null;
  /** Where the cut through it stands, once it has been cut open; see cut.ts. */
  private cutSetting: CutSetting = UNSET_CUT;
  /** Whether the profile of the weather along the track is up; see `applySection`. */
  private sectioning = false;
  /** When the section was last read, seconds of the flight's clock. */
  private sectionAt = -Infinity;
  /** How far a storm looked into is peeled, 0 to 1: the reader's for the rest of the flight once they have moved it. */
  private peelSetting = INSPECT_PEEL;
  /** The storm a link shared in flight had looked into, until it is marked here and looked into again; see `resume`. */
  private wanted: SharedInspection | null = null;
  /** What the flight sounds like (sound.ts); from take-off to landing. */
  private sound: FlightSound | null = null;
  /** The alarms the reader has silenced (alarms.ts), from frame to frame. */
  private alarms: AlarmMemory = NO_ALARMS;
  /** How long the aircraft has been near its speed limits, seconds: past `STILL_FAST_S`, the speed brake is hinted. */
  private fastFor = 0;

  constructor(
    private readonly stage: Stage,
    private readonly options: {
      credits: () => string;
      /** Who made the aircraft's model, which a video with the aircraft in it says. */
      modelCredit: string;
      onLeave: () => void;
      /** Gone into a past sky, or back from one in the flight's own (`next`). */
      onSky?: (past: boolean) => void;
      /** Whether this build offers a storm from one of its radars, tilt by tilt (features.ts): without it nothing starts that look. */
      tiltTour: boolean;
      /** Whether this build offers the scale of heights beside a storm cut open (features.ts): without it none stands, and nothing is asked for one. */
      stormScale: boolean;
      /** Whether this build offers a storm's downburst and gust front drawn (features.ts): without it nothing switches the drawing on. */
      outflowView: boolean;
      /** Whether this build offers a storm coloured by its wind (features.ts): without it the key goes past that. */
      stormWind: boolean;
    },
    /** What the reader settled before taking off (plan.ts). */
    private readonly flightPlan: FlightPlan,
  ) {
    this.craft = AIRCRAFT_SPECS[flightPlan.aircraft];
    const { length, span } = aircraftOf(this.craft.id);
    this.bubbleLeast = bubbleLeast(length, span);
    const { look } = this.craft;
    this.head = { ...look.cockpit };
    this.orbit = { ...look.outside };
    this.distance = look.distance;
    this.gearDown = !this.craft.deck;
    this.keys = new Keys((action) => this.act(action), () => this.takeControls());
    this.before = {
      style: get(cloudStyle), peel: get(peelLevel), manual: get(peelManual), fov: get(studioFov), scan: get(cloudsTime).shown,
    };
    const camera = stage.studioCamera();
    this.look = { lon: camera?.lon ?? 10, lat: camera?.lat ?? 50, bearing: camera?.bearing ?? 0, ...flightPlan.look };
    this.approach = approachOf(flightPlan);
    this.tas = flightPlan.tas;
    this.telemetry = {
      state: this.startState(), ias: 0, mach: 0, ground: null, radarAltitude: null, target: null, airport: null, dbz: null,
      cloud: 0, rain: 0, turbulence: 0, severity: 0, wind: null, hail: 0, ice: 0, frost: 0, wet: 0, charge: 0, sun: 1, sky: 1, draft: 0, temperature: 0,
      fps: 60, quality: 1,
      storms: stage.stormTiles(), marks: [], cloudMarks: [], rays: null, spins: [], scale: null, tilts: null, cut: null,
      chart: { storms: [], target: null }, section: null,
      fade: 0, flash: 0, brake: false, time: 0,
      gear: this.gearAtStart, flapLever: 0, rolled: 0, score: NO_SCORE, best: bestScore(), flight: 1, flown: 0,
      bubble: { radius: 0, used: false },
      outflowView: { shown: 0, streaks: 0, down: 0, out: 0 },
    };
  }

  /** How far the gear is down at the start of an approach: up, where it goes up at all. */
  private get gearAtStart(): number {
    return this.craft.deck ? 0 : 1;
  }

  /**
   * How high the aircraft is with its wheels on the ground, true metres over
   * it: the map draws heights taller than life and the aircraft as it is, so
   * its wheels reach the drawn ground from that much less far up.
   */
  private get standM(): number {
    return this.craft.wheelsBelowM / VERTICAL_SCALE;
  }

  /** Take off: the map into the flight, the cockpit's style and lens, and the loop running. */
  start(): void {
    this.stage.setFlying(true, flightSupport(this.craft.id));
    // On the flight's own page only, as the plan's days are: elsewhere the past window is the map's, and its player's.
    if (historyStormBuild && get(studioFlightOnly)) {
      this.skies = new PastSkies({ list: listedSkies, fetch: pastSkyOf, own: get(archiveStep) ?? Date.now() / 1000 });
      void this.skies.prepare();
    }
    // The storms are in the sky: the ground under them is the basemap's, without the radar's colours.
    this.stage.setRadarOnGround(false);
    this.sharpness = sharpnessFrom(settledQuality);
    this.telemetry.quality = settledQuality;
    this.stage.setFlightQuality(settledQuality);
    this.findBase();
    // The newest scan's storms, whichever Studio had on the map: an earlier
    // one's are looked for where the map's camera has stood, and a camera in
    // the air stands nowhere on it, so the storms ahead would never come.
    this.stage.blendScans(null);
    if (this.before.scan !== null) void this.stage.stageScan(null);
    cloudStyle.set(this.flightPlan.style);
    peelManual.set(true);
    peelLevel.set(0);
    studioFov.set(FLIGHT_FOV);
    flightStatus.set({ ...INITIAL_FLIGHT_STATUS, view: this.flightPlan.view, clearSky: this.approach.target === null, cues: cuesOf(this.craft.controls) });
    if (this.flightPlan.resume) this.resume(this.flightPlan.resume);
    studioFlying.set(true);
    this.place();
    // Taking off is a click or a key: when a page may begin to make sound.
    this.sound = new FlightSound(this.craft);
    this.keys.start();
    this.unsubscribeSettings = flightSettings.subscribe((settings) => {
      // Turned on with a storm already looked into, its beams grow out from it as if it had just been picked.
      if (settings.radarBeams && !this.radarBeams) this.raysSince = this.telemetry.time;
      this.radarBeams = settings.radarBeams;
      if (settings.stormScale !== this.stormScale || settings.units !== this.units) {
        this.stormScale = settings.stormScale;
        this.units = settings.units;
        this.standScale();
      }
      this.satelliteClouds = settings.satelliteClouds;
      // Switched off, its deck goes at once; switched on, it is asked for with the next slow look round.
      if (!settings.satelliteClouds) this.cloudCover.rest();
      this.realSun = settings.realSun;
      this.cloudShadows = settings.cloudShadows;
      this.realNight = settings.realNight;
      // The other sky, at once; the first time is the sky the flight took off with.
      // What the reader set of how it is drawn: its points and its clouds' steps, its frames, its lens.
      this.stage.setFlightRender(Math.max(settings.renderScale, RENDER_SCALE_LEAST), Math.max(settings.cloudQuality, CLOUD_QUALITY_LEAST));
      this.stage.setFlightNames(settings.placeNames);
      this.pace.most = framesMost(settings);
      if (settings.autoQuality !== this.autoQuality) {
        this.autoQuality = settings.autoQuality;
        // Off, all of its sharpness at once; on again, it finds its own way from there.
        if (!this.autoQuality) this.sharpen(1);
        this.sharpness = sharpnessFrom(this.autoQuality ? this.sharpness.quality : 1);
      }
      this.sharpness.most = this.pace.most;
      const wide = fovOf(settings);
      if (wide !== this.wide) {
        // The seat's lens follows where it stood at its widest, and is never wider than that.
        this.zoomed = this.zoomed >= this.wide ? wide : Math.min(this.zoomed, wide);
        this.wide = wide;
        if (this.paused) this.refresh();
      }
      const sky = [settings.fineClouds, settings.puffShadows, settings.cloudWisps, settings.stormAnatomy, settings.anvilPouches].join();
      if (this.fineClouds !== null && sky !== this.fineClouds) this.stage.resky();
      this.fineClouds = sky;
      this.aircraftLights = settings.aircraftLights;
      // Switched off, the aircraft flies in still air again at once.
      this.realWind = REAL_WIND_OFFERED && settings.realWind;
      if (!this.realWind) this.wind.rest();
      this.stormHazards = settings.stormHazards;
      if (!settings.stormHazards) this.calmStorms();
      if (this.outflowSeen) this.status({ outflow: this.outflowSays() });
      this.relight();
    });
    document.addEventListener("visibilitychange", this.hidden);
    window.addEventListener("pagehide", this.away);
    this.frame = requestAnimationFrame((now) => this.run(now));
    // While developing, within reach of the console: to put the aircraft somewhere, or a storm round it.
    if (import.meta.env?.DEV) (window as unknown as { flightPilot?: Pilot }).flightPilot = this;
  }

  /**
   * Land. The map gives back what it changed itself; Studio's style, peel
   * and lens go back here. With Studio closing, which has handed the map its
   * own peel back already, the style goes back only as far as one the map
   * offers outside Studio, as closing Studio does (lib/studio/session.ts).
   */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.skies?.stop();
    // Landed in a past sky: the page goes back to the time it was planned for.
    if (this.home) archiveWindow.set(this.home.window);
    this.home = null;
    keepBest(this.telemetry.score.points);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.keys.stop();
    this.unsubscribeSettings?.();
    this.unsubscribeSettings = null;
    this.fineClouds = null;
    groundBeam.now = null;
    document.removeEventListener("visibilitychange", this.hidden);
    window.removeEventListener("pagehide", this.away);
    this.sound?.dispose();
    this.sound = null;
    // A video the reader was taking is kept, not thrown away with the flight.
    const recording = this.recording;
    this.recording = null;
    if (recording) void saveRecording(recording);
    for (const timer of this.thunder) clearTimeout(timer);
    this.thunder = [];
    this.stage.setFlightWeather(null);
    this.cloudCover.stop();
    this.wind.stop();
    this.stage.setFlying(false);
    flightLight.now = PAINTED_LIGHT;
    studioFlying.set(false);
    flightStatus.set(INITIAL_FLIGHT_STATUS);
    studioFov.set(this.before.fov);
    if (get(studioOpen)) {
      // Once landed, where the camera stands on the map again.
      if (this.before.scan !== null) void this.stage.stageScan(this.before.scan);
      cloudStyle.set(this.before.style);
      peelManual.set(this.before.manual);
      peelLevel.set(this.before.peel);
    } else {
      const own = isMapStyle(this.before.style) ? this.before.style : mapStyleOf(window.settings?.get("layer3dStyle"));
      cloudStyle.set(own);
    }
    this.listeners.clear();
  }

  /**
   * This moment of the flight, for a link to take off from again
   * (lib/studio/flightLink.ts): the real time and where the aircraft is,
   * the radar scan it is flying through, and everything `resume` puts back.
   * A plain object, written for a page to read and nothing promised past
   * that; the transient parts of an end (the debris, the fires) are left
   * out.
   */
  snapshot(): FlightSnapshot {
    const { state, ground, time, gear, flapLever, frost, ias } = this.telemetry;
    const status = get(flightStatus);
    const times = get(cloudsTime);
    const scan = times.shown ?? times.newest;
    const { touchdown: _touchdown, crash: _crash, ...flying } = state;
    const { debris: _debris, shed: _shed, fires: _fires, blasts: _blasts, coming: _coming, jolt: _jolt, violence: _violence, ...damage } = this.damage;
    const target = this.approach.target;
    const looked = this.inspected;
    const inspect: SharedInspection | null = looked && {
      lon: looked.mark.lon, lat: looked.mark.lat, mode: looked.mode,
      cut: looked.mode === "cut" && this.cutSetting.facingDeg !== null ? { facingDeg: this.cutSetting.facingDeg, pushKm: this.cutSetting.pushKm } : null,
      peel: this.peelSetting,
    };
    return rounded({
      v: 1,
      at: new Date().toISOString(),
      where: { lon: state.lon, lat: state.lat, altitude: state.altitude, ground, ias },
      scan: scan === null ? null : new Date(scan * 1000).toISOString(),
      // Whose weather it is flown in: the live radar's, a past window's included (src/weatherSource.ts).
      weather: "live",
      site: typeof window === "undefined" ? null : window.location.host,
      aircraft: this.flightPlan.aircraft,
      state: flying,
      gearDown: this.gearDown, gear, flapLever, speedbrake: this.speedbrake, autopilot: this.autopilot,
      autobrake: this.autobrake, parkingBrake: this.parkingBrake, engine1: this.fuel[0], engine2: this.fuel[1], marks: this.flightPlan.marks,
      frost, glaze: this.glaze, hailMet: this.hailMet, damage,
      view: status.view, style: get(cloudStyle), head: this.head, orbit: this.orbit, distance: this.distance, zoomed: this.zoomed,
      flown: time,
      target: target ? { lon: target.lon, lat: target.lat, peakDbz: target.peakDbz } : null,
      // The storm looked into, and how: seen through, cut open where the cut stood, or peeled so far.
      [INSPECTION_KEY]: inspect,
      // Whether the profile of the weather along the track was up.
      section: this.sectioning,
    }) as FlightSnapshot;
  }

  /**
   * This moment as a flight's link has it: its start where the aircraft is
   * now, as it points, and the whole snapshot with it; in a past window, the
   * step it is flown through, which the link is flown in again.
   */
  shareable(): FlightStart {
    const { state, ias } = this.telemetry;
    const view = get(flightStatus).view;
    const past = get(archiveStep);
    return {
      lat: state.lat, lon: state.lon, heading: state.heading, altitude: state.altitude,
      speed: ias > 0 ? { knots: ias * 1.943844 } : null,
      view: view === "cockpit" ? "cockpit" : "outside",
      ...(past !== null ? { at: past } : {}),
      snapshot: this.snapshot(),
    };
  }

  /**
   * Put back a moment of another flight (`snapshot`), at take-off: the
   * aircraft as it was, its levers and gear, what had come off it, and
   * where it was seen from. Whatever the snapshot lacks, or has in a shape
   * this flight does not know, stays as the plan had it.
   */
  private resume(snapshot: FlightSnapshot): void {
    const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
    const flag = (value: unknown, otherwise: boolean) => (typeof value === "boolean" ? value : otherwise);
    const state: Record<string, unknown> = { ...this.telemetry.state };
    for (const [key, value] of Object.entries(snapshotPart(snapshot, "state"))) {
      if (key === "touchdown" || key === "crash" || ["lon", "lat", "altitude", "heading"].includes(key)) continue;
      if ((key in state || key === "slipRate") && (finite(value) || typeof value === "boolean")) state[key] = value;
    }
    this.telemetry.state = state as unknown as AircraftState;
    if (this.craft.deck) {
      this.gearDown = flag(snapshot.gearDown, false);
      if (finite(snapshot.gear)) this.telemetry.gear = Math.min(Math.max(snapshot.gear, 0), 1);
    }
    if (this.craft.deck && finite(snapshot.flapLever)) this.telemetry.flapLever = Math.min(Math.max(Math.round(snapshot.flapLever), 0), FLAPS_MOST);
    if (finite(snapshot.frost)) this.telemetry.frost = Math.min(Math.max(snapshot.frost, 0), 1);
    if (finite(snapshot.glaze)) this.glaze = Math.min(Math.max(snapshot.glaze, 0), 1);
    if (finite(snapshot.hailMet)) this.hailMet = Math.max(snapshot.hailMet, 0);
    this.speedbrake = this.craft.deck && flag(snapshot.speedbrake, false);
    this.autobrake = flag(snapshot.autobrake, true);
    this.parkingBrake = this.craft.deck && flag(snapshot.parkingBrake, false);
    this.fuel = this.craft.deck ? [flag(snapshot.engine1, true), flag(snapshot.engine2, true)] : [true, true];
    if (!(this.fuel[0] && this.fuel[1])) this.telemetry.state.engines = [this.fuel[0] ? 1 : 0, this.fuel[1] ? 1 : 0];
    this.status({ engines: this.fuel });
    // Read on the next slow tick, once the storms it is read from are in.
    this.sectioning = flag(snapshot.section, false);
    this.autopilot = finite(snapshot.autopilot) && !this.telemetry.state.onGround ? snapshot.autopilot : null;
    const saved = snapshotPart(snapshot, "damage");
    if (Object.keys(saved).length) this.damage = { ...intact(finite(saved.seed) ? saved.seed : 1), ...saved } as Damage;
    const look = (value: unknown, otherwise: Look): Look => {
      const part = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
      return finite(part.yaw) && finite(part.pitch) ? { yaw: part.yaw, pitch: part.pitch } : otherwise;
    };
    this.head = look(snapshot.head, this.head);
    this.orbit = look(snapshot.orbit, this.orbit);
    if (finite(snapshot.distance)) this.distance = clamp(snapshot.distance, this.craft.look.range);
    if (finite(snapshot.zoomed)) this.zoomed = clamp(snapshot.zoomed, COCKPIT_FOV_RANGE);
    // The storm that one looked into is looked into again once it is marked here (`slow`); its peel is the flight's from now.
    this.wanted = readInspection(snapshot);
    if (this.wanted && this.wanted.peel !== null) this.peelSetting = this.wanted.peel;
    const view = FLIGHT_VIEWS.find((one) => one === snapshot.view) ?? this.flightPlan.view;
    const { gear, flapLever } = this.telemetry;
    this.status({
      view, autopilot: this.autopilot !== null, section: this.sectioning, lost: [...surfacesLost(this.damage)], flaps: flapLever,
      gear: gear <= 0 ? "up" : gear >= 1 ? "down" : "moving", onGround: this.telemetry.state.onGround,
    });
  }

  /** Whether the flight is held for a question: whether to end it, start it again or go on. */
  private held(): boolean {
    const { leaving, asking } = get(flightStatus);
    return leaving || asking !== null;
  }

  /**
   * Ask before starting the flight again or going on to the next storm: a
   * tap on a phone's strip is too easily made by a thumb on its way to the
   * stick. The flight is held while the question is up; `answer` takes it.
   */
  ask(action: "restart" | "next"): void {
    if (this.held()) return;
    this.status({ asking: action });
  }

  /** The question `ask` put: done if `go`, and either way the flight goes on. */
  answer(go: boolean): void {
    const { asking } = get(flightStatus);
    if (asking === null) return;
    this.status({ asking: null });
    // The frame it resumes on is not as long as the question took.
    this.last = null;
    if (go) this.act(asking);
  }

  /** End the flight, as the reader has said to. */
  leave(): void {
    this.options.onLeave();
  }

  /** Fly on: the question whether to end the flight is taken back. */
  stay(): void {
    this.status({ leaving: false });
    // The frame it resumes on is not as long as the question took.
    this.last = null;
  }

  /**
   * The board's correction to flight `flight`'s score, from the board
   * working it out again (board/view.ts): in the score from now on, in
   * place of the last. One for a flight that is over is let go of.
   */
  syncScore(flight: number, correction: number): void {
    if (flight !== this.telemetry.flight) return;
    const score = synced(this.telemetry.score, correction);
    if (score !== this.telemetry.score) this.score({ score, earned: [] });
  }

  /** Be told after every frame, with the telemetry; returns how to stop. */
  onFrame(listener: (telemetry: Telemetry) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The lightning under way, for a map of the flight to show where it is: each flash where it is, and when it began, seconds flown. */
  flashing(): ReadonlyArray<{ lon: number; lat: number; born: number; seed: number; ground: boolean }> {
    return this.flashes;
  }

  /** The radar's picture as the map has it on the ground, for a map of the flight to draw (`Stage.radarTiles`). */
  radarTiles(): string[] {
    return this.stage.radarTiles();
  }

  /**
   * The aircraft flown for the first time this flight, by a key, a button,
   * a finger or the mouse on a control: the cues, up since takeoff, have
   * not long left. Under a finger, where they are the touch controls' own
   * hints, they go at once.
   */
  takeControls(): void {
    if (!this.cuesFromTakeoff) return;
    if (get(touchControls)) {
      this.cuesFromTakeoff = false;
      this.status({ cues: [] });
    } else if (this.cuesUntil === Infinity) this.cuesUntil = this.telemetry.time + CUES_LINGER_S;
  }

  /** Controls used: the cues of the takeoff on them have said what they had to. */
  private used(names: readonly CockpitControlName[]): void {
    if (!this.cuesFromTakeoff || !names.length) return;
    const { cues } = get(flightStatus);
    if (cues.some((name) => names.includes(name))) this.status({ cues: cues.filter((name) => !names.includes(name)) });
  }

  /**
   * Where the controls with a cue are in the view from the seat, across and
   * down it, 0 to 1 each and past them outside it (cues.ts). None in the
   * views that show no flight deck.
   */
  cuePlaces(): CuePlace[] {
    const { view, cues } = get(flightStatus);
    if (view !== "cockpit" || !cues.length) return [];
    const canvas = this.stage.canvas();
    const aspect = (canvas?.clientWidth || 1) / (canvas?.clientHeight || 1);
    return cuePlaces(this.craft.seat, { heading: this.head.yaw, pitch: this.head.pitch, roll: 0 }, this.zoomed, aspect, this.craft.controls, cues);
  }

  /** Do what a key press asks; the deck's buttons call this too, and the flight itself (`byHand` false), letting go of the autopilot. */
  act(action: FlightAction, byHand = true): void {
    if (!this.craft.deck && ON_DECK.has(action)) return;
    if (byHand && FLYING.has(action)) this.takeControls();
    const cue = byHand ? cueOfAction(action) : null;
    if (cue) this.used([cue]);
    // Asked whether to end the flight, the keys answer that and nothing else: Enter ends it, Escape flies on.
    if (get(flightStatus).leaving) {
      if (action === "confirm") this.leave();
      else if (action === "leave") this.stay();
      return;
    }
    // Asked whether to start again or go on, Enter does it and Escape flies on.
    if (get(flightStatus).asking !== null) {
      if (action === "confirm" || action === "leave") this.answer(action === "confirm");
      return;
    }
    switch (action) {
      case "leave":
        // Not at a keystroke: the flight is held, and the reader asked.
        this.status({ leaving: true });
        break;
      case "confirm":
        return;
      case "autopilot":
        // It flies; it does not taxi.
        if (this.telemetry.state.onGround) return;
        // Nor does it glide: with both engines off the flight is the pilot's.
        if (this.autopilot === null && !this.powered(this.telemetry.state)) return;
        this.autopilot = this.autopilot === null ? this.telemetry.state.altitude : null;
        this.status({ autopilot: this.autopilot !== null });
        break;
      case "next":
        this.next();
        break;
      case "restart":
        this.cut();
        break;
      case "view": {
        // From a radar, back to the aircraft first: the views are the aircraft's.
        if (this.tour) {
          this.tiltTour(false);
          break;
        }
        this.status({ view: nextFlightView(get(flightStatus).view) });
        if (this.paused) {
          this.refresh();
          // And again with the flight deck's screens, which come up with its view and are drawn by a frame.
          this.settling = Math.max(this.settling, 1);
        }
        break;
      }
      case "style":
        cloudStyle.set(STYLES[(STYLES.indexOf(get(cloudStyle)) + 1) % STYLES.length]);
        break;
      case "record":
        void this.toggleRecording();
        break;
      case "pause":
        // Keys tapped before it are not flown after it, even with no frame in between.
        this.keys.read();
        this.paused = !this.paused;
        this.status({ paused: this.paused });
        break;
      case "mute":
        this.sound?.toggleMute();
        break;
      case "inspect":
        this.inspectNext();
        break;
      case "section":
        this.sectioning = !this.sectioning;
        this.status({ section: this.sectioning });
        this.applySection();
        if (this.paused) this.refresh();
        break;
      case "tilts":
        this.tiltTour(!this.tour);
        break;
      case "cutLeft":
      case "cutRight":
        // On a tour of a radar's tilts, the same keys go round the storm's radars.
        if (this.tour) this.tourRadar(action === "cutLeft" ? -1 : 1);
        else this.moveCut({ turnDeg: action === "cutLeft" ? -CUT_TURN_STEP : CUT_TURN_STEP });
        break;
      case "cutNearer":
      case "cutDeeper":
        // On a tour, a tilt down and up. Peeled, the same keys peel it less and more: deeper in, either way.
        if (this.tour) this.tourTilt(action === "cutNearer" ? -1 : 1);
        else if (peels(this.inspected?.mode)) this.peelTo(action === "cutNearer" ? -PEEL_STEP : PEEL_STEP, true);
        else this.moveCut({ pushKm: action === "cutNearer" ? -CUT_PUSH_STEP : CUT_PUSH_STEP });
        break;
      case "gear":
        // Standing on it, it stays down.
        if (this.telemetry.state.onGround) return;
        this.gearDown = !this.gearDown;
        break;
      case "fullscreen":
        toggleFullscreen();
        break;
      case "flapsOut":
      case "flapsIn": {
        const lever = Math.min(Math.max(this.telemetry.flapLever + (action === "flapsOut" ? 1 : -1), 0), FLAPS_MOST);
        if (lever === this.telemetry.flapLever) return;
        this.telemetry.flapLever = lever;
        this.status({ flaps: lever });
        break;
      }
      case "speedbrake":
        this.speedbrake = !this.speedbrake;
        break;
      case "autobrake": {
        this.autobrake = !this.autobrake;
        // Armed again while rolling out a landing, it brakes the rest of it.
        const { state } = this.telemetry;
        if (this.autobrake && state.onGround && state.touchdown) this.telemetry.state = { ...state, autobrake: true };
        break;
      }
      case "parkingBrake":
        // It holds wheels that stand on the ground: in the air there is nothing for it to hold.
        if (!this.telemetry.state.onGround) return;
        this.parkingBrake = !this.parkingBrake;
        break;
      case "engine1":
      case "engine2": {
        const [first, second] = this.fuel;
        this.fuel = action === "engine1" ? [!first, second] : [first, !second];
        this.status({ engines: this.fuel });
        break;
      }
      case "help": {
        // Asked for by the reader, the card comes with every cue, and both stay until put away: no longer the cues of the takeoff.
        const open = !get(flightStatus).keys;
        this.cuesFromTakeoff = false;
        this.status({ keys: open, cues: open ? cuesOf(this.craft.controls) : [] });
        break;
      }
      case "bubble":
        this.bubble(!this.bubbleUp);
        break;
      case "bubbleSmaller":
      case "bubbleLarger":
        // Not up yet, either puts it up as it was left.
        if (this.bubbleUp) this.bubbleTo(bubbleStepped(this.bubbleAsked, action === "bubbleLarger", this.bubbleLeast));
        else this.bubble(true);
        break;
      case "outflow":
        this.outflow(!this.outflowSeen);
        break;
      case "silence": {
        // What is raised now goes quiet and its light out, paused or not; what is raised after sounds.
        const { alarms } = get(flightStatus);
        this.alarms = silence(this.alarms, alarms);
        this.status({ silenced: silencedOf(this.alarms, alarms) });
        break;
      }
    }
    // Its click, and a pause's or a recording's sound; after leaving, there is none.
    this.sound?.act(action, get(flightStatus));
  }

  /**
   * Put the bubble of clear air up round the aircraft, or take it down
   * (bubble.ts). A flight that has had it up earns nothing more and is off
   * the board until the next one: it keeps hail and lightning off. It is one
   * of the ways of looking, so a storm looked into is let go of, and is the
   * one looked into when another way is chosen (`inspectAs`).
   */
  bubble(up: boolean): void {
    if (up && !this.bubbleUp) {
      this.lastInspected = this.inspected?.mark ?? null;
      this.lookInto(null);
    }
    if (!up) this.lastInspected = null;
    this.bubbleUp = up;
    if (up) this.telemetry.bubble.used = true;
    this.status({ bubble: up ? { radius: this.bubbleAsked, least: this.bubbleLeast } : null, bubbleUsed: this.telemetry.bubble.used });
    if (this.paused) this.refresh();
  }

  /** How far the bubble reaches, metres: up or not, it is that large from now on. */
  bubbleTo(metres: number): void {
    this.bubbleAsked = bubbleSize(metres, this.bubbleLeast);
    if (!this.bubbleUp) return;
    this.status({ bubble: { radius: this.bubbleAsked, least: this.bubbleLeast } });
    if (this.paused) this.refresh();
  }

  /** The bubble where a slider is, 0 to 1 along it; and the next of the sizes a finger goes through. */
  bubbleAlong(share: number): void {
    this.bubbleTo(bubbleAt(share, this.bubbleLeast));
  }

  bubbleNext(): void {
    this.bubbleTo(bubbleNextSize(this.bubbleAsked, this.bubbleLeast));
  }

  /**
   * Show a storm's downburst and its gust front, or no longer
   * (outflowView.ts): the air the aircraft flies in near a heavy core, drawn.
   * Only a look: the flight is flown and scored as it is without it.
   */
  outflow(shown: boolean): void {
    if (shown && !this.options.outflowView) return;
    this.outflowSeen = shown;
    // Read at once, not at the next look round: a paused flight has none.
    if (shown) {
      [this.outflowRead, this.outflowReading] = [null, null];
      this.lookAtOutflow(true);
    }
    this.status({ outflow: shown ? this.outflowSays() : null });
    if (this.paused) this.refresh();
  }

  /** What the flight deck says of it: how fast the air comes down and runs out, m/s, none near at nought; and whether the flight feels it. */
  private outflowSays(): NonNullable<FlightStatus["outflow"]> {
    return { ...outflowSaid(this.outflowDrawn ?? { down: 0, out: 0 }), felt: this.stormHazards };
  }

  /**
   * The columns of rain round the aircraft read for the look at their
   * outflow, while it is asked for: from the corner the ones flown in are
   * read from, so they are the same columns, and further out. Begun with a
   * look round and gone on with a few rows every frame (`outflowFrame`), or
   * `all` of them at once; made into what is drawn only when they have
   * changed.
   */
  private lookAtOutflow(all = false): void {
    if (!this.outflowSeen) return;
    const { state, time } = this.telemetry;
    if (!this.outflowReading && outflowStale(this.outflowRead, state.lon, state.lat, time)) {
      this.outflowReading = beginReading(state.lon, state.lat);
      this.outflowRead = { lon: this.outflowReading.lon, lat: this.outflowReading.lat, at: time };
    }
    if (!this.outflowReading) return;
    const ground = this.outflowFloors(this.outflowReading.lat);
    const field = readOn(this.outflowReading, (lon, lat, altitude) => this.stage.reflectivityAt(lon, lat, altitude), ground, all ? Infinity : undefined);
    if (field === undefined) return;
    this.outflowReading = null;
    if (sameOutflow(field, this.outflowLooked)) return;
    this.outflowLooked = field;
    this.outflowDrawn = field && drawOutflow(field, ground);
    this.status({ outflow: this.outflowSays() });
  }

  /**
   * How high the ground is where the columns stand, kept once it is known:
   * for a reading from the corner at `lat`. Another row of columns stands
   * on other ground all along it, so what was kept of the last goes.
   */
  private outflowFloors(lat: number): (lon: number, lat: number) => number | null {
    if (this.outflowGroundOf !== lat || this.outflowGround.size > 6000) this.outflowGround.clear();
    this.outflowGroundOf = lat;
    return (at, on) => {
      const key = `${Math.round(at * 1e6)},${Math.round(on * 1e6)}`;
      const kept = this.outflowGround.get(key);
      if (kept !== undefined) return kept;
      const floor = this.stage.groundElevation(at, on);
      // Ground that is not there yet is asked for again.
      if (floor !== null) this.outflowGround.set(key, floor);
      return floor;
    };
  }

  /**
   * The outflow as this frame draws it, in a frame turned as `frame`: come
   * up or gone a frame's worth, its rings run on as far as the flight's
   * time has. Null with none to draw.
   */
  private outflowFrame(frame: FlightAttitude): OutflowNow | null {
    this.outflowShownNow = outflowShown(this.outflowShownNow, this.outflowSeen, this.dt);
    const { state, time } = this.telemetry;
    // Gone, what was made of it goes too.
    if (!this.outflowSeen && this.outflowShownNow <= 0) {
      [this.outflowRead, this.outflowReading, this.outflowLooked, this.outflowDrawn] = [null, null, null, null];
      if (!this.outflowFlown) this.outflowGround.clear();
    }
    // A reading under way goes on with every frame, a few rows each: what is drawn is the air flown in again within a few of them.
    if (this.outflowReading) this.lookAtOutflow();
    const drawn = this.outflowDrawn;
    this.telemetry.outflowView = {
      shown: this.outflowShownNow, streaks: drawn ? drawn.streaks.length / STREAK_FLOATS : 0, down: drawn?.down ?? 0, out: drawn?.out ?? 0,
    };
    if (!drawn || this.outflowShownNow <= 0) return null;
    if (!this.reducedMotion) this.outflowRan = { by: outflowRun(this.outflowRan.by, drawn.out, time - this.outflowRan.at), at: time };
    const [east, north] = offsetM(drawn.lon, drawn.lat, state.lon, state.lat);
    return {
      drawn, craft: [east, north, state.altitude],
      level: [inAircraft(frame, [1, 0, 0]), inAircraft(frame, [0, 1, 0]), inAircraft(frame, [0, 0, 1])],
      shown: this.outflowShownNow, life: this.reducedMotion ? 0 : outflowLife(time), run: this.outflowRan.by, still: this.reducedMotion,
    };
  }

  /**
   * The bubble as this frame draws it, for an eye standing `eye` from the
   * aircraft whose frame is turned as `frame`: grown or gone a frame's
   * worth, or all the way in a frame that stands still. Null with none.
   * No larger than asked for an eye that is then outside it: that eye
   * sees it from outside.
   */
  private bubbleFrame(eye: Eye, frame: FlightAttitude): BubbleNow | null {
    const was = this.bubbleNow;
    const target = this.bubbleUp ? this.bubbleAsked : 0;
    this.bubbleNow = this.dt > 0 ? bubbleGrown(was, target, this.dt) : target;
    this.telemetry.bubble.radius = this.bubbleNow;
    if (this.bubbleNow <= 0) return null;
    const { state, time, radarAltitude, cloud } = this.telemetry;
    const struck = this.bubbleStruck;
    const age = struck ? time - struck.time : Infinity;
    return {
      radius: this.bubbleNow, holds: bubbleHolds(this.bubbleNow, this.bubbleLeast), face: bubbleFace(this.bubbleNow),
      lon: state.lon, lat: state.lat, altitude: state.altitude, overGround: radarAltitude ?? state.altitude,
      eye: { north: eye.north, east: eye.east, up: eye.up },
      level: [inAircraft(frame, [1, 0, 0]), inAircraft(frame, [0, 1, 0]), inAircraft(frame, [0, 0, 1])],
      rung: bubbleRung(this.bubbleNow),
      cloud, rain: this.bubbleOutside.rain, hail: this.bubbleOutside.hail,
      moving: this.dt > 0 ? Math.abs(this.bubbleNow - was) / (this.dt * Math.max(this.bubbleNow, was, 1)) : 0,
      struck: struck && !this.reducedMotion && age >= 0 && age < BUBBLE_STRUCK_S ? { age, from: struck.from, seed: struck.seed } : null,
      time, still: this.reducedMotion,
    };
  }

  /**
   * Look into a marked storm, by its place among the marks in the view: seen
   * through to its core, to begin with. The one already looked
   * into is let go of instead.
   */
  inspect(index: number): void {
    const seen = this.telemetry.marks[index];
    if (!seen) return;
    this.lookInto(seen.inspected ? null : { mark: seen.mark, mode: this.inspected?.mode ?? INSPECT_MODES[0] });
  }

  /** Look into the storm another way, or let go of it for null; out of the bubble, into the storm looked into before it, or the one the key would take. */
  inspectAs(mode: InspectMode | null): void {
    const mark = mode && (this.inspected?.mark ?? (this.lastInspected && markFor(this.marked, this.lastInspected)) ?? this.nextMark());
    this.lookInto(mode && mark ? { mark, mode } : null);
  }

  /** The storm to look into where none is: the one flown at, or the one nearest the middle of the view. */
  private nextMark(): StormMark | null {
    const marks = this.telemetry.marks;
    const chosen = marks.find((seen) => seen.target)
      ?? [...marks].sort((a, b) => Math.hypot(a.x - 0.5, a.y - 0.45) - Math.hypot(b.x - 0.5, b.y - 0.45))[0];
    return chosen?.mark ?? null;
  }

  /**
   * The key's turn: the storm flown at, or the one nearest the middle of the
   * view, seen through; then cut open, then peeled, then coloured by its
   * wind where the build offers that, then left alone again.
   */
  private inspectNext(): void {
    if (this.inspected) {
      const next = INSPECT_MODES[INSPECT_MODES.indexOf(this.inspected.mode) + 1] ?? null;
      this.inspectAs(next === "wind" && !this.options.stormWind ? null : next);
      return;
    }
    this.inspectAs(INSPECT_MODES[0]);
  }

  private lookInto(next: { mark: StormMark; mode: InspectMode } | null, cut: CutSetting = UNSET_CUT): void {
    // Another storm, or none, is cut afresh: facing the aircraft, through its middle; or where a link had it.
    if (next?.mark !== this.inspected?.mark) {
      this.cutSetting = cut;
      this.raysSince = this.telemetry.time;
      this.rayRadars = next ? radarsOf(next.mark, this.telemetry.storms) : [];
      [this.tops, this.topsReading] = [null, null];
    }
    // Looked into another way, or let go of, the eye is the aircraft's again (`tiltTour`).
    this.tour = null;
    // A storm the reader picks, or lets go of, is theirs over the one a link had; and one thing is looked into at a time.
    this.wanted = null;
    if (next) this.pickPin(null);
    if (next && this.bubbleUp) this.bubble(false);
    this.inspected = next;
    this.applyInspection();
    this.status({ inspecting: next?.mode ?? null });
    if (this.paused) this.refresh();
  }

  /** How far the aircraft is from a place, km. */
  private kmTo({ lon, lat }: { lon: number; lat: number }): number {
    return distanceM(this.telemetry.state.lon, this.telemetry.state.lat, lon, lat) / 1000;
  }

  /**
   * Have the map draw the storm looked into as it is looked into, from where
   * the aircraft is now: a cut stays across the line of sight as it turns.
   */
  private applyInspection(): void {
    const looked = this.inspected;
    // Toured from one of its radars, it is drawn as that radar's scan lights it, whichever way it was looked into before.
    const tour = looked ? this.tour : null;
    const from = tour?.radars[tour.radar] ?? null;
    const cutting = looked?.mode === "cut" && !from;
    if (looked && cutting && this.cutSetting.facingDeg === null) {
      this.cutSetting = facingFrom(this.cutSetting, this.telemetry.state, looked.mark);
    }
    const setting = this.cutSetting;
    const cut = looked && cutting && setting.facingDeg !== null
      ? cutThrough(looked.mark, { ...setting, facingDeg: setting.facingDeg }, this.kmTo(looked.mark))
      : null;
    this.telemetry.cut = cut;
    this.standScale();
    const peeling = peels(looked?.mode) && !from;
    // By its wind: less its own motion where it is tracked, and its rotation marked. A past window keeps no rotation.
    const wind = looked?.mode === "wind" && !from ? { motion: motionOf(looked.mark), site: windSiteOf(looked.mark, this.telemetry.storms) } : null;
    this.spins = looked && wind && get(archiveStep) === null ? spinsNear(get(rotationSignatures), looked.mark) : [];
    this.stage.inspectStorm(looked && (tour && from ? {
      lon: looked.mark.lon, lat: looked.mark.lat, mode: "peel", cut: null, peel: TOUR_PEEL,
      tilt: {
        lon: from.lon, lat: from.lat, heightM: from.heightM, tilts: tour.tilts, lit: tour.lit, widthDeg: BEAM_WIDTH_DEG,
        partial: scanPartial(tour.tilts, tour.listed),
      },
    } : {
      lon: looked.mark.lon, lat: looked.mark.lat, mode: looked.mode, cut, ...(peeling ? { peel: this.peelSetting } : null),
      ...(wind ? { wind: windPaint(wind.motion) } : null),
    }));
    const windOf = wind && { radar: wind.site ? radarName(wind.site) : null, relative: wind.motion !== null, rotations: this.spins.length };
    this.status({
      cut: cut && { facingDeg: Math.round(cut.facingDeg) % 360, pushKm: setting.pushKm, nearestKm: cutNearest(this.kmTo(looked!.mark)) },
      peel: looked && peeling ? { level: this.peelSetting, coreDbz: Math.round(looked.mark.peakDbz) } : null,
      wind: windOf,
      tilts: !looked || !tour ? null : !from ? { radar: null } : tourSaid(
        from, { at: tour.radar, radars: tour.radars.length }, tour,
        distanceM(from.lon, from.lat, looked.mark.lon, looked.mark.lat), tourTop(looked.mark),
        Math.max(this.stage.groundElevation(looked.mark.lon, looked.mark.lat) ?? 0, 0),
      ),
    });
  }

  /**
   * Stand the scale of heights beside the storm being cut open, in the cut
   * as it stands now, on the ground there; none while nothing is cut open,
   * the reader has it off, or the map holds no echo of the storm. With the
   * freezing level over the storm, once that has been answered. The
   * storm's tops are read again every few seconds, since the volumes they
   * are read from come in and are replaced, a row a frame (`topsOn`), the
   * scale standing by the last ones till then; where it stands is read
   * every time, since the cut moves.
   */
  private standScale(): void {
    const { cut } = this.telemetry;
    const looked = this.inspected;
    if (!cut || !looked || !this.stormScale || !this.options.stormScale) {
      [this.scale, this.topsReading] = [null, null];
      return;
    }
    const { lon, lat } = looked.mark;
    const now = performance.now();
    const { tops } = this;
    if (!this.topsReading && (!tops || tops.lon !== lon || tops.lat !== lat || now - tops.at >= TOPS_EVERY_MS)) this.topsReading = beginTops(looked.mark);
    // A storm with no top to flag, or none read yet, has no scale, and its freezing level is not asked for.
    if (!tops || !hasTops(tops.tops)) {
      this.scale = null;
      return;
    }
    const echo = (atLon: number, atLat: number, altitude: number) => this.stage.reflectivityAt(atLon, atLat, altitude);
    const km = besideKm(echo, cut);
    // The sheet lies from the scale to as far the other way as the storm reaches, over whichever ground is higher: the storm's or the scale's.
    const farKm = besideKm(echo, { ...cut, facingDeg: cut.facingDeg + 180 });
    const groundM = this.stage.groundElevation(...alongCut(cut, km)) ?? 0;
    const freezingM = freezingOver(this.freezingAt(lon, lat, now), this.stage.groundElevation(cut.lon, cut.lat) ?? 0);
    this.scale = scaleBeside(tops.tops, cut, km, groundM, freezingM, farKm, unitsNow());
  }

  /**
   * The next row of a reading of the storm's tops, if one is under way, and
   * the scale stood by them after the last; whether that was it. More rows
   * in a longer frame, so that it takes as long however fast the frames come.
   */
  private topsOn(): boolean {
    const reading = this.topsReading;
    if (!reading) return false;
    const rows = Math.max(Math.round(this.dt * 60), 1);
    const tops = readTops(reading, (lon, lat, altitude) => this.stage.reflectivityAt(lon, lat, altitude), rows);
    if (tops === undefined) return false;
    this.tops = { lon: reading.lon, lat: reading.lat, at: performance.now(), tops };
    this.topsReading = null;
    this.standScale();
    return true;
  }

  /**
   * How high the air is at freezing over a storm in the hour being flown,
   * metres above the sea; null until the answer is there, and where there
   * is none. Asked once for a cell and hour, and the scale stood again when
   * the answer comes; one that was not to be had is asked for again later.
   */
  private freezingAt(lon: number, lat: number, now: number): number | null {
    const moment = get(archiveStep) ?? Date.now() / 1000;
    const key = `${windCell(lon, lat).join(",")},${Math.round(moment / 3600)}`;
    const held = this.freezing;
    if (held?.key === key && (held.heightM !== null || now - held.at < FREEZING_AGAIN_MS)) return held.heightM;
    const asked = { key, at: now, heightM: null as number | null };
    this.freezing = asked;
    void freezingLevelAloft(lon, lat, moment).then((heightM) => {
      if (this.freezing !== asked || heightM === null) return;
      asked.heightM = heightM;
      this.standScale();
    });
    return null;
  }

  /**
   * Take the eye to a radar that saw the storm looked into, the nearest
   * first, to step its beam up tilt by tilt (tiltTour.ts); or back to the
   * aircraft, where it looks as it did. With no storm looked into, the one
   * the key for that would take. The flight goes on meanwhile, or stays
   * paused, as it was.
   */
  tiltTour(on: boolean): void {
    if (!on) {
      if (!this.tour) return;
      this.tour = null;
      // The satellite's clouds again, which were put away for the look from the radar.
      if (this.satelliteClouds) this.cloudCover.near(this.telemetry.state.lon, this.telemetry.state.lat, this.telemetry.time);
      this.applyInspection();
      if (this.paused) this.refresh();
      return;
    }
    if (!this.options.tiltTour) return;
    if (!this.inspected) this.inspectAs(INSPECT_MODES[0]);
    const looked = this.inspected;
    if (!looked || this.wreck) return;
    this.tour = { radars: tourRadars(looked.mark, this.telemetry.storms, tourTop(looked.mark)), radar: 0, tilts: [], listed: false, asking: false, lit: 0 };
    // From the ground the satellite's deck is a lid between the radar and the storm: away with it while the tour lasts.
    this.cloudCover.rest();
    this.tourRadar(0);
  }

  /** The tour's next radar, or the one before: its lowest tilt first, and its own tilts asked for (tiltScan.ts), a typical scan's until they come. */
  tourRadar(by: number): void {
    const tour = this.tour;
    if (!tour) return;
    tour.radar = radarStepped(tour.radar, by, tour.radars.length);
    this.tourLook = { yaw: 0, pitch: 0, zoom: 1 };
    const from = tour.radars[tour.radar];
    if (from) {
      tour.tilts = typicalScan(radarSite(from.code)?.lowestDeg ?? TYPICAL_SCAN_DEG[0]);
      tour.listed = false;
      tour.asking = true;
      tour.lit = 0;
      void scanOf(from.code, get(archiveStep)).then((tilts) => {
        if (this.tour !== tour || tour.radars[tour.radar] !== from) return;
        tour.asking = false;
        if (tilts) {
          // The tilt nearest the one lit, where the reader has stepped on meanwhile.
          const was = tour.tilts[tour.lit] ?? tilts[0];
          tour.lit = tilts.reduce((best, tilt, index) => (Math.abs(tilt - was) < Math.abs(tilts[best] - was) ? index : best), 0);
          tour.tilts = tilts;
          tour.listed = true;
        }
        this.applyInspection();
        if (this.paused) this.refresh();
      });
    }
    this.applyInspection();
    if (this.paused) this.refresh();
  }

  /** The tour's beam a tilt up or down, or so many. */
  tourTilt(by: number): void {
    const tour = this.tour;
    if (!tour) return;
    const lit = tiltStepped(tour.lit, by, tour.tilts.length);
    if (lit === tour.lit) return;
    tour.lit = lit;
    this.applyInspection();
    if (this.paused) this.refresh();
  }

  /**
   * The eye of the tour, this frame: a little over the radar's antenna,
   * looking at the storm (`tourStand`), turned as far as the reader has
   * dragged it. In the frame every eye is in: where it stands from the
   * aircraft, wherever that has flown on to. Null with no tour, no radar to
   * stand at, or a wreck to watch.
   */
  private tourEye(state: AircraftState): (Eye & { fov: number; reachM: number }) | null {
    const { tour, inspected: looked } = this;
    const from = tour?.radars[tour.radar];
    if (!looked || !from || this.wreck) return null;
    const groundM = distanceM(from.lon, from.lat, looked.mark.lon, looked.mark.lat);
    const stand = tourStand(from.heightM, groundM, tourTop(looked.mark), VERTICAL_SCALE);
    const [north, east] = flatOffset(state.lon, state.lat, from.lon, from.lat);
    const [toNorth, toEast] = flatOffset(state.lon, state.lat, looked.mark.lon, looked.mark.lat);
    const camera = {
      heading: wrap360((Math.atan2(toEast - east, toNorth - north) * 180) / Math.PI + this.tourLook.yaw),
      pitch: clamp(stand.pitch + this.tourLook.pitch, [-45, 85]), roll: 0,
    };
    // Over the ground there too, where the map has it higher than the antenna is said to stand.
    const altitude = Math.max(stand.altitude, (this.stage.groundElevation(from.lon, from.lat) ?? 0) + 20);
    const eye = standingEye(state, camera, [north, east, -(altitude - state.altitude) * VERTICAL_SCALE]);
    return { ...eye, fov: clamp(stand.fov * this.tourLook.zoom, [TOUR_FOV[0] / 2, TOUR_FOV[1]]), reachM: (groundM + TOUR_BEYOND_M) * 1.15 };
  }

  /** The tour as that eye sees it: the lit tilt's beam across the view where the storm is, and every tilt's height there, down the view. */
  private tourSeen(eye: Eye): TourSeen | null {
    const { tour, inspected: looked } = this;
    const from = tour?.radars[tour.radar];
    if (!tour || !looked || !from) return null;
    const canvas = this.stage.canvas();
    const aspect = (canvas?.clientWidth || 1) / (canvas?.clientHeight || 1);
    const project = (point: Vec3) => seenFrom(eye, point, this.fov, aspect);
    const { lon, lat } = looked.mark;
    const groundM = distanceM(from.lon, from.lat, lon, lat);
    const bearing = bearingDeg(from.lon, from.lat, lon, lat);
    // The lit tilt's beam at the storm's range, as the dish sweeps it past: from the antenna its two edges are lines across the view.
    const lit = tiltAt(from.heightM, tour.tilts[tour.lit] ?? 0, groundM);
    const span = tourSpan(this.fov, aspect, this.tourLook.yaw);
    const edge = (altitude: number) => pathRuns((t) => this.fromEye(eye, ...destination(from.lon, from.lat, bearing + (2 * t - 1) * span, groundM), altitude), project);
    const down = (altitude: number) => project(this.fromEye(eye, lon, lat, altitude))?.y ?? null;
    return {
      beam: { low: edge(lit.lowM), high: edge(lit.highM) },
      rungs: tour.tilts.map((deg, index) => {
        const at = tiltAt(from.heightM, deg, groundM);
        return { deg, lit: index === tour.lit, y: down(at.centreM), low: down(at.lowM), high: down(at.highM) };
      }),
      foot: down(Math.max(this.stage.groundElevation(lon, lat) ?? 0, 0)),
      top: down(tourTop(looked.mark)),
      partial: scanPartial(tour.tilts, tour.listed),
    };
  }

  /**
   * Read the section along the aircraft's track from where it is now, for
   * the flight deck's profile and, from the seat, the navigation display; or
   * let go of it. Read again every slow tick while the profile is up, so it
   * turns with the aircraft and has the newest scan; for the display alone,
   * which is small, once a second.
   */
  private applySection(): void {
    const { state, wind } = this.telemetry;
    const { lon, lat, altitude } = state;
    // Along where the aircraft is going over the ground, which in a wind is not where it points through the air.
    const { track } = overGround(state, wind);
    this.sectionAt = this.telemetry.time;
    this.telemetry.section = this.sectioning || (this.craft.deck && get(flightStatus).view === "cockpit")
      ? this.stage.sectionAhead({ lon, lat, track, altitude }) : null;
  }

  /** Peel the storm being peeled this far, 0 to 1; or by so much more, for `by`. */
  peelTo(level: number, by = false): void {
    if (!peels(this.inspected?.mode)) return;
    const next = Math.round(Math.min(Math.max(by ? this.peelSetting + level : level, 0), 1) * 100) / 100;
    if (next === this.peelSetting) return;
    this.peelSetting = next;
    this.applyInspection();
    if (this.paused) this.refresh();
  }

  /**
   * Move the cut through the storm being cut open: turned so many degrees
   * clockwise and pushed so many kilometres deeper; or set to a facing and
   * a push, as the deck's sliders have them; or, for `face`, turned to face
   * the aircraft again where it is now.
   */
  moveCut(change: { turnDeg?: number; pushKm?: number; facingDeg?: number; pushTo?: number; face?: boolean }): void {
    const looked = this.inspected;
    if (looked?.mode !== "cut") return;
    let setting = change.face ? facingFrom(this.cutSetting, this.telemetry.state, looked.mark) : this.cutSetting;
    if (change.facingDeg !== undefined) setting = { ...setting, facingDeg: change.facingDeg };
    if (change.pushTo !== undefined) setting = { ...setting, pushKm: change.pushTo };
    const facingDeg = setting.facingDeg ?? bearingDeg(looked.mark.lon, looked.mark.lat, this.telemetry.state.lon, this.telemetry.state.lat);
    this.cutSetting = moved({ ...setting, facingDeg }, change.turnDeg ?? 0, change.pushKm ?? 0, cutNearest(this.kmTo(looked.mark)));
    this.applyInspection();
    if (this.paused) this.refresh();
  }

  /**
   * A paused flight's picture, made again: the eye has turned, or what it
   * looks into has changed, and no frame is coming to show it. No time has
   * gone by in it: the fans and the air round the aircraft stand.
   */
  private refresh(): void {
    this.dt = 0;
    this.place();
    for (const listener of this.listeners) listener(this.telemetry);
  }

  /** What a phone's controls on the glass ask of the aircraft, beside the keys and a gamepad; null with no finger on them. */
  touch(input: Parameters<Keys["setTouch"]>[0]): void {
    this.keys.setTouch(input);
  }

  /** Turn the eye by a drag of the mouse, in pixels: the head in its seat, or the eye round the aircraft. */
  lookBy(dx: number, dy: number): void {
    if (this.tour) {
      // At a radar, the eye turns a little way from the storm, by less through its long lens.
      const per = LOOK_PER_PX * (this.fov / FLIGHT_FOV);
      this.tourLook = {
        ...this.tourLook, yaw: clamp(this.tourLook.yaw + dx * per, TOUR_LOOK.yaw), pitch: clamp(this.tourLook.pitch - dy * per, TOUR_LOOK.pitch),
      };
    } else if (get(flightStatus).view === "outside") {
      // Dragging the picture: the eye goes the other way round.
      this.orbit = { yaw: (this.orbit.yaw - dx * LOOK_PER_PX * 1.6) % 360, pitch: clamp(this.orbit.pitch - dy * LOOK_PER_PX * 1.6, ORBIT_PITCH) };
    } else {
      // Through a long lens the same drag turns the head by less: the picture moves as far under the hand.
      const per = LOOK_PER_PX * (this.zoomed / FLIGHT_FOV);
      this.head = {
        yaw: clamp(this.head.yaw + dx * per, [-HEAD_YAW, HEAD_YAW]),
        pitch: clamp(this.head.pitch - dy * per, HEAD_PITCH),
      };
    }
    if (this.paused) this.refresh();
  }

  /** A wheel's turn: stand nearer or further off, outside; from the seat, look closer at the panel or back out again. */
  zoomBy(steps: number): void {
    const { view } = get(flightStatus);
    if (this.tour) this.tourLook = { ...this.tourLook, zoom: clamp(this.tourLook.zoom * 1.1 ** steps, [0.5, 2]) };
    else if (view === "outside") this.distance = clamp(this.distance * 1.12 ** steps, this.craft.look.range);
    else if (view === "cockpit") this.zoomed = clamp(this.zoomed * 1.1 ** steps, [COCKPIT_FOV_RANGE[0], this.wide]);
    else return;
    if (this.paused) this.refresh();
  }

  /** Look where the view began again. */
  recentre(): void {
    // Twice on the tablet is two taps on it, not a look ahead.
    if (performance.now() - this.touchedAt < TOUCH_TWICE_MS) return;
    const { cockpit, outside, distance } = this.craft.look;
    this.head = { ...cockpit };
    this.orbit = { ...outside };
    this.distance = distance;
    this.zoomed = this.wide;
    if (this.paused) this.refresh();
  }

  /** The stick, a pedal or the thrust levers of the flight deck with the mouse held on it, and what that asks of the aircraft; see `hold`. */
  private hand: { hold: NonNullable<CockpitControl["hold"]>; input: ControlInput } | null = null;
  /** The tablet with the mouse held on it: which screen, where on it and in the view it was pressed, and whether it has been dragged since. */
  private touching: { screen: number; across: number; down: number; x: number; y: number; moved: boolean } | null = null;
  /** When the tablet was last touched, ms (`performance.now`): a second click straight after is another tap, not a look ahead. */
  private touchedAt = -Infinity;
  /** The autobrake armed (X, its MED button): after a landing the wheels are braked without a foot on them. */
  private autobrake = true;
  /** The parking brake set (K, its handle): the wheels held where they stand. */
  private parkingBrake = false;
  /** The engines' master switches, left and right: off, an engine has no fuel. */
  private fuel: [boolean, boolean] = [true, true];

  /**
   * The control of the flight deck at a point of the view, CSS pixels from
   * its top left: what the mouse is over, from the seat (cockpit.ts). Null
   * where there is none, and in the views that show no flight deck.
   */
  controlAt(x: number, y: number): CockpitPick | null {
    if (get(flightStatus).view !== "cockpit") return null;
    return controlAlong(this.craft.seat, this.sightAt(x, y), this.craft.controls);
  }

  /** The way a point of the view is looked along from the seat, in the aircraft's frame. */
  private sightAt(x: number, y: number): [number, number, number] {
    const canvas = this.stage.canvas();
    const [width, height] = [canvas?.clientWidth || 1, canvas?.clientHeight || 1];
    // Rough air shakes the cockpit and the eye in it alike: from the seat, a control is where the head's turn alone puts it.
    const head = { heading: this.head.yaw, pitch: this.head.pitch, roll: 0 };
    return lookedAlong(head, x / width, y / height, this.zoomed, width / height);
  }

  /**
   * The screen a hand can use at a point of the view (the captain's
   * tablet), where it is in front of any control there: which, and where on
   * it. Null where there is none.
   */
  private touchAt(x: number, y: number): { screen: number; across: number; down: number } | null {
    if (get(flightStatus).view !== "cockpit") return null;
    const sight = this.sightAt(x, y);
    const touched = touchAlong(this.craft.seat, sight, this.screens);
    const control = touched && controlAlong(this.craft.seat, sight, this.craft.controls);
    if (!touched || (control && control.distance < touched.distance)) return null;
    return { screen: touched.index, across: touched.across, down: touched.down };
  }

  /**
   * A click on the control at a point of the view: a lever moved, a button
   * pushed, as its key does it. Returns the control, null where there is
   * none; one that is held, not clicked, is left alone.
   */
  press(x: number, y: number): CockpitPick | null {
    const touched = this.touchAt(x, y);
    if (touched) {
      this.touchedAt = performance.now();
      this.screens[touched.screen].touch?.tap(touched.across, touched.down);
      return null;
    }
    const pick = this.controlAt(x, y);
    const press = pick && this.craft.controls[pick.name]?.press;
    // A lever's forward half moves it forward, its aft half aft.
    if (press) this.act(typeof press === "string" ? press : press[pick.down < 0.5 ? 0 : 1]);
    return pick;
  }

  /** Let go of the cloud picked, with a click on none of the pins: not with one on the flight deck's controls or its tablet, where a hand is not on the sky. */
  letGoOfCloudAt(x: number, y: number): void {
    if (!this.touchAt(x, y) && !this.controlAt(x, y)) this.pickPin(null);
  }

  /** Pick one of the clouds marked in the view, by its place among them: the beam from its satellite is drawn to it. The one already picked is let go of. */
  pickCloudMark(index: number): SeenCloud | null {
    const seen = this.telemetry.cloudMarks[index];
    const next = seen && !seen.picked ? seen.mark : null;
    this.pickPin(next);
    return next && this.seenCloud(next.cloud);
  }

  private pickPin(next: CloudMark | null): void {
    if (next === this.pickedPin) return;
    this.pickedPin = next;
    if (next) {
      this.raysSince = this.telemetry.time;
      if (this.inspected) this.lookInto(null);
    }
    if (this.paused) this.refresh();
  }

  /** What there is to say of a cloud, and which satellite saw it, when. */
  private seenCloud(cloud: PickedCloud): SeenCloud {
    const satellite = measured(cloud) ? satelliteOf(this.deck?.source) : null;
    return { ...cloud, satellite: satellite?.name ?? null, seenAt: satellite && (this.deck?.seenAt ?? null) };
  }

  /** Whether the ground or a storm is at a place: what stands in front of a cloud of the deck. */
  private readonly hidesCloud = (lon: number, lat: number, altitude: number): boolean => (
    altitude < Math.max(this.stage.groundElevation(lon, lat) ?? 0, 0) || (this.stage.reflectivityAt(lon, lat, altitude) ?? -Infinity) >= STORM_HIDES_DBZ
  );

  /** The satellite's clouds to mark from where the aircraft is now (cloudMarks.ts): where the storms are marked, and there are clouds of it. */
  private pinClouds(): void {
    this.pinsAt = this.telemetry.time;
    const { deck } = this;
    const { state } = this.telemetry;
    const [stationM, seconds] = [this.baseKm * 1000, this.deckSeconds()];
    this.pins = deck && this.satelliteClouds && this.flightPlan.marks
      ? cloudMarks(deck, state, stationM, (mark) => inSight(deck, state, mark, stationM, seconds, this.hidesCloud), this.pins, this.pickedPin)
      : [];
    if (this.pickedPin && !this.pins.includes(this.pickedPin)) this.pickPin(null);
  }

  /**
   * Take hold of the control at a point of the view, if it is one that is
   * held: the stick, a pedal, the thrust levers. It is the hand's until
   * `release`, and `moveHeld` moves it; a pedal is pushed at once. Returns
   * whether there was one to take hold of.
   */
  hold(x: number, y: number): boolean {
    // The mouse held on the tablet: a tap where it lets go without moving, or a drag across it.
    const touched = this.touchAt(x, y);
    if (touched) {
      this.touching = { ...touched, x, y, moved: false };
      return true;
    }
    const pick = this.controlAt(x, y);
    const control = pick && this.craft.controls[pick.name];
    if (!pick || !control?.hold) return false;
    this.hand = { hold: control.hold, input: { ...NO_INPUT, yaw: control.faces[pick.face].push ?? 0 } };
    this.handOn = pick.name;
    this.takeControls();
    this.used([cueOfControl(pick.name)]);
    return true;
  }

  /**
   * Move the control held, by how far the mouse has gone since it took
   * hold, CSS pixels: the stick as far over (towards the bottom of the view
   * is pulled back, nose up), the thrust levers pushed forward or pulled
   * back as fast, as W and S do.
   */
  moveHeld(dx: number, dy: number): void {
    const touching = this.touching;
    if (touching) {
      // Where the mouse is now on the tablet's plane, past its edges too.
      const screen = this.screens[touching.screen];
      const now = screen && onQuad(this.craft.seat, this.sightAt(touching.x + dx, touching.y + dy), screen.corners);
      touching.moved ||= Math.hypot(dx, dy) > TOUCH_STILL_PX;
      if (now && touching.moved) screen.touch?.drag([touching.across, touching.down], [now.across, now.down]);
      return;
    }
    const hand = this.hand;
    if (!hand) return;
    const unit = (pixels: number) => Math.min(Math.max(pixels / HAND_FULL_PX, -1), 1);
    if (hand.hold === "stick") hand.input = { ...NO_INPUT, roll: unit(dx), pitch: unit(dy) };
    else if (hand.hold === "thrust") hand.input = { ...NO_INPUT, throttle: unit(-dy) };
  }

  /** Let go of the control held: the stick and the pedals spring back, the levers stay where they were put. */
  release(): void {
    const touching = this.touching;
    this.touching = null;
    if (touching) {
      this.touchedAt = performance.now();
      const touch = this.screens[touching.screen]?.touch;
      if (touching.moved) touch?.release();
      else touch?.tap(touching.across, touching.down);
    }
    this.hand = null;
    this.handOn = null;
  }

  /** Whether an engine at least gives thrust. */
  private powered({ engines }: AircraftState): boolean {
    return !engines || Math.max(...engines) > 0.5;
  }

  /** The exhausts of the engines that burn: one shut down leaves no trail. */
  private burning({ engines }: AircraftState): AircraftSpec["exhausts"] {
    const { exhausts } = this.craft;
    return engines ? exhausts.filter(([, right]) => engines[right < 0 ? 0 : 1] > 0.5) : exhausts;
  }

  /** The brakes a hand sets and no readout shows, for the deck to say and to light: the autobrake armed, the parking brake set. */
  get brakes(): { autobrake: boolean; parking: boolean } {
    return { autobrake: this.autobrake, parking: this.parkingBrake };
  }

  /**
   * What the keys ask, and with it what a hand on the flight deck's own
   * controls does: the stick, a pedal or the levers under the mouse, and
   * the wheels held by the parking brake. And the autobrake kept off where
   * it is not armed.
   */
  private withHand(input: ReturnType<Keys["read"]>): ReturnType<Keys["read"]> {
    const { state } = this.telemetry;
    // In the air there is nothing for the parking brake to hold, and no landing is made on locked wheels: it lets go.
    if (!state.onGround) this.parkingBrake = false;
    // Every touchdown arms the aircraft's autobrake; disarmed here, it is let go of again before it has braked.
    if (!this.autobrake && state.autobrake) this.telemetry.state = { ...state, autobrake: false };
    const asked = this.hand ? merged(input, this.hand.input) : input;
    return { ...asked, brake: asked.brake || this.parkingBrake, warp: input.warp };
  }

  /** The pictures on the cockpit's screens, drawn by the deck every frame. */
  setScreens(screens: Array<AircraftScreen & { touch?: ScreenTouch }>): void {
    this.screens = screens;
  }

  /** The approach to the next system after `after` of a sky's, in the plan's order from `look`. */
  private another({ tiles, strikes }: Weather, after: Approach["target"], look = this.look): Approach {
    const way = wayInAt(aircraftOf(this.craft.id).wayIn, this.turns);
    this.turns += 1;
    return chooseApproach(tiles, strikes, look, after, (lon, lat) => this.stage.groundElevation(lon, lat), sunBearing, way);
  }

  /**
   * On to the next storm: this sky's, in the plan's order, or after a couple
   * of them one of another time (skies.ts), and from there back to the
   * flight's own sky and the next of its storms. Nothing while another time
   * is on its way in.
   */
  private next(): void {
    if (this.fading?.sky) return;
    const here = { tiles: this.stage.stormTiles(), strikes: this.stage.strikesSince(strikesFrom(get(archiveStep))) };
    const look = this.home ? { ...this.look, ...this.skyLook } : this.look;
    const leaving = this.skies !== null && leavesSky(this.flownHere, offeredSystems(here.tiles, here.strikes, look).length);
    const sky = leaving && !this.home ? this.skies!.take() : null;
    let change: SkyChange | undefined;
    if (sky) {
      this.home = {
        ...here, window: get(archiveWindow), at: get(cloudsTime).newest ?? Date.now() / 1000, target: this.approach.target,
      };
      this.skyLook = { lon: sky.lon, lat: sky.lat };
      this.approach = this.another(sky, null, { ...this.look, ...this.skyLook });
      change = { window: sky.window, at: sky.at, past: true, shown: 0 };
    } else if (leaving && this.home) {
      const { window, at, target, ...then } = this.home;
      this.home = null;
      this.approach = this.another(then, target);
      change = { window, at, past: false, shown: 0 };
    } else this.approach = this.another(here, this.approach.target, look);
    this.flownHere = change ? 1 : this.flownHere + 1;
    // Rather fast for its level, which is the next storm's.
    this.tas = cruiseSpeed(this.approach.altitude, this.craft.id);
    this.status({ clearSky: this.approach.target === null });
    this.cut(change);
  }

  private startState(): AircraftState {
    const { lon, lat, altitude, heading } = this.approach;
    return levelFlight(lon, lat, altitude, heading, this.tas, { gear: this.gearAtStart }, this.craft.airframe);
  }

  /**
   * Back to the start of the approach, through black, in another sky where
   * there is a `sky`; one on its way to black, or black with another sky's time on it,
   * goes on, to wherever that start is by then.
   */
  private cut(sky?: SkyChange): void {
    if (this.fading && (!this.fading.moved || this.fading.sky)) {
      this.fading.sky ??= sky;
      return;
    }
    this.fading = { at: 0, from: this.telemetry.fade, pace: sky ? SKY_FADE : CUT_FADE, moved: false, sky };
  }

  /** The map, its radar and its lightning put to another time, with the view black. */
  private enter({ window, at, past }: SkyChange): void {
    this.lookInto(null);
    // Off the board before the first frame of the past sky, and on it again only in the flight's own.
    if (past) this.options.onSky?.(true);
    archiveWindow.set(window);
    this.status({ sky: { at: window?.end ?? at, live: window === null } });
  }

  /** The score as it now stands, and the last bonus earned said for a moment. */
  private score({ score, earned }: { score: FlightScore; earned: Feat[] }): void {
    this.telemetry.score = score;
    this.telemetry.best = Math.max(this.bestBefore, score.points);
    const feat = earned.at(-1);
    if (!feat) return;
    this.featUntil = this.telemetry.time + FEAT_SHOWN_S;
    this.status({ feat: { feat, points: earned.reduce((sum, each) => sum + FEATS[each].points, 0) } });
  }

  private status(patch: Partial<FlightStatus>): void {
    const current = get(flightStatus);
    if (Object.entries(patch).every(([key, value]) => JSON.stringify(current[key as keyof FlightStatus]) === JSON.stringify(value))) {
      return;
    }
    flightStatus.set({ ...current, ...patch });
  }

  private async toggleRecording(): Promise<void> {
    const running = this.recording;
    if (running) {
      this.recording = null;
      this.status({ recording: false });
      await saveRecording(running);
      return;
    }
    this.status({ recording: true });
    const credits = get(flightStatus).view === "clean"
      ? this.options.credits()
      : `${this.options.modelCredit} | ${this.options.credits()}`;
    const recording = await recordStage(this.stage, credits, () => captionOf(), this.sound?.stream() ?? null);
    if (!recording || this.frame === null) {
      recording?.cancel();
      this.status({ recording: false });
      return;
    }
    this.recording = recording;
  }

  /**
   * A frame, and only then the next one asked for: after the map's, which moving its camera has asked for by now. So in
   * every frame the map is drawn first, and the GPU is at work on it while the flight is worked out. The other way round, as
   * it was from the first time the map drew itself again in between, a slowed phone had a sixth fewer frames.
   */
  private run(now: number): void {
    try {
      this.tick(now);
    } finally {
      if (!this.stopped) this.frame = requestAnimationFrame((next) => this.run(next));
    }
  }

  private tick(now: number): void {
    // A faster screen's frames in between are not drawn: nothing moves, so the map draws nothing either.
    if (!this.pace.draws(now)) return;
    const elapsed = this.last === null ? 0 : (now - this.last) / 1000;
    const dt = Math.min(elapsed, 0.1);
    this.last = now;
    // A hidden tab draws nothing; the time away is not flown.
    if (typeof document !== "undefined" && document.hidden) return;
    this.keepUp(elapsed);
    this.dt = dt;
    if (this.paused || this.held()) {
      // Lets go of keys tapped meanwhile, which would be flown once it goes on.
      this.keys.read();
      if (this.recording) this.stage.repaint();
      // A storm cut open while the flight stands still gets its scale all the same, once its tops are read.
      if (this.topsOn() && this.paused) this.refresh();
      if (!this.held()) this.moveOn(dt);
      return;
    }
    const telemetry = this.telemetry;
    const input = this.withHand(this.keys.read());
    this.input = input;
    // A gamepad's stick or the deck's own under the mouse, the first time; keys and fingers say so themselves.
    if (Keys.moving(input) || input.throttle !== 0) this.takeControls();
    this.used(cuesOfInput(input));
    if (telemetry.time >= this.cuesUntil) {
      this.cuesFromTakeoff = false;
      this.status({ cues: [] });
    }
    if (this.autopilot !== null && Keys.moving(input)) this.act("autopilot");

    if (this.fading) this.fade(dt);
    // Gone dark slowly and come back so, the flight goes on under it, but for the black between: a picture that stands still as it fades is a film that has stopped.
    if (!this.fading || (this.fading.pace === SKY_FADE && !(this.fading.moved && this.fading.sky))) this.fly(input, dt);

    telemetry.time += dt;
    if (telemetry.time - this.slowAt >= SLOW_S) this.slow();
    this.topsOn();
    this.place();
    for (const listener of this.listeners) listener(telemetry);
    // Heard as it is seen: from outside where the picture has cut out of the cockpit.
    const seen = this.seenView();
    const orbit = seen === "cockpit" ? null : this.orbitNow(telemetry.state);
    this.sound?.update(telemetry, { ...get(flightStatus), view: seen }, dt, {
      ended: Boolean(telemetry.state.crash) || broken(this.damage), orbit: orbit?.yaw ?? this.orbit.yaw, eye: orbit?.distance ?? this.distance,
      flight: this.flights,
    });
  }

  /** How much longer a paused flight that has moved is looked after, seconds, and how long since it last was. */
  private settling = 0;
  private lookedAfter = 0;

  /**
   * A frame of a paused flight sent on to the next storm, or back to its
   * start: through black as ever, and there it stands still again, looked
   * after until what is round it has come in. Nothing, for one that stays.
   */
  private moveOn(dt: number): void {
    const moving = this.fading !== null;
    if (moving) {
      this.fade(dt);
      this.settling = SETTLE_S;
    } else if (this.settling > 0) this.settling -= dt;
    else return;
    this.lookedAfter += dt;
    const due = this.lookedAfter >= SLOW_S;
    if (due) {
      this.lookedAfter = 0;
      this.slow();
    }
    if (due || moving) this.refresh();
  }

  /** A frame of flight: the weather, the physics, the ground. */
  private fly(input: ReturnType<Keys["read"]>, dt: number): void {
    const telemetry = this.telemetry;
    let { state } = telemetry;
    // The radar's field at the aircraft and a little way round it: what the air there is doing (weather.ts).
    const { lon, lat, altitude } = state;
    const perDegree = 111_195;
    const air = airAt((east, north, up) => this.stage.reflectivityAt(
      lon + east / (perDegree * Math.cos((lat * Math.PI) / 180)), lat + north / perDegree, altitude + up,
    ), altitude, this.baseKm * 1000, this.warmer);
    const dbz = air.dbz;
    const { severity } = air;
    // And the satellite's cloud there, in the shapes it is drawn in.
    const deck = this.deck ? deckAirAt(this.deck, lon, lat, altitude, this.baseKm * 1000, this.deckSeconds()) : CLEAR_DECK;
    const turbulence = Math.max(air.turbulence, deck.turbulence);
    const ground = this.stage.groundElevation(lon, lat);
    // Over the sea the terrain may be drawn below it; the water is the floor.
    const floor = Math.max(ground ?? 0, 0);
    const low = altitude - floor < SLOPE_BELOW_M;
    // Time runs faster only well clear of the ground, never on it, and not for an aircraft coming apart.
    const warp = input.warp && altitude - floor > this.craft.warpAboveM && !harmed(this.damage) ? WARP : 1;
    /* The seconds of flight this frame flies. Warped, all of it runs faster
       alike, the turning and the climbing and the gusts with the distance:
       the flight is the one it would have been, only sooner. Faster ground
       alone flew a bank's turn four times as wide, and a climb four times as
       flat, as the same bank and climb unwarped. */
    const flown = dt * warp;
    this.airTime += flown;
    telemetry.flown += flown;
    this.outflowOn();
    // A storm's outflow, where it is flown in one: in place of the rain's own drag on the air (outflow.ts).
    const outflow = this.stormHazards && this.outflowField && !state.onGround && !state.crash
      ? outflowAt(this.outflowField, lon, lat, altitude - floor - this.standM) : null;
    // The rough air, and what the damage adds to it: a surface's jolt as it goes, and the buffet of what is left.
    const rough = roughAir(this.airTime, turbulence, (outflow ? air.draft + air.sinking : air.draft) + deck.draft, severity);
    const shaken = shudder(this.damage);
    // The wind at the aircraft's height, dying away near the ground (wind.ts); none on it, and none for a wreck.
    const wind = this.realWind && !state.onGround && !state.crash
      ? this.wind.at(altitude, altitude - floor - this.standM, telemetry.time) : null;
    const env: Environment = {
      gust: state.onGround
        ? { roll: 0, pitch: 0, vertical: 0 }
        : {
          roll: rough.roll + shaken.roll, pitch: rough.pitch + shaken.pitch,
          vertical: outflow ? rough.vertical + shaken.vertical + outflow[2] : rough.vertical + shaken.vertical,
        },
      autopilot: this.autopilot, gear: telemetry.gear, flapLever: telemetry.flapLever, speedbrake: this.speedbrake, fuel: this.fuel,
      // A wreck lies on its belly, not on its wheels.
      ground: floor + (state.crash ? this.craft.bellyBelowM / VERTICAL_SCALE : this.standM),
      slope: low ? this.slopeAhead(state, floor) : 0, tilt: low ? this.tiltUnder(state) : undefined, ice: telemetry.frost,
      lost: this.damage.lost, flapsStuck: this.damage.flapsStuck, airframe: this.craft.airframe, wind,
      outflow: outflow && [outflow[0], outflow[1]],
    };
    const before = state;
    // The hands keep real time: what they ask for each second of flight is shared out over the seconds it now flies.
    const asked = warp > 1
      ? { ...input, pitch: input.pitch / warp, roll: input.roll / warp, yaw: input.yaw / warp, throttle: input.throttle / warp }
      : input;
    for (let left = flown; left > 1e-6; left -= MAX_DT) state = step(state, asked, Math.min(left, MAX_DT), env);
    this.strain(state, floor, flown);
    // Metal gives under what the flight asks of it; wood and wire do not, to see.
    if (this.craft.structure.gives) {
      flexStep(this.structure, {
        load: state.loadFactor, vertical: env.gust.vertical, roll: env.gust.roll, rolling: state.rollRate, slip: state.slip, speed: state.tas,
        stress: this.damage.stress, flutter: this.damage.flutter, buffet: this.damage.buffet, onGround: state.onGround, still: this.reducedMotion,
      }, flown);
    }
    if (this.stormHazards) this.stormsAct(state, outflow, state.altitude - floor - this.standM, flown);
    // An autopilot does not fly a stall, nor a landing, nor an aircraft that has lost anything, both its engines among it.
    if ((state.stalled || state.onGround || harmed(this.damage) || !this.powered(state)) && this.autopilot !== null) this.act("autopilot", false);
    this.landed(before, state, dt);
    // The floor leaves the thrust at full when it lets go, below its height or with the nose down again: until the lever is moved.
    if (state.alphaFloor) this.thrustLocked = true;
    else if (input.throttle !== 0 || state.throttle < 1 || state.crash) this.thrustLocked = false;

    telemetry.state = state;
    telemetry.wind = wind;
    telemetry.ground = ground;
    telemetry.radarAltitude = Math.max(0, state.altitude - floor - this.standM);
    telemetry.ias = indicatedFromTrue(state.tas, state.altitude);
    telemetry.mach = machOf(state.tas, state.altitude);
    telemetry.dbz = dbz;
    telemetry.turbulence = turbulence;
    telemetry.severity = severity;
    telemetry.brake = state.spoilers > 0.05;
    // The gear folds under a wreck, and one jammed by too much air stays where it is.
    if (state.crash) telemetry.gear = Math.max(0, telemetry.gear - dt / GEAR_FOLDS_S);
    else if (!this.damage.gearStuck) telemetry.gear = moveGear(telemetry.gear, this.gearDown, dt);
    this.status({
      gear: telemetry.gear <= 0 ? "up" : telemetry.gear >= 1 ? "down" : "moving",
      flapsMoving: Math.abs(state.flaps - telemetry.flapLever) > 0.02,
      spoilers: state.spoilers < 0.05 ? "in" : state.spoilers > SPEEDBRAKE + 0.1 ? "ground" : "brake",
      onGround: state.onGround, reverse: state.reverse > 0.5, alphaFloor: state.alphaFloor,
      thrustLocked: this.thrustLocked && !state.alphaFloor,
    });
    if (telemetry.time > this.crashUntil) this.status({ crash: null });
    // Cloud thickens and thins over half a second or so, as it does past the glass.
    this.stormCloud += (air.cloud - this.stormCloud) * (1 - Math.exp(-dt / 0.5));
    // The satellite's sooner: its heaps are a few hundred metres across, two or three seconds each.
    this.deckCloud += (deck.cloud - this.deckCloud) * (1 - Math.exp(-dt / 0.2));
    telemetry.cloud = Math.max(this.stormCloud, this.deckCloud);
    // What of the weather gets to the aircraft: all of it, or what a bubble round it (bubble.ts) lets through, which is none once it is up.
    const reaches = 1 - bubbleHolds(this.bubbleNow, this.bubbleLeast);
    this.bubbleOutside.rain += (air.rain - this.bubbleOutside.rain) * (1 - Math.exp(-dt / 0.3));
    this.bubbleOutside.hail += (air.hail - this.bubbleOutside.hail) * (1 - Math.exp(-dt / 0.3));
    telemetry.rain += (air.rain * reaches - telemetry.rain) * (1 - Math.exp(-dt / 0.3));
    telemetry.hail += (air.hail * reaches - telemetry.hail) * (1 - Math.exp(-dt / 0.3));
    telemetry.ice += (Math.max(air.ice, deck.ice) * reaches - telemetry.ice) * (1 - Math.exp(-dt / 0.6));
    const murk = Math.max(telemetry.cloud, air.rain, air.ice, air.hail);
    this.murk += (murk - this.murk) * (1 - Math.exp(-dt / (murk > this.murk ? MURK_S.in : MURK_S.out)));
    this.status({ thick: bubbleOffered(this.murk, get(flightStatus).thick) });
    telemetry.draft = air.draft + deck.draft;
    telemetry.temperature = air.temperature;
    // Ice takes a couple of minutes to cover the glass, and goes nearly as slowly once the aircraft is out of what made it.
    const icing = air.icing * reaches;
    telemetry.frost = Math.min(1, Math.max(0, telemetry.frost + (icing > 0.05 ? icing / 150 : -1 / 110) * flown));
    // Sleet is half water, and wets the glass nearly as rain does.
    const wetting = Math.max(air.rain * reaches, this.falling.rain + this.falling.drizzle * 0.6 + this.falling.sleet * 0.7);
    telemetry.wet = wetted(telemetry.wet, {
      ...air, rain: wetting, cloud: Math.max(air.cloud, deck.cloud) * reaches, tas: state.tas, glaze: this.falling.glaze,
    }, dt);
    this.glaze = glazed(this.glaze, this.falling.glaze, Math.max(this.falling.rain, this.falling.drizzle), dt);
    this.falling = blend(this.falling, sheltered(fallingOf({ air, klass: this.klass, cell: this.cellFlags }), reaches), 1 - Math.exp(-dt / 0.4));
    // The charge builds over a couple of seconds and goes a little faster; the light changes as fast as the cloud does.
    const charged = chargeOf(air, telemetry.flash);
    const charge = charged * reaches;
    telemetry.charge += (charge - telemetry.charge) * (1 - Math.exp(-dt / (charge > telemetry.charge ? 2 : 1.2)));
    this.bubbleOutside.charge += (charged - this.bubbleOutside.charge) * (1 - Math.exp(-dt / (charged > this.bubbleOutside.charge ? 2 : 1.2)));
    this.score(scored(telemetry.score, {
      dbz, cloud: this.stormCloud, charge: telemetry.charge, hail: telemetry.hail, glare: this.glare, frost: telemetry.frost, severity,
      // Not behind a bubble, nor after one: what it keeps off is what a score is earned by.
      flying: !state.onGround && !state.crash && !telemetry.bubble.used,
    }, flown));
    if (telemetry.time > this.featUntil && get(flightStatus).feat) this.status({ feat: null });
    const daylight = daylightOf(telemetry.cloud, dbz);
    telemetry.sun += (daylight.sun * this.shade - telemetry.sun) * (1 - Math.exp(-dt / 0.8));
    telemetry.sky += (daylight.sky - telemetry.sky) * (1 - Math.exp(-dt / 1.5));
    const target = this.approach.target;
    if (target) {
      const { bearing, distance } = towards(state.lon, state.lat, target);
      // Over the ground, in a wind; through the air, as it always was, in still air.
      const speed = (wind ? overGround(state, wind).speed : state.tas) * (input.warp ? WARP : 1);
      telemetry.target = { bearing, distance, seconds: distance / Math.max(speed, 1), peakDbz: target.peakDbz };
    } else {
      telemetry.target = null;
    }
    if (Math.abs(telemetry.time - this.airportsAt) >= AIRPORTS_EVERY_S) {
      this.airportsAt = telemetry.time;
      airportWorld.look(state.lon, state.lat, get(flightStatus).view === "clean" ? undefined : CHART_REACH[touchFirst() ? "touch" : "desk"]);
      telemetry.airport = nearestAirport(airportWorld.airports, state.lon, state.lat, this.craft.deck ? forAirliner : undefined);
    }
    const warnings: FlightWarning[] = [];
    // Windshear first: it is the one to fly out of before anything else.
    if (this.shearWarning && this.craft.deck && !state.onGround) warnings.push("windshear");
    const { sinkWarning, airframe } = this.craft;
    const coming = telemetry.radarAltitude < sinkWarning.below && state.verticalSpeed < -sinkWarning.ms;
    // The ground ahead is no surprise to an aircraft with its wheels down for it; coming down too fast still is.
    if (!state.onGround) {
      if (telemetry.gear < 1 && this.terrain) warnings.push("terrain");
      else if (coming) warnings.push("sink");
      if (telemetry.gear < 1 && telemetry.radarAltitude < GEAR_WARNING.below && telemetry.ias < GEAR_WARNING.slower) warnings.push("gear");
    }
    if (!state.onGround && Math.abs(state.roll) > BANK_WARNING) warnings.push("bank");
    if (state.stalled) warnings.push("stall");
    if (overspeed(state, telemetry.ias, telemetry.gear, airframe)) warnings.push("overspeed");
    if (telemetry.frost > 0.35) warnings.push("ice");
    if (this.damage.flapsStuck) warnings.push("flapsJammed");
    if (this.damage.gearStuck) warnings.push("gearJammed");
    // Standing on the ground, an engine shut down is one a crew has done with.
    if (!state.onGround && !(this.fuel[0] && this.fuel[1])) warnings.push(this.fuel[0] ? "engine2Off" : this.fuel[1] ? "engine1Off" : "enginesOff");
    // What is left of an aircraft has nothing more to be warned of: why it is so is already said.
    const ended = Boolean(state.crash) || broken(this.damage);
    if (ended) warnings.length = 0;
    // The alarms: the surfaces lost and the warnings, each heard until it clears or the reader silences it.
    const alarms = alarmsOf(warnings, ended ? [] : get(flightStatus).lost);
    this.alarms = alarmStep(this.alarms, alarms, dt);
    const speedHint = ended || state.onGround ? null : this.speedHintOf(state, telemetry.ias, telemetry.gear, dt);
    this.status({
      warnings, alarms, silenced: silencedOf(this.alarms, alarms), warp: warp > 1, low: telemetry.radarAltitude < LOW_M, speedHint,
    });
  }

  /**
   * How to come off the speed limits, near them (`FlightStatus.speedHint`):
   * out of a dive first, which is what gains speed fastest; else the thrust
   * back; and still near them after a few seconds, or at idle already, the
   * speed brake, unless it is out, or the aircraft has none.
   */
  private speedHintOf(state: AircraftState, ias: number, gear: number, dt: number): FlightStatus["speedHint"] {
    const { airframe } = this.craft;
    const { limit } = speedsFor(state.flaps, 0, gear, airframe);
    const near = machOf(state.tas, state.altitude) > airframe.mmo - NEAR_MACH || ias > limit - Math.min(NEAR_IAS_MS, limit * NEAR_IAS_SHARE);
    this.fastFor = near ? this.fastFor + dt : 0;
    if (!near) return null;
    const idle = state.throttle <= IDLE_THROTTLE;
    const braking = state.spoilers > 0.3 || !airframe.spoilers;
    const diving = state.verticalSpeed < -Math.min(DIVING_MS, limit * NEAR_IAS_SHARE);
    if (diving && this.fastFor <= STILL_FAST_S) return "pitch";
    if (!idle && this.fastFor <= STILL_FAST_S) return "thrust";
    if (!braking) return "speedbrake";
    return diving ? "pitch" : idle ? null : "thrust";
  }

  /**
   * What the flight just did to the airframe (damage.ts), and the noise of
   * it: a surface fluttering off, a piece tearing off, the flaps or the gear
   * jamming, a blast. The surfaces lost so far are the status's; an
   * aircraft that has lost a wing or the tail in the air says why from then
   * on.
   */
  private strain(state: AircraftState, floor: number, dt: number): void {
    const flight = {
      ias: indicatedFromTrue(state.tas, state.altitude), mach: machOf(state.tas, state.altitude), gear: this.telemetry.gear,
      // The ground under the hull's middle, as far down as the aircraft is drawn over it.
      over: (state.altitude - floor) * VERTICAL_SCALE,
    };
    const whole = this.damage.violence === null;
    const before = this.damage;
    const { damage, events } = advance(this.damage, state, flight, dt, this.craft.structure);
    this.damage = damage;
    this.foresee(before, damage, events, dt);
    if (broken(damage) && !this.fallen && !state.crash) {
      const yaw = this.orbitNow(state).yaw;
      this.fallen = { bearing: state.heading + yaw, yaw: this.orbit.yaw };
    }
    // Meeting the ground for good is a blast, or where it only slides, the airframe giving way: by how hard it came down.
    if (whole && damage.violence !== null && !events.some((event) => event.kind === "blast")) {
      this.sound?.breakup(Math.min(1, 0.35 + 2 * damage.violence));
    }
    for (const event of events) {
      if (event.kind === "blast" || event.kind === "shed") this.sound?.explosion(event.strength);
      else this.sound?.breakup(event.strength);
    }
    const lost = surfacesLost(damage);
    if (lost.length !== get(flightStatus).lost.length) this.status({ lost: [...lost] });
    if (damage.cause && !state.crash && events.some((event) => event.kind === "torn")) {
      this.crashUntil = Infinity;
      this.status({ crash: this.ended(state) });
    }
  }

  /**
   * Whether something is about to come off, and the reader is in the
   * cockpit: then out to see it (`SHOW_BREAK`). What is used up of each
   * margin (damage.ts), at the rate it went this step, says how soon.
   */
  private foresee(before: Damage, after: Damage, events: readonly DamageEvent[], dt: number): void {
    const time = this.telemetry.time;
    const went = events.some((event) => event.kind === "shed" || event.kind === "torn");
    if (this.showing) {
      if (went && this.showing.went === null) this.showing.went = time;
      const over = this.showing.went !== null
        ? time >= this.showing.went + SHOW_BREAK.after
        : time >= this.showing.since + SHOW_BREAK.gaveUp;
      if (over && !broken(after)) this.showing = null;
      return;
    }
    if (get(flightStatus).view !== "cockpit" || dt <= 0) return;
    const margins = ["flutter", "stress", "airframe", "fin"] as const;
    const soonest = Math.min(...margins.map((margin) => {
      const rate = (after[margin] - before[margin]) / dt;
      return rate > 0 ? (1 - after[margin]) / rate : Infinity;
    }));
    if (soonest <= SHOW_BREAK.lead) this.showing = { since: time, went: null };
  }

  /** The view drawn: the reader's, but outside for a wreck, and from the cockpit to see something come off. */
  private seenView(): FlightView {
    const chosen = get(flightStatus).view;
    if (this.wreck) return "outside";
    return chosen === "cockpit" && (this.showing || this.fallen) ? "outside" : chosen;
  }

  /** Where round the aircraft the eye outside stands now, and how far off. */
  private orbitNow(state: AircraftState): { yaw: number; pitch: number; distance: number } {
    if (this.wreck) return { yaw: this.wreck.bearing - state.heading, pitch: this.wreck.pitch, distance: this.wreck.distance };
    const chosen = get(flightStatus).view;
    // Cut out of the cockpit: the usual outside view, not wherever the orbit was last left.
    const { outside, distance: usual } = this.craft.look;
    const own = chosen === "cockpit" ? { ...outside, distance: usual } : { ...this.orbit, distance: this.distance };
    const yaw = this.fallen ? this.fallen.bearing + (this.orbit.yaw - this.fallen.yaw) - state.heading : own.yaw;
    return { yaw, pitch: Math.min(own.pitch, this.lowestOrbit(state, yaw, own.distance)), distance: own.distance };
  }

  /**
   * Why the flight ended: what first broke the aircraft, where something
   * did before it met the ground; else how it met it, which for one that
   * blew up there was no kind of touchdown.
   */
  private ended(state: AircraftState): FlightCrash | null {
    const { cause, violence } = this.damage;
    if (cause === "ground") return "wing";
    if (cause === "flutter") return "flutter";
    if (cause === "load") return "breakup";
    if (state.crash && violence !== null && violence >= BLAST_FROM) return "impact";
    return state.crash;
  }

  /**
   * The most an eye `distance` metres off the aircraft, turned `yaw` from its
   * nose, may look up at it, degrees: as far as keeps it clear of the drawn
   * ground (`AircraftSpec.look.overGroundM`: the ground's heights between its
   * own samples are not quite the ones it is asked for, and the map has a
   * nearest drawable distance), both under the aircraft and where the eye stands.
   * The eye's offset is true metres; heights over the sea are drawn stretched.
   */
  private lowestOrbit(state: AircraftState, yaw: number, distance: number): number {
    const groundAt = (lon: number, lat: number) => Math.max(this.stage.groundElevation(lon, lat) ?? 0, 0);
    let pitch = this.orbit.pitch;
    // Twice round: where the eye stands moves a little with how far up it looks.
    for (let round = 0; round < 2; round += 1) {
      const across = distance * Math.cos((pitch * Math.PI) / 180);
      const [lon, lat] = destination(state.lon, state.lat, state.heading + yaw + 180, across);
      const ground = Math.max(groundAt(state.lon, state.lat), groundAt(lon, lat));
      const room = (state.altitude - ground) * VERTICAL_SCALE - this.craft.look.overGroundM;
      pitch = Math.min(this.orbit.pitch, (Math.asin(clamp(room / distance, [-1, 1])) * 180) / Math.PI);
    }
    return pitch;
  }

  /**
   * How the ground lies under the aircraft (`Environment.tilt`): its rise
   * from tail to nose and its fall from the left main to the right, each
   * over a little way either side of where it stands (`AircraftSpec.tiltSpanM`). Level where the map has no
   * heights there; the sea is level.
   */
  private tiltUnder(state: AircraftState): { pitch: number; roll: number } {
    const span = this.craft.tiltSpanM;
    const at = (bearing: number) => {
      const [lon, lat] = destination(state.lon, state.lat, bearing, span);
      const ground = this.stage.groundElevation(lon, lat);
      return ground === null ? null : Math.max(ground, 0);
    };
    const [front, back, right, left] = [0, 180, 90, 270].map((turn) => at(state.heading + turn));
    const degrees = (high: number | null, low: number | null) => (
      high === null || low === null ? 0 : (Math.atan((high - low) / (2 * span)) * 180) / Math.PI
    );
    return { pitch: degrees(front, back), roll: degrees(left, right) };
  }

  /** How steeply the ground rises ahead of the aircraft, a rise over its run; level where the map has no ground there. */
  private slopeAhead(state: AircraftState, floor: number): number {
    const [lon, lat] = destination(state.lon, state.lat, state.heading, SLOPE_RUN_M);
    const ahead = this.stage.groundElevation(lon, lat);
    return ahead === null ? 0 : (Math.max(ahead, 0) - floor) / SLOPE_RUN_M;
  }

  /**
   * What a step on the ground, or onto it, or off it, means for the flight:
   * a landing is kept as it was made and its roll measured; one that was
   * not a landing ends the flight, saying why. Its wreck is watched from
   * outside while it slides, burns and comes to rest, and then the flight
   * starts again from the approach, through black.
   */
  private landed(before: AircraftState, state: AircraftState, dt: number): void {
    const telemetry = this.telemetry;
    if (state.crash) {
      if (this.fading) return;
      if (!this.wreck) {
        this.wreck = {
          since: telemetry.time, until: telemetry.time + WRECK_WATCHED_S.most, stopped: false, ...this.wreckEye(state),
        };
        this.crashUntil = Infinity;
        this.status({ crash: this.ended(state), landing: null });
      }
      const wreck = this.wreck;
      if (!wreck.stopped && state.tas === 0) {
        wreck.stopped = true;
        wreck.until = Math.min(wreck.until, Math.max(wreck.since + WRECK_WATCHED_S.least, telemetry.time + WRECK_WATCHED_S.after));
      }
      // Not while it still has something coming, nor with a blast still in the air and in the ears; but not for ever.
      const { blasts, coming, clock } = this.damage;
      const settled = !coming.length && blasts.every((blast) => clock - blast.born >= WRECK_WATCHED_S.blast);
      if (telemetry.time >= wreck.until && (settled || telemetry.time >= wreck.since + WRECK_WATCHED_S.most)) {
        this.crashUntil = telemetry.time + CRASH_SHOWN_S;
        this.cut();
      }
      return;
    }
    if (!state.onGround) {
      if (before.onGround) this.status({ landing: null });
      return;
    }
    const touchdown = state.touchdown;
    if (!before.onGround && touchdown) {
      telemetry.rolled = 0;
      this.leavingLanding = false;
      if (!telemetry.bubble.used) this.score(landedScore(telemetry.score, touchdown.sink));
      this.sound?.touchdown(touchdown.sink, false);
    }
    telemetry.rolled += state.tas * dt;
    if (!touchdown) return;
    const stopped = state.tas === 0;
    const landing = get(flightStatus).landing;
    // Stopped, and throttled up or moving off again: that landing is over, and this is the next take-off's roll.
    if (landing?.stopped && (!stopped || state.throttle >= TAKING_OFF_AGAIN)) this.leavingLanding = true;
    if (this.leavingLanding) {
      if (landing) this.status({ landing: null });
      return;
    }
    // Written when it touches down and when it stops; the deck reads how far it has rolled each frame meanwhile.
    if (!landing || landing.stopped !== stopped || !before.onGround) {
      // The runway it came down on, as it was then: by the time it stops it may have run off the end.
      const on = before.onGround ? null : runwayAt(airportWorld.airports, state.lon, state.lat, state.heading);
      const runway = before.onGround ? landing?.runway ?? null : on && { name: on.name, airport: on.airport.iata ?? on.airport.name };
      this.status({ landing: { sink: touchdown.sink, speed: touchdown.tas, load: touchdown.load, rolled: telemetry.rolled, stopped, runway } });
    }
  }

  /**
   * Where a wreck is watched from (`WRECK_EYE`): the first of its places
   * that stands clear of the ground, further off the harder it came down.
   */
  private wreckEye(state: AircraftState): { bearing: number; distance: number; pitch: number } {
    const { wreck: [near, far], wreckClear } = this.craft.look;
    const distance = near + (far - near) * (this.damage.violence ?? 0);
    const radians = Math.PI / 180;
    const clearance = (bearing: number, pitch: number) => {
      const [lon, lat] = destination(state.lon, state.lat, bearing + 180, distance * Math.cos(pitch * radians));
      const ground = Math.max(this.stage.groundElevation(lon, lat) ?? 0, 0);
      // The eye's height is in metres as the aircraft is drawn; the ground's are true ones, drawn taller.
      return (state.altitude - ground) * VERTICAL_SCALE - distance * Math.sin(pitch * radians);
    };
    const round = WRECK_EYE.round.find((each) => clearance(state.track + each, WRECK_EYE.pitch) > wreckClear);
    return round === undefined
      ? { bearing: state.track + WRECK_EYE.round[0], distance, pitch: WRECK_EYE.steep }
      : { bearing: state.track + round, distance, pitch: WRECK_EYE.pitch };
  }

  /** A frame of a cut: to black, the aircraft put back, and in again. */
  private fade(dt: number): void {
    const fading = this.fading!;
    fading.at += dt;
    if (!fading.moved && fading.at >= fading.pace.out) {
      fading.moved = true;
      if (fading.sky) {
        // Asked for while a quicker cut was on its way to black: in again as slowly as for any other sky.
        fading.pace = SKY_FADE;
        this.enter(fading.sky);
      } else this.status({ sky: null });
      const state = this.startState();
      this.telemetry.state = state;
      this.telemetry.cloud = 0;
      this.stormCloud = 0;
      this.deckCloud = 0;
      this.murk = 0;
      this.telemetry.rain = 0;
      this.telemetry.wet = 0;
      this.telemetry.charge = 0;
      // A new aircraft: whole, with no ice on it, and nothing of the last one's end left to watch.
      this.flights += 1;
      this.telemetry.flight = this.flights;
      // Other clouds to mark than where it was, however little time has gone by.
      this.pinsAt = -Infinity;
      this.telemetry.flown = 0;
      this.damage = intact(this.flights);
      this.calmStorms();
      // No bubble round a new one: it is on the board again, and earns its score.
      this.bubbleUp = false;
      this.lastInspected = null;
      this.bubbleNow = 0;
      this.bubbleOutside = { rain: 0, hail: 0, charge: 0 };
      this.telemetry.bubble = { radius: 0, used: false };
      this.status({ lost: [], bubble: null, bubbleUsed: false, thick: false });
      // And the eye is with it, not at a radar.
      this.tiltTour(false);
      // And no hand on its controls: a key, or the mouse on the stick, held from the last one only by a lost release.
      this.keys.letGo();
      this.hand = null;
      this.handOn = null;
      this.wreck = null;
      this.showing = null;
      this.fallen = null;
      // No ice on its glass from where the last one was: clear ice takes minutes to go. And nothing falling till it is read here.
      this.telemetry.frost = 0;
      this.glaze = 0;
      this.falling = DRY;
      this.klass = null;
      this.cellFlags = null;
      this.telemetry.hail = 0;
      this.telemetry.ice = 0;
      // Nothing of the last one's end left on the screen either.
      this.crashUntil = -Infinity;
      this.status({ crash: null });
      this.autopilot = null;
      this.terrain = false;
      // Back at the start of the approach, in the air: clean, gear up.
      this.gearDown = !this.craft.deck;
      this.speedbrake = false;
      this.fuel = [true, true];
      this.telemetry.gear = this.gearAtStart;
      this.telemetry.flapLever = 0;
      this.telemetry.rolled = 0;
      this.leavingLanding = false;
      this.thrustLocked = false;
      // A new flight, a new score; the last one kept if it was the best.
      this.bestBefore = keepBest(this.telemetry.score.points);
      this.telemetry.best = this.bestBefore;
      this.telemetry.score = NO_SCORE;
      this.featUntil = -Infinity;
      this.status({ feat: null });
      this.status({
        gear: this.craft.deck ? "up" : "down", flaps: 0, flapsMoving: false, spoilers: "in", onGround: false, engines: this.fuel, reverse: false, alphaFloor: false, thrustLocked: false, speedHint: null, landing: null,
      });
      this.alarms = NO_ALARMS;
      this.status({ autopilot: false, warnings: [], alarms: [], silenced: [], clearSky: this.approach.target === null });
    }
    if (fading.moved && fading.sky) {
      const { sky } = fading;
      sky.shown += dt;
      if (sky.shown < SKY_SHOWN_S) fading.at = fading.pace.out;
      else {
        fading.sky = undefined;
        if (!sky.past) this.options.onSky?.(false);
      }
    }
    const { out, in: back } = fading.pace;
    this.telemetry.fade = fading.at < out
      ? fading.from + (1 - fading.from) * eased(fading.at / out)
      : 1 - eased(Math.min(1, (fading.at - out) / back));
    if (fading.at >= out + back) {
      this.fading = null;
      this.telemetry.fade = 0;
      // Which time it is goes with the last of the black, not before it.
      this.status({ sky: null });
    }
  }

  /**
   * Ask the weather stations round the aircraft where the clouds begin, and
   * have the map draw them from there; the usual base where they do not say.
   * After the first answer only a base that has moved by enough counts.
   */
  private findBase(): void {
    const { state, time } = this.telemetry;
    this.baseAt = time;
    void cloudBaseAt(state.lon, state.lat).then((base) => {
      if (this.stopped) return;
      this.warmer = base?.warmer ?? 0;
      const km = base?.km ?? USUAL_BASE_KM;
      if (this.baseFound && !baseMoved(this.baseKm, km)) return;
      this.baseFound = true;
      this.baseKm = km;
      this.stage.setCloudBase(this.baseKm);
    });
  }

  /**
   * Make the flight's light anew (light.ts), and have it drawn by: for the
   * settings as they are, and where the sun stands over the aircraft now.
   */
  private relight(): void {
    const { lon, lat } = this.telemetry.state;
    this.litBy = this.realSun ? sunNow(lon, lat) : null;
    flightLight.now = {
      ...(!this.litBy ? PAINTED_LIGHT : this.realNight ? nightLightOf(this.litBy, lon, lat, skyTime()) : lightOf(this.litBy)),
      litGround: true, shadows: this.cloudShadows,
    };
    this.stage.relight();
  }

  /** The real sun goes on round with the scans, and with the aircraft under it; and whether it reaches the aircraft past the clouds. */
  private followSun(): void {
    const { lon, lat, altitude } = this.telemetry.state;
    if (this.litBy) {
      const sun = sunNow(lon, lat);
      if (this.realNight ? sunApart(this.litBy, sun) >= SUN_STEP : sunMoved(this.litBy, sun)) this.relight();
    }
    const perDegree = 111_195;
    const [north, east, down] = flightLight.now.world;
    this.shade = !this.cloudShadows ? 1 : sunReaching((x, y, up) => this.stage.reflectivityAt(
      lon + x / (perDegree * Math.cos((lat * Math.PI) / 180)), lat + y / perDegree, altitude + up,
    ), [east, north, -down], altitude, this.baseKm * 1000);
  }

  /** How long the deck's shapes have drifted and the storms' puffs welled up, seconds: none of it for a reader who asked for less motion. */
  private deckSeconds(): number {
    return this.reducedMotion ? 0 : this.telemetry.time;
  }

  /** What need not be asked every frame: the ground ahead, the storm list, the strikes nearby. */
  private slow(): void {
    const telemetry = this.telemetry;
    this.slowAt = telemetry.time;
    if (telemetry.time - this.baseAt >= BASE_S) this.findBase();
    if (this.satelliteClouds && !this.tour) this.cloudCover.near(telemetry.state.lon, telemetry.state.lat, telemetry.time);
    // At the moment the map shows, as the satellite's clouds are: a past window's step, or now.
    if (this.realWind) this.wind.near(telemetry.state.lon, telemetry.state.lat, telemetry.time, get(archiveStep) ?? Date.now() / 1000);
    this.followSun();
    const warp = get(flightStatus).warp ? WARP : 1;
    this.terrain = terrainAhead(telemetry.state, (lon, lat) => this.stage.groundElevation(lon, lat), warp, telemetry.wind);
    this.readOutflow();
    this.lookAtOutflow();
    telemetry.storms = this.stage.stormTiles();
    const [cells, cores] = [this.stage.trackedCells(), coresOf(telemetry.storms)];
    this.marked = this.flightPlan.marks ? marksNear(cells, cores, telemetry.state.lon, telemetry.state.lat, telemetry.state.heading) : [];
    this.measureMarks();
    if (Math.abs(telemetry.time - this.pinsAt) >= PINS_EVERY_S) this.pinClouds();
    const target = this.approach.target;
    telemetry.chart = {
      storms: chartStorms(this.marked, cells, cores, telemetry.state.lon, telemetry.state.lat),
      target: target && { lon: target.lon, lat: target.lat, radiusKm: target.radiusKm },
    };
    const wanted = this.wanted;
    if (wanted) {
      // The storm a link had looked into, once it is marked; given up on if it never is.
      const mark = markFor(this.marked, wanted);
      if (mark) this.lookInto({ mark, mode: wanted.mode }, wanted.cut ?? UNSET_CUT);
      else if (telemetry.time > WANTED_S) this.wanted = null;
    }
    const looked = this.inspected;
    if (looked) {
      // The storm looked into keeps its mark whatever else is nearer, and is the same storm in a newer list.
      const again = this.marked.find((mark) => distanceM(mark.lon, mark.lat, looked.mark.lon, looked.mark.lat) < MARK_APART_KM * 1000);
      if (again) looked.mark = again;
      else this.marked = [looked.mark, ...this.marked.slice(0, MARKS_SHOWN - 1)];
      this.rayRadars = radarsOf(looked.mark, telemetry.storms);
      this.applyInspection();
    }
    const seated = this.craft.deck && get(flightStatus).view === "cockpit";
    const due = Math.abs(telemetry.time - this.sectionAt) >= SECTION_EVERY_S || telemetry.section === null;
    if (this.sectioning || (seated && due) || (!seated && telemetry.section !== null)) this.applySection();
    // What the radar says falls here: its class under the aircraft (fetched in the background) and the nearest cell's flags.
    this.klass = precipitationClassAt(telemetry.state.lon, telemetry.state.lat);
    this.cellFlags = this.stage.cellFlagsNear(telemetry.state.lon, telemetry.state.lat);
    // No lightning in a flight that stands still: it would hang there.
    if (!this.paused) this.lookForLightning();
  }

  /**
   * What the map can say of each marked storm beyond its strength: how high
   * its echo reaches, read from its volume where one is held and its cell
   * did not say; and how much lightning there has been round it, from the
   * strikes the map draws.
   */
  private measureMarks(): void {
    const strikes = this.marked.length ? this.stage.strikesNear(this.telemetry.state.lon, this.telemetry.state.lat, MARK_REACH_KM + 20, 0) : [];
    // "Lately" by the strikes' own clock: a replayed storm's are not from now.
    const lately = strikes.reduce((newest, strike) => Math.max(newest, strike.at), 0) - STRIKES_LATELY_MS;
    for (const mark of this.marked) {
      mark.top ??= echoTop((altitude) => this.stage.reflectivityAt(mark.lon, mark.lat, altitude));
      const round = strikes.filter((strike) => strike.at >= lately
        && distanceM(mark.lon, mark.lat, strike.lon, strike.lat) < STRIKES_ROUND_KM * 1000).length;
      mark.strikes = round || undefined;
    }
  }

  /**
   * What a storm does to the flight besides its air (settings.ts
   * `stormHazards`): the windshear warning, fed the outflow's change along
   * the track and its rise (outflow.ts); lightning striking the aircraft in
   * charged cloud; hail on the windshield (hazards.ts).
   */
  private stormsAct(state: AircraftState, outflow: OutflowAir | null, height: number, flown: number): void {
    const was = this.outflowNow;
    this.outflowNow = outflow;
    if (outflow && was && flown > 0) {
      const course = (state.track * Math.PI) / 180;
      const tailRate = ((outflow[0] - was[0]) * Math.sin(course) + (outflow[1] - was[1]) * Math.cos(course)) / flown;
      const next = shearStep(this.shear, { tailRate, up: outflow[2], tas: state.tas, height }, flown);
      this.shear = next.memory;
      this.shearWarning = next.warning;
    } else {
      this.shear = NO_SHEAR;
      this.shearWarning = false;
    }
    if (state.onGround || state.crash) return;
    // In a bubble the charge round the aircraft is kept off it, and what would have struck it strikes the bubble.
    const held = bubbleHolds(this.bubbleNow, this.bubbleLeast);
    if (held > 0.5) {
      if (Math.random() < strikeChance(this.bubbleOutside.charge, flown)) this.strikeBubble();
      return;
    }
    if (Math.random() < strikeChance(this.telemetry.charge, flown)) this.strike();
    this.hailMet += hailDose(this.telemetry.hail, state.tas, flown);
  }

  /** Lightning strikes the aircraft: a flash and a bang; on a flight deck the autopilot drops out, and now and then the flaps lock. */
  private strike(): void {
    this.struckAt = { time: this.telemetry.time, seed: Math.floor(Math.random() * 100_000) };
    this.sound?.strikeNear(0);
    if (!this.craft.deck) return;
    if (this.autopilot !== null && Math.random() < STRIKE_DROPS_AP) this.act("autopilot", false);
    if (!this.damage.flapsStuck && Math.random() < STRIKE_DAMAGE) this.damage = { ...this.damage, flapsStuck: true };
  }

  /** Lightning strikes the bubble round the aircraft in its place: seen on it, and heard from as far off as it reaches. */
  private strikeBubble(): void {
    this.bubbleStruck = { time: this.telemetry.time, from: bubbleStruckFrom(Math.random(), Math.random()), seed: Math.floor(Math.random() * 100_000) };
    this.sound?.strikeNear(this.bubbleNow);
  }

  /**
   * The columns of rain round the aircraft, while it is low enough for them
   * to matter. They stand still on the ground, so a reading of them is only
   * begun from another corner of their grid, or every `OUTFLOW_READ_S` for
   * what the radar has seen since. It goes on a row a frame (`outflowOn`),
   * all of them at once being milliseconds of one frame; till it is done
   * the aircraft flies in the ones read before.
   */
  private readOutflow(): void {
    const { state, time } = this.telemetry;
    const floor = Math.max(this.stage.groundElevation(state.lon, state.lat) ?? 0, 0);
    if (!this.stormHazards || state.onGround || state.crash || state.altitude - floor >= OUTFLOW_TOP_M[1]) {
      [this.outflowField, this.outflowFlown, this.outflowFlying] = [null, null, null];
      return;
    }
    if (this.outflowFlying || !outflowStale(this.outflowFlown, state.lon, state.lat, time, OUTFLOW_READ_S)) return;
    this.outflowFlying = beginReading(state.lon, state.lat, COLUMNS_OUT);
    this.outflowFlown = { lon: this.outflowFlying.lon, lat: this.outflowFlying.lat, at: time };
  }

  /** The next row of a reading of the columns flown in, if one is under way. */
  private outflowOn(): void {
    const reading = this.outflowFlying;
    if (!reading) return;
    const field = readOn(reading, (lon, lat, altitude) => this.stage.reflectivityAt(lon, lat, altitude), this.outflowFloors(reading.lat), 1);
    if (field === undefined) return;
    [this.outflowField, this.outflowFlying] = [field, null];
  }

  /** Nothing of a storm's doing: for a new aircraft, or with storms set not to act. */
  private calmStorms(): void {
    [this.outflowField, this.outflowFlown, this.outflowFlying] = [null, null, null];
    this.outflowNow = null;
    this.shear = NO_SHEAR;
    this.shearWarning = false;
    this.struckAt = null;
    this.bubbleStruck = null;
    this.hailMet = 0;
  }

  /** The cockpit's screens as a strike leaves them: dark, and flickering back; steady and dark for a reader who asked for less motion. */
  private screensNow(): Array<AircraftScreen & { touch?: ScreenTouch }> {
    const struck = this.struckAt;
    if (!struck) return this.screens;
    const age = this.telemetry.time - struck.time;
    const dark = this.reducedMotion ? age >= 0 && age < SCREENS_OUT_S : strikeNow(age, struck.seed).dark;
    return dark ? this.screens.map((screen) => ({ ...screen, hidden: true })) : this.screens;
  }

  /**
   * Lightning round the aircraft. Each strike the map has not shown before
   * is a flash, and a bolt to the ground under it. And the cores in view
   * flicker from inside now and then, the stronger the oftener: most of a
   * storm's lightning never leaves the cloud and is in no list of strikes,
   * so those are made up, and are light only.
   */
  private lookForLightning(): void {
    const { state, time } = this.telemetry;
    const strikes = this.stage.strikesNear(state.lon, state.lat, LIGHTNING_KM, 0);
    const known = this.struck;
    this.struck = new Set(strikes.map((strike) => strike.at));
    // The first look only learns which are already there.
    for (const strike of known ? strikes.filter(({ at }) => !known.has(at)).slice(-3) : []) {
      this.flashAt(strike.lon, strike.lat, time, strike.at % 100_000, true);
    }
    for (const mark of this.marked) {
      const rate = Math.min(0.14, Math.max(0, 0.02 + 0.011 * (mark.peakDbz - 50)));
      if (mark.peakDbz < 48 || Math.random() > rate * SLOW_S) continue;
      const [lon, lat] = destination(mark.lon, mark.lat, Math.random() * 360, Math.random() * 5000);
      this.flashAt(lon, lat, time, Math.floor(Math.random() * 100_000), false);
    }
  }

  private flashAt(lon: number, lat: number, born: number, seed: number, ground: boolean): void {
    const { state } = this.telemetry;
    if (this.flashes.length >= 4) this.flashes.shift();
    // A strike the data puts right on the aircraft is one that goes through it.
    const away = distanceM(state.lon, state.lat, lon, lat);
    this.flashes.push({ lon, lat, born, seed, ground, through: ground && !state.onGround && away < THROUGH_M });
    // Thunder, when the sound of it has had time to arrive (the leader comes first); from too far, there is none to hear.
    if (away < THUNDER_M) {
      this.thunder.push(setTimeout(() => this.sound?.strikeNear(away), (Math.min(thunderDelay(away), 25) + LEADER_S) * 1000));
    }
  }

  /**
   * Where a bolt through the aircraft goes in and comes out, metres east,
   * north and up of where it strikes: in at the nose, out at a wing tip or
   * the top of the fin (which of them, from the seed). Worked out flat, from
   * the heading alone: a few metres either way is not seen.
   */
  private throughAircraft(north: number, east: number, seed: number): Through {
    const { state } = this.telemetry;
    const { wingTip, finTop } = this.craft.structure;
    const heading = (state.heading * Math.PI) / 180;
    const [forward, right] = [[Math.cos(heading), Math.sin(heading)], [-Math.sin(heading), Math.cos(heading)]];
    // The aircraft is at minus the offset from it to the strike.
    const place = ([ahead, aside, down]: Vec3, side = 1): Vec3 => [
      -east + forward[1] * ahead + right[1] * aside * side, -north + forward[0] * ahead + right[0] * aside * side,
      state.altitude - down / VERTICAL_SCALE,
    ];
    const way = seed % 3;
    // The nose is as far ahead of the middle as the fin is behind it, near enough.
    return { nose: place([-finTop[0], 0, 0]), exit: way === 0 ? place(finTop) : place(wingTip, way === 1 ? -1 : 1) };
  }

  /**
   * The lightning under way, for this frame: the bolts, each in the
   * aircraft's frame; the brightest flash, as a light inside the clouds; and
   * how bright the nearest is on the glass.
   */
  private lightning(pose: FlightAttitude): {
    bolts: Bolt[]; glow: { lon: number; lat: number; km: number; brightness: number } | null; glare: number;
  } {
    const { state, time } = this.telemetry;
    this.flashes = this.flashes.filter((flash) => time - flash.born < FLASH_S);
    const bolts: Bolt[] = [];
    let glow: { lon: number; lat: number; km: number; brightness: number } | null = null;
    let onGlass = 0;
    for (const flash of this.flashes) {
      const brightness = flicker(time - flash.born);
      if (brightness <= 0.01) continue;
      const [north, east] = flatOffset(state.lon, state.lat, flash.lon, flash.lat);
      const away = Math.hypot(north, east);
      // One that reaches the ground is a bolt down to it, or through the aircraft; one that does not, a flash along inside the cloud.
      const form: BoltForm = flash.through ? "through" : flash.ground ? "ground" : "cloud";
      // A flash inside the cloud is a glow in it (the clouds' own light), and the cloud round it keeps most of it off the glass.
      onGlass = Math.max(onGlass, brightness * glare(away) * (form === "cloud" ? CLOUD_FLASH_GLASS : 1));
      // In the cloud, some way over its base: where the charge is.
      const km = this.baseKm + 3.5;
      if (!glow || brightness > glow.brightness) glow = { lon: flash.lon, lat: flash.lat, km, brightness };
      // A bolt to the ground comes from up in the charge, kilometres over the base: from below the cloud most of it is above the eye.
      const top = this.baseKm * 1000 + (flash.ground ? CHARGE_ABOVE_BASE_M : 3500);
      const reveal = leaderReach(time - flash.born);
      const thickness = boltThickness(away, form);
      const through = flash.through ? this.throughAircraft(north, east, flash.seed) : undefined;
      // Broken finer where it passes the eye, which is where the strike is from the aircraft's side of it.
      const eye: Vec3 = [-east, -north, state.altitude];
      // Behind a mountain only what stands over it is seen. The bolts are drawn without the ground's depth, which is through another lens.
      const hidden = form === "ground" ? flash.hidden ??= hiddenBelow(state.altitude, (share) => (
        Math.max(this.stage.groundElevation(state.lon + (flash.lon - state.lon) * share, state.lat + (flash.lat - state.lat) * share) ?? 0, 0)
      )) : -Infinity;
      for (const whole of boltPaths(flash.seed, top, form, through)) {
        const seen = cutBelow(whole, hidden);
        if (!seen) continue;
        const path = nearEye(seen, eye, flash.seed);
        bolts.push({
          brightness: brightness * boltBrightness(away, form),
          points: path.points.map(([pe, pn, up]) => inAircraft(pose, [north + pn, east + pe, -(up - state.altitude) * VERTICAL_SCALE])),
          along: path.along,
          generation: path.generation,
          taper: path.taper,
          buried: buriedOf(path.points.map((point) => point[2]), this.baseKm * 1000, form),
          reveal,
          thickness,
        });
      }
    }
    // A strike close by leaves a dark blotch on the eye that fades over a few seconds; none for a reader who asked for less motion.
    this.dazzle = this.reducedMotion ? 0 : Math.max(this.dazzle * Math.exp(-this.dt / 2.5), onGlass > 0.35 ? onGlass : 0);
    return { bolts, glow, glare: onGlass };
  }

  /** Keep the flight moving: as sharp as the machine draws fast enough (`Sharpness`, `Stage.setFlightQuality`). */
  private keepUp(elapsed: number): void {
    const quality = this.sharpness.frame(elapsed);
    this.telemetry.fps = this.sharpness.fps;
    // Counted either way, for the frames it shows; followed only where the reader has left the sharpness to it.
    if (quality === null || !this.autoQuality) return;
    this.sharpen(quality);
  }

  private sharpen(quality: number): void {
    settledQuality = quality;
    this.telemetry.quality = quality;
    this.stage.setFlightQuality(quality);
  }

  /**
   * Stand the camera with the aircraft: in the captain's seat, the head
   * turned as the mouse left it, or outside. Shaken by rough air from the
   * seat (the camera only: the flight is not). And the aircraft drawn as
   * that camera sees it; in the clean view there is none.
   */
  private place(): void {
    const { state, turbulence, time } = this.telemetry;
    // On a tour of a radar's tilts the eye stands at the radar, with nothing of the aircraft round it (`tourEye`).
    const touring = this.tourEye(state);
    // A wreck is watched from outside, wherever the reader was sitting; the view they chose is theirs again after the cut.
    const view = touring ? "clean" : this.seenView();
    const pose ={ lon: state.lon, lat: state.lat, altitude: state.altitude, heading: state.heading, pitch: state.pitch, roll: state.roll };
    const outside = view === "outside";
    // The seat's lens is the wheel's; the map's camera is given the same one, so the two pictures stay one.
    this.fov = touring ? touring.fov : view === "cockpit" ? Math.min(this.zoomed, this.wide) : this.wide;
    if (get(studioFov) !== this.fov) studioFov.set(this.fov);
    this.moveSurfaces();
    this.moveLevers();
    // Rough air shakes the seat, and so does rolling fast over open ground, and an airframe shaking or losing its surfaces.
    const rumble = state.onGround ? ROLL_SHAKE * Math.min(1, state.tas / this.craft.rollShakeMs) : 0;
    const shake = this.reducedMotion || outside || touring ? 0 : Math.max(turbulence, rumble, shudder(this.damage).shake);
    const shaken = {
      heading: state.heading + noise(time * 11, 4) * 0.4 * shake,
      pitch: state.pitch + noise(time * 13, 5) * 0.6 * shake,
      roll: state.roll + noise(time * 9, 6) * 0.8 * shake,
    };
    /* Outside, the eye stays over the ground: low down it is not let look up
       from under it. Over the ground where it stands, which is the length of
       the hull and more behind and below the aircraft, not only the ground
       under the aircraft: a runway's far end, a slope, a valley's side. */
    // A wreck's eye stands where it stood when the wreck came down, and neither does one broken up in the air swing round with it.
    const orbit = outside ? this.orbitNow(state) : null;
    const eye = touring ?? (orbit
      ? outsideEye(pose, orbit, orbit.distance)
      : cockpitEye(shaken, this.head, this.craft.seat));
    // The bubble of clear air round the aircraft, where there is one, and the cloud round the eye, which in it is none.
    const bubble = this.bubbleFrame(eye, outside ? pose : shaken);
    // A storm's downburst and gust front, where they are looked at (outflowView.ts).
    const outflow = this.outflowFrame(outside ? pose : shaken);
    // The cloud and the rain are round the aircraft: an eye at a radar is in neither.
    const cloud = touring ? 0 : this.telemetry.cloud * (1 - bubbleHolds(this.bubbleNow, this.bubbleLeast));
    // What has come off the aircraft, each piece where it has got to, and what burns (damage.ts): nothing for a whole one.
    const wrecked = shown(this.damage, state, this.craft.structure);
    if (wrecked && this.reducedMotion) wrecked.effects.calm = true;
    // A metal airframe gives, and makes the air round it visible where it is damp, while it is whole.
    const metal = this.craft.structure.gives;
    const up = inAircraft(pose, [0, 0, -1]);
    const flex = metal
      ? flexOf(this.structure, { load: state.loadFactor, stress: this.damage.stress, flutter: this.damage.flutter, still: this.reducedMotion })
      : undefined;
    const effects: AircraftEffects | undefined = wrecked?.effects ?? (metal && !broken(this.damage) ? {
      time: this.damage.clock, fires: [], blasts: [], air: [0, 0, 0], up,
      vapour: vapourOf({
        load: state.loadFactor, mach: this.telemetry.mach, speed: state.tas, flaps: state.flaps / FLAPS_MOST,
        thrust: state.spool * (state.engines ? Math.max(...state.engines) : 1),
        humidity: Math.min(1, cloud + this.telemetry.wet * 0.3), rain: this.telemetry.rain,
        height: this.telemetry.radarAltitude ?? Infinity, onGround: state.onGround,
      }),
    } : undefined);
    this.stage.setFlightCamera(pose, eye, touring?.reachM);
    // The fans with the engines, smeared over what they turn through in a frame; winding down in a wreck.
    const [first, second] = state.engines ?? [1, 1];
    // One shut down is still turned by the air it flies through.
    const windmills = WINDMILL * Math.min(1, state.tas / 200);
    const turnedBy = (runs: number) => (
      fanSpeed(state.spool * runs, Math.max((state.spool / IDLE_SPOOL) * runs, runs < 1 ? windmills : 0), this.craft.fans)
    );
    const [fanLeft, fan] = [turnedBy(first), turnedBy(second)];
    this.fanAngleLeft = (this.fanAngleLeft + fanTurn(fanLeft, this.dt, this.craft.fans.blades)) % 360;
    this.fanAngle = (this.fanAngle + fanTurn(fan, this.dt, this.craft.fans.blades)) % 360;
    const light = flightLight.now;
    // The aircraft's own lights, in the dark, where it has any; the landing lights' pool for the ground's light to lay.
    const lamps = this.aircraftLights ? lampsNow(this.craft.lamps, light, time, this.telemetry.gear, this.telemetry.radarAltitude, this.reducedMotion) : null;
    groundBeam.now = view === "clean" ? null : beamOverGround(lamps, pose, eye);
    this.stage.setAircraft(view === "clean" ? null : {
      modelView: eye.modelView,
      fov: this.fov,
      light: inAircraft(pose, light.world),
      inside: !outside,
      // The cloud round the eye and the lightning on the glass are the weather's to draw, under the aircraft.
      veil: 0,
      flash: 0,
      // But the light in the cockpit, and on the hull, is the sky's: and a strike nearby lights both.
      sunlight: this.telemetry.sun,
      daylight: this.telemetry.sky,
      sunTone: light.craft.sun,
      skyTone: light.craft.sky,
      lightning: this.telemetry.flash,
      // And on the windows, where there are any, water, hail, St Elmo's fire and ice; the fire flickers, and is none for a reader who asked for less motion.
      glass: outside || !this.craft.deck ? undefined : {
        time, speed: state.tas, wet: this.telemetry.wet, hail: Math.max(this.telemetry.hail, this.falling.hail),
        charge: this.reducedMotion ? 0 : this.telemetry.charge,
        frost: this.telemetry.frost, crack: cracked(this.hailMet),
        ...glassWeather(this.falling, this.glaze),
        // A device the flight has had to draw coarser gets coarser water too: a phone starts there, and earns the rest.
        fine: this.sharpness.quality >= GLASS_FINE_QUALITY,
      },
      // From outside, the cloud it is in between it and the eye: going from sight the further off, and a little in heavy rain.
      fog: outside ? cloud / CLOUD_SEEN_M + this.telemetry.rain / RAIN_SEEN_M : 0,
      gear: this.telemetry.gear,
      flaps: state.flaps / FLAPS_MOST,
      spoilers: state.spoilers,
      ...this.surfaces,
      cockpit: this.levers,
      fans: { angle: this.fanAngle, sweep: fan * FAN_EXPOSURE_S, left: { angle: this.fanAngleLeft, sweep: fanLeft * FAN_EXPOSURE_S } },
      ...wrecked,
      effects,
      // What is still on the hull gives; the renderer draws what has come off rigid.
      flex,
      up,
      wet: this.telemetry.wet,
      ice: this.telemetry.frost,
      lamps: lamps ? lampsShown(lamps) : undefined,
    }, outside || !this.craft.deck ? [] : this.screensNow());
    const sight = this.sight ?? (this.sight = {
      lon: 0, lat: 0, altitude: 0, attitude: { heading: 0, pitch: 0, roll: 0 }, modelView: eye.modelView, fov: this.fov, view, open: !this.craft.deck,
      sun: light.world, sunlight: 1, daylight: 1, sunTone: light.craft.sun, skyTone: light.craft.sky,
      cloud: 0, rain: 0, temperature: 0, quality: 1, handheld: isHandheld(),
    });
    sight.lon = state.lon;
    sight.lat = state.lat;
    sight.altitude = state.altitude;
    sight.attitude = outside ? pose : shaken;
    sight.modelView = eye.modelView;
    sight.fov = this.fov;
    sight.view = view;
    sight.sun = light.world;
    sight.sunTone = light.craft.sun;
    sight.skyTone = light.craft.sky;
    sight.sunlight = this.telemetry.sun;
    sight.daylight = this.telemetry.sky;
    sight.cloud = cloud;
    sight.rain = this.telemetry.rain;
    sight.temperature = this.telemetry.temperature;
    sight.quality = this.sharpness.quality;
    sight.lamps = this.aircraftLights ? darkness(light) : 0;
    this.telemetry.marks = this.seen(eye, view === "cockpit");
    this.telemetry.cloudMarks = this.seenPins(eye, view === "cockpit");
    this.telemetry.rays = touring ? null : this.beams(eye, view === "cockpit");
    this.telemetry.tilts = touring ? this.tourSeen(eye) : null;
    this.telemetry.spins = this.seenSpins(eye, view === "cockpit");
    this.telemetry.scale = this.seenScale(eye, view === "cockpit");

    // The weather going past: carried by the air, which goes the other way to the aircraft.
    const path = (state.flightPath * Math.PI) / 180;
    const course = (state.track * Math.PI) / 180;
    const air = inAircraft(pose, [
      -state.tas * Math.cos(path) * Math.cos(course), -state.tas * Math.cos(path) * Math.sin(course), state.tas * Math.sin(path) + FALL_M_S,
    ]);
    this.travel = [this.travel[0] + air[0] * this.dt, this.travel[1] + air[1] * this.dt, this.travel[2] + air[2] * this.dt];
    const lightning = this.lightning(pose);
    // And a strike on the aircraft itself, the brightest of all.
    const struck = this.struckAt ? strikeNow(this.telemetry.time - this.struckAt.time, this.struckAt.seed).flash : 0;
    this.glare = struck > 0 ? Math.max(lightning.glare, struck) : lightning.glare;
    this.telemetry.flash = this.reducedMotion ? 0 : this.glare;
    const { rain, hail, ice } = touring ? { rain: 0, hail: 0, ice: 0 } : this.telemetry;
    this.stage.moveCloudDeck(this.deckSeconds());
    this.stage.setFlightWeather({
      modelView: eye.modelView, fov: this.fov, eye: eye.at, travel: this.travel, air,
      rain, hail, ice,
      // Shreds of cloud where it is thin: at its edge, going in and coming out.
      wisps: Math.min(1, cloud * 3) * (1 - 0.7 * cloud),
      // And from outside, in it, cloud streaming past between the eye and the aircraft.
      outside,
      shreds: outside ? Math.min(1, cloud * 1.6) : 0,
      bolts: this.reducedMotion ? [] : lightning.bolts,
      veil: cloud,
      flash: this.telemetry.flash,
      afterimage: outside ? 0 : this.dazzle,
      sky: this.telemetry.sky * toneLevel(light.craft.sky),
      // Trails form where the air is cold enough to freeze the exhaust at once, and show against clear sky; none behind no aircraft.
      trails: {
        from: view === "clean" ? [] : this.burning(state), tint: trailTint(light.craft.sun, light.craft.sky),
        strength: Math.min(1, Math.max(0, (-38 - this.telemetry.temperature) / 6)) * (1 - cloud),
      },
      lamps: lamps && view !== "clean" ? lampsInCloud(lamps) : undefined,
      bubble,
      outflow,
    }, this.reducedMotion ? null : lightning.glow);
  }

  /** Which control the hand on the flight deck holds: the rudder's pedals and its trim knob move the rudder alike, and only one of them turns. */
  private handOn: CockpitPick["name"] | null = null;

  /**
   * The flight deck's controls, as the frame draws them (levers.ts): the
   * stick and the pedals where the keys, a gamepad, a finger or the mouse
   * put them, the thrust levers where the throttle is, the flap, gear and
   * speed brake levers and the parking brake where they were put.
   */
  private moveLevers(): void {
    const { state, flapLever } = this.telemetry;
    const input = this.input ?? NO_INPUT;
    const trim = this.handOn === "rudderTrim" ? this.hand?.input.yaw ?? 0 : 0;
    const target = leverTargets({
      pitch: input.pitch, roll: input.roll, yaw: trim ? 0 : input.yaw, trim,
      throttle: state.throttle, reverse: state.reverse, alphaFloor: state.alphaFloor,
      flapLever, gearDown: this.gearDown,
      // Held in the air, the speed brake's key is its lever pulled for as long.
      speedBrake: this.speedbrake || (input.brake && !state.onGround), parkingBrake: this.parkingBrake, engines: this.fuel,
    }, this.levers);
    this.levers = easeLevers(this.levers, target, this.dt);
  }

  /**
   * The ailerons, the elevator and the rudder, as the frame draws them: what
   * the fly-by-wire is asking of the roll and the pitch (which is not only
   * what the stick asks: it also flies the turn and the gusts), and the
   * pedals, each reached at a surface's own pace. The Flyer's are its
   * warped wings, its canard, and a rudder tied to the warp.
   */
  private moveSurfaces(): void {
    const { state } = this.telemetry;
    const unit = (value: number) => Math.min(Math.max(value, -1), 1);
    const { airframe, rudderWithRoll } = this.craft;
    const ailerons = unit(state.rollRate / airframe.rollRate);
    const wanted = {
      ailerons,
      elevator: unit(state.pitchRate / airframe.pitchRate + (state.onGround ? this.input?.pitch ?? 0 : 0)),
      rudder: unit((this.input?.yaw ?? 0) + rudderWithRoll * ailerons),
    };
    const closing = 1 - Math.exp(-this.dt / 0.12);
    for (const name of ["ailerons", "elevator", "rudder"] as const) {
      this.surfaces[name] += (wanted[name] - this.surfaces[name]) * closing;
    }
  }

  /**
   * Where each marked storm is in the picture this eye sees: those in front
   * of it and on the screen, the nearest first, and none where a nearer
   * one's label already is.
   */
  private seen(eye: Eye, fromSeat = false): Telemetry["marks"] {
    const { state } = this.telemetry;
    const canvas = this.stage.canvas();
    const [width, height] = [canvas?.clientWidth || 1, canvas?.clientHeight || 1];
    const target = this.approach.target;
    const placed: Telemetry["marks"] = [];
    for (const mark of this.marked) {
      const at = this.placed(eye, mark.lon, mark.lat, markAltitude(mark), fromSeat, width / height);
      if (!at) continue;
      if (placed.some((other) => Math.abs(other.x - at.x) * width < MARK_ROOM[0] && Math.abs(other.y - at.y) * height < MARK_ROOM[1])) continue;
      placed.push({
        mark, x: at.x, y: at.y, distance: Math.hypot(...flatOffset(state.lon, state.lat, mark.lon, mark.lat)), inspected: mark === this.inspected?.mark,
        target: target !== null && Math.hypot(...flatOffset(target.lon, target.lat, mark.lon, mark.lat)) < MARK_TARGET_M,
      });
    }
    return placed;
  }

  /**
   * The same for the clouds marked, the picked one first: none where a
   * storm's label or a nearer cloud's already is, and none at all while a
   * storm is looked into, whose radars' labels take that room.
   */
  private seenPins(eye: Eye, fromSeat: boolean): Telemetry["cloudMarks"] {
    if (!this.pins.length || this.inspected) return [];
    const { state, marks } = this.telemetry;
    const canvas = this.stage.canvas();
    const [width, height] = [canvas?.clientWidth || 1, canvas?.clientHeight || 1];
    const placed: Telemetry["cloudMarks"] = [];
    const taken: Array<{ x: number; y: number }> = [...marks];
    for (const mark of this.pins) {
      const picked = mark === this.pickedPin;
      const at = this.placed(eye, mark.lon, mark.lat, pinAltitude(mark, state.altitude), fromSeat, width / height);
      if (!at) continue;
      if (!picked && taken.some((other) => Math.abs(other.x - at.x) * width < MARK_ROOM[0] && Math.abs(other.y - at.y) * height < MARK_ROOM[1])) continue;
      placed.push({ mark, x: at.x, y: at.y, distance: Math.hypot(...flatOffset(state.lon, state.lat, mark.lon, mark.lat)), picked });
      taken.push(at);
    }
    return placed;
  }

  /** The rotation in the storm looked into by its wind, each where it is in the view: half way up the tilts it was found at. */
  private seenSpins(eye: Eye, fromSeat: boolean): Telemetry["spins"] {
    if (!this.spins.length) return [];
    const canvas = this.stage.canvas();
    const aspect = (canvas?.clientWidth || 1) / (canvas?.clientHeight || 1);
    const placed: Telemetry["spins"] = [];
    for (const spin of this.spins) {
      const at = this.placed(eye, spin.lon, spin.lat, (spin.lowM + spin.highM) / 2, fromSeat, aspect);
      if (at) placed.push({ spin, x: at.x, y: at.y });
    }
    return placed;
  }

  /** The scale beside the storm being cut open, as this eye sees it; from the seat, what the windows show of it. */
  private seenScale(eye: Eye, fromSeat: boolean): Telemetry["scale"] {
    const { cut } = this.telemetry;
    if (!this.scale || !cut) return null;
    const canvas = this.stage.canvas();
    const aspect = (canvas?.clientWidth || 1) / (canvas?.clientHeight || 1);
    const visible = fromSeat && this.craft.deck ? (point: Vec3) => throughWindows(inAircraft(this.telemetry.state, point)) : undefined;
    return scaleSeen(
      this.scale, cut, (lon, lat, heightM) => this.fromEye(eye, lon, lat, heightM), (point) => seenFrom(eye, point, this.fov, aspect), visible, aspect,
    );
  }

  /**
   * Where a place in the world is from the eye, metres north, east and down,
   * as it is drawn: taller than it is, the aircraft and the place with it;
   * the eye's own place from the aircraft is not.
   */
  private fromEye(eye: Eye, lon: number, lat: number, altitude: number): Vec3 {
    const { state } = this.telemetry;
    const [north, east] = flatOffset(state.lon, state.lat, lon, lat);
    const up = (altitude - state.altitude) * VERTICAL_SCALE;
    return [north - eye.north, east - eye.east, -(up - eye.up)];
  }

  /** Where a mark's place is in the picture this eye sees, 0 to 1 across and down it; null behind the eye and off the screen. */
  private placed(eye: Eye, lon: number, lat: number, altitude: number, fromSeat: boolean, aspect: number): { x: number; y: number } | null {
    const offset = this.fromEye(eye, lon, lat, altitude);
    const at = seenFrom(eye, offset, this.fov, aspect);
    if (!at || at.x < 0.03 || at.x > 0.97 || at.y < 0.05 || at.y > 0.9) return null;
    // From the seat a storm or a cloud is marked only where a window shows it: not through the panel, the floor or the roof.
    return fromSeat && this.craft.deck && !throughWindows(inAircraft(this.telemetry.state, offset)) ? null : at;
  }

  /**
   * The beams to what is looked into, as this eye sees them, in the same
   * frame its mark is placed in, so that they end at it: from each radar
   * that saw a storm, its antenna on the ground; or to a cloud from the
   * satellite that measured it, where that stands in the sky. From the seat,
   * only what the windows show.
   */
  private beams(eye: Eye, fromSeat = false): Telemetry["rays"] {
    const { inspected: storm, pickedPin: pin } = this;
    const { state } = this.telemetry;
    const canvas = this.stage.canvas();
    const aspect = (canvas?.clientWidth || 1) / (canvas?.clientHeight || 1);
    const project = (point: Vec3) => seenFrom(eye, point, this.fov, aspect);
    const visible = fromSeat && this.craft.deck ? (point: Vec3) => throughWindows(inAircraft(state, point)) : undefined;
    /** Where what a beam is from is in the view, if it is. */
    const inView = (from: Vec3) => {
      const at = visible && !visible(from) ? null : project(from);
      return at && at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1 ? { x: at.x, y: at.y } : null;
    };
    const rays = { since: this.raysSince, still: this.reducedMotion };
    // By its wind, the one radar whose wind it is: green is toward that one and red away from it.
    const windSite = storm?.mode === "wind" ? windSiteOf(storm.mark, this.telemetry.storms) : undefined;
    const windRadar = storm && windSite ? radarAt(windSite, storm.mark) : null;
    const from = storm?.mode === "wind" ? (windRadar ? [{ ...windRadar, strength: 1 }] : []) : this.rayRadars;
    if (storm && this.radarBeams && from.length) {
      const to = this.fromEye(eye, storm.mark.lon, storm.mark.lat, markAltitude(storm.mark));
      return {
        ...rays, to: "storm",
        beams: from.map((radar) => {
          const from = this.fromEye(eye, radar.lon, radar.lat, radar.heightM);
          return { from: radar, runs: rayRuns(from, to, project, visible), dish: inView(from) };
        }),
      };
    }
    const satellite = pin && satelliteOf(this.deck?.source);
    if (!pin || !satellite) return null;
    const { way, distanceKm, elevation } = satelliteSeen(satellite, pin.lon, pin.lat);
    const along = beamToSatellite(this.fromEye(eye, pin.lon, pin.lat, pinAltitude(pin, state.altitude)), way);
    return {
      ...rays, to: "cloud",
      beams: [{ from: { name: satellite.name, distanceKm, elevation, strength: 1 }, runs: pathRuns(along, project, visible), dish: inView(along(0)) }],
    };
  }
}
