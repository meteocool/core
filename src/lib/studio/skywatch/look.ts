/**
 * Which way the eye looks in the view from the ground: a compass heading and
 * how far up, and nothing else. It does not move, lean or zoom.
 *
 * The look is turned by inputs (`LookInput`): each is handed a way to change
 * it and says when to. A drag and the keys are two (inputs.ts). A phone held
 * up to the sky would be a third, setting the look outright from how it is
 * held; none is made here, but nothing else would have to change for it.
 */
import { wrap180, wrap360 } from "../flight/geo";

export interface Look {
  /** Degrees clockwise from north, 0 to 360. */
  heading: number;
  /** Degrees over the horizon; under it below 0. */
  pitch: number;
}

/** As far down and up as the eye looks: its feet are no part of the sky, and straight up has no heading. */
export const PITCH_RANGE: readonly [number, number] = [-20, 85];
/** Where it looks on arriving with no storm to face: north, the horizon a fifth up the picture. */
export const FIRST_LOOK: Look = { heading: 0, pitch: 18 };

/** A change to the look: the look after, from the look before. */
export type LookChange = (look: Look) => Look;
/** Something that turns the look: told how, it does so until what it hands back is called. */
export type LookInput = (change: (to: LookChange) => void) => () => void;

/** A look as far round and up as asked, kept to where an eye can look. */
export const lookAt = (heading: number, pitch: number): Look => ({
  heading: wrap360(heading), pitch: Math.min(Math.max(pitch, PITCH_RANGE[0]), PITCH_RANGE[1]),
});

/** Turned by so many degrees to the right and up. */
export const turned = (by: { right?: number; up?: number }): LookChange => (look) => (
  lookAt(look.heading + (by.right ?? 0), look.pitch + (by.up ?? 0))
);

/**
 * Dragged by so many pixels: the sky goes with the finger, so the look goes
 * the other way, by as much of the lens as the drag is of the picture's
 * height. Looking up, the same drag across turns the heading further, as
 * the sky under the finger asks; not without end, near straight up.
 */
export const dragged = (dx: number, dy: number, fov: number, height: number): LookChange => (look) => {
  const perPixel = fov / Math.max(height, 1);
  const across = Math.max(Math.cos((look.pitch * Math.PI) / 180), 0.35);
  return lookAt(look.heading - (dx * perPixel) / across, look.pitch + dy * perPixel);
};

/** A key's step, degrees, and the larger one with Shift. */
export const KEY_STEP = 5;
export const KEY_STEP_LARGE = 20;

/** What a key does to the look: the arrows turn it, Home looks north along the horizon. Null for any other key. */
export function keyed(key: string, large = false): LookChange | null {
  const step = large ? KEY_STEP_LARGE : KEY_STEP;
  switch (key) {
    case "ArrowLeft": return turned({ right: -step });
    case "ArrowRight": return turned({ right: step });
    case "ArrowUp": return turned({ up: step });
    case "ArrowDown": return turned({ up: -step });
    case "Home": return () => FIRST_LOOK;
    default: return null;
  }
}

/**
 * Towards something `bearing` round and `elevation` up: the heading on it,
 * and no higher than brings it a third up the picture, so that the horizon
 * under a storm stays in it.
 */
export const towards = (bearing: number, elevation: number, fov: number): LookChange => () => (
  lookAt(bearing, Math.max(FIRST_LOOK.pitch, elevation - fov / 6))
);

/** A share of the way from one look to another, the short way round. */
export const between = (from: Look, to: Look, share: number): Look => (
  lookAt(from.heading + wrap180(to.heading - from.heading) * share, from.pitch + (to.pitch - from.pitch) * share)
);

/** The eight points of the compass, clockwise from north, as the strings are keyed. */
export const COMPASS_POINTS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const;
export type CompassPoint = (typeof COMPASS_POINTS)[number];

/** The point of the compass a bearing is nearest. */
export const compassPoint = (bearing: number): CompassPoint => COMPASS_POINTS[Math.round(wrap360(bearing) / 45) % 8];
