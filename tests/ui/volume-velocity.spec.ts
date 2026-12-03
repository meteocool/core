import type { Page, Route } from "@playwright/test";
import { open3d } from "./app";
import { konrad3dStorms, konrad3dTracks, recorded, serveStorms } from "./storms";
import { expect, test } from "./test";
import { tileCentre, tileCode } from "../../src/lib/volumeBox";

/**
 * A storm's volume coloured by the wind: the panel's choice of colouring,
 * the line under it that names the radar whose velocity the colours are,
 * and the velocity itself, an object of its own beside the volume, asked
 * for only once the wind is.
 *
 * The storm is a link to a kept KONRAD3D cell given the first recorded
 * volume, as cell-volume.spec.ts does, with that volume's path answered by
 * a small box of echo and its velocity object's by Feldberg's wind through
 * it. Both are answered as the bytes the browser hands over once it has
 * undone the gzip, since nothing here sets a `Content-Encoding`.
 */
const cell = konrad3dTracks().find((track) => track.properties.active && !track.properties.child_codes.length
  && !track.properties.parent_codes.length)!;
const volume = recorded("GET_cells_volumes").volumes[0];
const velocityPath = volume.path.replace(/\.mcvx$/, ".mcvv");
/** How the cell moves, as its track's newest step says: what storm-relative velocity takes out. */
const step = cell.properties.series.at(-1);
const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
const motion = `relative to ${Math.round(step.speed_kmh)} km/h ${COMPASS[Math.round(step.heading_deg / 22.5) % 16]}`;

/** 8 by 8 voxels across with an apron of one, 4 up: a zoom-10 tile at 47 degrees north is about 26 km wide. */
const [NX, NY, NZ] = [8, 8, 4];
const STEP_M = 26_000 / 6;

/** An object as the browser hands it over: the magic, version 1, the header's length and the header, then the bytes. */
function object(magic: string, header: object, body: Buffer): Buffer {
  const text = Buffer.from(JSON.stringify(header));
  const preamble = Buffer.alloc(12);
  preamble.write(magic, 0, "ascii");
  preamble.writeUInt32LE(1, 4);
  preamble.writeUInt32LE(text.length, 8);
  return Buffer.concat([preamble, text, body]);
}

/** Whether a voxel is storm: the middle of the box, its lower three levels. */
const inStorm = (x: number, y: number, z: number) => x >= 2 && x <= 5 && y >= 2 && y <= 5 && z <= 2;

/** The volume: echo of 45 dBZ in the middle, seen well. */
function volumeBytes(): Buffer {
  const header = {
    code: volume.code, reference_time: volume.reference_time, lon: volume.lon, lat: volume.lat,
    nx: NX, ny: NY, nz: NZ, step_m: [STEP_M, STEP_M, 500], origin_m: [-4 * STEP_M, -4 * STEP_M, 0],
    dbz_floor: -32, dbz_scale: 2, sites: volume.sites, coverage: 0.9, network: volume.network, tier: 2,
    tile: volume.tile, apron: [1, 1, 0],
  };
  const voxels = Buffer.alloc(NX * NY * NZ * 2);
  for (let z = 0; z < NZ; z += 1) {
    for (let y = 0; y < NY; y += 1) {
      for (let x = 0; x < NX; x += 1) {
        if (!inStorm(x, y, z)) continue;
        const at = (z * NY + y) * NX + x;
        voxels[at * 2] = (45 + 32) * 2;
        voxels[at * 2 + 1] = 255;
      }
    }
  }
  return object("MCVX", header, voxels);
}

/** Its velocity: Feldberg's, the wind toward the radar on the storm's west side and away on its east. */
function velocityBytes(): Buffer {
  const header = {
    code: volume.code, nx: NX, ny: NY, nz: NZ, encoding: "vrad-u8", floor_dbz: 10,
    site: "defbg", site_lon: 8.003611, site_lat: 47.873611, site_height_m: 1516.1,
    nyquist_m_s: 32, dealiased: true, tilts: 10, scanned_at: volume.scanned_at, oldest_scan_at: volume.oldest_scan_at,
  };
  const plane = Buffer.alloc(NX * NY * NZ);
  for (let z = 0; z < NZ; z += 1) {
    for (let y = 0; y < NY; y += 1) {
      for (let x = 0; x < NX; x += 1) {
        if (inStorm(x, y, z)) plane[(z * NY + y) * NX + x] = x < 4 ? 128 - 30 : 128 + 30;
      }
    }
  }
  return object("MCVV", header, plane);
}

