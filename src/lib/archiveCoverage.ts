import { writable } from "svelte/store";
import { NothingPublished, fetchArchive } from "../api";
import { flightCoverage, stormCoverage } from "./archive";
import type { ArchiveAssets, ArchiveCoverage } from "./archive";

/**
 * What the archive covers, as `/v3/archive` last said: asked for when the
 * picker opens, or a link needs it, and not with the page, which most
 * visits never need. Kept a minute: the archive's newest step moves every
 * five.
 */
export type CoverageState =
  | { state: "unknown" }
  | { state: "loading" }
  | { state: "empty" }
  | { state: "failed" }
  | { state: "kept"; coverage: ArchiveCoverage };

export const archiveCoverage = writable<CoverageState>({ state: "unknown" });

const FRESH_MS = 60_000;

let asked: {
  at: number; answer: Promise<ArchiveCoverage | null>; flight: Promise<ArchiveCoverage | null>; storms: Promise<ArchiveCoverage | null>;
} | null = null;

/**
 * The archive's coverage, or null when nothing is kept (a 404) or the
 * request failed; which of the two is in `archiveCoverage`.
 */
export function loadCoverage(): Promise<ArchiveCoverage | null> {
  if (asked && Date.now() - asked.at < FRESH_MS) return asked.answer;
  archiveCoverage.update((current) => (current.state === "kept" ? current : { state: "loading" }));
  const said: Promise<(ArchiveCoverage & ArchiveAssets) | null> = fetchArchive()
    .then((body) => {
      archiveCoverage.set({ state: "kept", coverage: { since: body.since, until: body.until } });
      return body;
    })
    .catch((error) => {
      archiveCoverage.set({ state: error instanceof NothingPublished ? "empty" : "failed" });
      // A failure is asked again next time; an empty archive is a minute's answer.
      if (!(error instanceof NothingPublished)) asked = null;
      return null;
    });
  const answer = said.then((body) => (body ? { since: body.since, until: body.until } : null));
  const flight = said.then((body) => (body ? flightCoverage(body) : null));
  const storms = said.then((body) => (body ? stormCoverage(body) : null));
  asked = { at: Date.now(), answer, flight, storms };
  return answer;
}

/**
 * The part of the archive a flight is flown in (`flightCoverage`): asked
 * with `loadCoverage`, and as fresh. Null where there is none.
 */
export function loadFlightCoverage(): Promise<ArchiveCoverage | null> {
  void loadCoverage();
  return asked ? asked.flight : Promise.resolve(null);
}

/**
 * The part of the archive a flight picked by hand is flown in
 * (`stormCoverage`): asked with `loadCoverage`, and as fresh. Null where
 * there is none.
 */
export function loadStormCoverage(): Promise<ArchiveCoverage | null> {
  void loadCoverage();
  return asked ? asked.storms : Promise.resolve(null);
}
