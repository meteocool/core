import type { Page } from "@playwright/test";
import { noGeocoder, open3d } from "./app";
import { FLAT_TERRAIN_PNG } from "./offline";
import { recorded } from "./storms";
import { expect, test } from "./test";
import { tileCentre, tileCode } from "../../src/lib/volumeBox";

/**
 * A storm's tour: the camera taken from one part of a thunderstorm to the
 * next, each named where it stands, with a caption that says what it is and
 * how it is known.
 *
 * The recorded volumes are blank, so the storm is made here: one tile of
 * sky over southern France with a shaft of heavy rain in its middle and a
 * core of stronger echo aloft beside it, which is a hail core, an overhang
 * for the updraft to be drawn under, and rain heavy enough for a downburst
 * and its gust front. A second storm is weak rain and nothing else, and has
 * no tour.
 */
const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6371008.8;
const ACROSS = 52;
const SIDE = ACROSS + 2;
const LEVELS = 24;
const SCAN = recorded("GET_cells_volumes").reference_time as string;
const RUN = SCAN.replace(/[-:]/g, "").replace(/\.\d+/, "").replace(/Z$/, "");
const TILE: [number, number, number] = [10, 530, 374];
const [LON, LAT] = tileCentre(...TILE);
const PATH = `meteoradar/volumes/${RUN}/fr-${tileCode(...TILE)}.mcvx`;
const MAP = `/?layer=cells3d&latLonZ=${LAT.toFixed(5)},${LON.toFixed(5)},9.30&pitch=0&bearing=0`;

/** An object as the browser hands it over: the magic, version 1, the header's length and the header, then the bytes. */
function object(magic: string, header: object, body: Buffer): Buffer {
  const text = Buffer.from(JSON.stringify(header));
  const preamble = Buffer.alloc(12);
  preamble.write(magic, 0, "ascii");
  preamble.writeUInt32LE(1, 4);
  preamble.writeUInt32LE(text.length, 8);
  return Buffer.concat([preamble, text, body]);
}

/** The storm's echo at a place in its tile, metres east and north of the middle and up, dBZ; 0 for none. */
function stormEcho(east: number, north: number, up: number): number {
  const off = Math.hypot(east, north);
  let dbz = off < 7000 && up < 11_000 ? 24 : 0;
  // The rain shaft, to the ground.
  if (off < 2500 && up < 5000) dbz = 52;
  // The core aloft, east of it: over weak echo, an overhang.
  if (Math.hypot(east - 4000, north) < 2000 && up >= 4000 && up < 8000) dbz = 62;
  return dbz;
}

/** Weak rain all through the tile's lower levels: a storm with nothing in it. */
const weakEcho = (_east: number, _north: number, up: number) => (up < 4000 ? 30 : 0);

function volumeBytes(echo: (east: number, north: number, up: number) => number): Buffer {
  const step = (EARTH_CIRCUMFERENCE_M * Math.cos((LAT * Math.PI) / 180)) / 2 ** TILE[0] / ACROSS;
  const header = {
    code: tileCode(...TILE), reference_time: SCAN, lon: LON, lat: LAT, nx: SIDE, ny: SIDE, nz: LEVELS,
    step_m: [step, step, 500], origin_m: [-(SIDE / 2) * step, -(SIDE / 2) * step, 0],
    dbz_floor: 0, dbz_scale: 2, sites: ["frnim"], coverage: 1, network: "fr", tier: 2, tile: TILE, apron: [1, 1, 0],
  };
  const voxels = Buffer.alloc(SIDE * SIDE * LEVELS * 2);
  for (let z = 0; z < LEVELS; z += 1) {
    for (let y = 0; y < SIDE; y += 1) {
      for (let x = 0; x < SIDE; x += 1) {
        const dbz = echo((x + 0.5 - SIDE / 2) * step, (y + 0.5 - SIDE / 2) * step, (z + 0.5) * 500);
        if (!dbz) continue;
        const at = (z * SIDE + y) * SIDE + x;
        voxels[at * 2] = dbz * 2;
        voxels[at * 2 + 1] = 255;
      }
    }
  }
  return object("MCVX", header, voxels);
}

