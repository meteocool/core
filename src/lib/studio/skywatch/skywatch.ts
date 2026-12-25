/**
 * The view from the ground: the reader stood at a place on the 3D map, an
 * eye's height over its ground, looking round the sky as the radars, the
 * satellite and the lightning network last had it.
 *
 * A flight with the camera on the ground, and none of the flight: the map
 * is put into the same free camera and the same sky (`Stage.setFlying`),
 * with the same storms, cloud deck, light and lightning (lib/studio/flight),
 * and there is no aircraft, nothing to fly, and no sound. The eye stays
 * where it is and turns (look.ts).
 *
 * Unlike a flight, the picture is drawn to be measured against: heights as
 * they are, not half as tall again as the 3D map has them, and the far
 * storms lower by the earth's curve (`Stage.setTrueHeights`, sightline.ts),
 * so that a storm stands where it would be seen, beside a sun, a moon and
 * stars that are placed where they stand. What is drawn between the radar's
 * echo and the satellite's tops (the shapes of the clouds, their bases, the
 * light on them) is a rendering, as it is in a flight, and the horizon is
 * the bare ground's: no houses, no trees.
 *
 * Each frame: the eye on its ground (stand.ts), the camera where it looks,
 * the weather past the eye. Now and then (`slow`): the storms there are and
 * their tops, the strikes since, the sun, the cloud base and the cloud
 * deck. What changes with those is told to whoever listens (`onFrame`,
 * `status`); components/skywatch/Skywatch.svelte draws it.
 */
import { get, writable } from "svelte/store";
import type { Readable } from "svelte/store";
import { archiveStep, cloudStyle, cloudsTime, peelLevel, peelManual } from "../../../stores";
import type { CloudStyle } from "../../cloudStyle";
import { isHandheld } from "../../gpuBudget";
import { VERTICAL_SCALE } from "../../../layers/terrain";
import type { Bolt } from "../../../layers/weatherPass";
import type { Stage } from "../director";
import { studioFlying, studioFov } from "../store";
import { baseMoved, USUAL_BASE_KM } from "../flight/cloudBase";
import { CloudCover } from "../flight/cloudCover";
import { FramePace } from "../flight/framePace";
import { bearingDeg, distanceM } from "../flight/geo";
import { flightLight, PAINTED_LIGHT, SUN_STEP } from "../flight/light";
import {
  boltBrightness, boltPaths, boltThickness, buriedOf, CHARGE_ABOVE_BASE_M, FLASH_S, flicker, glare, leaderReach, nearEye,
} from "../flight/lightning";
import { coresOf, flatOffset } from "../flight/marks";
import type { StormMark } from "../flight/marks";
import { nightLightOf } from "../flight/night";
import { CLOUD_QUALITY_LEAST, flightSettings, framesMost, RENDER_SCALE_LEAST } from "../flight/settings";
import { Sharpness } from "../flight/sharpness";
import { cloudBaseAt } from "../flight/stationAir";
import { sunApart } from "../flight/sun";
import type { SunPlace } from "../flight/sun";
import { skyTime, sunNow } from "../flight/sunNow";
import { cockpitEye } from "../flight/view";
import type { Vec3 } from "../flight/view";
import { rainOf } from "../flight/weather";
import { between, FIRST_LOOK, towards } from "./look";
import type { Look, LookChange, LookInput } from "./look";
import { sunkFrom } from "./sightline";
import type { Standpoint } from "./sightline";
import { marksAround, skyStorms } from "./skyMarks";
import type { SkyStorms } from "./skyMarks";
import { coarse } from "./spot";
import type { Spot } from "./spot";
import { EYE_M, eyeAltitude, footing, minutesOld } from "./stand";
import { skywatchSupport } from "./support";
import { highestTop } from "./tops";
import type { Top } from "./tops";

/** The storm style the sky is drawn in: white cloud, as it is seen. */
const SKY_STYLE: CloudStyle = "sky";

/** The lens, degrees up and down: a wide one, and a wider one on a screen held upright, which is narrow. */
export const LENS = { wide: 60, upright: 78 } as const;

