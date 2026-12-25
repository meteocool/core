import type { Locator, Page } from "@playwright/test";
import { expect, test } from "./test";
import { noGeocoder, open3d } from "./app";
import { recorded } from "./storms";
import { tileCentre, tileCode } from "../../src/lib/volumeBox";

/**
 * A scan built again puts its volumes at the same paths, and the list says so
 * by their `version`, or from an older backend only by their size: the map and
 * the panels then draw what is there now, with the old picture up until it
 * has come.
 *
 * The recording's volumes are blank tiles, so this serves its own: a slab of
 * echo in a coarse tile, whose strength says which edition was drawn.
 */
const TILE: [number, number, number] = [9, 265, 187];
const [LON, LAT] = tileCentre(...TILE);
const [N, LEVELS] = [54, 16];
const answer = recorded("GET_cells_volumes");
const PATH = `meteoradar/volumes/${answer.reference_time.replace(/[-:]|\.\d+|Z$/g, "")}/fr-${tileCode(...TILE)}.mcvx`;

const listed = (edition: object) => ({
  path: PATH, coverage: 1, sites: ["frnim"], tier: 2, scanned_at: answer.reference_time, oldest_scan_at: answer.reference_time,
  code: tileCode(...TILE), network: "fr", lon: LON, lat: LAT, tile: TILE, system: tileCode(...TILE), feature: null,
  coarse: true, peak_dbz: 50, area_km2: 400, seed_dbz: 25, reference_time: answer.reference_time, velocity_site: "frnim", ...edition,
});

/** An object as the browser hands it over: the magic, version 1, the header's length and the header, then the bytes. */
function object(magic: string, header: object, body: Buffer): Buffer {
  const text = Buffer.from(JSON.stringify(header));
  const head = Buffer.alloc(12);
  head.write(magic, 0, "ascii");
  head.writeUInt32LE(1, 4);
  head.writeUInt32LE(text.length, 8);
  return Buffer.concat([head, text, body]);
}

/** The volume, its lower half at `dbz`, seen well; and its velocity, one speed throughout. */
function volumeFile(dbz: number): Buffer {
  const step = (2 * Math.PI * 6371008.8 * Math.cos((LAT * Math.PI) / 180)) / 2 ** TILE[0] / (N - 2);
  const voxels = Buffer.alloc(N * N * LEVELS * 2);
  for (let i = 0; i < voxels.length / 4; i += 1) voxels.set([dbz * 2, 255], i * 2);
  return object("MCVX", {
    code: tileCode(...TILE), reference_time: answer.reference_time, lon: LON, lat: LAT, nx: N, ny: N, nz: LEVELS,
    step_m: [step, step, 500], origin_m: [-(N / 2) * step, -(N / 2) * step, 0], dbz_floor: 0, dbz_scale: 2,
    sites: ["frnim"], coverage: 1, network: "fr", tier: 2, tile: TILE, apron: [1, 1, 0],
  }, voxels);
}
const velocityFile = (speed: number): Buffer => object("MCVV", {
  code: tileCode(...TILE), nx: N, ny: N, nz: LEVELS, encoding: "vrad-u8", floor_dbz: 10, site: "frnim",
  site_lon: LON, site_lat: LAT, site_height_m: 100, nyquist_m_s: 32, dealiased: true, tilts: 10,
  scanned_at: answer.reference_time, oldest_scan_at: answer.reference_time,
}, Buffer.alloc(N * N * LEVELS, 128 + speed));

/** What the backend has now: its list entry, and the bytes at the volume's path and its velocity's. */
interface Backend { edition: object; dbz: number; speed: number; fails?: boolean; until?: Promise<void>; asked: string[] }

