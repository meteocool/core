import assert from "node:assert/strict";
import test from "node:test";
import { decodeCutaway, decodeVelocity, velocityPath } from "../../src/lib/volumeDecode.ts";
import type { Cutaway, CutawayHeader, CutawayVelocity, VelocityHeader } from "../../src/lib/volumeDecode.ts";
import { loadOpenedVelocity, loadVelocity } from "../../src/lib/cellCutaway.ts";
import { parentOf, parentVelocity, stitchQuad, tileCode } from "../../src/lib/volumeBox.ts";
import {
  bearingInBox, motionTakenOut, paletteByte, radarInBox, repaints, velocityCaption, withVelocity,
} from "../../src/lib/volumeVelocity.ts";
import { bytesPerVoxel, volumeTextureBytes } from "../../src/lib/gpuBudget.ts";
import { fromSite, stormRelative } from "../../src/lib/sweepGeometry.ts";
import { RADAR_SITES } from "../../src/lib/radarSites.ts";
import { VELOCITY_UNREACHED, VELOCITY_UNRESOLVED, velocityTable, volumeVelocityTable } from "../../src/colormaps.ts";
import type { CellVolume } from "../../src/api/index.ts";
import type { Translate } from "../../src/locale/t.ts";

/** An object as it comes off the wire once the browser has undone the gzip: the magic, a version, the header, the bytes. */
function encode(magic: string, version: number, header: unknown, ...blocks: Uint8Array[]): ArrayBuffer {
  const text = new TextEncoder().encode(typeof header === "string" ? header : JSON.stringify(header));
  const out = new Uint8Array(12 + text.length + blocks.reduce((sum, block) => sum + block.length, 0));
  out.set(new TextEncoder().encode(magic), 0);
  const view = new DataView(out.buffer);
  view.setUint32(4, version, true);
  view.setUint32(8, text.length, true);
  out.set(text, 12);
  let at = 12 + text.length;
  for (const block of blocks) {
    out.set(block, at);
    at += block.length;
  }
  return out.buffer;
}

/** A box of 4 by 3 by 2 voxels, the storm in the middle of its lower level. */
const SMALL = {
  code: "T100054400355", reference_time: "2026-11-05T16:50:00Z", lon: 11.4, lat: 48.1,
  nx: 4, ny: 3, nz: 2, step_m: [250, 250, 500], origin_m: [-500, -375, 0], dbz_floor: -32, dbz_scale: 2,
  sites: ["deisn"], coverage: 0.9, tile: [10, 544, 355], apron: [0, 0, 0],
};
const COUNT = 4 * 3 * 2;

test("the grid needs whole, positive dimensions and three usable steps even when the bytes fit", () => {
  for (const change of [{ nx: 1.5, ny: 8 }, { nx: -4, ny: -3 }, { nx: 0 }, { nx: 257 }, { nz: 65 }]) {
    assert.throws(() => decodeCutaway(encode("MCVX", 1, { ...SMALL, ...change }, echo())), /volume dimensions/);
  }
  for (const step_m of [null, [250, 250], [250, 0, 500], [250, 250, -1], ["250", 250, 500]]) {
    assert.throws(() => decodeCutaway(encode("MCVX", 1, { ...SMALL, step_m }, echo())), /volume step/);
  }
  for (const apron of [[-1, 0, 0], [2, 0, 0]]) {
    assert.throws(() => decodeCutaway(encode("MCVX", 1, { ...SMALL, apron }, echo())), /volume apron/);
  }
});

test("tiles, older boxes and stitched panels fit, and a larger parent is checked before stitching", () => {
  for (const side of [106, 160, 210]) {
    const grid = { ...SMALL, nx: side, ny: side, nz: 32 };
    const volume = decodeCutaway(encode("MCVX", 1, grid, new Uint8Array(side * side * 32 * 2)));
    assert.deepEqual(volume.extentM, [side * 250, side * 250, 16_000]);
  }
  assert.throws(() => stitchQuad({ nx: 160, nz: 32 }, [], 2), /volume dimensions/);
});

