import type { Page } from "@playwright/test";
import { expect, test } from "./test";
import { noGeocoder, settled } from "./app";

/**
 * The lightning histogram clears its previous bars and tooltips on empty or
 * failed stats, ignores stale out-of-order responses after panning, and
 * exposes an accessible summary of counts and time range.
 */

const LIGHTNING_VIEW = "/?layer=lightning&latLonZ=50.50000,9.50000,6.00";

function makeBins(values: Record<number, number>): number[] {
  const bins = Array(30).fill(0);
  for (const [index, count] of Object.entries(values)) {
    bins[Number(index)] = count;
  }
  return bins;
}

async function panBy(page: Page, dx: number, dy: number): Promise<void> {
  await page.evaluate(([x, y]) => {
    const map = window.lm.getCurrentMap()!;
    const view = map.getView();
    const center = view.getCenter()!;
    view.setCenter([center[0] + x, center[1] + y]);
  }, [dx, dy]);
}

async function canvasHasBarInk(page: Page): Promise<boolean> {
  return page.locator(".strip-body canvas").evaluate((canvas) => {
    const el = canvas as HTMLCanvasElement;
    const ctx = el.getContext("2d");
    if (!ctx || el.width === 0 || el.height === 0) return false;
    const { data } = ctx.getImageData(0, 0, el.width, el.height);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const spread = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
      if (spread > 25) return true;
    }
    return false;
  });
}

