import { crc32, deflateSync } from "node:zlib";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, type Route, type WebSocketRoute } from "@playwright/test";

/**
 * The UI tests' backend: answers recorded once (`npm run test:ui:record`,
 * tests/ui/record.ts) and replayed, so a run depends on nothing but the
 * repository. See tests/ui/README.md.
 */

export const FIXTURES = path.join(import.meta.dirname, "fixtures");
const API_DIR = path.join(FIXTURES, "api");
const RECORDING = path.join(FIXTURES, "recording.json");

/** When and from where the answers were recorded. */
export interface Recording {
  /** Epoch milliseconds: the clock every test starts on, so "now" is the data's now. */
  recordedAt: number;
  source: string;
}

/** One recorded answer. */
export interface RecordedResponse {
  status: number;
  contentType: string;
  /** Parsed, for a JSON answer, so a re-recording's diff is readable. */
  json?: unknown;
  text?: string;
  /** A binary answer's bytes (a cross-section), as the browser has them once unwrapped. */
  base64?: string;
}

/** What a recorded answer is fulfilled with: its JSON, its bytes or its text. */
export function recordedBody(answer: RecordedResponse): string | Buffer {
  if (answer.json !== undefined) return JSON.stringify(answer.json);
  if (answer.base64 !== undefined) return Buffer.from(answer.base64, "base64");
  return answer.text ?? "";
}

/**
 * The requests that are the backend's, by path on the dev server, which
 * proxies them (vite.config.ts). Recorded and replayed.
 */
const API_PATHS = [
  // Under /v3/ and /storms too, and never recorded: the archive's routes
  // (/v3/archive, /v3/lightning/strikes, and the timeline, snow,
  // classification, stats and storms asked for a past time). A spec that
  // opens a past window answers them itself (archive.ts); anywhere else they
  // are refused, and the test fails naming them.
  /^\/v3\//, /^\/cells\//, /^\/storms(\/|$)/, /^\/sweeps(\/|$)/, /^\/sections(\/|$)/, /^\/stations(\/|$)/, /^\/mesocyclones\//,
  /^\/lightning_cache/, /^\/geocoding\//,
];