/** Reflectivity and confidence, every voxel 40 dBZ and seen. */
const echo = () => Uint8Array.from({ length: COUNT * 2 }, (_, i) => (i % 2 ? 255 : (40 + 32) * 2));

/** Isen, as a velocity object's header names its radar. */
const ISEN: VelocityHeader = {
  code: SMALL.code, nx: SMALL.nx, ny: SMALL.ny, nz: SMALL.nz, encoding: "vrad-u8", floor_dbz: 10,
  site: "deisn", site_lon: 12.101779, site_lat: 48.174705, site_height_m: 677.8,
  nyquist_m_s: 32, dealiased: true, tilts: 10, scanned_at: "2026-11-05T16:50:00Z", oldest_scan_at: "2026-11-05T16:45:00Z",
};

/** One byte a voxel, each its own. */
const plane = () => Uint8Array.from({ length: COUNT }, (_, i) => 100 + i);

test("a volume reads as version 1, with no velocity in it until its own is asked for", () => {
  const cutaway = decodeCutaway(encode("MCVX", 1, SMALL, echo()));

  assert.equal(cutaway.voxels.length, COUNT * 2);
  assert.equal(cutaway.voxels[0], 144);
  assert.equal(cutaway.velocity, undefined);
  assert.deepEqual(cutaway.extentM, [1000, 750, 1000]);
});

test("a volume of any other version is refused as unknown, a velocity plane after it or not", () => {
  assert.throws(() => decodeCutaway(encode("MCVX", 2, { ...SMALL, velocity: ISEN }, echo(), plane())), /unknown volume version 2/);
  assert.throws(() => decodeCutaway(encode("MCVX", 2, SMALL, echo())), /unknown volume version 2/);
  assert.throws(() => decodeCutaway(encode("MCVX", 3, SMALL, echo())), /unknown volume version 3/);
});

test("a volume whose bytes do not match its header is refused, saying how many each has", () => {
  assert.throws(() => decodeCutaway(encode("MCVX", 1, SMALL, echo(), plane())), /is 72 bytes, header wants 48/);
  assert.throws(() => decodeCutaway(new ArrayBuffer(4)), /not a volume/);
  assert.throws(() => decodeCutaway(encode("MCVV", 1, ISEN, plane())), /not a volume/);
  assert.throws(() => decodeCutaway(encode("MCVX", 1, SMALL, echo()).slice(0, 40)), /header wants \d+ bytes/);
});

test("a velocity object reads as its radar and one byte a voxel, in the volume's order", () => {
  const velocity = decodeVelocity(encode("MCVV", 1, ISEN, plane()), SMALL);

  assert.ok(velocity);
  assert.deepEqual([...velocity.plane], [...plane()]);
  assert.equal(velocity.header.site, "deisn");
  assert.equal(velocity.header.site_lon, 12.101779);
  assert.equal(velocity.header.nyquist_m_s, 32);
  assert.equal(velocity.header.dealiased, true);
});

test("a velocity object that cannot be laid over the volume is none, never an error", () => {
  const read = (header: Partial<VelocityHeader> | string, bytes = plane(), magic = "MCVV", version = 1) => (
    decodeVelocity(encode(magic, version, typeof header === "string" ? header : { ...ISEN, ...header }, bytes), SMALL)
  );
  assert.ok(read({}));
  // Not a velocity object at all: a volume where one was asked for.
  assert.equal(decodeVelocity(encode("MCVX", 1, SMALL, echo()), SMALL), null);
  assert.equal(read({}, plane(), "MCVQ"), null);
  // A version or an encoding this does not know.
  assert.equal(read({}, plane(), "MCVV", 2), null);
  assert.equal(read({}, plane(), "MCVV", 0), null);
  assert.equal(read({ encoding: "vrad-u16" }), null);
  assert.equal(read({ encoding: undefined }), null);
  // Another size than the volume's, by its header or by its bytes.
  assert.equal(read({ nx: 3 }), null);
  assert.equal(read({ ny: 4 }), null);
  assert.equal(read({ nz: 1 }), null);
  assert.equal(read({}, plane().subarray(1)), null);
  assert.equal(read({}, Uint8Array.from([...plane(), 0])), null);
  // No radar to measure a bearing from.
  assert.equal(read({ site_lon: undefined }), null);
  // A header that is not whole, or not JSON.
  assert.equal(decodeVelocity(encode("MCVV", 1, ISEN, plane()).slice(0, 30), SMALL), null);
  assert.equal(read("{not json"), null);
  assert.equal(decodeVelocity(new ArrayBuffer(6), SMALL), null);
});

