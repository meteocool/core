/**
 * The storm a measured line has an end on, and when it gets to the other
 * end: found when an end is placed, and kept current while the line is up.
 *
 * Where a line is drawn stays here: storms are asked for by an area half a
 * degree coarse, and then by name; which one an end is on, and when it
 * reaches the other, is worked out on the device (lib/measuredArrival.ts).
 */
import { derived, get, readonly, writable } from "svelte/store";
import type { Readable } from "svelte/store";
import { fetchStorm, fetchStorms, quietly } from "../api";
import type { Storm } from "../api";
import { archiveWindow, capLatestObservation, capTimeIndicator, measureLine } from "../stores";
import { areaAround } from "./approachFeed";
import { ACTIVE_MINUTES } from "./cellGeometry";
import { showsLatestFrame } from "./freshness";
import type { LineEnd } from "./handleDrag";
import { arrivalAt, stormAt } from "./measuredArrival";
import type { Arrival } from "./measuredArrival";
import { distanceM } from "./section";
import { trackedStorm } from "./stormApproach";
import type { TrackedStorm } from "./stormApproach";
import { heldStormsIn } from "./stormResolver";

/** A storm of the list with its centre no further than this is looked at closely, km: the largest reach this far from theirs. */
const LOOK_WITHIN_KM = 35;
/** At most this many are, the nearest first. */
const MOST = 4;
/** How often the time given is worked out again, ms. */
const TICK_MS = 30_000;
/** A storm's newest frame older than this has likely been followed by another, s: they come every five minutes. */
const NEXT_FRAME_S = 6 * 60;

interface OnStorm {
  end: LineEnd;
  storm: TrackedStorm;
}

const found = writable<OnStorm | null>(null);
const clock = writable(Date.now() / 1000);

/** Which end of the line is on a storm, and the storm; null with neither. */
export const measuredStorm: Readable<OnStorm | null> = readonly(found);

/** When it gets to the line's other end; null with no storm at either, or no other end yet. */
export const measuredArrival: Readable<Arrival | null> = derived([measureLine, found, clock], ([line, on, now]) => {
  const there = on && line?.[on.end === "from" ? "to" : "from"];
  return there ? arrivalAt(on.storm, there, now) : null;
});

/** What was read of each storm, by its id and newest frame, while a line is up. */
let readings = new Map<string, Promise<TrackedStorm | null>>();
/** Bumped whenever what is being looked for has changed, so a late answer is dropped. */
let turn = 0;
let ticking: ReturnType<typeof setInterval> | null = null;

/** A storm as its own answer has it; without its lightning, which a time asked for does not depend on. */
const read = (id: string) => fetchStorm(id, quietly)
  .then((detail) => trackedStorm(detail, { halfHour: 0, tenMinutes: 0 }));

function closely({ properties: { id, last_seen: seen } }: Storm): Promise<TrackedStorm | null> {
  const key = `${id} ${seen}`;
  let reading = readings.get(key);
  if (!reading) {
    reading = read(id);
    readings.set(key, reading);
    reading.catch(() => readings.delete(key));
  }
  return reading;
}

async function stormUnder(at: [number, number]): Promise<TrackedStorm | null> {
  const area = areaAround([at[1], at[0]]);
  const listed = heldStormsIn(area) ?? (await fetchStorms(area, ACTIVE_MINUTES, quietly)).features ?? [];
  const near = listed
    .filter(({ properties }) => properties.status === "active" && Date.now() - Date.parse(properties.last_seen) <= ACTIVE_MINUTES * 60_000)
    .map((storm) => ({ storm, km: distanceM(at, storm.geometry.coordinates as [number, number]) / 1000 }))
    .filter(({ km }) => km <= LOOK_WITHIN_KM)
    .sort((a, b) => a.km - b.km)
    .slice(0, MOST);
  const answers = await Promise.allSettled(near.map(({ storm }) => closely(storm)));
  return stormAt(answers.flatMap((answer) => (answer.status === "fulfilled" && answer.value ? [answer.value] : [])), at);
}

function hold(on: OnStorm | null) {
  found.set(on);
  clock.set(Date.now() / 1000);
  if (on && ticking === null) ticking = setInterval(tick, TICK_MS);
  if (!on && ticking !== null) {
    clearInterval(ticking);
    ticking = null;
  }
}

/** Work the time out again, from the storm's next frame where there should be one. */
function tick() {
  if (document.hidden) return;
  const now = Date.now() / 1000;
  clock.set(now);
  const on = get(found);
  if (!on || now - on.storm.steps[on.storm.steps.length - 1].t < NEXT_FRAME_S) return;
  const mine = turn;
  // Not answered: what is held grows old by itself, and then gives no time.
  read(on.storm.id).then((storm) => { if (storm && mine === turn) hold({ ...on, storm }); }, () => {});
}

/**
 * An end of the line was placed or let go: look for the storm it is on, the
 * first end before the second. One found stays, wherever it goes, until its
 * end is moved (`letGo`). Only on the newest frame: on any other the storms
 * are drawn where they are not now.
 */
export async function lookForStorm(): Promise<void> {
  if (get(found)) return;
  const mine = ++turn;
  if (get(archiveWindow) || !showsLatestFrame(get(capTimeIndicator), get(capLatestObservation))) return;
  const line = get(measureLine);
  for (const end of ["from", "to"] as const) {
    const at = line?.[end];
    if (!at) continue;
    // Not to be had: a line with a length and no more.
    const storm = await stormUnder(at).catch(() => null);
    if (mine !== turn) return;
    if (storm) {
      hold({ end, storm });
      return;
    }
  }
}

/** This end is being moved: it is on no storm until it is let go. */
export function letGo(end: LineEnd): void {
  if (get(found)?.end === end) hold(null);
  turn += 1;
}

/** The line was put away. */
export function forgetStorm(): void {
  turn += 1;
  readings = new Map();
  hold(null);
}