test("clears stale bars on empty or failed stats, recovers and ignores late responses", async ({ page }) => {
  await noGeocoder(page);

  await page.route(/\/v3\/lightning\/layer(?:\?|$)/, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      most_recent_strike: 1_795_000_000,
      num_strikes: 120,
      processed_time: 1_795_000_000,
      tile_id: "00000000-0000-0000-0000-000000000000",
    }),
  }));

  await page.route(/\/v3\/lightning\/baseline(?:\?|$)/, (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ baseline: 1_795_000_000, strikes: [] }),
  }));

  type ResponsePlan =
    | { kind: "json"; bins: number[] }
    | { kind: "error"; status: number }
    | { kind: "deferred"; bins: number[]; release: Promise<void> };

  let releaseLate!: () => void;
  const lateGate = new Promise<void>((resolve) => {
    releaseLate = resolve;
  });
  let markLateFulfilled!: () => void;
  const lateFulfilled = new Promise<void>((resolve) => {
    markLateFulfilled = resolve;
  });

  // Initial view: 30 nonzero bins (total 120, peak 45)
  let currentPlan: ResponsePlan = {
    kind: "json",
    bins: makeBins({ 0: 10, 5: 12, 12: 8, 20: 45, 29: 45 }),
  };

  let statsRequests = 0;
  let deferredDispatched = false;
  await page.route(/\/v3\/lightning\/stats\?/, async (route) => {
    const plan = currentPlan;
    statsRequests += 1;
    if (plan.kind === "deferred") {
      deferredDispatched = true;
      await plan.release;
    }
    if (plan.kind === "error") {
      return route.fulfill({ status: plan.status, contentType: "application/json", body: "{}" });
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ time: 1_795_000_000, bins: plan.bins, bin_size_min: 1 }),
    });
    if (plan.kind === "deferred") markLateFulfilled();
  });

  await page.goto(LIGHTNING_VIEW);
  const strip = page.locator(".strip-dock");
  await settled(strip);

  const canvasWrap = page.locator(".strip-body .canvas-wrap");
  const canvas = page.locator(".strip-body canvas");
  const emptyMessage = strip.getByRole("status");

  // Phase 1: nonzero bars render with accessible summary
  await expect.poll(() => statsRequests).toBeGreaterThanOrEqual(1);
  await expect(emptyMessage).toHaveCount(0);
  await expect(canvasWrap).toHaveCSS("visibility", "visible");
  await expect.poll(() => canvasHasBarInk(page)).toBe(true);
  await expect(canvas).toHaveAttribute("role", "img");
  await expect(canvas).toHaveAttribute("aria-label", /120 strikes.*30 minutes.*45 per minute/);

  // Trigger a tooltip/hover near the busiest bar at the right edge before panning away
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.95, box.y + box.height * 0.5);

  // Phase 2: pan to valid empty area -> "No recent lightning", plot hidden and cleared
  currentPlan = { kind: "json", bins: Array(30).fill(0) };
  let before = statsRequests;
  await panBy(page, 120_000, 0);
  await page.clock.fastForward(700);
  await expect.poll(() => statsRequests).toBeGreaterThan(before);
  await expect(emptyMessage).toHaveText(/No recent lightning/);
  await expect(emptyMessage).not.toHaveText(/available/);
  await expect(canvasWrap).toHaveCSS("visibility", "hidden");
  await expect(canvas).toHaveAttribute("aria-hidden", "true");
  await expect.poll(() => canvasHasBarInk(page)).toBe(false);
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await expect(canvasWrap).toHaveCSS("visibility", "hidden");
  await expect.poll(() => canvasHasBarInk(page)).toBe(false);

  // Phase 3: pan to failed request -> "unavailable", plot remains hidden and cleared
  currentPlan = { kind: "error", status: 400 };
  before = statsRequests;
  await panBy(page, 120_000, 0);
  await page.clock.fastForward(700);
  await expect.poll(() => statsRequests).toBeGreaterThan(before);
  await expect(emptyMessage).toHaveText(/aren't available/);
  await expect(emptyMessage).not.toHaveText(/No recent lightning/);
  await expect(canvasWrap).toHaveCSS("visibility", "hidden");
  await expect(canvas).toHaveAttribute("aria-hidden", "true");
  await expect.poll(() => canvasHasBarInk(page)).toBe(false);

  // Phase 4: pan once (slow response), then pan again before it finishes -> recovery bars win, late response ignored
  currentPlan = { kind: "deferred", bins: makeBins({ 10: 99 }), release: lateGate };
  await panBy(page, 120_000, 0);
  await page.clock.fastForward(700);
  await expect.poll(() => deferredDispatched).toBe(true);

  currentPlan = {
    kind: "json",
    bins: makeBins({ 0: 5, 3: 5, 7: 5, 11: 5, 15: 5, 19: 5, 23: 5, 27: 5, 29: 5 }),
  };
  before = statsRequests;
  await panBy(page, 120_000, 0);
  await page.clock.fastForward(700);
  await expect.poll(() => statsRequests).toBeGreaterThan(before);

  await expect(emptyMessage).toHaveCount(0);
  await expect(canvasWrap).toHaveCSS("visibility", "visible");
  await expect.poll(() => canvasHasBarInk(page)).toBe(true);
  await expect(canvas).toHaveAttribute("aria-label", /45 strikes.*30 minutes.*5 per minute/);

  // Release the stale in-flight request from pan 3 and confirm it does not overwrite pan 4's chart
  releaseLate();
  await lateFulfilled;
  await page.clock.fastForward(100);
  await expect(emptyMessage).toHaveCount(0);
  await expect(canvas).toHaveAttribute("aria-label", /45 strikes.*30 minutes.*5 per minute/);

  // Dismiss and reopen by long-pressing the map: never shows stale bars/aria-label while loading
  await strip.getByRole("button", { name: "Close" }).click();
  await expect(strip).toHaveCount(0);

  let releaseReopen!: () => void;
  const reopenGate = new Promise<void>((resolve) => { releaseReopen = resolve; });
  currentPlan = { kind: "deferred", bins: makeBins({ 29: 7 }), release: reopenGate };
  const mapBox = (await page.locator("#map").boundingBox())!;
  await page.mouse.move(mapBox.x + mapBox.width / 2, mapBox.y + mapBox.height / 2);
  await page.mouse.down();
  await page.clock.fastForward(600);
  await page.mouse.up();
  await expect(strip).toBeVisible();
  await expect(canvasWrap).toHaveCSS("visibility", "hidden");
  await expect(canvas).not.toHaveAttribute("aria-label", /45 strikes/);
  releaseReopen();
  await expect(canvasWrap).toHaveCSS("visibility", "visible");
  await expect(canvas).toHaveAttribute("aria-label", /7 strikes.*30 minutes.*7 per minute/);
});
