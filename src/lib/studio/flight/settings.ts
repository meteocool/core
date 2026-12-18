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
   * fine billows (cloudscape.ts). A trial, and more work for the graphics card.
   */
  fineClouds: boolean;
  /**
   * The real sun let set, and what comes after it: twilight, the moon and
   * the stars (night.ts). A trial, with no switch of its own yet; nothing
   * without `realSun`.
   */
  realNight: boolean;
  /**
   * The clouds drawn a quarter at a time, the rest from the frames before
   * (layers/rayWeave.ts): about a quarter of what they cost the graphics
   * card, and a cloud that has just come into view soft for a few frames.
   */
  reuseClouds: boolean;
  /**
   * The aircraft carried by the weather models' wind at its height
   * (wind.ts), so that its track and speed over the ground are no longer
   * its heading and airspeed. A trial, with no switch of its own yet.
   */
  realWind: boolean;
  /**
   * Sundogs left and right of a low sun, where the satellite sees an even
   * veil of ice round it. A trial, with no switch of its own yet.
   */
  sundogs: boolean;
  /**
   * The aircraft's own lights once it is dark: the flight deck lit, the
   * navigation lights, the beacon and the strobes, the landing lights low
   * down, and the other aircraft's lights (aircraftLights.ts). A trial,
   * with no switch of its own yet; nothing without `realNight`.
   */
  aircraftLights: boolean;
  /**
   * Storms that act on the flight as they look: a heavy core's downburst
   * and its outflow along the ground, with the windshear warning; lightning
   * striking the aircraft; hail damaging it (outflow.ts, hazards.ts). A
   * trial, with no switch of its own yet.
   */
  stormHazards: boolean;
  /**
   * The ground wet where the radar sees rain falling on it: darker, and
   * shining towards the sun or the moon (layers/wetGround.ts). A trial,
   * with no switch of its own yet.
   */
  wetGround: boolean;
  /**
   * The aurora, where the K index of the hours flown puts it over the
   * horizon (aurora.ts). A trial, with no switch of its own yet; nothing
   * without `realNight`.
   */
  aurora: boolean;
  /**
   * Shafts of sunlight and shadow fanning out through the haze from a sun
   * behind or at the edge of cloud (layers/sunRays.ts). A trial, with no
   * switch of its own yet.
   */
  sunRays: boolean;
  /**
   * The whole picture outside exposed as an eye adapts: opened up under a
   * storm's dark base, closed down over a sunlit deck, and eased to over a
   * second or two (layers/eyePass.ts). A trial, with no switch of its own yet.
   */
  eyeAdapts: boolean;
  /**
   * Pouches hanging from the underside of a storm's anvil, mammatus
   * (cloudscapeFine.ts). A trial, with no switch of its own yet; nothing
   * without `fineClouds`.
   */
  anvilPouches: boolean;
  /**
   * One puff's shadow on the next, and a brighter lining on thin edges
   * against the sun (cloudscapeFine.ts). A trial; nothing without `fineClouds`.
   */
  puffShadows: boolean;
  /**
   * Cloud edges torn into wisps close to the aircraft, where they were round
   * billows (cloudscapeFine.ts). A trial; nothing without `fineClouds`.
   */
  cloudWisps: boolean;
  /**
   * What a strong storm has under its base, by rule: a shelf along its
   * leading edge, a lowered base under its strongest updraft, ragged scud,
   * and light rain that does not reach the ground (cloudscapeFine.ts). A
   * trial; nothing without `fineClouds`.
   */
  stormAnatomy: boolean;
}

/** As a first flight has them. */
export const DEFAULT_SETTINGS: FlightSettings = {
  radarBeams: false, satelliteClouds: true, realSun: true, cloudShadows: true, musicVolume: 1, soundVolume: 1, fineClouds: false,
  realNight: false, reuseClouds: false, realWind: false, sundogs: false, aircraftLights: false, stormHazards: false,
  wetGround: false, aurora: false, sunRays: false, eyeAdapts: false, anvilPouches: false,
  puffShadows: false, cloudWisps: false, stormAnatomy: false,
};

/** What the settings are kept under. */
export const SETTINGS_KEY = "meteoairSettings";

/**
 * The settings' version, kept with them. A setting whose first-flight
 * choice was changed for everyone names the version that did it: a value
 * kept before then is dropped once, for the new choice.
 */
export const SETTINGS_VERSION = 3;
const CHANGED_IN: Partial<Record<keyof FlightSettings, number>> = { cloudShadows: 2, satelliteClouds: 3, realSun: 3 };

/** The settings as they are kept, with their version. */
export function keptSettings(settings: FlightSettings): string {
  return JSON.stringify({ ...settings, version: SETTINGS_VERSION });
}

/**
 * The settings as they were kept: each one that was kept as it should be,
 * the rest as a first flight has them. A setting added since is as a first
 * flight has it, a volume out of range is held to it, and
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
    if (keptIn < (CHANGED_IN[name] ?? 0)) continue;
    const value = (parsed as Record<string, unknown>)[name];
    const wanted = typeof DEFAULT_SETTINGS[name];
    if (wanted === "boolean" && typeof value === "boolean") (settings[name] as boolean) = value;
    else if (wanted === "number" && typeof value === "number" && Number.isFinite(value)) {
      (settings[name] as number) = Math.min(1, Math.max(0, value));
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
  flightSettings.update((settings) => {
    const next = { ...settings, [name]: value };
    try {
      localStorage.setItem(SETTINGS_KEY, keptSettings(next));
    } catch {
      // Storage blocked: for this visit only.
    }
    return next;
  });
}
