/**
 * What the archive's page asks the backend: the days it keeps for a region,
 * one day in full, and how far back the radar itself is kept.
 *
 * Plain requests against the API's base, their paths and answers typed by
 * the API's schema (`spec/api.openapi.json`), handed on in the exact shapes
 * of lib/archiveDays.ts. Each day is asked for once per visit: the answers
 * are kept here, so hovering the same day again, or a thumbnail of it, costs
 * nothing.
 */
import { v3APIBaseUrl } from "../../urls";
import { timedFetch } from "../../lib/timedFetch";
import type { paths } from "../../api/generated/api";
import type { ArchiveRegion } from "../../lib/archiveLinks";
import type { ArchiveCoverage, ArchiveDay, ArchiveDays } from "../../lib/archiveDays";

/** The archive's paths in the schema, under the API's base (`/v3`). */
type ArchivePath = Extract<keyof paths, `/v3/archive${string}`>;
type Under<P extends string> = P extends `/v3${infer Rest}` ? Rest : never;
/** What `path` answers 200 with, as the schema has it. */
type Answer<P extends ArchivePath> = paths[P]["get"] extends {
  responses: { 200: { content: { "application/json": infer T } } };
} ? T : never;

/** The archive answered, but not with what was asked for. */
export class ArchiveUnavailable extends Error {
  constructor(readonly status: number, path: string) {
    super(`${path}: ${status}`);
    this.name = "ArchiveUnavailable";
  }
}

/**
 * One of the archive's paths, as JSON; null for a 404 where `absent` allows
 * one. `path` is the schema's, its `{date}` filled in from `date`.
 */
async function get<P extends ArchivePath>(
  path: Under<P>, query: string, { date, absent = false }: { date?: string; absent?: boolean } = {},
): Promise<Answer<P> | null> {
  const filled = `${date === undefined ? path : path.replace("{date}", date)}${query}`;
  const response = await timedFetch(`${v3APIBaseUrl}${filled}`, { headers: { Accept: "application/json" } });
  if (absent && response.status === 404) return null;
  if (!response.ok) throw new ArchiveUnavailable(response.status, filled);
  return (await response.json()) as Answer<P>;
}

/** Every day the archive has summarised for `region`, oldest first. */
export async function fetchDays(region: ArchiveRegion): Promise<ArchiveDays> {
  const days = await get<"/v3/archive/days">("/archive/days", `?region=${region}`) as ArchiveDays | null;
  return { region, days: Array.isArray(days?.days) ? days.days : [] };
}

/**
 * How far back the radar is kept; null where the backend has no answer (a
 * 404), and no map links are offered. Rejects where it could not be asked,
 * so the page can ask again.
 */
export function fetchCoverage(): Promise<ArchiveCoverage | null> {
  return get<"/v3/archive">("/archive", "", { absent: true });
}

const dayRequests = new Map<string, Promise<ArchiveDay | null>>();

/**
 * One day of `region` in full; null where the archive has no summary of it.
 * Asked once: a failed request is forgotten, so the next ask tries again.
 */
export function fetchDay(region: ArchiveRegion, date: string): Promise<ArchiveDay | null> {
  const key = `${region}/${date}`;
  let request = dayRequests.get(key);
  if (!request) {
    request = get<"/v3/archive/days/{date}">("/archive/days/{date}", `?region=${region}`, { date, absent: true }) as
      Promise<ArchiveDay | null>;
    dayRequests.set(key, request);
    request.catch(() => { dayRequests.delete(key); });
  }
  return request;
}

/** A day the page already has, from the address's own page: kept as if it had been asked for. */
export function keepDay(region: ArchiveRegion, date: string, day: ArchiveDay | null): void {
  dayRequests.set(`${region}/${date}`, Promise.resolve(day));
}