/**
 * Open the cell, its volume answered by `volumeBytes` and its list entry
 * saying `velocitySite` (left out for undefined, as an older list does), and
 * every velocity object asked for by `answer`. Gives back the paths of the
 * velocity objects asked for, as they are, and what the panels reported of
 * their pictures, a velocity program that would not build among it.
 */
async function openStorm(
  page: Page, answer: (route: Route) => Promise<void>, velocitySite?: string | null,
): Promise<{ asked: string[]; shown: string[] }> {
  const listed = velocitySite === undefined ? volume : { ...volume, velocity_site: velocitySite };
  await serveStorms(page, konrad3dStorms());
  await page.route(`**/cells/tracks/${cell.properties.code}`, (route) => route.fulfill({
    json: { ...cell, properties: { ...cell.properties, volume: listed } },
  }));
  await page.route(`**/${volume.path}`, (route) => route.fulfill({
    status: 200, contentType: "application/octet-stream", body: volumeBytes(),
  }));
  await page.route("**/*.mcvv", answer);
  const asked: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith(".mcvv")) asked.push(pathname);
  });
  const shown: string[] = [];
  page.on("console", (message) => {
    if (/Shown to the reader \((cutaway|cappi)/.test(message.text())) shown.push(message.text());
  });
  await page.goto(`/?layer=radar&cell=${cell.properties.code}`);
  return { asked, shown };
}

const colouring = (page: Page) => page.getByRole("radiogroup", { name: "What the storm is coloured by" });
/** The cutaway, there once its volume has come down. */
const cutaway = (page: Page) => page.getByRole("slider", { name: "Turn the slice through the storm" });
const legend = (page: Page) => page.getByText(/velocity from Feldberg/);
const none = (page: Page) => page.getByText("No radar's velocity reaches this storm");

test("a storm coloured by its velocity asks for it only then, and names the radar", async ({ page }) => {
  const { asked, shown } = await openStorm(page, (route) => route.fulfill({
    status: 200, contentType: "application/octet-stream", body: velocityBytes(),
  }));

  // Reflectivity until asked: nothing to say about a wind, and nothing of it fetched.
  await expect(cutaway(page)).toBeVisible({ timeout: 30_000 });
  await expect(colouring(page).getByRole("radio", { name: "Reflectivity" })).toHaveAttribute("aria-checked", "true");
  await page.waitForTimeout(1000);
  expect(asked).toEqual([]);
  await expect(legend(page)).toHaveCount(0);

  await colouring(page).getByRole("radio", { name: "Velocity" }).click();
  await expect(legend(page)).toHaveText("Green toward the radar, red away · velocity from Feldberg · Nyquist 32 m/s");
  expect(asked).toEqual([`/tiles/${velocityPath}`]);

  // Storm-relative: the opened storm's own motion taken out, as the radar tray's would be.
  await colouring(page).getByRole("radio", { name: "Storm-relative" }).click();
  await expect(legend(page)).toHaveText(`Green toward the radar, red away · velocity from Feldberg · Nyquist 32 m/s · ${motion}`);

  await colouring(page).getByRole("radio", { name: "Reflectivity" }).click();
  await expect(legend(page)).toHaveCount(0);

  // Back to the wind: the panel kept what came, and asks for nothing again.
  await colouring(page).getByRole("radio", { name: "Velocity" }).click();
  await expect(legend(page)).toBeVisible();
  expect(asked).toHaveLength(1);
  expect(shown).toEqual([]);
});

test("a storm whose velocity object is not there says no radar's velocity reaches it, once that is known", async ({ page }) => {
  let answer: () => void = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  const { asked } = await openStorm(page, async (route) => {
    await held;
    await route.fulfill({ status: 404, contentType: "application/xml", body: "<Error><Code>NoSuchKey</Code></Error>" });
  });
  await expect(cutaway(page)).toBeVisible({ timeout: 30_000 });

  await colouring(page).getByRole("radio", { name: "Velocity" }).click();
  await expect.poll(() => asked.length).toBe(1);
  // Still on its way: grey, and nothing said yet about whether any radar reaches it.
  await page.waitForTimeout(500);
  await expect(none(page)).toHaveCount(0);

  answer();
  await expect(none(page)).toBeVisible();
  await expect(legend(page)).toHaveCount(0);
});