/** How often what need not be asked every frame is asked, seconds. */
const SLOW_S = 0.25;
/** How often the cloud base is asked for again, seconds. */
const BASE_S = 120;
/** How far round the eye lightning is looked for, km; and how long ago a strike still counts as lately, ms. */
export const LIGHTNING_KM = 110;
export const LATELY_MS = 10 * 60_000;
/** A strike's bolt is drawn no further off than this, km: beyond, its light in the cloud alone. */
const BOLT_KM = 60;
/** How often a storm's top is read again, seconds: one found, and one not found yet. */
const TOP_AGAIN_S = 20;
const TOP_RETRY_S = 2;
/** For how long after arriving the eye still turns to the nearest storm by itself, seconds; see `face`. */
const FACE_WITHIN_S = 8;
/** How fast rain falls, m/s. */
const FALL_M_S = 7;
/** How long a look asked for (`lookTo`) takes to get there, seconds. */
const TURN_S = 0.6;
/** How long the ground under the eye is waited for before the view is shown without it, seconds. */
const GROUND_WAIT_S = 6;
/** And how long a ground at sea level is doubted, seconds: see `stand`. */
const SEA_WAIT_S = 4;
/** From where the ground is looked for before the eye stands on it: metres above the sea, and degrees down. */
const SURVEY_M = 5000;
const SURVEY_PITCH = -70;
/** A label's room in the picture, CSS pixels across and down; and how many there are at most, on a wide screen and a narrow one. */
const LABEL_ROOM: readonly [number, number] = [132, 54];
const LABELS_MOST = { wide: 6, narrow: 4 };

/**
 * A phone's or a tablet's sharpness: where it begins, and what it gives up
 * for smooth frames (flight/sharpness.ts). As a flight has them: the picture
 * is the same one.
 */
const HANDHELD_STOPS = [0.45, 0.3, 0.2] as const;
const HANDHELD_START = HANDHELD_STOPS[1];
/** The sharpness the last view settled at, for the next one on this machine. */
let settledQuality: number = isHandheld() ? HANDHELD_START : 1;

const prefersReducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The eye, level and facing north: the frame its look and the weather round it are given in. */
const LEVEL = { heading: 0, pitch: 0, roll: 0 } as const;

/** What of the view changes now and then, for what is written over it. */
export interface SkywatchStatus {
  /** Whether the eye is stood on its ground: not while the map has no ground there yet. */
  standing: boolean;
  /** The radar scan the storms are drawn from, unix seconds, and how many minutes old it is; null before the first. */
  scan: number | null;
  minutesOld: number | null;
  /** Whether that is a past moment the reader opened, not the newest there is. */
  past: boolean;
  /** How many storms stand over the horizon, how many are within reach under it, and the nearest over it. */
  over: number;
  under: number;
  nearest: { bearing: number; elevation: number; km: number } | null;
  /** Whether the list of storms has been looked at: before that, none is not yet "none". */
  looked: boolean;
  /** Lightning strikes within `LIGHTNING_KM` in the last `LATELY_MS`. */
  strikes: number;
  /** The sun, and the moon where it is up, as they stand over the place at the scan's time. */
  sun: SunPlace;
  moon: { elevation: number; azimuth: number; lit: number } | null;
  /** Whether the radar has rain falling on the place. */
  raining: boolean;
}

/** What changes every frame. */
export interface SkywatchFrame {
  look: Look;
  /** The lens, degrees up and down. */
  fov: number;
  storms: SkyStorms;
}

export class Skywatch {
  /** Where the eye looks. */
  private look: Look = FIRST_LOOK;
  /** A look being turned to, and how far along, 0 to 1; null when none is. */
  private turning: { from: Look; to: Look; share: number } | null = null;
  private readonly inputs: Array<() => void> = [];
  /** The eye's height, true metres above the sea; null until the map has the ground there. */
  private altitude: number | null = null;
  private fov: number = LENS.wide;
  private frame: number | null = null;
  private last: number | null = null;
  private time = 0;
  private slowAt = -Infinity;
  private baseAt = -Infinity;
  private baseKm = USUAL_BASE_KM;
  private baseFound = false;
  private stopped = false;
  private readonly reducedMotion = prefersReducedMotion();
  private sharpness = new Sharpness(settledQuality, isHandheld() ? HANDHELD_STOPS : []);
  private autoQuality = true;
  private readonly pace = new FramePace();
  private satelliteClouds = true;
  private cloudShadows = true;
  /** The sky drawn, as the settings that choose it say; see `Stage.resky`. */
  private skyChosen: string | null = null;
  /** The sun the light was last made for. */
  private litBy: SunPlace | null = null;
  private marked: StormMark[] = [];
  /** Whether the eye has been turned to something yet: by the reader, or to the nearest storm on arriving; see `face`. */
  private faced = false;
  /** The storms' tops as last read, by mark and scan, and when, seconds into the view; see `topped`. */
  private readonly tops = new Map<string, { at: number; top: Top | null }>();
  /** Lightning under way: where, when it began (seconds into the view), and what its shape is made from. */
  private flashes: Array<{ lon: number; lat: number; born: number; seed: number }> = [];
  /** The strikes already seen, by when each struck. Null before the first look, which only learns what is there. */
  private struck: Set<number> | null = null;
  private rain = 0;
  /** How far the rain has fallen past the eye, metres down. */
  private fallen = 0;
  private readonly cloudCover = new CloudCover((deck) => this.stage.setCloudDeck(deck));
  private unsubscribeSettings: (() => void) | null = null;
  private readonly listeners = new Set<(frame: SkywatchFrame) => void>();
  private readonly shown = writable<SkywatchStatus>({
    standing: false, scan: null, minutesOld: null, past: false, over: 0, under: 0, nearest: null, looked: false, strikes: 0,
    sun: { elevation: 0, azimuth: 0 }, moon: null, raining: false,
  });
  /** What the map was drawn with before, to put back. */
  private readonly before = { style: get(cloudStyle), manual: get(peelManual), peel: get(peelLevel), fov: get(studioFov), scan: get(cloudsTime).shown };