test("a volume's velocity is at its own path with mcvv in place of mcvx", () => {
  assert.equal(
    velocityPath("meteoradar/volumes/20261203T120000/de-T100054400355.mcvx"),
    "meteoradar/volumes/20261203T120000/de-T100054400355.mcvv",
  );
  // Only the extension: a folder named like one is left alone.
  assert.equal(velocityPath("a.mcvx/b/c.mcvx"), "a.mcvx/b/c.mcvv");
  assert.equal(velocityPath("meteoradar/volumes/20261203T120000/de-T100054400355.mcvv"), null);
  assert.equal(velocityPath("meteoradar/volumes/20261203T120000/de-T100054400355"), null);
});

/** A bucket that answers from `objects`, by path, and 404 for anything else; it lists what it is asked for. */
function bucket(objects: Record<string, ArrayBuffer | number>) {
  const asked: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    // The path under the tile base, bucket first, as the list gives it.
    const path = url.slice(url.indexOf("meteoradar/"));
    asked.push(path);
    const answer = objects[path] ?? 404;
    return typeof answer === "number" ? new Response(null, { status: answer }) : new Response(answer, { status: 200 });
  }) as typeof fetch;
  return { asked, restore: () => { globalThis.fetch = original; } };
}

const PATH = "meteoradar/volumes/20261105T165000/de-T100054400355.mcvx";
const VELOCITY_PATH = "meteoradar/volumes/20261105T165000/de-T100054400355.mcvv";

test("a volume the list says has no velocity is never asked for it", async () => {
  const server = bucket({ [VELOCITY_PATH]: encode("MCVV", 1, ISEN, plane()) });
  try {
    assert.equal(await loadVelocity({ path: PATH, velocity_site: null }, SMALL), null);
    assert.deepEqual(server.asked, []);
    // Named, or not said at all, it is asked for.
    assert.ok(await loadVelocity({ path: PATH, velocity_site: "deisn" }, SMALL));
    assert.ok(await loadVelocity({ path: PATH }, SMALL));
    assert.deepEqual(server.asked, [VELOCITY_PATH, VELOCITY_PATH]);
  } finally {
    server.restore();
  }
});

test("a velocity object that is not there is none, and any other refusal a failure", async () => {
  for (const status of [403, 404]) {
    const server = bucket({ [VELOCITY_PATH]: status });
    try {
      assert.equal(await loadVelocity({ path: PATH }, SMALL), null);
    } finally {
      server.restore();
    }
  }
  const server = bucket({ [VELOCITY_PATH]: 400 });
  try {
    await assert.rejects(loadVelocity({ path: PATH }, SMALL), /velocity .*\.mcvv: 400/);
  } finally {
    server.restore();
  }
});

/**
 * A core tile of 4 inner voxels a side and an apron of 1, two levels deep:
 * every reflectivity byte `mark`.
 */