/** Map tiles: radar frames, value tiles and the basemaps, the satellite imagery among them. Drawn blank, never recorded. */
const TILE_PATHS = [/^\/tiles\//];
const TILE_HOSTS = ["map.meteocool.com", "tiles.versatiles.org"];

/**
 * The storms that are one system, recorded as an endpoint of its own
 * (`fixtures/api/GET_storms_groups.json`) where every other path under
 * `/storms/` is a storm's own answer, made from the listing (storms.ts).
 */
export const isStormGroups = (url: URL): boolean => url.pathname === "/storms/groups";

export const isApi = (url: URL): boolean => isLocal(url) && API_PATHS.some((p) => p.test(url.pathname));
export const isTile = (url: URL): boolean =>
  (isLocal(url) && TILE_PATHS.some((p) => p.test(url.pathname))) || TILE_HOSTS.includes(url.hostname);
export const isLocal = (url: URL): boolean => url.hostname === "localhost" || url.hostname === "127.0.0.1";

/**
 * Where an answer is kept: by method and path. The query is left out on
 * purpose: it carries the viewport and the time (`cells/tracks?bbox=…&since=…`),
 * which differ from run to run, and one answer per endpoint is what a test
 * needs. So is a weather station's id: which station a test taps depends on
 * the map, and one station's history answers for any.
 */
export function fixtureFile(method: string, url: URL): string {
  const where = url.pathname.replace(/^\/stations\/\d+\/observations$/, "/stations/station/observations");
  const name = `${method} ${where}`.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return path.join(API_DIR, `${name}.json`);
}

/** A recorded `/sweeps` answer as the backend gives it to `brief=true`: each quantity's lowest tilt and newest sweep alone. */
export const briefSweeps = (listing: Record<string, any>) => ({
  sites: listing.sites.map((site: Record<string, any>) => Object.fromEntries(Object.entries(site).map(([key, value]) => (
    [key, Array.isArray(value) ? value.slice(0, 1).map((tilt) => ({ ...tilt, scans: tilt.scans.slice(0, 1) })) : value]
  )))),
});

export function readRecording(): Recording {
  if (!existsSync(RECORDING)) {
    throw new Error("No UI test recording: run `npm run test:ui:record` (see tests/ui/README.md).");
  }
  return JSON.parse(readFileSync(RECORDING, "utf8")) as Recording;
}

/** A PNG of `size` square, `colour` type and `channels` bytes a pixel, every byte `value`, or what `value` says for its place across and down. */
const flatPng = (size: number, colour: number, channels: number, value: number | ((x: number, y: number) => number) = 0) => {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = colour;
  // One filter byte, 0 for none, and a row of pixels, per row.
  const pixels = Buffer.alloc(size * (1 + size * channels), typeof value === "number" ? value : 0);
  for (let row = 0; row < size; row++) {
    const start = row * (1 + size * channels);
    pixels[start] = 0;
    if (typeof value !== "number") for (let byte = 0; byte < size * channels; byte++) pixels[start + 1 + byte] = value(Math.floor(byte / channels), row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

/** A 256-pixel transparent PNG, what every raster tile but a radar value tile is answered with. */
export const EMPTY_PNG = flatPng(256, 6, 4);

/**
 * A terrain tile of flat ground: mid grey, which the relief's encoding reads
 * as 128.5 m everywhere. The transparent tile reads as a floor 32 km under
 * the sea, which no camera looking at the map from the side can be worked
 * out over; a spec that tilts the 3D map answers the relief with this.
 */
export const FLAT_TERRAIN_PNG = flatPng(256, 0, 1, 128);

/**
 * A radar value tile with nothing in it: 512 pixels of greyscale 0, which
 * every value palette draws as nothing. Decoded and packed as a real one is
 * (lib/valuePng.ts), so a frame's tiles come out ready rather than failed,
 * which is what the player waits on and the timeline fills by.
 */
export const EMPTY_VALUE_PNG = flatPng(512, 0, 1);

/** A radar value tile with the one echo everywhere: `value` is its byte (lib/rvp6.ts). */
export const echoPng = (value: number): Buffer => flatPng(512, 0, 1, value);

/** A value tile with what `value` says at each pixel across and down. */
export const valuePng = (value: (x: number, y: number) => number): Buffer => flatPng(512, 0, 1, value);

/** The radar's value tiles, by path: DWD's and the networks' frames, and the nowcast's. */
const VALUE_TILE = /^\/tiles\/(meteoradar|meteonowcast)\/[^/]+\/\d+\/\d+\/\d+\.png$/;

/** VersaTiles' vector tilesets, whose tiles have no extension to tell them by: each is named `…-vector`. */
const VERSATILES_VECTOR = /^\/tiles\/[^/]+-vector\//;

/** A blank tile of whichever kind was asked for: an empty vector tile is a valid one. */
export function fulfilBlankTile(route: Route, url: URL): Promise<void> {
  if (/\.(pbf|mvt)$/.test(url.pathname) || VERSATILES_VECTOR.test(url.pathname)) {
    return route.fulfill({ status: 200, contentType: "application/x-protobuf", body: Buffer.alloc(0) });
  }
  const body = VALUE_TILE.test(url.pathname) ? EMPTY_VALUE_PNG : EMPTY_PNG;
  return route.fulfill({ status: 200, contentType: "image/png", body });
}

/**
 * The live feed (socket.io over a websocket, App.svelte), stood in for by
 * one that connects and stays quiet. Refused instead, the client would retry
 * over polling and the page report the connection as degraded.
 *
 * Engine.IO v4: the server opens with its parameters, the client asks for a
 * namespace with `40` (the map's is `/radar`: `40/radar,`), and the server
 * confirms that namespace. The ping interval is longer than any test, so
 * silence never reads as a dead line.
 */
export async function quietLightningSocket(page: Page): Promise<void> {
  const line = { open: new Set<WebSocketRoute>(), joined: new Set<WebSocketRoute>(), cut: false, opened: 0, closed: 0 };
  lines.set(page, line);
  await page.routeWebSocket(/\/socket\.io\//, (ws) => {
    // A cut line refuses every attempt to reconnect, as a backend that is gone does.
    if (line.cut) {
      void ws.close({ code: 1011, reason: "cut" });
      return;
    }
    line.opened += 1;
    line.open.add(ws);
    ws.onClose(() => {
      line.open.delete(ws);
      line.joined.delete(ws);
      line.closed += 1;
    });
    const open = { sid: "ui-test", upgrades: [], pingInterval: 3_600_000, pingTimeout: 3_600_000, maxPayload: 1_000_000 };
    ws.send(`0${JSON.stringify(open)}`);
    ws.onMessage((message) => {
      if (typeof message !== "string" || !message.startsWith("40")) return;
      const namespace = /^40(\/[^,]*),/.exec(message)?.[1];
      ws.send(`40${namespace ? `${namespace},` : ""}${JSON.stringify({ sid: "ui-test-ns" })}`);
      line.joined.add(ws);
    });
  });
}

/** Each page's stand-in line: the sockets open on it, and whether it has been cut. */
const lines = new WeakMap<Page, { open: Set<WebSocketRoute>; joined: Set<WebSocketRoute>; cut: boolean; opened: number; closed: number }>();

/** Snapshot of the stand-in socket's open/close lifecycle on `page`. */
export function socketActivity(page: Page): { open: number; opened: number; closed: number } {
  const line = lines.get(page);
  if (!line) throw new Error("The page has no stand-in socket.");
  return { open: line.open.size, opened: line.opened, closed: line.closed };
}

/** Send the page an event of the live feed, as the backend's `/radar` namespace does, once the page listens. */
export async function liveEvent(page: Page, name: string, data: unknown): Promise<void> {
  await expect.poll(() => lines.get(page)?.joined.size).toBeGreaterThan(0);
  for (const ws of lines.get(page)!.joined) ws.send(`42/radar,${JSON.stringify([name, data])}`);
}

/** Cut the page's socket and refuse it from now on, as an outage would. */
export async function cutSocket(page: Page): Promise<void> {
  const line = lines.get(page);
  if (!line) throw new Error("The page has no stand-in socket to cut.");
  line.cut = true;
  await Promise.all([...line.open].map((ws) => ws.close({ code: 1011, reason: "cut" })));
}