  /** What is written over the view, as it changes. */
  readonly status: Readable<SkywatchStatus> = { subscribe: this.shown.subscribe };

  /**
   * Where the map is told the view is, and where the eye stands from there,
   * true metres. The map keeps the place it is told (its storms are chosen
   * round it, and its camera comes down by it when the view ends, where the
   * address can follow it), so it is told the middle of the cell the place
   * is in (spot.ts), and the eye is stood off that to where the reader is.
   */
  private readonly told: Spot;
  private readonly from: { north: number; east: number };

  constructor(private readonly stage: Stage, private readonly spot: Spot) {
    this.told = coarse(spot);
    const [away, bearing] = [distanceM(this.told.lon, this.told.lat, spot.lon, spot.lat), bearingDeg(this.told.lon, this.told.lat, spot.lon, spot.lat)];
    this.from = { north: away * Math.cos((bearing * Math.PI) / 180), east: away * Math.sin((bearing * Math.PI) / 180) };
  }

  /** Stand the reader there: the map into its free camera and its sky, and the loop running. */
  start(): void {
    this.stage.setTrueHeights(this.spot, sunkFrom(this.spot));
    this.relight();
    this.stage.setFlying(true, skywatchSupport());
    // The ground as it is, not the radar's colours on it: this is a sky to look at.
    this.stage.setRadarOnGround(false);
    this.stage.setAircraft(null);
    this.stage.setFlightQuality(this.sharpness.quality);
    this.stage.blendScans(null);
    if (this.before.scan !== null) void this.stage.stageScan(null);
    cloudStyle.set(SKY_STYLE);
    peelManual.set(true);
    peelLevel.set(0);
    studioFlying.set(true);
    this.unsubscribeSettings = flightSettings.subscribe((settings) => {
      this.satelliteClouds = settings.satelliteClouds;
      if (!settings.satelliteClouds) this.cloudCover.rest();
      this.stage.setFlightRender(Math.max(settings.renderScale, RENDER_SCALE_LEAST), Math.max(settings.cloudQuality, CLOUD_QUALITY_LEAST));
      this.pace.most = framesMost(settings);
      if (settings.autoQuality !== this.autoQuality) {
        this.autoQuality = settings.autoQuality;
        if (!this.autoQuality) this.sharpen(1);
      }
      this.sharpness.most = this.pace.most;
      const sky = [settings.fineClouds, settings.puffShadows, settings.cloudWisps, settings.stormAnatomy].join();
      if (this.skyChosen !== null && sky !== this.skyChosen) this.stage.resky();
      this.skyChosen = sky;
      if (settings.cloudShadows !== this.cloudShadows) {
        this.cloudShadows = settings.cloudShadows;
        this.relight();
      }
    });
    this.place();
    this.frame = requestAnimationFrame((now) => this.run(now));
    // While developing, within reach of the console and the tests.
    if (import.meta.env?.DEV) (window as unknown as { skywatch?: Skywatch }).skywatch = this;
  }

