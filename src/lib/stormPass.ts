/**
 * How a storm comes past the reader, as the API works it out for someone who
 * stays where they are: when it arrives or comes closest, how near, and on
 * which side.
 *
 * Asked in storm chasing mode while a storm's panel is open, and at most
 * every half minute. The reader's position goes in the request's body and
 * nowhere else: not in its address, and not in anything this page logs.
 * Where the API has no answer (not on this environment, a failure, nothing
 * to say of that storm) and while the reader is on the move, the panel
 * keeps the geometry it works out itself (lib/closestPass.ts).
 */
import { tickLabel } from "./stormTrack";
import type { Translate } from "../locale/t";

/** The same storm is asked about again no sooner than this, ms. */
export const PASS_ASK_EVERY_MS = 30_000;
/** A reader faster than this is on the move, km/h: the API's answer is for one who stays. */
export const PASS_STILL_BELOW_KMH = 10;

const SIDES = ["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const;
export type PassSide = (typeof SIDES)[number];

export interface ApiPass {
  /** When it arrives or comes closest, ms since the epoch; null far ahead, and once it is here or past. */
  at: number | null;
  /** Whether it is headed straight for the reader, or over them. */
  over: boolean;
  /** How far off its edge is by now, about, km. */
  awayKm: number | null;
  /** How near it comes, about, km; null when only the side can be told. */
  km: number | null;
  side: PassSide | null;
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The pass in an answer; null for `{"pass": null}` and for anything that is not an answer. */
export function parsePassAnswer(value: unknown): ApiPass | null {
  if (value === null || typeof value !== "object") return null;
  const pass = (value as { pass?: unknown }).pass;
  if (pass === null || typeof pass !== "object") return null;
  const { at, over, away, km, side } = pass as Record<string, unknown>;
  return {
    at: finite(at) && at > 0 ? at * 1000 : null,
    over: over === true,
    awayKm: finite(away) && away >= 0 ? away : null,
    km: finite(km) && km >= 0 ? km : null,
    side: typeof side === "string" && (SIDES as readonly string[]).includes(side) ? side as PassSide : null,
  };
}

/** Whether the reader stays where they are, as far as the page knows: slow, or with no speed known. */
export function staysPut(motion: { speedKmh?: number | null } | null | undefined): boolean {
  const speed = motion?.speedKmh;
  return typeof speed !== "number" || !Number.isFinite(speed) || speed < PASS_STILL_BELOW_KMH;
}

/**
 * The pass as words: "heading for you, around 14:05", "around 14:05, about
 * 3 km away, to the NW". Null when the answer has nothing to put into words.
 */
export function apiPassText(pass: ApiPass, locale: string, t: Translate, timeZone?: string): string | null {
  const when = pass.at === null ? null : t("chase.pass.api.at", { values: { time: tickLabel(pass.at, locale, timeZone) } });
  if (pass.over) return [t("chase.pass.api.over"), when].filter(Boolean).join(", ");
  const side = pass.side ? t(`storm.compass.${pass.side.toUpperCase()}`) : null;
  const where = pass.km !== null
    ? t(side ? "chase.pass.api.km_side" : "chase.pass.api.km", { values: { km: Math.round(pass.km), side: side ?? "" } })
    : side ? t("chase.pass.api.side", { values: { side } }) : null;
  const parts = [when, where].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

export interface PassDeps {
  fetch: typeof fetch;
  now: () => number;
}

export interface PassAsker {
  /** The storm's pass for someone at this place; null where there is none to show. Never rejects. */
  ask(storm: string, lat: number, lon: number): Promise<ApiPass | null>;
}

/** A request that has said nothing for this long is a failed one, ms. */
const ANSWER_WITHIN_MS = 10_000;

/**
 * Asks `url` about a storm, the same one at most every `PASS_ASK_EVERY_MS`:
 * asked sooner, it gives the answer it has. An API that does not have the
 * route (404) is not asked again for the page load.
 */
export function makePassAsker(url: string, deps: PassDeps): PassAsker {
  let absent = false;
  let last: { storm: string; at: number; answer: Promise<ApiPass | null> } | null = null;

  async function request(storm: string, lat: number, lon: number): Promise<ApiPass | null> {
    try {
      const response = await deps.fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storm, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 }),
        signal: typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(ANSWER_WITHIN_MS) : undefined,
        // Nothing of the reader goes with it but the body.
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      if (response.status === 404) absent = true;
      if (!response.ok) return null;
      return parsePassAnswer(await response.json());
    } catch {
      return null;
    }
  }

  return {
    ask(storm, lat, lon) {
      if (absent) return Promise.resolve(null);
      const now = deps.now();
      if (last && last.storm === storm && now - last.at < PASS_ASK_EVERY_MS) return last.answer;
      last = { storm, at: now, answer: request(storm, lat, lon) };
      return last.answer;
    },
  };
}

/** The route, on the page's own origin: the site passes it on to the API. */
export const STORM_PASS_PATH = "/v4/storm-pass";

let own: PassAsker | null = null;

/** The page's one asker, so that the half minute holds however often a panel is opened. */
export function pagePassAsker(): PassAsker {
  own ??= makePassAsker(STORM_PASS_PATH, { fetch: (input, init) => fetch(input, init), now: () => Date.now() });
  return own;
}