test("a storm whose list entry says it has no velocity is never asked for it", async ({ page }) => {
  const { asked } = await openStorm(page, (route) => route.fulfill({
    status: 200, contentType: "application/octet-stream", body: velocityBytes(),
  }), null);
  await expect(cutaway(page)).toBeVisible({ timeout: 30_000 });

  await colouring(page).getByRole("radio", { name: "Velocity" }).click();
  await expect(none(page)).toBeVisible();
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
});

/*
 * The 3D map: every cloud coloured by its own velocity, fetched only while
 * the wind is shown. Three tiles of southern France, each a slab of 50 dBZ,
 * their list entries saying a radar, none, and nothing at all.
 */
const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6371008.8;
const ACROSS = 52;
const SIDE = ACROSS + 2;
const LEVELS = 16;
const SCAN = recorded("GET_cells_volumes").reference_time as string;
const RUN = SCAN.replace(/[-:]/g, "").replace(/\.\d+/, "").replace(/Z$/, "");
const TILES: Array<{ tile: [number, number, number]; site: string | null | undefined }> = [
  { tile: [10, 530, 374], site: "frnim" },
  { tile: [10, 531, 374], site: null },
  { tile: [10, 530, 375], site: undefined },
];
const tilePath = (tile: readonly number[], extension: string) => (
  `meteoradar/volumes/${RUN}/fr-${tileCode(tile[0], tile[1], tile[2])}.${extension}`
);

/** A tile's list entry, its `velocity_site` left out where it says nothing. */
function tileListed({ tile, site }: (typeof TILES)[number]) {
  const [lon, lat] = tileCentre(...tile);
  return {
    path: tilePath(tile, "mcvx"), coverage: 1, sites: ["frnim"], bytes: 0, tier: 2, scanned_at: SCAN, oldest_scan_at: SCAN,
    code: tileCode(...tile), network: "fr", lon, lat, tile, system: tileCode(...tile), feature: null, coarse: false,
    peak_dbz: 50, area_km2: 400, seed_dbz: 25, reference_time: SCAN, ...(site === undefined ? {} : { velocity_site: site }),
  };
}

