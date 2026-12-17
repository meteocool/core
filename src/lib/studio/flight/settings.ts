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
   * fine billows (cloudscape.ts). A trial, with no switch of its own yet.
   */
  fineClouds: boolean;
  /**
   * The real sun let set, and what comes after it: twilight, the moon and
   * the stars (night.ts). A trial, with no switch of its own yet; nothing
   * without `realSun`.
   */
  realNight: boolean;
  /**
   * The fine clouds drawn a quarter at a time, the rest from the frames
   * before (layers/rayWeave.ts). A trial, with no switch of its own yet;
   * nothing without `fineClouds`.
   */
  reuseClouds: boolean;
}

/** As a first flight has them. */
export const DEFAULT_SETTINGS: FlightSettings = {
  radarBeams: false, satelliteClouds: false, realSun: false, cloudShadows: false, musicVolume: 1, soundVolume: 1, fineClouds: false,
  realNight: false, reuseClouds: false,
};

/** What the settings are kept under. */
export const SETTINGS_KEY = "meteoairSettings";

/**
 * The settings as they were kept: each one that was kept as it should be,
 * the rest as a first flight has them. A setting added since is as a first
 * flight has it, a volume out of range is held to it, and
 * one that has been taken out is forgotten.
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
  for (const name of Object.keys(DEFAULT_SETTINGS) as Array<keyof FlightSettings>) {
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
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // Storage blocked: for this visit only.
    }
    return next;
  });
}
