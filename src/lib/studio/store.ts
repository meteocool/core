/**
 * What meteocool Studio holds while it is open.
 *
 * Studio is a mode of the 3D map (Cells3DCapability), which draws what these
 * say: the section planes, the lens. The scene and where its playhead stands
 * are the director's (director.ts), which plays one onto the map.
 */
import { writable } from "svelte/store";
import { DEFAULT_FOV, emptyScene } from "./scene";
import type { Scene } from "./scene";
import type { SectionPlane } from "./planes";
import type { FlightStart } from "./flightLink";
import type { CockpitControlName } from "./flight/cockpit";
import type { Feat } from "./flight/score";
import type { TourSaid } from "./flight/tiltTour";

/**
 * The basemap Studio opens on: the imagery, which is what a picture of
 * weather is taken over. Studio's own choice (the `studioBaseLayer` setting),
 * apart from the map's: a reader who likes their map plain keeps it plain,
 * and finds it so again on leaving Studio.
 */
export const STUDIO_BASEMAP = "satellite";

/** The basemap a flight is flown over, and its plan drawn on, whatever Studio's or the map's is: the imagery, always. */
export const FLIGHT_BASEMAP = "satellite";

/** Whether the 3D map is in Studio. Its tools only on a desktop (`studioOffered`); for the flight alone, anywhere. */
export const studioOpen = writable<boolean>(false);

/** The section planes cutting the map, and the one being worked on, by its id. */
export const studioPlanes = writable<SectionPlane[]>([]);
export const studioSelectedPlane = writable<number | null>(null);

/** The lens: the camera's vertical field of view, in degrees. */
export const studioFov = writable<number>(DEFAULT_FOV);

/** The scene being made, and where in it the playhead stands, in seconds. */
export const studioScene = writable<Scene>(emptyScene());
export const studioPlayhead = writable<number>(0);
export const studioPlaying = writable<boolean>(false);

/** Scans being loaded for the scene before it plays: how many of how many; null when none are. */
export const studioLoading = writable<{ done: number; of: number } | null>(null);

/** A video being recorded: how far through the scene it is, 0 to 1; null when none is. */
export const studioRecording = writable<number | null>(null);

/** The shape a video is recorded in, as its frame over the map shows; see record.ts. */
export type Aspect = "window" | "16:9" | "1:1" | "9:16";
export const studioAspect = writable<Aspect>("16:9");

/**
 * Whether the reader is flying (lib/studio/flight): the 3D map seen from the
 * cockpit of an airliner, Studio's panel and timeline put away for the
 * flight deck.
 */
export const studioFlying = writable<boolean>(false);

/**
 * Whether this page is for the flight alone (meteoair.html): Studio opens
 * straight on the flight's plan, with no panel or timeline of its own, and
 * the map the page opens on is the radar with nothing over it but that
 * page's own words. Set once by the page's entrypoint, before anything is
 * drawn.
 */
export const studioFlightOnly = writable<boolean>(false);

/**
 * A flight asked for from outside Studio, to start at once without its plan
 * being shown: "Fly from here" on the map (components/PointMenu.svelte), or
 * a flight's link (lib/studio/flightLink.ts). Set before Studio opens on the
 * 3D map; Studio waits there for the radar's storms, plans the flight from
 * the start (lib/studio/flight/plan.ts, `planHere`) and takes off, and puts
 * the request away once it has. `back` is where the reader goes when that
 * flight ends: the map they asked from; without it, wherever a flight ends
 * on that page. `track` is a track on the map flown again (lib/studio/flightTracks.ts):
 * from where it left off, or from its start, and recorded onto it; without
 * it, the flight is a track of its own. Closing Studio drops a request it
 * has not flown yet.
 */
export interface FlightRequest {
  start: FlightStart;
  back?: () => void;
  track?: { id: string; from: "last" | "start" };
}
export const flightRequest = writable<FlightRequest | null>(null);

/**
 * A flight flown before, asked for again from its track on the flight's own
 * page (components/meteoair/Landing.svelte): the plan opens on it, as it was
 * taken off with, for the reader to change, and says so; taken off from, the
 * flight is recorded onto that track from its start. Put away once it has
 * been flown, or the plan left.
 */
export interface FlightReplan {
  start: FlightStart;
  track: { id: string; from: "start" };
}
export const flightReplan = writable<FlightReplan | null>(null);

/**
 * Whether Studio was opened for the flight's plan alone (the 3D map's Fly,
 * `openFlightPlan` in session.ts): the plan comes up at once, a flight comes
 * back to it, and putting it away leaves Studio again, its tools unseen.
 */
export const flightPlanAsked = writable<boolean>(false);

