import { existsSync, readFileSync } from "node:fs";
import { expect, test as base, type Page } from "@playwright/test";
import { answerStorms, recordedStorms } from "./storms";
import {
  briefSweeps, fixtureFile, fulfilBlankTile, isApi, isLocal, isStormGroups, isTile, quietLightningSocket, readRecording,
  recordedBody, type RecordedResponse,
} from "./offline";
import { standInBoard } from "./board";

/**
 * `test` for the UI specs: every page offline and on the recording's clock.
 *
 * - The backend's answers come from tests/ui/fixtures (offline.ts).
 * - Tiles are blank, the lightning socket connected and quiet.
 * - The clock starts when the answers were recorded and runs on from there,
 *   so the newest scan is as old as it was then and the live frame is the
 *   recording's.
 * - A request that has no recording, or that would leave the machine, is
 *   refused, and the test fails naming it: the cue to re-record.
 */
export const test = base.extend<{ unrecorded: string[]; freshPage: () => Promise<Page> }>({
  unrecorded: [async ({ page }, use) => {
    const unrecorded: string[] = [];
    await offline(page, unrecorded);

    await use(unrecorded);

    expect(unrecorded, [
      "These requests have no recording and were refused.",
      "If the app now needs them, add them to offline.ts and re-record:",
      "npm run test:ui:record (tests/ui/README.md).",
    ].join(" ")).toEqual([]);
  }, { auto: true }],

  /**
   * Another page, in a context of its own: nothing stored, nothing shared
   * with `page`, the same device and the same offline backend. For what
   * someone else sees of a link.
   */
  freshPage: async ({
    browser, unrecorded, baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, locale, timezoneId,
    serviceWorkers,
  }, use) => {
    const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = [];
    await use(async () => {
      const context = await browser.newContext({
        baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, locale, timezoneId, serviceWorkers,
      });
      contexts.push(context);
      const fresh = await context.newPage();
      await offline(fresh, unrecorded);
      return fresh;
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

/** Take `page` offline and onto the recording's clock; what it asks for unrecorded goes into `unrecorded`. */
async function offline(page: Page, unrecorded: string[]): Promise<void> {
  const recording = readRecording();
  const storms = recordedStorms();
  await page.clock.install({ time: recording.recordedAt });
  // `clock.fastForward` holds the clock still while it runs what came due, and a loop that waits for `performance.now()`
  // to move on never ends then: OpenLayers times its canvas reads in one, from the app's first idle moment. Read
  // over and over at one moment, the clock creeps on.
  await page.addInitScript(() => {
    const now = performance.now.bind(performance);
    let last = 0;
    let reads = 0;
    performance.now = () => {
      const at = now();
      reads = at === last ? reads + 1 : 0;
      last = at;
      return at + Math.max(0, reads - 1000) / 100;
    };
  });
  await quietLightningSocket(page);
  // The blank radar is a dry map, over which the stations come on by themselves; the spec about that opts back in.
  await page.addInitScript(() => { if (!sessionStorage.getItem("stationsAuto")) localStorage.setItem("stationsAuto", "false"); });

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (isTile(url)) return fulfilBlankTile(route, url);
    if (isApi(url)) {
      // Which networks the backend has, and where they draw: all the app knows, as the app has them.
      if (url.pathname === "/v3/radar/coverage") return route.fulfill({ path: "spec/coverage.json" });
      const file = fixtureFile(request.method(), url);
      // A storm's own answer is not recorded: made from its list copy, see storms.ts.
      if (url.pathname.startsWith("/storms/") && !isStormGroups(url)) return answerStorms(route, url, storms);
      if (!existsSync(file)) {
        unrecorded.push(`${request.method()} ${url.pathname}`);
        return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
      }
      const answer = JSON.parse(readFileSync(file, "utf8")) as RecordedResponse;
      if (url.pathname === "/sweeps" && url.searchParams.get("brief") === "true") {
        return route.fulfill({ json: briefSweeps(answer.json as Record<string, any>) });
      }
      return route.fulfill({
        status: answer.status,
        contentType: answer.contentType,
        body: recordedBody(answer),
      });
    }
    // socket.io's polling fallback, should the websocket ever not take.
    if (isLocal(url) && url.pathname.startsWith("/socket.io/")) return route.abort();
    // The dev server's own files: the app itself.
    if (isLocal(url)) return route.continue();
    unrecorded.push(`${request.method()} ${url.host}${url.pathname}`);
    return route.abort("blockedbyclient");
  });
  // meteoair's board and Turnstile, scripted rather than recorded (board.ts): after the catch-all, so they answer first.
  await standInBoard(page);
}

export { expect };
