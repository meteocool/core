import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page, Route } from "@playwright/test";
import { FIXTURES } from "./offline";
import { COVERAGE } from "./archive";

/**
 * A backend with the storm archive's days, for the archive's own page
 * (archive.html, at /archive and /archive/YYYY-MM-DD).
 *
 * The recording has none of them, so they are answered here from
 * `fixtures/archive-days`: real summaries of the days up to the pinned one,
 * 23 to 25 November 2026, in Europe and North America, and Europe's three
 * in full (the two before the pinned day with their busiest cells only).
 * A day kept in no file is one the archive has no summary of: a 404, as the
 * backend gives. `/v3/archive` says what the radar keeps, as archive.ts
 * does for the map's past windows.
 */

const DAYS = path.join(FIXTURES, "archive-days");

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

const fixture = (name: string): unknown | null => {
  const file = path.join(DAYS, name);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};

/** One day of a region in full, as the fixtures have it; null where they have none. */
export function archiveDay(region: string, date: string): { top_storms: { id: string; peak_at: number }[] } | null {
  return fixture(`day-${region}-${date}.json`) as { top_storms: { id: string; peak_at: number }[] } | null;
}

/** Answer the archive page's routes on `page`; returns the paths asked, with their query. */
export async function serveArchiveDays(page: Page): Promise<string[]> {
  const asked: string[] = [];
  await page.route(/\/v3\/archive(\/days(\/\d{4}-\d\d-\d\d)?)?(\?|$)/, (route) => {
    const url = new URL(route.request().url());
    asked.push(`${url.pathname}${url.search}`);
    const region = url.searchParams.get("region") ?? "eu";
    const date = /\/days\/(\d{4}-\d\d-\d\d)$/.exec(url.pathname)?.[1];
    if (url.pathname.endsWith("/archive")) return json(route, COVERAGE);
    if (!date) return json(route, fixture(`days-${region}.json`) ?? { region, days: [] });
    const day = fixture(`day-${region}-${date}.json`);
    return day ? json(route, day) : json(route, { detail: "No summary of that day" }, 404);
  });
  return asked;
}
