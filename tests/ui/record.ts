import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { devices, test, type Browser } from "@playwright/test";
import { STATIONS_MAX_AGE_MINUTES } from "../../src/lib/stations";
import { FIXTURES, fixtureFile, fulfilBlankTile, isApi, isTile, readRecording, type RecordedResponse, type Recording } from "./offline";
import {
  carriedOver, groupsThen, inWindow, RECORDED_AT, stormsThen, strikesThen, sweepsThen, timelineThen, volumesThen, WINDOW,
} from "./pinned";

/**
 * Records the backend's answers the UI tests replay: `npm run test:ui:record`.
 *
 * Never from the live map: every view is opened as a link into the pinned
 * day's past window (pinned.ts), on a phone and on a desktop, and what the
 * window's page is answered becomes what the live map would have been
 * answered at the window's end, which is the tests' clock
 * (fixtures/recording.json). What an archive does not keep is carried over
 * from the fixtures there are, moved onto that clock, so recording again
 * gives the same again.
 *
 * The backend is the dev server's proxy target, next (vite.config.ts).
 */

/** Every view a spec opens on the radar map, so each finds its radars and storms: add a spec's view here. */
const VIEWS = [
  "/?layer=radar&latLonZ=50.50000,9.50000,6.00",
  "/?layer=radar&latLonZ=50.50000,10.00000,8.00",
  "/?layer=radar&latLonZ=44.80000,-0.60000,8.00",
  // The storms: Provence, the Gulf of Lion and Corsica.
  "/?layer=radar&latLonZ=43.50000,6.00000,7.00",
  "/ios.html?layer=radar&latLonZ=50.50000,9.50000,6.00",
  // site-sweeps.spec.ts: Offenthal's and Borkum's marks.
  "/?layer=radar&latLonZ=50.20000,9.20000,7.20",
  "/?layer=radar&latLonZ=53.70000,6.90000,8.20",
];
const SETTLE_MS = 15_000;
/**
 * Asked for after the views: what the app asks only when a reader does
 * something. The stations around central Germany with every parameter,
 * which answer for whichever one a spec picks, and München-Stadt's day, which
 * answers for any station's history.
 */
const STATIONS_AROUND = "7,49,12,52";
const STATION = "03379";
const DAY_S = 86_400;

/**
 * The listings that are the view's: by the list in the answer, and what
 * tells its items apart.
 */
const LISTINGS: Record<string, { list: string; key: string }> = {
  "/sweeps": { list: "sites", key: "site" },
  "/storms": { list: "features", key: "id" },
  "/storms/groups": { list: "features", key: "id" },
};

type Listing = Record<string, Record<string, unknown>[] | undefined>;

/**
 * One fixture answers a listing whatever its bbox, so each view's listing is
 * added to the ones before it rather than replacing them: every spec finds
 * the radars and storms in its view, whichever view was recorded last.
 */
function withItemsOf(before: RecordedResponse | undefined, answer: RecordedResponse,
  { list, key }: { list: string; key: string }): RecordedResponse {
  const earlier = (before?.json as Listing | undefined)?.[list] ?? [];
  const listing = answer.json as Listing | undefined;
  if (!listing?.[list]) return answer;
  const items = new Map([...earlier, ...listing[list]].map((item) => [item[key], item]));
  return { ...answer, json: { ...listing, [list]: [...items.values()] } };
}

/** The weather asked for at a past time, the window's: what is recorded. Anything else a page asks for is the live map's. */
const ofThePast = (url: URL) => ["start", "until", "at"].some((key) => url.searchParams.has(key));