  /** Leave: the map out of the view as it went in, but for where its camera is, which is whoever asked for the view's to put back. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    settledQuality = this.sharpness.quality;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    for (const off of this.inputs.splice(0)) off();
    this.unsubscribeSettings?.();
    this.unsubscribeSettings = null;
    this.cloudCover.stop();
    this.stage.setFlightWeather(null);
    this.stage.setFlying(false);
    flightLight.now = PAINTED_LIGHT;
    studioFlying.set(false);
    studioFov.set(this.before.fov);
    if (this.before.scan !== null) void this.stage.stageScan(this.before.scan);
    cloudStyle.set(this.before.style);
    peelManual.set(this.before.manual);
    peelLevel.set(this.before.peel);
    this.listeners.clear();
    if (import.meta.env?.DEV) delete (window as unknown as { skywatch?: Skywatch }).skywatch;
  }

  /** Have `input` turn the look from now until the view ends (look.ts). */
  watch(input: LookInput): void {
    this.inputs.push(input((change) => this.turn(change)));
  }

  /** Turn the look at once: what an input does. A look being turned to is let go. */
  turn(change: LookChange): void {
    this.turning = null;
    this.faced = true;
    this.look = change(this.look);
  }

  /** Turn the look there over a moment; at once for a reader who asked for less motion. */
  lookTo(change: LookChange): void {
    this.faced = true;
    const to = change(this.look);
    if (this.reducedMotion) this.look = to;
    else this.turning = { from: this.look, to, share: 0 };
  }