/** A tile's volume: its lower half 50 dBZ, seen well. */
function tileVolume(tile: [number, number, number]): Buffer {
  const [lon, lat] = tileCentre(...tile);
  const step = (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / 2 ** tile[0] / ACROSS;
  const header = {
    code: tileCode(...tile), reference_time: SCAN, lon, lat, nx: SIDE, ny: SIDE, nz: LEVELS,
    step_m: [step, step, 500], origin_m: [-(SIDE / 2) * step, -(SIDE / 2) * step, 0],
    dbz_floor: 0, dbz_scale: 2, sites: ["frnim"], coverage: 1, network: "fr", tier: 2, tile, apron: [1, 1, 0],
  };
  const voxels = Buffer.alloc(SIDE * SIDE * LEVELS * 2);
  for (let i = 0; i < SIDE * SIDE * (LEVELS / 2); i += 1) {
    voxels[i * 2] = 100;
    voxels[i * 2 + 1] = 255;
  }
  return object("MCVX", header, voxels);
}

/** Nîmes's wind through a tile: toward the radar in its west half, away in its east. */
function tileVelocity(tile: [number, number, number]): Buffer {
  const header = {
    code: tileCode(...tile), nx: SIDE, ny: SIDE, nz: LEVELS, encoding: "vrad-u8", floor_dbz: 10,
    site: "frnim", site_lon: 4.5025, site_lat: 43.8061, site_height_m: 77,
    nyquist_m_s: 30, dealiased: true, tilts: 8, scanned_at: SCAN, oldest_scan_at: SCAN,
  };
  const plane = Buffer.alloc(SIDE * SIDE * LEVELS);
  for (let i = 0; i < SIDE * SIDE * (LEVELS / 2); i += 1) plane[i] = i % SIDE < SIDE / 2 ? 128 - 20 : 128 + 20;
  return object("MCVV", header, plane);
}

/** Each held tile's velocity, by code: a radar's, "none", or "-" for not asked for or let go. */
const velocities = (page: Page) => page.evaluate(() => {
  const capability = (window as any).lm.getCapability("cells3d");
  return Object.fromEntries([...capability.cutaways.values()].map(({ code, cutaway }: any) => [
    code, cutaway.velocity === undefined ? "-" : cutaway.velocity === null ? "none" : cutaway.velocity.header.site,
  ]));
});

test.describe("the 3D map's clouds coloured by their velocity", () => {
  test.skip(({ isMobile }) => isMobile, "one browser is enough for the fetching, which is the same in both");
  test.slow();

  test("each cloud's velocity is asked for only while the wind is shown, and let go after", async ({ page }) => {
    await page.route("**/cells/volumes**", (route) => route.fulfill({
      json: { ...recorded("GET_cells_volumes"), volumes: TILES.map(tileListed) },
    }));
    await page.route("**/*.mcvx", (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^.*?(meteoradar\/)/, "$1");
      const found = TILES.find(({ tile }) => tilePath(tile, "mcvx") === path);
      return found
        ? route.fulfill({ status: 200, contentType: "application/octet-stream", body: tileVolume(found.tile) })
        : route.fulfill({ status: 404 });
    });
    const asked: string[] = [];
    await page.route("**/*.mcvv", (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^.*?(meteoradar\/)/, "$1");
      asked.push(path);
      // Nîmes's tile has its object; the one whose list says nothing has none.
      return path === tilePath(TILES[0].tile, "mcvv")
        ? route.fulfill({ status: 200, contentType: "application/octet-stream", body: tileVelocity(TILES[0].tile) })
        : route.fulfill({ status: 404 });
    });
    const warnings: string[] = [];
    page.on("console", (message) => {
      if (/velocity shader/.test(message.text())) warnings.push(message.text());
    });

    const [lon, lat] = tileCentre(9, 265, 187);
    await open3d(page, `/?layer=cells3d&latLonZ=${lat.toFixed(5)},${lon.toFixed(5)},9.30&pitch=0&bearing=0`);
    const codes = TILES.map(({ tile }) => tileCode(...tile));
    await expect.poll(async () => Object.keys(await velocities(page)).sort(), { timeout: 30_000 }).toEqual([...codes].sort());

    // Reflectivity: not one velocity object asked for.
    await page.waitForTimeout(1000);
    expect(asked).toEqual([]);

    const colouring = page.getByRole("radiogroup", { name: "What the storms are coloured by" });
    await colouring.getByRole("radio", { name: "Velocity" }).click();
    await expect.poll(() => velocities(page)).toEqual({ [codes[0]]: "frnim", [codes[1]]: "none", [codes[2]]: "none" });
    // The one the list says has none is never asked for; the one it says nothing of is, and is none.
    expect([...asked].sort()).toEqual([tilePath(TILES[0].tile, "mcvv"), tilePath(TILES[2].tile, "mcvv")].sort());
    // Drawn with them for a while, as a cloud and as points: both velocity programs built.
    await page.evaluate(() => (window as any).lm.getCapability("cells3d").gl.triggerRepaint());
    await page.waitForTimeout(1000);
    await page.getByRole("button", { name: /^Storm style: / }).click();
    await page.getByRole("menu", { name: "Storm style" }).getByRole("menuitemradio", { name: /^Points\b/ }).click();
    await expect(page.getByRole("button", { name: /^Storm style: / })).toHaveAccessibleName("Storm style: Points");
    await page.evaluate(() => (window as any).lm.getCapability("cells3d").gl.triggerRepaint());
    await page.waitForTimeout(1000);

    // Back to the rain: every plane let go, and nothing more asked for.
    await colouring.getByRole("radio", { name: "Reflectivity" }).click();
    await expect.poll(() => velocities(page)).toEqual({ [codes[0]]: "-", [codes[1]]: "-", [codes[2]]: "-" });
    await page.waitForTimeout(500);
    expect(asked).toHaveLength(2);
    expect(warnings).toEqual([]);
  });
});
