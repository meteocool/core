import { expect, test } from "./test";
import { RADAR_VIEW, timeline } from "./app";

/**
 * A browser the bundle cannot run in is told so, and nothing starts behind
 * the notice (src/browserCheck.js). An Android WebView 91 got past the check
 * and threw on every frame of the map, for want of Object.hasOwn.
 */

for (const missing of ["Object.hasOwn", "Array.prototype.at", "window.structuredClone"]) {
  test(`without ${missing}, the page says the browser is too old and starts no map`, async ({ page }) => {
    await page.addInitScript({ content: `delete ${missing};` });
    await page.goto(RADAR_VIEW);

    await expect(page.getByRole("alert")).toContainText("This Browser Is Too Old for meteocool");
    await expect(page.getByRole("alert")).toContainText("iOS 15.4");
    await expect(timeline(page)).toBeHidden();
  });
}

/** Built-ins younger than the oldest browser let in (Safari 15.4, Chrome 98, Firefox 94). */
const LATER = [
  "Array.prototype.toSorted", "Array.prototype.toReversed", "Array.prototype.toSpliced", "Array.prototype.with",
  "Array.prototype.findLast", "Array.prototype.findLastIndex", "Array.fromAsync", "Object.groupBy", "Map.groupBy",
  "Promise.withResolvers", "Promise.try", "Set.prototype.union", "Set.prototype.intersection",
  "Set.prototype.difference", "URL.canParse", "AbortSignal.any", "AbortSignal.timeout",
];

for (const [name, url] of [["map", RADAR_VIEW], ["3D map", "/?layer=cells3d&latLonZ=50.50000,9.50000,7.00&pitch=0&bearing=0"]]) {
  test(`without the built-ins of later browsers, the ${name} runs`, async ({ page }) => {
    test.slow();
    const errors: Error[] = [];
    page.on("pageerror", (error) => errors.push(error));
    await page.addInitScript({ content: LATER.map((what) => `delete ${what};`).join("") });
    await page.goto(url);

    if (name === "map") await expect(timeline(page)).toBeVisible({ timeout: 60_000 });
    // The 3D map is up once its style has loaded.
    else await expect.poll(() => page.evaluate(() => Boolean((window as any).lm?.getCapability("cells3d")?.gl?.isStyleLoaded())), { timeout: 90_000 }).toBe(true);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(await page.evaluate(() => typeof ([] as any).toSorted)).toBe("undefined");
    expect(errors).toEqual([]);
  });
}

test("malformed ?lang=% still renders the unsupported-browser notice", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await page.addInitScript({ content: "delete Object.hasOwn;" });
  await page.goto(`${RADAR_VIEW}&lang=%`);

  await expect(page.getByRole("alert")).toContainText("This Browser Is Too Old for meteocool");
  await expect(page.getByRole("alert")).toContainText("iOS 15.4");
  await expect(timeline(page)).toBeHidden();
  expect(errors).toEqual([]);
});

test("recording and flight canvas helpers draw without CanvasRenderingContext2D.prototype.roundRect", async ({ page }) => {
  await page.addInitScript({ content: "delete CanvasRenderingContext2D.prototype.roundRect;" });
  await page.goto(RADAR_VIEW);
  await expect(timeline(page)).toBeVisible({ timeout: 30_000 });

  const result = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const [record, instruments, efbModule, tablet, physics] = await Promise.all([
      load("/src/lib/studio/record.ts"),
      load("/src/components/studio/flight/instruments.ts"),
      load("/src/components/studio/flight/efbChart.ts"),
      load("/src/components/studio/flight/assistantTablet.ts"),
      load("/src/lib/studio/flight/physics.ts"),
    ]);

    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 480;
    const context = canvas.getContext("2d")!;
    const hasRoundRect = typeof (context as unknown as { roundRect?: unknown }).roundRect;

    const storm = { lon: 10.1, lat: 50.1, peakDbz: 52, top: 10_000, heading: 90, speed: 15, hail: true };
    const telemetry = {
      state: physics.levelFlight(10, 50, 5000, 90, 210),
      cut: null,
      ias: 170,
      mach: 0.65,
      ground: 0,
      radarAltitude: 5000,
      target: { bearing: 90, distance: 20_000, seconds: 100, peakDbz: 52 },
      airport: null,
      dbz: null,
      cloud: 0,
      rain: 0,
      turbulence: 0,
      severity: 0,
      hail: 0,
      ice: 0,
      frost: 0,
      wet: 0,
      charge: 0,
      sun: 1,
      sky: 1,
      draft: 0,
      temperature: -15,
      fps: 60,
      quality: 1,
      storms: [],
      marks: [],
      section: null,
      chart: { storms: [storm], target: storm },
      time: 0,
    };

    record.drawBadge(context, { logo: null, name: "meteocool", tagline: "Rain radar", pitch: "Live" }, 6.4);
    instruments.drawPfd(context, 320, 240, telemetry, { autopilot: true, warp: false, recording: true, brake: false });
    tablet.drawAssistantTablet(context, 640, 480, 12.5);

    const efb = new efbModule.EfbChart();
    efb.draw(context, telemetry, { warp: false, scan: null, now: Date.now() });
    efb.dispose();

    const canRecord = record.canRecord();
    let recordedFrame = false;
    if (canRecord) {
      const source = document.createElement("canvas");
      source.width = 64;
      source.height = 64;
      const listeners: Array<() => void> = [];
      const recording = record.startRecording({
        source,
        aspect: "1:1",
        eachFrame: (listener: () => void) => {
          listeners.push(listener);
          return () => { listeners.length = 0; };
        },
        caption: () => "12:00",
        credits: "meteocool",
        badge: { logo: null, name: "meteocool", tagline: "Rain radar", pitch: "Live" },
      });
      for (const listener of listeners) listener();
      recordedFrame = true;
      recording.cancel();
    }

    return { hasRoundRect, canRecord, recordedFrame };
  });

  expect(result.hasRoundRect).toBe("undefined");
  if (result.canRecord) expect(result.recordedFrame).toBe(true);
});
