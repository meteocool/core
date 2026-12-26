/**
 * The flight deck's live screens and lights, as the cockpit's model shows
 * them (layers/aircraftRenderer.ts): each a canvas, stretched over its place
 * on the model (lib/studio/flight/cockpit.ts), and redrawn from the
 * telemetry as often as it changes.
 *
 * Only the primary flight display, the navigation display and the standby
 * instrument move with every frame; a page of numbers is redrawn a few
 * times a second, and the windows of the glareshield only when their text
 * changes. The captain's tablet (efbChart.ts) is a few times a second too,
 * and at once when a hand has done something on it; the first officer's
 * eight times a second (`FO_TABLET`). A canvas not redrawn is not sent to the GPU again either (its
 * `version` stays). A phone draws them less often and one a frame (`HANDHELD_EVERY`): it
 * waits some milliseconds for each it sends to the GPU. The lights are parts of one small picture, taken once
 * from the model's own picture of them lit, and are shown or not.
 */
import { isHandheld } from "../../../lib/gpuBudget";
import { drawNd, drawPfd, ndArc, RINGS_NM } from "./instruments";
import { WeatherRadar } from "./weatherRadar";
import { drawLowerEcam, drawUpperEcam } from "./ecam";
import type { EngineReadout } from "./ecam";
import { drawBar, drawBaro, drawFcu, drawIsis, drawMcdu } from "./panel";
import { EfbChart } from "./efbChart";
import type { EfbOther } from "./efbChart";
import { drawAssistantTablet } from "./assistantTablet";
import { MapTablet } from "./mapTablet";
import type { FlightMap } from "./flightMap";
import { AIRCRAFT_FILES } from "../../../lib/studio/flight/assets";
import { overGround } from "../../../lib/studio/flight/wind";
import { COCKPIT_LIGHTS, COCKPIT_SCREENS, LIGHTS_TEXTURE } from "../../../lib/studio/flight/cockpit";
import type { CockpitLight, CockpitLightName, CockpitScreen, ScreenTouch, TexturePart } from "../../../lib/studio/flight/cockpit";
import { EFB_HEIGHT, EFB_WIDTH } from "../../../lib/studio/flight/efb";
import {
  airTemperatures, baroOf, cabinOf, ecamOf, engineOf, fcuOf, flashOn, flightPlanPage, fuelFlowOf, gearLights, progressPage, utc,
} from "../../../lib/studio/flight/displays";
import { airportWorld } from "../../../lib/studio/flight/airportWorld";
import type { Telemetry } from "../../../lib/studio/flight/pilot";
import type { FlightStatus } from "../../../lib/studio/store";
import type { AircraftScreen } from "../../../layers/aircraftLayer";

/** The aircraft's weight, kg: the physics' own, which flies it at one weight throughout. */
const GROSS_WEIGHT_KG = 65_000;

/**
 * What the first officer's tablet shows: the map of the flight, as from
 * outside (mapTablet.ts), or the easter egg, a coding assistant at work
 * (assistantTablet.ts), put away for now.
 */
const FO_TABLET = "map" as "map" | "assistant";

/** How long the autopilot's loss is called out on the engine display, s. */
const AP_OFF_S = 3;

/** A canvas of the cockpit's: its size in pixels, how often it is redrawn (s, 0 for every frame), and when it last was. */
interface Sheet {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D | null;
  width: number;
  height: number;
  every: number;
  drawnAt: number;
  /** What was last drawn, where a sheet is redrawn only when that changes. */
  key: string;
  version: number;
}

/**
 * A canvas of the cockpit's. With `kept`, one the page keeps in its own
 * memory rather than the GPU's (`willReadFrequently`): Safari reads a canvas
 * back to send it to a texture, and waits for the GPU's process to do it.
 */
function sheet(width: number, height: number, every: number, kept = false): Sheet {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return { canvas, context: canvas.getContext("2d", { willReadFrequently: kept }), width, height, every, drawnAt: -Infinity, key: "", version: 0 };
}

type UvRect = [number, number, number, number];

type SheetName = "pfd" | "nd" | "upper" | "lower" | "isis" | "fcu" | "baro" | "mcduCaptain" | "mcduFo" | "efb" | "foEfb";