function child(x: number, y: number, mark: number): Cutaway {
  const [n, nz] = [6, 2];
  const voxels = new Uint8Array(n * n * nz * 2).map((_, i) => (i % 2 ? 255 : mark));
  const header = {
    code: tileCode(11, x, y), nx: n, ny: n, nz, step_m: [250, 250, 500], origin_m: [-750, -750, 0],
    tile: [11, x, y], apron: [1, 1, 0], sites: ["deisn"], coverage: 0.8, dbz_floor: -32, dbz_scale: 2,
  } as unknown as CutawayHeader;
  return { header, voxels, extentM: [1500, 1500, 1000], centreKm: [0, 0, 0], halfKm: [1, 1, 1] };
}

/** The size the four core tiles share. */
const CHILD = { nx: 6, ny: 6, nz: 2, apron: [1, 1, 0] as [number, number, number] };

/** A core tile's velocity, every byte `mark`, from the radar `site`. */
const velocityOf = (x: number, y: number, mark: number, site = "deisn"): CutawayVelocity => ({
  header: { ...ISEN, code: tileCode(11, x, y), nx: 6, ny: 6, nz: 2, site },
  plane: new Uint8Array(6 * 6 * 2).fill(mark),
});

const placed = (header: CutawayHeader, voxels: Uint8Array) => ({ header, voxels }) as unknown as Cutaway;

test("a core's parent stitches its tiles' velocity as it stitches their voxels", () => {
  // North-west, north-east, south-west, south-east, all from Isen; the south-west one opened.
  const children = [child(100, 200, 11), child(101, 200, 22), child(100, 201, 33), child(101, 201, 44)];
  const velocities = [velocityOf(100, 200, 11), velocityOf(101, 200, 22), velocityOf(100, 201, 33), velocityOf(101, 201, 44)];

  const parent = parentOf(children[2], children, placed);
  const velocity = parentVelocity(CHILD, velocities, 2)!;

  const at = (column: number, row: number, level = 0) => velocity.plane[(level * 10 + row) * 10 + column];
  assert.equal(velocity.plane.length, 10 * 10 * 2);
  // The parent's size, and the opened tile's radar.
  assert.equal(velocity.header.nx, 10);
  assert.equal(velocity.header.ny, 10);
  assert.equal(velocity.header.nz, 2);
  assert.equal(velocity.header.site, "deisn");
  // Rows run south to north, as the reflectivity's do: the south-west tile fills the lower left.
  assert.equal(at(2, 2), 33);
  assert.equal(at(7, 2), 44);
  assert.equal(at(2, 7, 1), 11);
  assert.equal(at(7, 7, 1), 22);
  // And each quarter's velocity sits under its own reflectivity, all the way across.
  for (let level = 0; level < 2; level += 1) {
    for (let i = 0; i < 100; i += 1) {
      assert.equal(parent.voxels[(level * 100 + i) * 2], velocity.plane[level * 100 + i]);
    }
  }
});

test("a sibling with another radar's velocity, or none, leaves its quarter zero", () => {
  // One radar's wind per picture: Feldberg's beside Isen's would be another radial direction.
  const velocities = [velocityOf(100, 200, 11, "defbg"), null, velocityOf(100, 201, 33), velocityOf(101, 201, 44)];

  const velocity = parentVelocity(CHILD, velocities, 3)!;

  const at = (column: number, row: number) => velocity.plane[row * 10 + column];
  assert.equal(at(2, 7), 0);
  assert.equal(at(7, 7), 0);
  assert.equal(at(2, 2), 33);
  assert.equal(at(7, 2), 44);
  assert.equal(velocity.header.site, "deisn");
  // Opened from Feldberg's tile, Feldberg's is the only quarter drawn.
  const feldberg = parentVelocity(CHILD, velocities, 0)!;
  assert.equal(feldberg.header.site, "defbg");
  assert.equal(feldberg.plane[7 * 10 + 2], 11);
  assert.equal(feldberg.plane[2 * 10 + 2], 0);
});

test("an opened tile without velocity makes a parent without, whatever its siblings have", () => {
  const velocities = [velocityOf(100, 200, 11), velocityOf(101, 200, 22), null, velocityOf(101, 201, 44)];

  assert.equal(parentVelocity(CHILD, velocities, 2), null);
});

