/**
 * The storms named in the view from the ground: a small label at the top of
 * each one in the picture, saying how far off it is, which way, and how
 * high it reaches.
 *
 * Which storms there are to name is the flight's (flight/marks.ts): the
 * cells the radar network tracks, and the cores of the volumes elsewhere.
 * Here, what an eye on the ground has of each: where its top truly stands
 * (sightline.ts `sightOf`), which is what the label says, and where the
 * picture has it, which is where the label goes. One whose top is under the
 * horizon is not named, however strong: it cannot be seen. Nor is one where
 * a nearer storm's label already is.
 *
 * And the nearest of them all, in the picture or not, for the view to say
 * which way to turn; and how many there are, for it to say that there are none.
 */
import { seenFrom } from "../flight/view";
import { marksNear } from "../flight/marks";
import type { StormMark } from "../flight/marks";
import type { Look } from "./look";
import { curveDropM, drawnOffset, sightOf } from "./sightline";
import type { Sight, Standpoint } from "./sightline";

/** A top lower over the horizon than this is taken to be under it, degrees: hills, haze and houses have that much of any horizon. */
export const OVER_HORIZON_DEG = 0.3;
/** How near the picture's edges a label's point may be, as shares of it: across, from the top, and from the foot. */
const MARGIN = { side: 0.04, top: 0.12, foot: 0.06 };

/** A storm's top, true metres, and whether that was measured: where nothing says, where a storm so strong usually has it. */
export function topOf(mark: Pick<StormMark, "top" | "peakDbz">): { metres: number; measured: boolean } {
  if (mark.top !== null) return { metres: mark.top, measured: true };
  return { metres: Math.min(12_000, Math.max(5500, 7000 + (mark.peakDbz - 45) * 220)), measured: false };
}

export interface SkyLabel {
  mark: StormMark;
  /** Where its top truly is from the eye. */
  sight: Sight;
  /** Its top, true metres above the sea, and whether the radar measured it. */
  top: number;
  measured: boolean;
  /** Where its top is in the picture, across and down it, 0 to 1. */
  x: number;
  y: number;
}

/**
 * The storms round a place, whichever way the eye looks. A flight's marks
 * are those ahead of it before those behind (flight/marks.ts): somewhere to
 * go. An eye on the ground turns, and its nearest storm is the same one
 * whichever way it faces: so both ways are asked, and put together.
 */
export function marksAround(cells: readonly StormMark[], cores: readonly StormMark[], lon: number, lat: number): StormMark[] {
  const both = [...marksNear(cells, cores, lon, lat, 0), ...marksNear(cells, cores, lon, lat, 180)];
  return both.filter((mark, index) => both.indexOf(mark) === index);
}

export interface SkyStorms {
  /** Those named in the picture, the nearest first. */
  labels: SkyLabel[];
  /** The nearest that stands over the horizon, wherever the eye looks; null with none. */
  nearest: { mark: StormMark; sight: Sight } | null;
  /** How many stand over the horizon, and how many more are within reach but under it. */
  over: number;
  under: number;
}

/**
 * The storms as the eye at `eye` has them, looking as `look` says through a
 * lens of `fov` degrees up and down in a picture `width` by `height` pixels;
 * a label takes `room` pixels across and down, and there are `most` at most.
 */
export function skyStorms(
  marks: readonly StormMark[], eye: Standpoint, look: Look,
  picture: { fov: number; width: number; height: number; room: readonly [number, number]; most: number },
): SkyStorms {
  const seen = marks.map((mark) => {
    const { metres, measured } = topOf(mark);
    return { mark, top: metres, measured, sight: sightOf(eye, mark.lon, mark.lat, metres) };
  }).sort((a, b) => a.sight.km - b.sight.km);
  const over = seen.filter(({ sight }) => sight.elevation >= OVER_HORIZON_DEG);
  const camera = { heading: look.heading, pitch: look.pitch, roll: 0 };
  const labels: SkyLabel[] = [];
  for (const storm of over) {
    if (labels.length >= picture.most) break;
    const { mark, top, sight } = storm;
    const offset = drawnOffset(eye, mark.lon, mark.lat, top, curveDropM(sight.km * 1000));
    const at = seenFrom(camera, offset, picture.fov, picture.width / picture.height);
    if (!at || at.x < MARGIN.side || at.x > 1 - MARGIN.side || at.y < MARGIN.top || at.y > 1 - MARGIN.foot) continue;
    const taken = labels.some((other) => (
      Math.abs(other.x - at.x) * picture.width < picture.room[0] && Math.abs(other.y - at.y) * picture.height < picture.room[1]
    ));
    if (!taken) labels.push({ ...storm, x: at.x, y: at.y });
  }
  return { labels, nearest: over[0] ? { mark: over[0].mark, sight: over[0].sight } : null, over: over.length, under: seen.length - over.length };
}