/** How often each is redrawn, s: 0 for every frame. */
const EVERY: Record<SheetName, number> = {
  pfd: 0, nd: 0, upper: 0.1, lower: 0.5, isis: 1 / 30, fcu: 0.2, baro: 1, mcduCaptain: 0.5, mcduFo: 0.5, efb: 0.25, foEfb: 0.125,
};
/** The same on a phone, where the screens are a finger's width and take turns, one a frame. */
const HANDHELD_EVERY: Record<SheetName, number> = {
  ...EVERY, pfd: 1 / 25, nd: 1 / 15, upper: 0.25, lower: 1, isis: 1 / 10, fcu: 0.25, efb: 0.5, foEfb: 0.25,
};

/** What the screens take of the flight besides the telemetry. */
export interface CockpitInputs {
  status: FlightStatus;
  /** The radar scan on the map, as scans are counted: seconds since 1970; null before one is. */
  scan: number | null;
  /** The brakes a hand sets on the flight deck (`Pilot.brakes`): the autobrake armed, the parking brake set. */
  brakes: { autobrake: boolean; parking: boolean };
  /** The radar's palette, for the weather ahead on the navigation display. */
  colormap: string;
  /** The radar's frames the map drapes on the ground (`Pilot.radarTiles`), which the navigation display's radar paints. */
  radarTiles: () => string[];
  /** Other aircraft heard of, for the tablet's map; none where not said. */
  others?: ReadonlyArray<EfbOther>;
  /** The map of the flight, for the first officer's tablet; a dark screen where not said. */
  map?: FlightMap;
}

/** The lights' picture: the rows of buttons unlit and lit in the model's texture, and a lit bar under them. */
const ROWS = { top: 0, height: 256, width: 832 };
const BAR = { top: 256, height: 16, width: 64 };

export class CockpitScreens {
  /** What the map draws: every screen and light, the same objects throughout, changed in place; the tablet with its `touch`. */
  readonly screens: Array<AircraftScreen & { touch?: ScreenTouch }> = [];
  private readonly sheets: Record<SheetName, Sheet>;
  private readonly turns: boolean;
  /** Of the sheets due this frame, the one longest overdue, where they take turns. */
  private next: { late: number; run: () => void } | null = null;
  /** The captain's tablet: its storm map, and what a hand has done on it. */
  private readonly efb = new EfbChart();
  /** The first officer's, with the map of the flight. */
  private readonly mapTablet = new MapTablet();
  /** The navigation display's weather radar: the map's rain round the aircraft, laid a few times a second at most. */
  private readonly radar = new WeatherRadar();
  private readonly atlas = sheet(ROWS.width, ROWS.height + BAR.height, Infinity);
  /** Each light's screens, and the parts of the lights' picture it shows lit and unlit (null: not drawn). */
  private readonly lights = new Map<CockpitLightName, { screens: AircraftScreen[]; lit: UvRect | null; unlit: UvRect | null }>();
  /** Each screen and light with the sheet it shows, whose version it takes. */
  private readonly bound: Array<[AircraftScreen, Sheet]> = [];
  /** The altitude the autopilot holds, caught as it is engaged, as the pilot takes it; null with it off. */
  private held: number | null = null;
  private autopilot = false;
  private autopilotLostAt = -Infinity;
  private fuelUsed = 0;
  private lastTime: number | null = null;
  private image: HTMLImageElement | null = null;
  private readonly reducedMotion = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  /** `turns`: the sheets take turns, one redrawn a frame, as on a phone. */
  constructor(turns = isHandheld()) {
    this.turns = turns;
    const every = turns ? HANDHELD_EVERY : EVERY;
    const make = (name: SheetName, width: number, height: number) => sheet(width, height, every[name], turns);
    this.sheets = {
      // The two that every flight had already, at their size.
      pfd: make("pfd", 320, 320),
      nd: make("nd", 320, 320),
      upper: make("upper", 320, 286),
      lower: make("lower", 320, 286),
      isis: make("isis", 160, 160),
      fcu: make("fcu", 860, 60),
      baro: make("baro", 132, 60),
      mcduCaptain: make("mcduCaptain", 288, 272),
      mcduFo: make("mcduFo", 288, 272),
      efb: make("efb", EFB_WIDTH, EFB_HEIGHT),
      foEfb: make("foEfb", EFB_WIDTH, EFB_HEIGHT),
    };
    const placed: Array<[CockpitScreen, SheetName]> = [
      ["pfd", "pfd"], ["nd", "nd"], ["foPfd", "pfd"], ["foNd", "nd"], ["upperEcam", "upper"], ["lowerEcam", "lower"],
      ["isis", "isis"], ["fcu", "fcu"], ["baroCaptain", "baro"], ["baroFo", "baro"], ["mcduCaptain", "mcduCaptain"], ["mcduFo", "mcduFo"],
    ];
    for (const [where, name] of placed) {
      const screen: AircraftScreen = { source: this.sheets[name].canvas, corners: COCKPIT_SCREENS[where], version: 0, opaque: true };
      this.screens.push(screen);
      this.bound.push([screen, this.sheets[name]]);
    }
    const tablet = { source: this.sheets.efb.canvas, corners: COCKPIT_SCREENS.efb, version: 0, opaque: true, touch: this.efb };
    const other = {
      source: this.sheets.foEfb.canvas, corners: COCKPIT_SCREENS.foEfb, version: 0, opaque: true, touch: FO_TABLET === "map" ? this.mapTablet : undefined,
    };
    this.screens.push(tablet, other);
    this.bound.push([tablet, this.sheets.efb], [other, this.sheets.foEfb]);
    const part = (rect: TexturePart | null): UvRect | null => rect && [
      rect[0] / this.atlas.width, (rect[1] - ROWS.top) / this.atlas.height, rect[2] / this.atlas.width, (rect[3] - ROWS.top) / this.atlas.height,
    ];
    const bar: UvRect = [0, BAR.top / this.atlas.height, BAR.width / this.atlas.width, (BAR.top + BAR.height) / this.atlas.height];
    for (const [name, lights] of Object.entries(COCKPIT_LIGHTS) as Array<[CockpitLightName, CockpitLight[]]>) {
      const lit = part(lights[0].lit) ?? bar;
      const unlit = part(lights[0].unlit);
      const screens: AircraftScreen[] = lights.map(({ corners }) => ({ source: this.atlas.canvas, corners, uv: unlit ?? lit, version: 0, hidden: true }));
      this.lights.set(name, { screens, lit, unlit });
      this.screens.push(...screens);
      for (const screen of screens) this.bound.push([screen, this.atlas]);
    }
    this.loadLights();
  }