test("a core's parent asks for its tiles' velocity and stitches what comes", async () => {
  const folder = "meteoradar/volumes/20261105T165000/";
  const path = (x: number, y: number, extension: string) => `${folder}de-${tileCode(11, x, y)}.${extension}`;
  const object = (x: number, y: number, mark: number) => {
    const { header, plane: bytes } = velocityOf(x, y, mark);
    return encode("MCVV", 1, header, bytes);
  };
  // The north-east tile was not built; the north-west one has no velocity.
  const server = bucket({
    [path(101, 201, "mcvv")]: object(101, 201, 44), [path(100, 201, "mcvv")]: object(100, 201, 33),
  });
  const parent: Cutaway = {
    ...parentOf(child(100, 201, 33), [child(100, 200, 11), null, child(100, 201, 33), child(101, 201, 44)], placed),
    quad: { paths: [path(100, 200, "mcvx"), null, path(100, 201, "mcvx"), path(101, 201, "mcvx")], opened: 2, child: CHILD },
  };
  const volume = { path: path(100, 201, "mcvx"), velocity_site: "deisn" } as CellVolume;
  try {
    const velocity = (await loadOpenedVelocity(volume, parent))!;

    assert.deepEqual([...server.asked].sort(), [path(100, 200, "mcvv"), path(100, 201, "mcvv"), path(101, 201, "mcvv")].sort());
    assert.equal(velocity.plane[2 * 10 + 2], 33);
    assert.equal(velocity.plane[2 * 10 + 7], 44);
    assert.equal(velocity.plane[7 * 10 + 2], 0);
    assert.equal(velocity.plane[7 * 10 + 7], 0);
    // A list that says the opened tile has none: not one of the four is asked for.
    server.asked.length = 0;
    assert.equal(await loadOpenedVelocity({ ...volume, velocity_site: null }, parent), null);
    assert.deepEqual(server.asked, []);
  } finally {
    server.restore();
  }
});

test("velocity costs a third byte a voxel on the GPU, and only while it is shown", () => {
  const tile = { tile: [10, 544, 355] };
  assert.equal(volumeTextureBytes(tile, "reflectivity"), 106 * 106 * 32 * 2);
  assert.equal(volumeTextureBytes(tile, "velocity"), 106 * 106 * 32 * 3);
  assert.equal(volumeTextureBytes(tile, "srv"), 106 * 106 * 32 * 3);
  // A core's tile and a coarse one are half a tile across; a box from before tiles is 160.
  assert.equal(volumeTextureBytes({ tile: [11, 1089, 710] }, "velocity"), 54 * 54 * 32 * 3);
  assert.equal(volumeTextureBytes({ tile: [9, 272, 177] }, "reflectivity"), 54 * 54 * 32 * 2);
  assert.equal(volumeTextureBytes({ tile: null }, "srv"), 160 * 160 * 32 * 3);
  // So the same budget holds a third fewer storms while velocity is shown.
  for (const volume of [tile, { tile: [11, 1, 1] }, { tile: null }]) {
    assert.equal(volumeTextureBytes(volume, "velocity") / volumeTextureBytes(volume, "reflectivity"), 1.5);
  }
});

test("a volume the list says has no velocity is counted without a plane, one it says nothing of with one", () => {
  assert.equal(bytesPerVoxel("velocity", null), 2);
  assert.equal(bytesPerVoxel("velocity", "deisn"), 3);
  assert.equal(bytesPerVoxel("srv", null), 2);
  // An older list, or a path built here, says nothing either way.
  assert.equal(bytesPerVoxel("srv", undefined), 3);
  assert.equal(bytesPerVoxel("velocity"), 3);
  assert.equal(volumeTextureBytes({ tile: [10, 1, 1], velocity_site: null }, "srv"), 106 * 106 * 32 * 2);
  assert.equal(volumeTextureBytes({ tile: [10, 1, 1], velocity_site: "deisn" }, "velocity"), 106 * 106 * 32 * 3);
  // In reflectivity, two bytes whatever the list says.
  assert.equal(bytesPerVoxel("reflectivity", "deisn"), 2);
  assert.equal(bytesPerVoxel("reflectivity", null), 2);
  assert.equal(bytesPerVoxel("reflectivity"), 2);
});