async function serve(page: Page): Promise<Backend> {
  const backend: Backend = { edition: { version: "one", bytes: 1000 }, dbz: 50, speed: 10, asked: [] };
  await page.route("**/cells/volumes**", (route) => route.fulfill({ json: { ...answer, volumes: [listed(backend.edition)] } }));
  await page.route(/\.mcv[xv]$/, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (!pathname.endsWith(PATH.replace(/x$/, "")) && !/fr-T\d+\.mcv[xv]$/.test(pathname)) return route.fulfill({ status: 404 });
    backend.asked.push(pathname.slice(-4));
    await backend.until;
    if (backend.fails) return route.fulfill({ status: 400 });
    return route.fulfill({
      status: 200, contentType: "application/octet-stream",
      body: pathname.endsWith("x") ? volumeFile(backend.dbz) : velocityFile(backend.speed),
    });
  });
  return backend;
}

/** The next list refresh, landed. */
const refresh = (page: Page) => page.evaluate(async () => {
  const capability = (window as any).lm.getCapability("cells3d");
  await capability.refresh();
});

test.describe("on the 3D map", () => {
  test.slow();

  /** Every set of clouds handed to the layer: the echo of each, and its velocity's byte. */
  const watch = (page: Page) => page.evaluate(() => {
    const { cloudsLayer } = (window as any).lm.getCapability("cells3d");
    const pushes: Array<Array<[number, number | null]>> = [];
    (window as any).__pushes = pushes;
    const set = cloudsLayer.setClouds.bind(cloudsLayer);
    cloudsLayer.setClouds = (next: any[]) => {
      pushes.push(next.map(({ cutaway }) => [cutaway.voxels[0] / 2, cutaway.velocity?.plane[0] ?? null]));
      return set(next);
    };
  });
  const pushes = (page: Page): Promise<Array<Array<[number, number | null]>>> => page.evaluate(() => (window as any).__pushes);
  const drawn = (page: Page) => page.evaluate(() => (
    [...(window as any).lm.getCapability("cells3d").cutaways.values()].map(({ cutaway }: any) => cutaway.voxels[0] / 2)
  ));

  async function open(page: Page): Promise<Backend> {
    const backend = await serve(page);
    await open3d(page, `/?layer=cells3d&latLonZ=${LAT.toFixed(5)},${LON.toFixed(5)},9.00&pitch=0&bearing=0`);
    await expect.poll(() => drawn(page).catch(() => []), { timeout: 30_000 }).toEqual([50]);
    await expect.poll(() => page.evaluate(() => Boolean((window as any).lm.getCapability("cells3d").cloudsLayer))).toBe(true);
    await watch(page);
    return backend;
  }

  for (const [said, edition] of [["version", { version: "two", bytes: 1000 }], ["size", { bytes: 1001 }]] as const) {
    test(`a volume whose ${said} changed is fetched again, once, and takes the old one's place`, async ({ page }) => {
      const backend = await open(page);
      await refresh(page);
      expect(backend.asked, "nothing changed").toEqual(["mcvx"]);

      let come = () => {};
      Object.assign(backend, { edition, dbz: 40, until: new Promise<void>((resolve) => { come = resolve; }) });
      await refresh(page);
      await expect.poll(() => backend.asked.length, { timeout: 30_000 }).toBe(2);
      expect(await drawn(page), "the old one stays until the new one is in").toEqual([50]);
      come();
      await expect.poll(() => drawn(page), { timeout: 30_000 }).toEqual([40]);
      expect((await pushes(page)).every((clouds) => clouds.length === 1), "never nothing between").toBe(true);

      await refresh(page);
      await page.waitForTimeout(500);
      expect(backend.asked, "nor again").toEqual(["mcvx", "mcvx"]);
    });
  }

  test("one that will not come leaves the old one up, and is asked for again", async ({ page }) => {
    const backend = await open(page);
    Object.assign(backend, { edition: { version: "two" }, dbz: 40, fails: true });
    await refresh(page);
    await expect.poll(() => backend.asked.length, { timeout: 30_000 }).toBe(4);
    await refresh(page);
    expect(await drawn(page), "let go of after three tries, and still drawn").toEqual([50]);
    Object.assign(backend, { edition: { version: "three" }, fails: false });
    await refresh(page);
    await expect.poll(() => drawn(page), { timeout: 30_000 }).toEqual([40]);
    expect((await pushes(page)).every((clouds) => clouds.length === 1)).toBe(true);
  });

  test("coloured by the wind, the new volume comes with its own", async ({ page }) => {
    const backend = await open(page);
    await page.evaluate(() => (window as any).lm.getCapability("cells3d").applyPaint({ quantity: "velocity", motion: null }));
    await expect.poll(() => backend.asked).toEqual(["mcvx", "mcvv"]);
    await page.waitForTimeout(500);
    Object.assign(backend, { edition: { version: "two" }, dbz: 40, speed: 20 });
    const before = (await pushes(page)).length;
    await refresh(page);
    await expect.poll(() => drawn(page), { timeout: 30_000 }).toEqual([40]);
    expect(backend.asked).toEqual(["mcvx", "mcvv", "mcvx", "mcvv"]);
    const seen = (await pushes(page)).slice(before).map(([cloud]) => cloud);
    expect(seen.at(-1)).toEqual([40, 148]);
    expect(seen.filter(([, byte]) => byte === null), "never grey between").toEqual([]);
  });
});

