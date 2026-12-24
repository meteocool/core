import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { openRadar, playButton, timeline } from "./app";
import { fixtureFile, type RecordedResponse } from "./offline";

/**
 * meteocool's own nowcast outside Germany (lib/nowcast.ts). The timeseries is answered here with the recording's
 * runs taken out and a French one put in: an hour of leads from the first
 * forecast step, a run still being made, shaped as WN's steps are, as the
 * API sends it with `products=nowcast`.
 */
const AQUITAINE_VIEW = "/?layer=radar&latLonZ=44.80000,-0.60000,8.00";
const RUN_LEADS = 12;

const noForecastNotice = (page: Page) => page.getByText("No forecast here");

async function step(page: Page, times: number): Promise<void> {
  await timeline(page).focus();
  for (let i = 0; i < times; i += 1) await page.keyboard.press("ArrowRight");
}

/** The recording's forecast steps, oldest first: WN's, which a run's leads line up with. */
function recordedForecastSteps(): string[] {
  const url = new URL("http://localhost/v3/radar/timeseries");
  const frames = (JSON.parse(readFileSync(fixtureFile("GET", url), "utf8")) as RecordedResponse).json as {
    frames: Record<string, { source: string } | null>;
  };
  return Object.keys(frames.frames).filter((key) => frames.frames[key]?.source === "nowcast_phys").sort();
}

/**
 * Answer the timeseries with a run of `leads()` leads from the first
 * forecast step, France's or `network`'s, whenever it is asked for; returns each request's `products`.
 */
async function answerWithRun(page: Page, leads = () => RUN_LEADS, network = "fr"): Promise<string[][]> {
  const asked: string[][] = [];
  await page.route("**/v3/radar/timeseries*", (route) => {
    const url = new URL(route.request().url());
    const products = url.searchParams.getAll("products");
    asked.push(products);
    const recorded = JSON.parse(readFileSync(fixtureFile("GET", url), "utf8")) as RecordedResponse;
    const answer = structuredClone(recorded.json) as {
      frames: Record<string, { source: string; tile_id: string } | null>;
      products?: Record<string, unknown>;
    };
    answer.products = {};
    if (products.includes("nowcast")) {
      const forecast = Object.keys(answer.frames)
        .filter((key) => answer.frames[key]?.source === "nowcast_phys")
        .sort()
        .slice(0, leads());
      answer.products = {
        [`nowcast_${network}`]: Object.fromEntries(forecast.map((key, i) => [key, {
          ...answer.frames[key], tile_id: `nowcast-${network}-${i}`, source: "nowcast_phys",
        }])),
      };
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
  return asked;
}

test("it is always asked for, and France has a forecast to its run's last lead", async ({ page }) => {
  const asked = await answerWithRun(page);
  await openRadar(page, AQUITAINE_VIEW);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((products) => products.includes("nowcast"))).toBe(true);
  await step(page, 3);
  await expect(noForecastNotice(page)).toBeHidden();
  await expect(playButton(page)).toBeEnabled();
  // Past a run still being made, France is back to having none.
  await step(page, RUN_LEADS);
  await expect(noForecastNotice(page)).toBeVisible();
});

for (const [network, where, view] of [
  ["hu", "Szeged", "46.25000,20.15000,9.00"], ["sk", "Budapest", "47.50000,19.04000,9.00"],
  ["mt", "Valletta", "35.90000,14.51000,8.00"], ["at", "Freistadt", "48.51000,14.50000,12.00"],
  ["ro", "Bucharest", "44.43000,26.10000,8.00"], ["es", "Madrid", "40.42000,-3.70000,8.00"],
] as const) {
  test(`${where} has a forecast to its run's last lead`, async ({ page }) => {
    await answerWithRun(page, () => RUN_LEADS, network);
    await openRadar(page, `/?layer=radar&latLonZ=${view}`);
    await expect(playButton(page)).toBeEnabled();
    await step(page, 3);
    await expect(noForecastNotice(page)).toBeHidden();
    await step(page, RUN_LEADS);
    await expect(noForecastNotice(page)).toBeVisible();
  });
}

test("Iceland has no forecast, whatever run another network has: play is off on now", async ({ page }) => {
  await answerWithRun(page);
  await openRadar(page, "/?layer=radar&latLonZ=65.68000,-18.09000,7.00");
  await expect(page.getByText("No radar here yet")).toBeHidden();
  await expect(playButton(page)).toBeDisabled();
  await step(page, 1);
  await expect(noForecastNotice(page)).toBeVisible();
});

test("while a run is a step behind WN's last, the player stops where the run does", async ({ page }) => {
  // On WN's last step the run has no lead yet: France would be washed out
  // as having no forecast on that one step alone.
  let leads = recordedForecastSteps().length;
  await answerWithRun(page, () => leads);
  await openRadar(page, AQUITAINE_VIEW);
  const whole = Number(await timeline(page).getAttribute("aria-valuemax"));

  leads -= 1;
  await page.reload();
  await expect(timeline(page)).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => Number(await timeline(page).getAttribute("aria-valuemax"))).toBe(whole - 1);
  await timeline(page).focus();
  await page.keyboard.press("End");
  await expect(noForecastNotice(page)).toBeHidden();
});
