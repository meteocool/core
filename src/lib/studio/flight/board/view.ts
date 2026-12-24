/**
 * What the cockpit shows of the board: this flight's score as the board
 * works it out, where it stands, which of the cockpit's feats the board has
 * granted, why the board stopped counting a flight, and the day's top
 * twenty with the pilot's own entry marked. Each answer is merged in here.
 */
import type { Feat } from "../score";
import type { BoardAnswer, BoardEntry, EndReason, FlightState } from "./wire";

/**
 * Where the board stands for this flight: getting on it, on it, over
 * (`ended` says why), or not to be had for this flight (Turnstile refused,
 * the board refused the page): then the cockpit's score is all there is.
 */
export type BoardPhase = "joining" | "flying" | "over" | "unavailable";

/** Why a flight is over on the board: as the board says it, or, the cockpit's own doing, for the bubble put up round the aircraft (../bubble.ts). */
export type Ended = EndReason | "sheltered";

export interface BoardView {
  phase: BoardPhase;
  /** The pilot's name on the board; null until it has one. */
  callsign: string | null;
  /** What tells the pilot from another of the same callsign; null until the board has said. */
  key: string | null;
  /** The board's score for this flight, and where it stands among the other pilots' best today (null below a full board); null until it has said. */
  points: number | null;
  rank: number | null;
  /** The cockpit's own score as of the newest position the board has answered for: what the board's is compared with. */
  cockpitThen: number | null;
  /** What the board came to more or less than the cockpit in the flights it counted this one as before this, where it was let go of and gone on with. */
  carried: number;
  /** The feats the board granted this flight, and those it would not: those stay the cockpit's alone. */
  granted: Feat[];
  refused: Feat[];
  /** Why this flight is over, once it is. */
  ended: Ended | null;
  /** Whether the last request reached the board; false while it is being tried again. */
  reachable: boolean;
  /** The day's top twenty, and the day; empty until the board has been read. */
  day: string | null;
  top: BoardEntry[];
  /** Whether the top twenty come over the socket as they change, or are read on a timer. */
  live: boolean;
  /** The pilot's flights this page has started: what marks their entry on the board. */
  flights: string[];
}

export const NO_BOARD: BoardView = {
  phase: "joining", callsign: null, key: null, points: null, rank: null, cockpitThen: null, carried: 0, granted: [], refused: [], ended: null, reachable: true,
  day: null, top: [], live: false, flights: [],
};

const FEAT_NAMES: readonly Feat[] = ["stElmo", "hail", "lightning", "iced", "severe", "core", "landed", "butter"];
const feats = (names: readonly string[] | undefined): Feat[] => (names ?? []).filter((name): name is Feat => FEAT_NAMES.includes(name as Feat));

/**
 * A new flight on the board: its id kept, its score and feats not yet said.
 * One the cockpit's flight `goesOn` with keeps what the board said of it before.
 */
export function withFlight(view: BoardView, flight: string, callsign: string, goesOn = false, key: string | null = view.key): BoardView {
  return {
    ...view, phase: "flying", callsign, key, points: 0, rank: null, cockpitThen: 0, ended: null, reachable: true,
    ...(goesOn ? {} : { carried: 0, granted: [], refused: [] }),
    flights: view.flights.includes(flight) ? view.flights : [...view.flights, flight],
  };
}

/** A flight's state, as a batch, an end or a 409 answered it; `cockpitThen` the cockpit's score at the newest position it answered for. */
export function withState(view: BoardView, state: FlightState, cockpitThen: number | null = view.cockpitThen): BoardView {
  const granted = [...new Set([...view.granted, ...feats(state.feats), ...feats(state.granted)])];
  const refusedNow = feats(state.claims_refused?.map((claim) => claim.feat));
  const refused = [...new Set([...view.refused, ...refusedNow])].filter((feat) => !granted.includes(feat));
  return {
    ...view,
    phase: state.ended ? "over" : view.phase === "joining" ? "flying" : view.phase,
    points: state.points,
    rank: state.rank,
    cockpitThen,
    granted,
    refused,
    ended: state.ended?.reason ?? view.ended,
    reachable: true,
  };
}

/** The day's top twenty, from the socket or a read of the board. */
export function withTop(view: BoardView, answer: BoardAnswer, live: boolean): BoardView {
  return { ...view, day: answer.day, top: Array.isArray(answer.top) ? answer.top.slice(0, 20) : [], live };
}

interface Named {
  callsign: string | null;
  key?: string | null;
}

/** Whether two are the same pilot: by the board's keys where both have one, as pilots may share a callsign; by callsign where not. */
function samePilot(a: Named, b: Named): boolean {
  if (a.key && b.key) return a.key === b.key;
  return Boolean(a.callsign) && a.callsign === b.callsign;
}

/** Whether an entry on the board is the pilot's own: one of the flights this page started, or theirs. */
export function isOwn(entry: BoardEntry, view: Pick<BoardView, "flights" | "callsign" | "key">): boolean {
  return view.flights.includes(entry.flight) || samePilot(entry, view);
}

/** Another aircraft's pilot's entry among the board's top; undefined where they have none. */
export function entryOf(top: readonly BoardEntry[], aircraft: Named): BoardEntry | undefined {
  return top.find((entry) => samePilot(entry, aircraft));
}

/** How a feat the cockpit earned stands on the board: granted, refused (the cockpit's alone), or not yet said. */
export function featStanding(feat: Feat, view: Pick<BoardView, "granted" | "refused">): "board" | "cockpit" | "checking" {
  if (view.granted.includes(feat)) return "board";
  if (view.refused.includes(feat)) return "cockpit";
  return "checking";
}

/** Why the board stopped counting this flight, where it was the board that did: not the pilot's own end, nor none. */
export function stoppedBy(view: Pick<BoardView, "ended">): Exclude<Ended, "ended"> | null {
  return view.ended && view.ended !== "ended" ? view.ended : null;
}

/**
 * What the board came to more or less than the cockpit, for the flight it
 * has answered for: its score less the cockpit's as of the same position,
 * and what that had come to before the flight was gone on with.
 * The cockpit's shown score takes it in now and then (`syncDue`), so there
 * is one score on the deck and it ends where the board's does. Null while
 * the board has not said, or for a flight it is not counting.
 */
export function boardCorrection(view: Pick<BoardView, "phase" | "points" | "cockpitThen" | "carried">): number | null {
  if ((view.phase !== "flying" && view.phase !== "over") || view.points === null || view.cockpitThen === null) return null;
  return view.points - view.cockpitThen + view.carried;
}

/** How often the board's correction is taken in, ms, where it has not moved by much. */
export const SYNC_EVERY_MS = 20_000;
/** A correction to be taken in at once: a feat granted or refused, not a few seconds' points. */
const SYNC_AT_ONCE = 50;

/** Whether a correction `correction` is to be taken in, the score having `synced` in it now, `sinceMs` after the last was. */
export function syncDue(correction: number, synced: number, sinceMs: number): boolean {
  const gap = Math.abs(correction - synced);
  return gap >= SYNC_AT_ONCE || (gap >= 1 && sinceMs >= SYNC_EVERY_MS);
}