async function visit(browser: Browser, baseURL: string | undefined, device: (typeof devices)[string],
  answers: Map<string, RecordedResponse>) {
  const context = await browser.newContext({ ...device, serviceWorkers: "block", baseURL });
  // The radars' marks on, whatever the default: every view records its `/sweeps` listing.
  await context.addInitScript(() => localStorage.setItem("layerSites", "true"));
  const page = await context.newPage();
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (isTile(url)) return fulfilBlankTile(route, url);
    if (!isApi(url) || !ofThePast(url)) return route.continue();
    // The marks ask for a brief listing, which the tests cut from the whole one (`briefSweeps`).
    url.searchParams.delete("brief");
    const response = await route.fetch({ url: url.href });
    const contentType = response.headers()["content-type"] ?? "application/json";
    const body = await response.text();
    const answer: RecordedResponse = { status: response.status(), contentType };
    try {
      answer.json = JSON.parse(body);
    } catch {
      answer.text = body;
    }
    const listing = LISTINGS[url.pathname];
    answers.set(url.pathname, listing ? withItemsOf(answers.get(url.pathname), answer, listing) : answer);
    return route.fulfill({ response });
  });
  for (const view of VIEWS) {
    await page.goto(inWindow(view));
    await page.waitForTimeout(SETTLE_MS);
  }
  const at = new Date(WINDOW.end * 1000).toISOString();
  await page.evaluate(async ([bbox, maxAge, station, since, until]) => {
    await fetch(`/stations/observations?bbox=${bbox}&max_age_minutes=${maxAge}&at=${encodeURIComponent(until)}`);
    await fetch(`/stations/${station}/observations?since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`);
  }, [STATIONS_AROUND, String(STATIONS_MAX_AGE_MINUTES), STATION, new Date((WINDOW.end - DAY_S) * 1000).toISOString(), at]);
  await context.close();
}

/** The networks' newest frames, by the route each is answered on and its code on the timeline. */
const NEWEST: Record<string, string> = {
  switzerland: "ch", france: "fr", czechia: "cz", poland: "pl", belgium: "be", slovakia: "sk", lithuania: "lt", estonia: "ee",
  ireland: "ie", croatia: "hr", denmark: "dk", netherlands: "nl", finland: "fi", sweden: "se", norway: "no",
  hungary: "hu", iceland: "is", malta: "mt", austria: "at", romania: "ro", spain: "es",
};

test("record the backend's answers", async ({ browser, baseURL }) => {
  test.setTimeout(8 * 60_000);
  const past = new Map<string, RecordedResponse>();
  await visit(browser, baseURL, devices["iPhone 15"], past);
  await visit(browser, baseURL, devices["Desktop Chrome"], past);

  /** The window's answer on a path; a recording without one would be no recording. */
  const answered = (pathname: string): RecordedResponse => {
    const answer = past.get(pathname);
    if (answer?.status !== 200) throw new Error(`The window's page was not answered ${pathname} (${answer?.status ?? "not asked"}).`);
    return answer;
  };
  const apiDir = path.join(FIXTURES, "api");
  const before = readRecording().recordedAt;
  const fixtures = new Map(readdirSync(apiDir).map((name) => {
    const file = path.join(apiDir, name);
    return [file, carriedOver(JSON.parse(readFileSync(file, "utf8")) as RecordedResponse, before)];
  }));
  const write = (pathname: string, from: string, make: (json: never) => unknown) => {
    const answer = answered(from);
    fixtures.set(fixtureFile("GET", new URL(`http://localhost${pathname}`)), { ...answer, json: make(answer.json as never) });
  };
  const carried = (pathname: string) => fixtures.get(fixtureFile("GET", new URL(`http://localhost${pathname}`)))?.json;
  const timeline = timelineThen(answered("/v3/radar/timeseries").json, carried("/v3/radar/timeseries"));
  const storms = stormsThen(answered("/storms").json);

  write("/v3/radar/timeseries", "/v3/radar/timeseries", () => timeline);
  for (const [name, code] of Object.entries(NEWEST)) {
    write(`/v3/radar/${name}`, "/v3/radar/timeseries", () => Object.entries(timeline.networks[code]).sort().at(-1)![1]);
  }
  write("/storms", "/storms", () => storms);
  write("/storms/groups", "/storms/groups", (json) => groupsThen(json, storms));
  write("/cells/volumes", "/cells/volumes", volumesThen);
  write("/sweeps", "/sweeps", sweepsThen);
  write("/lightning_cache", "/v3/lightning/strikes", strikesThen);
  write("/v3/radar/snow", "/v3/radar/snow", (json) => json);
  write("/stations/observations", "/stations/observations", (json) => json);
  write("/stations/station/observations", `/stations/${STATION}/observations`, (json) => json);

  for (const [file, answer] of fixtures) writeFileSync(file, `${JSON.stringify(answer, null, 1)}\n`);
  const recording: Recording = { recordedAt: RECORDED_AT, source: "next" };
  writeFileSync(path.join(FIXTURES, "recording.json"), `${JSON.stringify(recording, null, 2)}\n`);
  console.log(`Recorded ${past.size} answers of the window ending ${new Date(WINDOW.end * 1000).toISOString()} from ${recording.source}.`);
});