/**
 * A storm's tour asked for (lib/studio/tour): the storm at this place taken
 * apart and shown stop by stop, the camera flown from one part of it to the
 * next. Studio shows the tour in place of its tools while this is set
 * (components/studio/tour/StormTour.svelte).
 *
 * `alone` is a tour asked for from outside Studio (an opened storm's panel
 * on the 3D map; `openTour` in session.ts): Studio is up for the tour and
 * nothing else, on a phone as well, and goes when the tour does, with
 * `back` run after it, which puts the reader's storm back. Without it the
 * tour was started from Studio's tools, and ends back in them.
 */
export interface TourRequest {
  lon: number;
  lat: number;
  alone: boolean;
  back?: () => void;
}
export const tourRequest = writable<TourRequest | null>(null);

/** Where a flight is seen from: the cockpit, outside the aircraft, or with no aircraft and nothing over the view. */
export type FlightView = "cockpit" | "outside" | "clean";
/** The views in the order V goes round them, a flight's first one first. */
export const FLIGHT_VIEWS: readonly FlightView[] = ["outside", "cockpit", "clean"];
export const nextFlightView = (view: FlightView): FlightView => FLIGHT_VIEWS[(FLIGHT_VIEWS.indexOf(view) + 1) % FLIGHT_VIEWS.length];

/**
 * The warnings a flight sounds, by name; the flaps or the gear jammed where
 * they are by too much air are two of them, and an engine shut down in the
 * air, the first, the second or both, three.
 */
export type FlightWarning = "terrain" | "stall" | "overspeed" | "ice" | "gear" | "sink" | "bank" | "flapsJammed" | "gearJammed" | "windshear"
  | "engine1Off" | "engine2Off" | "enginesOff";

/**
 * Why a flight ended on the ground and not on its wheels (lib/studio/flight/physics.ts),
 * or before it got there (lib/studio/flight/damage.ts): pulled apart by more
 * load than the airframe bears, shaken apart by more speed, or a wing in
 * the ground; or that it did not touch down at all, but flew into it.
 */
export type FlightCrash = "terrain" | "gear" | "hard" | "attitude" | "fast" | "breakup" | "flutter" | "wing" | "impact";

/**
 * A surface that can flutter off the airframe well past its fastest speed
 * and leave the flight going (lib/studio/flight/damage.ts): each aileron,
 * each elevator, the rudder; each wing's outer spoiler panel, standing up as
 * the speed brake; and each wing's outer flap and outer slat, where they are
 * out.
 */
export type LostSurface =
  | "leftAileron" | "rightAileron" | "leftElevator" | "rightElevator" | "rudder"
  | "leftSpoiler" | "rightSpoiler" | "leftFlap" | "rightFlap" | "leftSlat" | "rightSlat";

/** An alarm of the flight (lib/studio/flight/alarms.ts): one of its warnings, or a surface it has lost, one each. */
export type FlightAlarm = FlightWarning | `lost.${LostSurface}`;

/**
 * A landing as it was made: how fast it came down, m/s, and how fast it was
 * going, m/s; what the gear felt, g; how far it has rolled since, metres;
 * whether it has come to a stop; and the runway it came down on, with its
 * airport's code or name where the map has one, or null for a landing on
 * no runway.
 */
export interface FlightLanding {
  sink: number;
  speed: number;
  load: number;
  rolled: number;
  stopped: boolean;
  runway: { name: string; airport: string | null } | null;
}

/**
 * What of a flight changes now and then rather than every frame: a store
 * per frame would redraw the deck sixty times a second. The instruments
 * read the pilot's telemetry each frame instead (lib/studio/flight/pilot.ts).
 */
