/**
 * The flight's settings: what the reader has chosen to see while flying,
 * beyond what each flight's plan says, kept in this browser for every
 * flight after (components/studio/flight/FlightSettings.svelte shows them).
 *
 * A plan's choices (where to start, the storms marked, the radar on the
 * ground) belong to one flight and travel in its link. These are the
 * reader's own, the same on every flight, and a link does not carry them.
 */
import { writable } from "svelte/store";

export interface FlightSettings {
  /** Beams from the radars that saw a storm to its mark while it is looked into (radarRays.ts). */
  radarBeams: boolean;
  /** A scale of heights beside a storm that is cut open, with its echo tops flagged (stormScale.ts). */
  stormScale: boolean;
  /** The cloud a satellite measured where the radar saw none, as a deck under the radar's clouds (cloudCover.ts). */
  satelliteClouds: boolean;
  /** The sun where it stood when the radar looked, and the light it gives there, in place of one afternoon for every flight (light.ts). */
  realSun: boolean;
  /** The clouds' shadows on the ground, the water and the aircraft (layers/cloudShadow.ts). */
  cloudShadows: boolean;
  /** How loud the music plays, the menus' and the flight's, 0 to 1 of as loud as it is mixed (soundtrack.ts). */
  musicVolume: number;
  /** How loud the aircraft and the weather sound, the cockpit's alerts and calls with them, 0 to 1 (sound.ts). */
  soundVolume: number;
  /**
   * The clouds drawn finer: their edges marched in short steps and eaten by
   * fine billows (cloudscapeFine.ts). More work for the graphics card than
   * the sky without (cloudscape.ts), which is what switching it off gives.
   */
  fineClouds: boolean;
  /**
   * The real sun let set, and what comes after it: twilight, the moon and
   * the stars (night.ts). A trial; nothing without `realSun`.
   */
  realNight: boolean;
  /**
   * The aircraft carried by the weather models' wind at its height
   * (wind.ts), so that its track and speed over the ground are no longer
   * its heading and airspeed. A trial; no switch while no wind is to be had
   * (`REAL_WIND_OFFERED`).
   */
  realWind: boolean;
  /**
   * Sundogs left and right of a low sun, where the satellite sees an even
   * veil of ice round it. Nothing without `satelliteClouds`, whose veil
   * they are drawn in.
   */
  sundogs: boolean;
  /**
   * The aircraft's own lights once it is dark: the flight deck lit, the
   * navigation lights, the beacon and the strobes, the landing lights low
   * down, and the other aircraft's lights (aircraftLights.ts). A trial;
   * nothing without `realNight`.
   */
  aircraftLights: boolean;
  /**
   * Storms that act on the flight as they look: a heavy core's downburst
   * and its outflow along the ground, with the windshear warning; lightning
   * striking the aircraft; hail damaging it (outflow.ts, hazards.ts).
   */
  stormHazards: boolean;
  /**
   * The ground wet where the radar sees rain falling on it: darker, and
   * shining towards the sun or the moon (layers/wetGround.ts). A trial.
   */
  wetGround: boolean;
  /**
   * The aurora, where the K index of the hours flown puts it over the
   * horizon (aurora.ts). Off, with no switch, while there is no index to be
   * had (`AURORA_OFFERED`); and nothing without `realNight`.
   */
  aurora: boolean;
  /**
   * Shafts of sunlight and shadow fanning out through the haze from a sun
   * behind or at the edge of cloud (layers/sunRays.ts). A trial, as a first
   * flight has it.
   */
  sunRays: boolean;
  /**
   * Pouches hanging from the underside of a storm's anvil, mammatus
   * (cloudscapeFine.ts). A trial; nothing without `fineClouds`.
   */
  anvilPouches: boolean;
  /**
   * One puff's shadow on the next, and a brighter lining on thin edges
   * against the sun (cloudscapeFine.ts). A trial; nothing without `fineClouds`.
   */
  puffShadows: boolean;
  /**
   * Cloud edges torn into wisps close to the aircraft, where they were round
   * billows (cloudscapeFine.ts). Nothing without `fineClouds`.
   */
  cloudWisps: boolean;
  /**
   * What a strong storm has under its base, by rule: a shelf along its
   * leading edge, a lowered base under its strongest updraft, ragged scud,
   * and light rain that does not reach the ground (cloudscapeFine.ts).
   * Nothing without `fineClouds`.
   */
  stormAnatomy: boolean;
  /**
   * How many of the screen's points the flight is drawn with, each way: all
   * of them at 1, down to `RENDER_SCALE_LEAST`. The map's and the clouds'.
   */
  renderScale: number;
  /** How finely the clouds are marched, 1 down to `CLOUD_QUALITY_LEAST` of their usual steps. */
  cloudQuality: number;
  /** How wide the view is, from outside and at its widest from the seat: 0 to 1 over `FOV_RANGE` (`fovOf`). */
  fieldOfView: number;
  /** The most frames a second a flight is drawn at (framePace.ts): 30, 60, or as many as the screen shows. */
  frameLimit: FrameLimit;
  /**
   * The flight drawn less sharply while the machine cannot keep it moving,
   * and sharply again once it can (sharpness.ts). Off, it is drawn as the
   * settings above have it, however slowly.
   */
  autoQuality: boolean;
  /** What heights, speeds and distances are written in over the view: metres and kilometres, or a crew's feet, knots and nautical miles (units.ts). */
  units: UnitSystem;
  /** The names over the landscape: countries, regions and towns, summits, and airports. Off, the ground is as bare as from a real window. */
  placeNames: boolean;
}

/** What `units` can be. */
export const UNIT_SYSTEMS = ["metric", "aviation"] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