test("an open panel draws the new volume and its wind in place, its slice where it was", async ({ page, isMobile }) => {
  test.skip(isMobile, "a phone's sheet shows the same two pictures, once pulled up");
  test.slow();
  await noGeocoder(page);
  // Still pictures: nothing turns or sweeps, so only the volume can change them.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const backend = await serve(page);
  const [, scan, code] = /volumes\/(\d{8}T\d{6})\/(.+)\.mcvx$/.exec(PATH)!;
  await open3d(page, `/?layer=cells3d&cloud=${scan}/${code}`);
  const asked = (kind: string) => backend.asked.filter((one) => one === kind).length;
  /** The picture's mean colour, red, green and blue: the storm's over a ground that stays. */
  const colour = async (canvas: Locator): Promise<number[]> => {
    const png = (await canvas.screenshot()).toString("base64");
    return page.evaluate(async (data) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d")!;
      context.drawImage(image, 0, 0);
      const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
      return [0, 1, 2].map((channel) => pixels.reduce((sum, value, i) => (i % 4 === channel ? sum + value : sum), 0) / (pixels.length / 4));
    }, png);
  };
  const paint = (quantity: string) => page.getByRole("radiogroup", { name: "What the storm is coloured by" })
    .getByRole("radio", { name: quantity, exact: true }).click();
  /** Replace the volume, and wait until the panel has drawn it. */
  const replaced = async (canvas: Locator, next: Partial<Backend>) => {
    const before = await colour(canvas);
    Object.assign(backend, next);
    await refresh(page);
    await expect.poll(() => colour(canvas), { timeout: 30_000 }).not.toEqual(before);
    return colour(canvas);
  };

  // The CAPPI, on the 3D map's panel.
  const cappi = page.getByRole("slider", { name: "Height of the slice" });
  await expect(cappi).toBeVisible({ timeout: 60_000 });
  await cappi.press("ArrowDown");
  const height = await cappi.getAttribute("aria-valuenow");
  await replaced(cappi, { edition: { version: "two" }, dbz: 30 });
  expect(await cappi.getAttribute("aria-valuenow")).toBe(height);

  // The cutaway, on the flat map's, coloured by the wind: away is red, toward green.
  await page.evaluate(() => (window as any).lm.setTarget("radar", "map"));
  const cutaway = page.getByRole("slider", { name: "Turn the slice through the storm" });
  await expect(cutaway).toBeVisible({ timeout: 30_000 });
  await cutaway.press("ArrowRight");
  await paint("Velocity");
  await expect.poll(async () => { const [r, g] = await colour(cutaway); return r > g + 2; }, { timeout: 30_000 }).toBe(true);
  const [volumes, winds] = [asked("mcvx"), asked("mcvv")];
  const [red, green] = await replaced(cutaway, { edition: { version: "three" }, speed: -30 });
  expect(green, "straight from red to green, with no grey between").toBeGreaterThan(red + 2);
  expect(await cutaway.getAttribute("aria-valuenow")).toBe("5");
  // The volume for the panel and for the 3D map behind it, which `refresh` is of.
  expect([asked("mcvx") - volumes, asked("mcvv") - winds]).toEqual([2, 1]);
});
