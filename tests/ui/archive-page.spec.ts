import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { archiveDay, serveArchiveDays } from "./archiveDays";

/**
 * The storm archive's own page: a calendar of the days the archive has
 * summarised, one day read out in full, its storms each a link into the map.
 * Served from the days up to the pinned one, 25 November 2026
 * (archiveDays.ts), on the recording's clock, which stands that afternoon.
 */

const PINNED = "2026-11-25";
/** 25 November 2026 in full, however the reader's locale orders it. */
const PINNED_WORDS = /Wednesday,? (November 25|25 November),? 2026/;

test.beforeEach(async ({ page }) => { await serveArchiveDays(page); });

const calendar = (page: Page) => page.locator("#calendar");
const dayButton = (page: Page, words: RegExp) => calendar(page).getByRole("button", { name: words });
const dayHeading = (page: Page) => page.locator("#day-heading");

test("the archive's page has its heading and a calendar of the days it keeps", async ({ page }) => {
  await page.goto("/archive");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(calendar(page).getByRole("heading", { level: 2 })).toBeVisible();
  await expect(calendar(page).getByRole("group")).toBeVisible();
  // The three days kept, each a day of the calendar; none of the month's others.
  await expect(calendar(page).locator("button[data-date]")).toHaveCount(3);
  await expect(page).toHaveURL(/\/archive$/);
});

test("25 November is on the calendar, named by its full date, and choosing a day puts it in the address", async ({ page }) => {
  await page.goto("/archive");
  const pinned = dayButton(page, PINNED_WORDS);
  await expect(pinned).toBeVisible({ timeout: 30_000 });
  // Its name says the day in full, then its numbers.
  await expect(pinned).toHaveAccessibleName(/^Wednesday,? (November 25|25 November),? 2026, .*strikes/);

  // Another day first, so the pinned one is a choice and not where the page began.
  await dayButton(page, /(November 24|24 November),? 2026/).click();
  await expect(page).toHaveURL(/\/archive\/2026-11-24$/);
  await expect(dayHeading(page)).toHaveText(/(November 24|24 November),? 2026/);

  await pinned.click();
  await expect(page).toHaveURL(new RegExp(`/archive/${PINNED}$`));
  await expect(dayHeading(page)).toHaveText(PINNED_WORDS);
  await expect(pinned).toHaveAttribute("aria-pressed", "true");

  // Back is the day before again.
  await page.goBack();
  await expect(page).toHaveURL(/\/archive\/2026-11-24$/);
  await expect(dayHeading(page)).toHaveText(/(November 24|24 November),? 2026/);
});

test("a storm's link opens the map on its window, at its moment, on that storm", async ({ page }) => {
  await page.goto(`/archive/${PINNED}`);
  const open = page.getByRole("link", { name: "Open on the map" }).first();
  await expect(open).toBeVisible({ timeout: 30_000 });
  const link = new URL((await open.getAttribute("href"))!, "https://meteocool.com");
  expect(link.pathname).toBe("/");
  const stamp = /^\d{8}T\d{4}Z$/;
  for (const key of ["from", "to", "t"]) expect(link.searchParams.get(key)).toMatch(stamp);
  const [from, to, t] = ["from", "to", "t"].map((key) => link.searchParams.get(key)!);
  expect(from <= t && t <= to).toBe(true);
  // The day's strongest storm, at its peak, which the archive still keeps.
  const strongest = archiveDay("eu", PINNED)!.top_storms[0];
  expect(link.searchParams.get("storm")).toBe(strongest.id);
  const peak = new Date(strongest.peak_at * 1000).toISOString().replace(/[-:]/g, "").slice(0, 13);
  expect(t).toBe(`${peak}Z`);
});

test("a day's own address opens on that day", async ({ page }) => {
  await page.goto(`/archive/${PINNED}`);
  await expect(dayHeading(page)).toHaveText(PINNED_WORDS, { timeout: 30_000 });
  await expect(dayButton(page, PINNED_WORDS)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "The strongest storms" })).toBeVisible();
  // The address stays the day's: nothing chose another.
  await expect(page).toHaveURL(new RegExp(`/archive/${PINNED}$`));
});