  /** The lights' picture: the model's own lit buttons, and a bar drawn under them. */
  private loadLights(): void {
    if (typeof Image === "undefined") return;
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      const { context } = this.atlas;
      if (!context || this.image !== image) return;
      context.drawImage(image, 0, ROWS.top, ROWS.width, ROWS.height, 0, 0, ROWS.width, ROWS.height);
      drawBar(context, 0, BAR.top, BAR.width, BAR.height);
      this.atlas.version += 1;
    };
    this.image = image;
    image.src = `${AIRCRAFT_FILES.a320.base}${LIGHTS_TEXTURE}`;
  }

  /** Let go of the lights' picture as it loads, if the flight is over first; and of the tablet's basemap. */
  dispose(): void {
    if (this.image) this.image.onload = null;
    this.image = null;
    this.efb.dispose();
    this.radar.dispose();
  }

  /** Draw what is due this frame, from the telemetry. */
  draw(telemetry: Telemetry, inputs: CockpitInputs): void {
    const { state } = telemetry;
    const { status } = inputs;
    const now = Date.now();
    const dt = this.lastTime === null ? 0 : Math.max(0, telemetry.time - this.lastTime);
    this.lastTime = telemetry.time;
    const flow = fuelFlowOf(state.spool, state.altitude);
    const running = state.engines ?? [1, 1];
    // Of both engines, each burning as far as it runs.
    this.fuelUsed += (flow * dt * ((running[0] + running[1]) / 2)) / 3600;

    // The autopilot as the pilot has it: the altitude it holds, and its loss, unless to a cut back to the start.
    if (status.autopilot && !this.autopilot) this.held = state.altitude;
    if (!status.autopilot && this.autopilot) {
      this.held = null;
      if (telemetry.fade === 0) this.autopilotLostAt = telemetry.time;
    }
    this.autopilot = status.autopilot;

    const gear = (telemetry as { gear?: number }).gear ?? 0;
    const ecam = ecamOf({
      warnings: status.alarms, silenced: status.silenced, brake: telemetry.brake, throttle: state.throttle, turbulence: telemetry.turbulence,
      altitude: state.altitude, radarAltitude: telemetry.radarAltitude, gear,
      autopilotLost: telemetry.time - this.autopilotLostAt < AP_OFF_S,
      flaps: status.flaps, groundSpoilers: status.spoilers === "ground", reverse: status.reverse, alphaFloor: status.alphaFloor,
      thrustLocked: status.thrustLocked,
    });
    // With reduced motion, a flashing light is lit steadily.
    const flashing = this.reducedMotion || flashOn(telemetry.time);

    this.redraw("pfd", telemetry.time, (context, { width, height }) => drawPfd(context, width, height, telemetry, {
      autopilot: status.autopilot, warp: status.warp, recording: status.recording, brake: telemetry.brake,
      pullUp: status.warnings.includes("terrain"), windshear: status.warnings.includes("windshear"),
    }));
    this.redraw("nd", telemetry.time, (context, { width, height }) => {
      const radar = this.radar.update(state.lon, state.lat, ndArc(width, height).perNm, RINGS_NM[RINGS_NM.length - 1], inputs.radarTiles, now);
      drawNd(context, width, height, telemetry, status.clearSky, inputs.colormap, radar);
    });
    this.redraw("isis", telemetry.time, (context, { width }) => drawIsis(context, width, telemetry));

    const engines = running.map((runs) => engineOf(state.spool, state.throttle, state.tas, flow, runs)) as [EngineReadout, EngineReadout];
    // A warning's appearing, or its flash, is drawn at once, not at the page's next turn. Silenced, its title stops flashing with the light.
    const titleShown = flashing || !ecam.masterWarning;
    const upperKey = `${ecam.warnings.map((line) => line.text).join()}|${ecam.memo.map((line) => line.text + line.colour).join()}|${titleShown}`;
    this.redraw("upper", telemetry.time, (context, { width, height }) => (
      drawUpperEcam(context, width, height, engines, ecam.warnings, ecam.memo, titleShown)), { key: () => upperKey, urgent: true });

    const { sat, tat } = airTemperatures(state.altitude, telemetry.mach);
    const cabin = cabinOf(state.altitude, state.verticalSpeed);
    this.redraw("lower", telemetry.time, (context, { width, height }) => drawLowerEcam(context, width, height, {
      fuelUsed: [this.fuelUsed / 2, this.fuelUsed / 2], cabinAltitude: cabin.altitude, cabinVerticalSpeed: cabin.verticalSpeed,
      deltaP: cabin.deltaP, sat, tat, utc: utc(now), grossWeight: GROSS_WEIGHT_KG,
    }));

    this.readout("fcu", telemetry.time, () => fcuOf({
      ias: telemetry.ias, mach: telemetry.mach, heading: state.heading, altitude: state.altitude,
      verticalSpeed: state.verticalSpeed, held: this.held,
    }), drawFcu);
    this.readout("baro", telemetry.time, () => baroOf(state.altitude), drawBaro);

    const groundSpeed = telemetry.wind ? overGround(state, telemetry.wind).speed : state.tas * Math.cos((state.flightPath * Math.PI) / 180);
    // The pages count in milliseconds, the scans in seconds.
    const scan = inputs.scan === null ? null : inputs.scan * 1000;
    this.readout("mcduCaptain", telemetry.time, () => (
      flightPlanPage({ altitude: state.altitude, ias: telemetry.ias, target: telemetry.target, now, scan })), drawMcdu);
    this.readout("mcduFo", telemetry.time, () => (
      progressPage({ altitude: state.altitude, tas: state.tas, groundSpeed, mach: telemetry.mach, fuelUsed: this.fuelUsed })), drawMcdu);
    this.redraw("efb", telemetry.time, (context) => this.efb.draw(context, telemetry, { warp: status.warp, scan, now, others: inputs.others, airports: airportWorld.charted }), {
      key: () => String(this.efb.version), urgent: true,
    });
    if (FO_TABLET === "map") {
      const { map = null, others } = inputs;
      this.redraw("foEfb", telemetry.time, (context, { width, height }) => this.mapTablet.draw(context, width, height, map, telemetry, others), {
        key: () => `${this.mapTablet.version}/${map?.news}`, urgent: true,
      });
    } else {
      // On the wall clock, not the flight's: the first officer types no faster at four times the speed.
      this.redraw("foEfb", telemetry.time, (context, { width, height }) => drawAssistantTablet(context, width, height, now / 1000));
    }
    this.next?.run();
    this.next = null;

    // The lights: shown or not, nothing redrawn.
    const loaded = this.atlas.version > 0;
    const { unlocked, down } = gearLights(gear);
    this.light("masterWarning", ecam.masterWarning && flashing, loaded);
    this.light("masterCaution", ecam.masterCaution, loaded);
    this.light("pullUp", status.warnings.includes("terrain"), loaded);
    this.light("gearUnlocked", unlocked, loaded);
    this.light("gearDown", down, loaded);
    this.light("autopilot", status.autopilot, loaded);
    // No autothrust: the thrust is the reader's own, autopilot or not.
    this.light("autothrust", false, loaded);
    // The flight directors are on throughout, as they are in flight.
    this.light("flightDirector", true, loaded);
    this.light("terrainOnNd", status.warnings.includes("terrain"), loaded);
    // The autobrake: armed, and after a landing braking for as long as the aircraft has it do so.
    this.light("autoBrakeArmed", inputs.brakes.autobrake, loaded);
    this.light("autoBrakeDecel", inputs.brakes.autobrake && state.onGround && state.autobrake, loaded);
    for (const dark of ["gpwsFault", "autoLand", "autoBrake", "brakeFanHot", "engineFire", "atcMessage"] as const) this.light(dark, false, loaded);
    for (const [screen, drawn] of this.bound) screen.version = drawn.version;
  }

  /** A light on or off: its lit picture, or its unlit one over the model's own; one drawn here is not drawn when off. */
  private light(name: CockpitLightName, on: boolean, loaded: boolean): void {
    const light = this.lights.get(name);
    if (!light) return;
    const uv = on ? light.lit : light.unlit;
    for (const screen of light.screens) {
      screen.hidden = !loaded || uv === null;
      if (uv) screen.uv = uv;
    }
  }

  /** Redraw a sheet of numbers at its turn, if they have changed: what `read` gives, which is asked for only then. */
  private readout<T>(name: SheetName, time: number, read: () => T, paint: (context: CanvasRenderingContext2D, width: number, height: number, value: T) => void): void {
    let value: T;
    this.redraw(name, time, (context, { width, height }) => paint(context, width, height, value), { key: () => JSON.stringify(value = read()) });
  }

  /**
   * Redraw a sheet when it is due, every `every` seconds of its own. With a
   * `key`, what the sheet shows in short: redrawn at once when that changes
   * (`urgent`), or at its turn and then only if it changed. Where the sheets
   * take turns, one that is due waits for the end of the frame's drawing,
   * and is redrawn then if none is longer overdue.
   */
  private redraw(
    name: SheetName, time: number, paint: (context: CanvasRenderingContext2D, size: { width: number; height: number }) => void,
    { key, urgent = false }: { key?: () => string; urgent?: boolean } = {},
  ): void {
    const sheet = this.sheets[name];
    const { context } = sheet;
    const since = time - sheet.drawnAt;
    // A cut back to the start sets the flight's clock back too.
    const due = since >= sheet.every || since < 0;
    if (!context || (!due && !urgent)) return;
    const shown = key?.() ?? "";
    const changed = shown !== sheet.key;
    if (key && !changed && !(urgent && due)) {
      // Nothing new: looked at again at its next turn.
      if (due) sheet.drawnAt = time;
      return;
    }
    const run = () => {
      sheet.drawnAt = time;
      sheet.key = shown;
      paint(context, sheet);
      sheet.version += 1;
    };
    if (!this.turns || sheet.version === 0 || (urgent && changed)) {
      run();
      return;
    }
    const late = since < 0 ? Infinity : since / sheet.every;
    if (!this.next || late > this.next.late) this.next = { late, run };
  }
}