test("the velocity radar stands in the box's frame, kilometres east and north of its centre", () => {
  // Isen from a box over Munich: about 39 km east and 1.4 km north.
  const [east, north] = radarInBox({ lon: 11.576, lat: 48.137 }, ISEN)!;
  assert.ok(Math.abs(east - (12.101779 - 11.576) * 111.32 * Math.cos((48.137 * Math.PI) / 180)) < 1e-9);
  assert.ok(Math.abs(north - (48.174705 - 48.137) * 111.32) < 1e-9);
  assert.ok(east > 38 && east < 40);
  assert.equal(radarInBox({ lon: 11.576, lat: 48.137 }, null), null);
  assert.equal(radarInBox({ lon: 11.576, lat: 48.137 }, undefined), null);
});

test("the bearing in the box's frame is the radar's own azimuth to within a couple of degrees", () => {
  // Every German radar, to boxes 100 to 250 km off in eight directions.
  let worst = 0;
  for (const [code, site] of Object.entries(RADAR_SITES)) {
    if (!code.startsWith("de")) continue;
    for (let direction = 0; direction < 360; direction += 45) {
      for (const km of [100, 250]) {
        const lat = site.lat + (km * Math.cos((direction * Math.PI) / 180)) / 111.32;
        const lon = site.lon + (km * Math.sin((direction * Math.PI) / 180)) / (111.32 * Math.cos((lat * Math.PI) / 180));
        const radar = radarInBox({ lon, lat }, { site_lon: site.lon, site_lat: site.lat })!;
        const flat = bearingInBox(radar, [0, 0]);
        const sphere = fromSite(site.lon, site.lat, lon, lat).azimuthDeg;
        worst = Math.max(worst, Math.abs(((flat - sphere + 540) % 360) - 180));
      }
    }
  }
  assert.ok(worst < 1.7, `worst ${worst.toFixed(2)} degrees`);
});

test("storm-relative velocity of a sample is the sweep's own, to the half metre a second of a byte", () => {
  const motion = { speedMs: 15, headingDeg: 60 };
  const radar: [number, number] = [-40, -25];
  for (const byte of [2, 60, 100, 127, 128, 129, 150, 200, 254]) {
    for (const point of [[0, 0], [5, -3], [-12, 8], [3, 30]] as Array<[number, number]>) {
      const v = (byte - 128) * 0.5;
      const expected = stormRelative(v, bearingInBox(radar, point), motion);
      const drawn = paletteByte(byte, point, radar, motion);
      assert.ok(drawn >= 2 && drawn <= 254);
      // Off the scale it is clamped to its ends, as the sweep's shader clamps.
      const onScale = Math.min(Math.max(expected, (2 - 128) * 0.5), (254 - 128) * 0.5);
      assert.ok(Math.abs((drawn - 128) * 0.5 - onScale) <= 0.25, `byte ${byte} at ${point}: ${drawn} for ${expected}`);
    }
  }
});

test("plain velocity takes nothing out, and the codes that hold no wind stay as they are", () => {
  const motion = { speedMs: 15, headingDeg: 60 };
  assert.deepEqual(motionTakenOut({ quantity: "velocity", motion }), { speedMs: 0, headingDeg: 0 });
  assert.deepEqual(motionTakenOut({ quantity: "srv", motion }), motion);
  for (let byte = 0; byte < 256; byte += 1) {
    assert.equal(paletteByte(byte, [3, 4], [-40, -25], { speedMs: 0, headingDeg: 0 }), byte);
  }
  for (const code of [0, 1, 255]) assert.equal(paletteByte(code, [3, 4], [-40, -25], motion), code);
});