test("nothing on the page is wider than a phone", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "iphone", "a phone's width");
  for (const address of ["/archive", `/archive/${PINNED}`]) {
    await page.goto(address);
    await expect(dayButton(page, PINNED_WORDS)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("link", { name: "Open on the map" }).first()).toBeVisible();
    const { scroll, client } = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
    }));
    expect(scroll, `${address} scrolls sideways`).toBeLessThanOrEqual(client);
  }
});

test("switching region reads the other region's day, never the last region's", async ({ page }) => {
  await page.goto(`/archive/${PINNED}`);
  await expect(page.locator(".day .lede p").first()).toContainText("Europe", { timeout: 30_000 });
  await page.getByRole("group", { name: "Region" }).getByRole("button", { name: "North America" }).click();
  await expect(page).toHaveURL(new RegExp(`/archive/${PINNED}\\?region=na$`));
  await expect(page.locator(".day .lede p").first()).toContainText("North America");
  await expect(page.locator(".day .lede p").first()).not.toContainText("Europe");
});

test("a day that could not be fetched says so, and is fetched again on the reader's word", async ({ page }) => {
  let down = true;
  let asked = 0;
  await page.route(/\/v3\/archive\/days\/2026-11-24\?/, (route) => {
    asked += 1;
    return down ? route.fulfill({ status: 503, contentType: "application/json", body: "{}" }) : route.fallback();
  });
  await page.goto("/archive/2026-11-24");
  // Once the days are in: the page asks for the day again with them by itself.
  const day = dayButton(page, /(November 24|24 November),? 2026/);
  await expect(day).toBeVisible({ timeout: 30_000 });
  const problem = page.locator(".day").getByRole("alert");
  await expect(problem).toContainText("could not be loaded");

  // Choosing the day on show again asks for it again, and is no new step back.
  const steps = await page.evaluate(() => history.length);
  const before = asked;
  await day.click();
  await expect.poll(() => asked).toBeGreaterThan(before);
  await expect(problem).toContainText("could not be loaded");
  expect(await page.evaluate(() => history.length)).toBe(steps);
  await expect(page).toHaveURL(/\/archive\/2026-11-24$/);

  down = false;
  await problem.getByRole("button", { name: "Try again" }).click();
  await expect(problem).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "The strongest storms" })).toBeVisible();
});

test("switching region forgets that the last region's day could not be fetched", async ({ page }) => {
  await page.route(/\/v3\/archive\/days\/2026-11-25\?region=eu/, (route) => (
    route.fulfill({ status: 503, contentType: "application/json", body: "{}" })));
  await page.route(/\/v3\/archive\/days\?region=na/, (route) => (
    route.fulfill({ status: 503, contentType: "application/json", body: "{}" })));
  // The archive's own page, on the stormiest recent day: 25 November, which fails.
  await page.goto("/archive");
  const caption = page.locator(".caption");
  await expect(caption).toContainText("could not be loaded", { timeout: 30_000 });
  await page.getByRole("group", { name: "Region" }).getByRole("button", { name: "North America" }).click();
  await expect(page.locator("#calendar").getByRole("alert")).toBeVisible();
  await expect(caption).not.toContainText("could not be loaded");
  await expect(caption.getByRole("button", { name: "Try again" })).toHaveCount(0);
});

test("moving from one day pointed at to the next keeps the last on the map until the next is in", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/v3\/archive\/days\/2026-11-23\?region=eu/, async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto(`/archive/${PINNED}`);
  const caption = page.locator(".caption");
  await expect(caption).toContainText(/Nov 25|25 Nov/, { timeout: 30_000 });
  // Pointing at a day (or reaching it from the keyboard) shows it on the map.
  await dayButton(page, /(November 24|24 November),? 2026/).focus();
  await expect(caption).toContainText(/Nov 24|24 Nov/);
  // The next one on its way: the 24th stays, never the day on show in between.
  await dayButton(page, /(November 23|23 November),? 2026/).focus();
  await page.waitForTimeout(400);
  expect(await caption.textContent()).toMatch(/Nov 24|24 Nov/);
  release();
  await expect(caption).toContainText(/Nov 23|23 Nov/);
});