/** The 3D map over the one storm, its list entry saying `peak` and its volume answered by `echo`. */
async function openStorm(page: Page, echo: typeof stormEcho, peak: number): Promise<void> {
  // The 3D map brought up, then Studio's own chunk and the tour's: past 45 s on a loaded machine.
  test.slow();
  await page.route("**/cells/volumes**", (route) => route.fulfill({
    json: {
      ...recorded("GET_cells_volumes"),
      volumes: [{
        path: PATH, coverage: 1, sites: ["frnim"], bytes: 0, tier: 2, scanned_at: SCAN, oldest_scan_at: SCAN,
        code: tileCode(...TILE), network: "fr", lon: LON, lat: LAT, tile: TILE, system: tileCode(...TILE), feature: null, coarse: false,
        peak_dbz: peak, area_km2: 400, seed_dbz: 25, reference_time: SCAN, velocity_site: null,
      }],
    },
  }));
  await page.route("**/*.mcvx", (route) => (new URL(route.request().url()).pathname.endsWith(PATH)
    ? route.fulfill({ status: 200, contentType: "application/octet-stream", body: volumeBytes(echo) })
    : route.fulfill({ status: 404 })));
  // Flat ground under it: the tour looks at the storm from the side, which the blank relief's floor would not let it.
  await page.route(/map\.meteocool\.com\/mapterhorn-|tiles\.mapterhorn\.com\//, (route) => route.fulfill({
    status: 200, contentType: "image/png", body: FLAT_TERRAIN_PNG,
  }));
  await open3d(page, MAP);
  await expect.poll(() => page.evaluate(() => (window as any).lm.getCapability("cells3d").cutaways.size), { timeout: 60_000 }).toBe(1);
}

const tour = (page: Page) => page.getByRole("region", { name: "Storm tour" });
const studio = (page: Page) => page.getByRole("region", { name: "meteocool Studio" });
const label = (page: Page, id: string) => page.locator(`.tour .label[data-label="${id}"]`);

/** Each stop's title and how its caption says it is known, in the tour's order. */
const STOPS: Array<[string, string | null, string | null]> = [
  ["The storm", null, null],
  ["Hail core", "Measured by radar", "hail"],
  ["Updraft", "Illustration, not measured", "updraft"],
  ["Downburst", "Estimated from the rain radar measured", "downburst"],
  ["Gust front", "Estimated from the rain radar measured", "front"],
  ["The whole storm", null, null],
];