export interface FlightStatus {
  view: FlightView;
  warnings: FlightWarning[];
  paused: boolean;
  recording: boolean;
  /** The keys card, shown on H. */
  keys: boolean;
  /** The flight deck's controls with a cue on them (lib/studio/flight/cues.ts): all of them on entry, each until it is used, and again with the keys card. */
  cues: CockpitControlName[];
  autopilot: boolean;
  warp: boolean;
  /** No storm on the radar to fly at. */
  clearSky: boolean;
  /** The moment whose sky is on its way in, the view black until it is, unix seconds, `live` for the radar's now; null while none is. */
  sky: { at: number; live: boolean } | null;
  /** Below 2,500 ft over the ground: the radar altimeter reads out. */
  low: boolean;
  /** How the storm being looked into is opened (`Stage.inspectStorm`); null when none is. */
  inspecting: "cut" | "peel" | "wind" | "xray" | null;
  /** Whether the profile of the weather along the aircraft's track is up (FlightProfile.svelte). */
  section: boolean;
  /**
   * Where the cut through it stands while it is cut open: the compass
   * direction of the side taken away, how far past its middle, km, and how
   * far before it the cut can come, which is to the aircraft.
   */
  cut: { facingDeg: number; pushKm: number; nearestKm: number } | null;
  /** How far it is peeled while it is peeled, 0 to 1, and the strongest echo in it, dBZ: what a full peel leaves. */
  peel: { level: number; coreDbz: number } | null;
  /**
   * What the storm's colours say while it is coloured by the wind: the radar
   * that measured it, by name, null where none did; whether the storm's
   * own motion is taken out of it; and how many rotations are marked in it.
   */
  wind: { radar: string | null; relative: boolean; rotations: number } | null;
  /**
   * The bubble of clear air round the aircraft (flight/bubble.ts): how far
   * it is asked to reach and its smallest, the aircraft's own size, metres;
   * null while it is down. And whether this
   * flight has had one up: it earns nothing more, and is off the board.
   */
  bubble: { radius: number; least: number } | null;
  bubbleUsed: boolean;
  /** In cloud, rain or hail too thick to see through: a bubble is offered where the next storm and the next view are (FlightQuick.svelte). */
  thick: boolean;
  /**
   * The tour of one radar's tilts (flight/tiltTour.ts) while the eye stands
   * at that radar: what is written of it; with no radar known to have seen
   * the storm, that alone. Null while there is no tour.
   */
  tilts: TourSaid | { radar: null } | null;
  /**
   * A storm's downburst and gust front drawn (flight/outflowView.ts): the
   * fastest its air comes down and runs out near the aircraft, m/s, both
   * nought with none near; and whether the flight feels it (the storm
   * hazards' setting). Null while it is not shown.
   */
  outflow: { down: number; out: number; felt: boolean } | null;
  /** The landing gear: up and locked, on its way, or down and locked (G). */
  gear: "up" | "moving" | "down";
  /** Where the flap lever is, 0 (in) to 4 (all the way out), and whether the flaps are still on their way there. */
  flaps: number;
  flapsMoving: boolean;
  /** The spoilers: flat, up as the speed brake, or all of them up on the ground after a landing. */
  spoilers: "in" | "brake" | "ground";
  /**
   * On its wheels; the engines' thrust turned back; the engines held at full
   * thrust for the angle of attack; and still at full thrust after that has
   * passed, until the lever is moved (TOGA LK).
   */
  onGround: boolean;
  /** Whether each engine's master switch is on, left and right. */
  engines: [boolean, boolean];
  reverse: boolean;
  alphaFloor: boolean;
  thrustLocked: boolean;
  /**
   * Near the speed limits, how to come off them before the overspeed sounds
   * (or once it has): the thrust back, out of a dive, and if it is still too
   * fast after a few seconds of that, the speed brake. Null away from them.
   */
  speedHint: "thrust" | "pitch" | "speedbrake" | null;
  /** The last landing, until the aircraft flies again; and why the flight just ended, for a moment after it has. */
  landing: FlightLanding | null;
  crash: FlightCrash | null;
  /** The surfaces that have come off in the air so far, in the order they went; the flight goes on without them. */
  lost: LostSurface[];
  /**
   * The alarms raised now, the surfaces lost first, as the master lights and
   * the chimes have them; none for what is left of an aircraft. And those of
   * them the reader has silenced (MASTER WARN, Q): not heard, and their light
   * out, until they clear.
   */
  alarms: FlightAlarm[];
  silenced: FlightAlarm[];
  /** The bonus the score was given last, for a moment after (lib/studio/flight/score.ts). */
  feat: { feat: Feat; points: number } | null;
  /** The flight held while the reader is asked whether to end it. */
  leaving: boolean;
  /** The flight held while the reader is asked whether to start it again or go on to the next storm: a phone's strip asks, a key does not. */
  asking: "restart" | "next" | null;
}

export const INITIAL_FLIGHT_STATUS: FlightStatus = {
  view: "outside", warnings: [], paused: false, recording: false, keys: false, cues: [], autopilot: false, warp: false,
  clearSky: false, sky: null, low: false, inspecting: null, section: false, cut: null, peel: null, wind: null, bubble: null, bubbleUsed: false, thick: false, tilts: null, outflow: null, gear: "up", flaps: 0, flapsMoving: false, spoilers: "in", onGround: false, engines: [true, true],
  reverse: false, alphaFloor: false, thrustLocked: false, speedHint: null, landing: null, crash: null, lost: [], alarms: [], silenced: [], feat: null,
  leaving: false, asking: null,
};

export const flightStatus = writable<FlightStatus>(INITIAL_FLIGHT_STATUS);