  /** Told each frame what it shows; returns how to stop. */
  onFrame(listener: (frame: SkywatchFrame) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The lens now, degrees up and down. */
  lens(): number {
    return this.fov;
  }

  /** Where the eye is, once it stands: for the tests, and whoever measures the picture. */
  standpoint(): Standpoint | null {
    return this.altitude === null ? null : { ...this.spot, altitude: this.altitude };
  }

  /** The frame as it would be told now. */
  snapshot(): SkywatchFrame {
    return this.seen();
  }

  /** A frame, and only then the next one asked for: after the map's, so that the map is drawn first in every one (see the flight's, pilot.ts). */
  private run(now: number): void {
    try {
      this.tick(now);
    } finally {
      if (this.frame !== null) this.frame = requestAnimationFrame((next) => this.run(next));
    }
  }

  private tick(now: number): void {
    if (!this.pace.draws(now)) return;
    const elapsed = this.last === null ? 0 : (now - this.last) / 1000;
    this.last = now;
    // A hidden tab draws nothing, and its time away is none of the view's.
    if (typeof document !== "undefined" && document.hidden) return;
    const quality = this.sharpness.frame(elapsed);
    if (quality !== null && this.autoQuality) this.sharpen(quality);
    const dt = Math.min(elapsed, 0.1);
    this.time += dt;
    if (this.turning) {
      const share = Math.min(1, this.turning.share + dt / TURN_S);
      // Eased out: quick away, slow to arrive.
      this.look = between(this.turning.from, this.turning.to, 1 - (1 - share) ** 3);
      this.turning = share >= 1 ? null : { ...this.turning, share };
    }
    this.fallen = (this.fallen + FALL_M_S * dt) % 10_000;
    this.stand();
    if (this.time - this.slowAt >= SLOW_S) this.slow();
    this.place();
    const frame = this.seen();
    for (const listener of this.listeners) listener(frame);
  }

  private sharpen(quality: number): void {
    this.stage.setFlightQuality(quality);
  }

  /** The eye on its ground, as the map has it now: finer tiles raise or lower it. Shown without one if none comes. */
  private stand(): void {
    const ground = footing(this.spot).map(([lon, lat]) => this.stage.groundElevation(lon, lat));
    // Ground the map has not loaded answers as the sea does, with 0: believed at first only after a while, and never again once the eye stands on a hill.
    const flat = ground.every((height) => height === null || height === 0);
    if (flat && (this.altitude === null ? this.time < (ground.includes(0) ? SEA_WAIT_S : GROUND_WAIT_S) : this.altitude > EYE_M)) return;
    const altitude = eyeAltitude(ground) ?? eyeAltitude([0]);
    if (altitude === null) return;
    const first = this.altitude === null;
    this.altitude = altitude;
    if (first) this.shown.update((status) => ({ ...status, standing: true }));
  }

  /** What an eye there sees of the storms, looking as it does. */
  private seen(): SkywatchFrame {
    const canvas = this.stage.canvas();
    const [width, height] = [canvas?.clientWidth || 1, canvas?.clientHeight || 1];
    const eye: Standpoint = { ...this.spot, altitude: this.altitude ?? 0 };
    const storms = skyStorms(this.marked, eye, this.look, {
      fov: this.fov, width, height, room: LABEL_ROOM, most: width < 600 ? LABELS_MOST.narrow : LABELS_MOST.wide,
    });
    return { look: this.look, fov: this.fov, storms };
  }

  /** The camera where the eye is and looks, and the weather past it: one frame. */
  private place(): void {
    const canvas = this.stage.canvas();
    const upright = canvas ? canvas.clientHeight > canvas.clientWidth : false;
    this.fov = upright ? LENS.upright : LENS.wide;
    if (get(studioFov) !== this.fov) studioFov.set(this.fov);
    // Until the ground is known the eye is held high over the place, looking down at it: the map loads what is looked at, and the picture is behind the curtain.
    const altitude = this.altitude ?? SURVEY_M;
    const eye = cockpitEye(LEVEL, { yaw: this.look.heading, pitch: this.altitude === null ? SURVEY_PITCH : this.look.pitch }, [0, 0, 0]);
    this.stage.setFlightCamera({ ...this.told, altitude, ...LEVEL }, { ...eye, ...this.from });
    // The clouds drift and well up as a flight's do; not for a reader who asked for less motion.
    this.stage.moveCloudDeck(this.reducedMotion ? 0 : this.time);
    const lightning = this.lightning(altitude);
    this.stage.setFlightWeather({
      modelView: eye.modelView, fov: this.fov, eye: eye.at,
      // Rain comes straight down past an eye that stands still.
      travel: [0, 0, this.fallen], air: [0, 0, FALL_M_S],
      rain: this.reducedMotion ? 0 : this.rain, hail: 0, ice: 0, wisps: 0,
      bolts: this.reducedMotion ? [] : lightning.bolts,
      outside: false, shreds: 0, veil: 0,
      flash: this.reducedMotion ? 0 : lightning.glare,
      trails: { from: [], strength: 0, tint: [1, 1, 1] },
    }, this.reducedMotion ? null : lightning.glow);
  }

  /** What need not be asked every frame. */
  private slow(): void {
    this.slowAt = this.time;
    const { lon, lat } = this.spot;
    if (this.time - this.baseAt >= BASE_S) this.findBase();
    if (this.satelliteClouds) this.cloudCover.near(lon, lat, this.time);
    const sun = sunNow(lon, lat);
    if (!this.litBy || sunApart(this.litBy, sun) >= SUN_STEP) this.relight();
    const cells = this.stage.trackedCells();
    const cores = coresOf(this.stage.stormTiles());
    this.marked = marksAround(cells, cores, lon, lat).map((mark) => this.topped(mark));
    // Rain on the place: the echo a little over the ground, which is as low as the radars see.
    const ground = (this.altitude ?? 0) + 300;
    this.rain = rainOf(this.stage.reflectivityAt(lon, lat, ground));
    const strikes = this.lookForLightning();
    const { storms } = this.seen();
    this.face(storms);
    const light = flightLight.now.night;
    const moon = light?.moon ? { elevation: light.moon.place.elevation, azimuth: light.moon.place.azimuth, lit: light.moon.place.lit } : null;
    const { shown, newest } = get(cloudsTime);
    const scan = shown ?? newest;
    const past = get(archiveStep) !== null;
    this.shown.set({
      standing: this.altitude !== null,
      scan,
      minutesOld: past ? null : minutesOld(scan, Date.now()),
      past,
      over: storms.over,
      under: storms.under,
      nearest: storms.nearest && { ...storms.nearest.sight },
      // The list is the map's, and comes in over its first seconds.
      looked: this.time > 2 || this.marked.length > 0,
      strikes,
      sun,
      moon,
      raining: this.rain > 0,
    });
  }

  /**
   * Arriving, the eye faces the nearest storm, if there is one to face: once,
   * within the first seconds, in which the map's list of them comes in, and
   * not once the reader has looked somewhere themselves. Behind the curtain
   * while that is still down, and turned to after.
   */
  private face(storms: SkyStorms): void {
    if (this.faced) return;
    if (this.time > FACE_WITHIN_S) this.faced = true;
    if (this.faced || !storms.nearest) return;
    const to = towards(storms.nearest.sight.bearing, storms.nearest.sight.elevation, this.fov);
    if (this.altitude === null) this.look = to(this.look);
    else this.lookTo(to);
    this.faced = true;
  }

  /**
   * A mark with its storm's top, and standing where that is (tops.ts): read
   * from the volumes held, which come in over the first seconds and finer
   * after, so asked again now and then, sooner where there was none to find.
   */
  private topped(mark: StormMark): StormMark {
    if (mark.top !== null) return mark;
    const key = `${mark.lon.toFixed(3)},${mark.lat.toFixed(3)},${get(cloudsTime).shown ?? get(cloudsTime).newest}`;
    let known = this.tops.get(key);
    if (!known || this.time - known.at > (known.top ? TOP_AGAIN_S : TOP_RETRY_S)) {
      known = { at: this.time, top: highestTop((lon, lat, altitude) => this.stage.reflectivityAt(lon, lat, altitude), mark.lon, mark.lat) };
      if (this.tops.size > 200) this.tops.clear();
      this.tops.set(key, known);
    }
    return known.top ? { ...mark, ...known.top } : mark;
  }

  /** Ask the weather stations where the clouds begin, and have them drawn from there; the usual base where they do not say. */
  private findBase(): void {
    this.baseAt = this.time;
    void cloudBaseAt(this.spot.lon, this.spot.lat).then((base) => {
      if (this.stopped) return;
      const km = base?.km ?? USUAL_BASE_KM;
      if (this.baseFound && !baseMoved(this.baseKm, km)) return;
      this.baseFound = true;
      this.baseKm = km;
      this.stage.setCloudBase(this.baseKm);
    });
  }

  /** The light of the place at the scan's time: its sun, and with that down its twilight, moon and stars. */
  private relight(): void {
    const { lon, lat } = this.spot;
    this.litBy = sunNow(lon, lat);
    flightLight.now = { ...nightLightOf(this.litBy, lon, lat, skyTime()), litGround: true, shadows: this.cloudShadows };
    this.stage.relight();
  }

  /**
   * The strikes the lightning network has had round the place: each new one
   * a flash, and how many there were lately. Only what was measured: a
   * flash that never left its cloud is in no list, and none is made up.
   */
  private lookForLightning(): number {
    const { lon, lat } = this.spot;
    const strikes = this.stage.strikesNear(lon, lat, LIGHTNING_KM, 0);
    const known = this.struck;
    this.struck = new Set(strikes.map((strike) => strike.at));
    for (const strike of known ? strikes.filter(({ at }) => !known.has(at)).slice(-3) : []) {
      if (this.flashes.length >= 4) this.flashes.shift();
      this.flashes.push({ lon: strike.lon, lat: strike.lat, born: this.time, seed: strike.at % 100_000 });
    }
    // "Lately" by the moment the map shows: a past window's strikes are not from now.
    const step = get(archiveStep);
    const until = step === null ? Date.now() : step * 1000;
    return strikes.filter((strike) => strike.at <= until && strike.at > until - LATELY_MS).length;
  }

  /** The strikes flashing now, as the weather's pass draws them: each a bolt from the charge down to the ground, and a light in its cloud. */
  private lightning(altitude: number): { bolts: Bolt[]; glow: { lon: number; lat: number; km: number; brightness: number } | null; glare: number } {
    this.flashes = this.flashes.filter((flash) => this.time - flash.born < FLASH_S);
    const bolts: Bolt[] = [];
    let glow: { lon: number; lat: number; km: number; brightness: number } | null = null;
    let onEye = 0;
    for (const flash of this.flashes) {
      const age = this.time - flash.born;
      const brightness = flicker(age);
      if (brightness <= 0.01) continue;
      const [north, east] = flatOffset(this.spot.lon, this.spot.lat, flash.lon, flash.lat);
      const away = Math.hypot(north, east);
      onEye = Math.max(onEye, brightness * glare(away));
      if (!glow || brightness > glow.brightness) glow = { lon: flash.lon, lat: flash.lat, km: this.baseKm + 3.5, brightness };
      if (away > BOLT_KM * 1000) continue;
      const top = this.baseKm * 1000 + CHARGE_ABOVE_BASE_M;
      const eye: Vec3 = [-east, -north, altitude];
      for (const path of boltPaths(flash.seed, top, "ground").map((whole) => nearEye(whole, eye, flash.seed))) {
        bolts.push({
          brightness: brightness * boltBrightness(away, "ground"),
          // North, east and down of the eye, as heights are drawn.
          points: path.points.map(([pe, pn, up]): Vec3 => [north + pn, east + pe, -(up - altitude) * VERTICAL_SCALE]),
          along: path.along,
          generation: path.generation,
          taper: path.taper,
          buried: buriedOf(path.points.map((point) => point[2]), this.baseKm * 1000, "ground"),
          reveal: leaderReach(age),
          thickness: boltThickness(away, "ground"),
        });
      }
    }
    return { bolts, glow, glare: onEye };
  }
}