test.describe("from Studio", () => {
  test.skip(({ isMobile }) => isMobile, "Studio's tools are a desktop's");
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("studioEnabled", "true"));
    // No flights between stops: the software renderer here draws a tilted map slowly, and the stops are the same.
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  test("the tour goes through the storm's parts, each named and said how it is known, and gives Studio back", async ({ page }) => {
    await openStorm(page, stormEcho, 62);
    await page.getByRole("button", { name: "Studio", exact: true }).click({ timeout: 90_000 });
    await expect(studio(page)).toBeVisible({ timeout: 60_000 });
    const before = await page.evaluate(() => (window as any).lm.getCapability("cells3d").gl.getCenter().toArray() as number[]);

    await studio(page).getByRole("button", { name: "Storm tour" }).click();
    // In place of Studio's tools, and reading the storm first.
    await expect(tour(page)).toBeVisible({ timeout: 30_000 });
    await expect(studio(page)).toHaveCount(0);
    await expect(tour(page).getByText("Stop 1 of 6")).toBeVisible({ timeout: 40_000 });
    // Asked for less motion, the tour waits to be played.
    await expect(tour(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();
    await expect(tour(page).getByRole("button", { name: "Previous stop" })).toBeDisabled();
    // The storm is not written into the link as a scene of the reader's own.
    expect(new URL(page.url()).searchParams.has("studio")).toBe(false);

    for (const [index, [title, manner, part]] of STOPS.entries()) {
      await expect(tour(page).getByText(`Stop ${index + 1} of 6`)).toBeVisible();
      await expect(tour(page).getByRole("heading", { name: title, exact: true })).toBeVisible();
      if (manner) await expect(tour(page).getByText(manner, { exact: true })).toBeVisible();
      if (part) {
        // Named where it stands: its label is on the screen, above the caption.
        await expect(label(page, part)).toBeVisible();
        const [box, card] = [await label(page, part).boundingBox(), await tour(page).boundingBox()];
        expect(box!.y + box!.height).toBeLessThanOrEqual(card!.y);
      }
      if (index < STOPS.length - 1) await page.keyboard.press("ArrowRight");
    }
    // The updraft is a drawing and says so on the map as well as in the caption.
    await expect(label(page, "updraft")).toContainText("illustration", { ignoreCase: true });
    await expect(label(page, "downburst")).toContainText("estimated", { ignoreCase: true });
    await expect(label(page, "hail")).toContainText("measured", { ignoreCase: true });
    await expect(tour(page).getByRole("button", { name: "Next stop" })).toBeDisabled();

    // Back a stop with the keyboard, and the storm is cut open again.
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(tour(page).getByRole("heading", { name: "Downburst", exact: true })).toBeVisible();
    await expect(page.locator(".tour path.sketch.estimated").first()).toBeAttached();

    // Escape ends it: Studio's tools again, no plane of the tour's left, the camera where it was.
    await page.keyboard.press("Escape");
    await expect(tour(page)).toHaveCount(0);
    await expect(studio(page)).toBeVisible();
    await expect(studio(page).locator(".planes button.plane")).toHaveCount(0);
    const after = await page.evaluate(() => (window as any).lm.getCapability("cells3d").gl.getCenter().toArray() as number[]);
    expect(Math.abs(after[0] - before[0]) + Math.abs(after[1] - before[1])).toBeLessThan(0.01);
  });

  test("weak rain has no tour, and Studio says so", async ({ page }) => {
    await openStorm(page, weakEcho, 30);
    await page.getByRole("button", { name: "Studio", exact: true }).click({ timeout: 90_000 });
    await expect(studio(page)).toBeVisible({ timeout: 60_000 });
    await studio(page).getByRole("button", { name: "Storm tour" }).click();
    await expect(page.getByText("No storm in view to tour. Move the map to one.")).toBeVisible();
    await expect(tour(page)).toHaveCount(0);
    await expect(studio(page)).toBeVisible();
  });
});

test.describe("from an opened storm", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await noGeocoder(page);
  });

  /** Open the storm under the middle of the map, as a reader does: by its cloud. */
  async function openPanel(page: Page): Promise<void> {
    const box = (await page.locator(".maplibre-host canvas").first().boundingBox())!;
    const headline = page.locator(".headline").first();
    const opened = () => page.evaluate(() => Boolean((window as any).lm.getCapability("cells3d").opened));
    // Again only while the storm is not open: a second click on an open one closes it, and its panel is slow to come.
    await expect(async () => {
      if (!await opened()) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect.poll(opened, { timeout: 30_000 }).toBe(true);
    }).toPass({ timeout: 90_000 });
    await expect(headline).toBeVisible({ timeout: 60_000 });
  }

  test("its panel offers the tour, on a phone as well, and the storm is open again after it", async ({ page }) => {
    await openStorm(page, stormEcho, 62);
    await openPanel(page);
    const offer = page.getByRole("button", { name: "Tour this storm" });
    await offer.scrollIntoViewIfNeeded();
    await offer.click();

    // The panel makes way for the tour, which is all of Studio there is to see.
    await expect(tour(page).getByText("Stop 1 of 6")).toBeVisible({ timeout: 90_000 });
    await expect(offer).toHaveCount(0);
    await expect(studio(page)).toHaveCount(0);
    await tour(page).getByRole("button", { name: "Next stop" }).click();
    await expect(tour(page).getByRole("heading", { name: "Hail core", exact: true })).toBeVisible();
    await expect(label(page, "hail")).toBeVisible();
    // The caption is said as the tour comes to it.
    await expect(tour(page).locator("[aria-live=polite]")).toContainText("Measured by radar");

    await tour(page).getByRole("button", { name: "End tour" }).click();
    await expect(tour(page)).toHaveCount(0);
    await expect(offer).toBeVisible({ timeout: 60_000 });
    await expect(page.locator(".studio-plane-handle")).toHaveCount(0);
  });

  test("weak rain is not offered one", async ({ page }) => {
    await openStorm(page, weakEcho, 30);
    await openPanel(page);
    await page.waitForTimeout(1000);
    await expect(page.getByRole("button", { name: "Tour this storm" })).toHaveCount(0);
  });
});