/** What `frameLimit` can be. */
export const FRAME_LIMITS = ["30", "60", "screen"] as const;
export type FrameLimit = (typeof FRAME_LIMITS)[number];
/** What a setting that is one of a few choices can be. */
const CHOICES: Partial<Record<keyof FlightSettings, readonly string[]>> = { frameLimit: FRAME_LIMITS, units: UNIT_SYSTEMS };

/** The least of the screen's points a flight is asked to be drawn with, each way, and the least of the clouds' steps. */
export const RENDER_SCALE_LEAST = 0.5;
export const CLOUD_QUALITY_LEAST = 0.4;
/** The narrowest and the widest view a flight can be set to, degrees. */
export const FOV_RANGE = [45, 90] as const;
/** The view's width as a setting has it, degrees. */
export const fovOf = (settings: Pick<FlightSettings, "fieldOfView">): number =>
  FOV_RANGE[0] + (FOV_RANGE[1] - FOV_RANGE[0]) * Math.min(1, Math.max(0, settings.fieldOfView));
/** And the frames a second its limit is, none for the screen's own. */
export const framesMost = (settings: Pick<FlightSettings, "frameLimit">): number =>
  settings.frameLimit === "screen" ? Infinity : Number(settings.frameLimit);

/** As a first flight has them. */
export const DEFAULT_SETTINGS: FlightSettings = {
  radarBeams: true, stormScale: true, satelliteClouds: true, realSun: true, cloudShadows: true, musicVolume: 1, soundVolume: 0.5, fineClouds: true,
  realNight: false, realWind: false, sundogs: true, aircraftLights: false, stormHazards: true,
  wetGround: false, aurora: false, sunRays: true, anvilPouches: false,
  puffShadows: false, cloudWisps: true, stormAnatomy: true,
  // A third of the way from 45 to 90 degrees is the 60 a flight has always had.
  renderScale: 1, cloudQuality: 1, fieldOfView: 1 / 3, frameLimit: "60", autoQuality: true, units: "metric", placeNames: true,
};

/** What the settings are kept under. */
export const SETTINGS_KEY = "meteoairSettings";

/**
 * The settings' version, kept with them. A setting whose first-flight
 * choice was changed for everyone names the version that did it: a value
 * kept before then is dropped once, for the new choice.
 */
export const SETTINGS_VERSION = 7;
const CHANGED_IN: Partial<Record<keyof FlightSettings, number>> = {
  cloudShadows: 2, satelliteClouds: 3, realSun: 3, fineClouds: 4, sunRays: 6, sundogs: 6, cloudWisps: 6, stormAnatomy: 6,
  stormHazards: 6, radarBeams: 6, soundVolume: 7,
};
/** What a volume was on a first flight before that: only one kept at it is dropped, since any other was chosen. */
const FORMER: Partial<FlightSettings> = { soundVolume: 1 };

/** The settings as they are kept, with their version. */
export function keptSettings(settings: FlightSettings): string {
  return JSON.stringify({ ...settings, version: SETTINGS_VERSION });
}

/**
 * The settings as they were kept: each one that was kept as it should be,
 * the rest as a first flight has them. A setting added since is as a first
 * flight has it, a volume out of range is held to it, a choice that is not one of its own is dropped, and
 * one that has been taken out is forgotten, and one kept before its
 * first-flight choice changed for everyone is as a first flight has it.
 */
export function readSettings(kept: string | null): FlightSettings {
  let parsed: unknown = null;
  try {
    parsed = kept === null ? null : JSON.parse(kept);
  } catch {
    parsed = null;
  }
  const settings = { ...DEFAULT_SETTINGS };
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return settings;
  const version = (parsed as Record<string, unknown>).version;
  const keptIn = typeof version === "number" && Number.isFinite(version) ? version : 1;
  for (const name of Object.keys(DEFAULT_SETTINGS) as Array<keyof FlightSettings>) {
    const value = (parsed as Record<string, unknown>)[name];
    if (keptIn < (CHANGED_IN[name] ?? 0) && (FORMER[name] === undefined || value === FORMER[name])) continue;
    const wanted = typeof DEFAULT_SETTINGS[name];
    if (wanted === "boolean" && typeof value === "boolean") (settings[name] as boolean) = value;
    else if (wanted === "number" && typeof value === "number" && Number.isFinite(value)) {
      (settings[name] as number) = Math.min(1, Math.max(0, value));
    } else if (wanted === "string" && typeof value === "string" && CHOICES[name]?.includes(value)) {
      (settings[name] as string) = value;
    }
  }
  return settings;
}

function stored(): FlightSettings {
  try {
    return readSettings(localStorage.getItem(SETTINGS_KEY));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export const flightSettings = writable<FlightSettings>(stored());

/** Change one setting, and keep it for the next flight. */
export function setFlightSetting<Name extends keyof FlightSettings>(name: Name, value: FlightSettings[Name]): void {
  change({ [name]: value });
}

/** Whether the flight's nights are dark: the real sun, and let set. */
export const nightShown = (settings: Pick<FlightSettings, "realSun" | "realNight">): boolean => settings.realSun && settings.realNight;

/** The real night on or off, in one go: on, with the real sun it is nothing without; off, that sun stays. */
export function setRealNight(on: boolean): void {
  change(on ? { realSun: true, realNight: true } : { realNight: false });
}

function change(changed: Partial<FlightSettings>): void {
  flightSettings.update((settings) => {
    const next = { ...settings, ...changed };
    try {
      localStorage.setItem(SETTINGS_KEY, keptSettings(next));
    } catch {
      // Storage blocked: for this visit only.
    }
    return next;
  });
}