test("a new motion redraws only a picture that takes one out", () => {
  // The motion comes with every change of the selected storm; only SRV's pixels depend on it.
  const motion = { speedMs: 10, headingDeg: 90 };
  const faster = { speedMs: 12, headingDeg: 90 };
  assert.equal(repaints(null, { quantity: "reflectivity", motion }), true);
  assert.equal(repaints({ quantity: "reflectivity", motion }, { quantity: "reflectivity", motion: faster }), false);
  assert.equal(repaints({ quantity: "velocity", motion }, { quantity: "velocity", motion: faster }), false);
  assert.equal(repaints({ quantity: "srv", motion }, { quantity: "srv", motion: faster }), true);
  assert.equal(repaints({ quantity: "srv", motion }, { quantity: "srv", motion: { ...motion } }), false);
  assert.equal(repaints({ quantity: "velocity", motion }, { quantity: "srv", motion }), true);
});

test("a storm moving straight at the radar has its own motion taken out of the wind toward it", () => {
  // The radar due west; the storm heads west at 10 m/s, all of it toward the radar.
  const toward = 128 - 20; // -10 m/s, away being positive
  assert.equal(paletteByte(toward, [0, 0], [-50, 0], { speedMs: 10, headingDeg: 270 }), 128);
});

test("the volume's palette is the sweep's, with grey where the radar did not reach or saw no echo", () => {
  const table = volumeVelocityTable();
  const sweep = velocityTable();
  assert.deepEqual(table[0], VELOCITY_UNREACHED);
  assert.deepEqual(table[1], VELOCITY_UNREACHED);
  assert.equal(VELOCITY_UNREACHED[3], 255);
  assert.deepEqual(table[255], VELOCITY_UNRESOLVED);
  for (let byte = 2; byte < 255; byte += 1) assert.deepEqual(table[byte], sweep[byte]);
});

test("velocity is a second program: the reflectivity shader's own source, with one line defined", () => {
  const source = "#version 300 es\nprecision highp float;\nvoid main() {}";
  assert.equal(withVelocity(source), "#version 300 es\n#define VELOCITY\nprecision highp float;\nvoid main() {}");
  assert.throws(() => withVelocity("precision highp float;"), /starts with its version/);
});

/** Names the message and what was put into it, so the tests see both. */
const t: Translate = (key, options) => (
  options?.values
    ? `${key}(${Object.entries(options.values).map(([name, value]) => `${name}=${value}`).join(",")})`
    : key
);

test("the line under the wind names the radar, how fast it reads before folding, and what was taken out", () => {
  const still = { speedMs: 0, headingDeg: 0 };
  assert.deepEqual(velocityCaption(ISEN, "velocity", still, t), [
    "storm.volume.velocity.legend",
    "storm.volume.velocity.from(radar=Isen)",
    "storm.volume.velocity.nyquist(value=32)",
  ]);
  assert.deepEqual(velocityCaption({ ...ISEN, nyquist_m_s: null, dealiased: false }, "velocity", still, t).slice(2), [
    "storm.volume.velocity.not_unfolded",
  ]);
  // Storm-relative: what was taken out, or that nothing was.
  assert.equal(velocityCaption(ISEN, "srv", still, t).at(-1), "site.srv_hint_badge");
  assert.equal(
    velocityCaption(ISEN, "srv", { speedMs: 12.5, headingDeg: 50 }, t).at(-1),
    "storm.volume.velocity.relative(speed=45,direction=storm.compass.NE)",
  );
  // A radar it has no name for goes by its code.
  assert.equal(velocityCaption({ ...ISEN, site: "xxabc" }, "velocity", still, t)[1], "storm.volume.velocity.from(radar=XXABC)");
  // A volume with no velocity object: only that, and the storm is grey.
  assert.deepEqual(velocityCaption(null, "srv", still, t), ["storm.volume.velocity.none"]);
});
