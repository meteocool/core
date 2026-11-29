import type { RecordedResponse } from "./offline";

/**
 * The pinned day: the past window the UI tests are recorded from, and how
 * its answers become the recording.
 *
 * 25 November 2026: thunderstorms from Provence to Corsica, cores to 66 dBZ
 * with lightning at 16:00 UTC, seen by France's radars and Switzerland's. A
 * past window never changes, so a recording made from it can be made again.
 *
 * The specs are about the live map too, so the recording's clock is put at
 * the window's end and the window's answers are turned into what the live
 * map would have been answered then (`timelineThen`, `stormsThen`, …). What
 * only a live map asks for, and no archive keeps (the forecast's frames, the
 * status, the newest products), is carried over from the recording before,
 * moved onto the new clock (`moved`): the specs read its shape, not its
 * weather.
 */

/** The window, unix seconds, and the moment in it the recording is of. */
export const WINDOW = { start: Date.UTC(2026, 10, 25, 14) / 1000, end: Date.UTC(2026, 10, 25, 16) / 1000 };
/** How long after the window's end the recording's clock stands: a frame is a few minutes old when it is on the map. */
export const AFTER_MS = 148_038;
export const RECORDED_AT = WINDOW.end * 1000 + AFTER_MS;

type Json = any;

const END_MS = WINDOW.end * 1000;
const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
const linkStep = (t: number) => iso(t * 1000).replace(/[-:]/g, "").replace(/00Z$/, "Z");

/** A view of the map as a link into the window, at its last step. */
export const inWindow = (view: string): string => (
  `${view}&from=${linkStep(WINDOW.start)}&to=${linkStep(WINDOW.end)}&t=${linkStep(WINDOW.end)}`
);

/** A JSON value with every time in it moved by `byMs`: unix seconds and milliseconds, ISO times, and the stamps in a path. */
export function moved(value: Json, byMs: number): Json {
  if (byMs === 0) return value;
  if (typeof value === "number") {
    if (value > 1.6e9 && value < 2.2e9) return value + byMs / 1000;
    if (value > 1.6e12 && value < 2.2e12) return value + byMs;
    return value;
  }
  if (typeof value === "string") {
    if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/.test(value)) return iso(Date.parse(value) + byMs);
    return value.replace(/\b(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(?=\D|$)/g, (_, y, mo, d, h, mi, s) => (
      iso(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s) + byMs).replace(/[-:]/g, "").replace("Z", "")
    ));
  }
  if (Array.isArray(value)) return value.map((item) => moved(item, byMs));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      /^\d{10}$/.test(key) ? String(Number(key) + byMs / 1000) : key, moved(item, byMs),
    ]));
  }
  return value;
}

/** The window's timeline as the live one: its observations, and the forecast carried over. */
export function timelineThen(past: Json, carried: Json): Json {
  const ahead = Object.entries(carried.frames).filter(([t, frame]: [string, Json]) => (
    Number(t) > WINDOW.end && frame?.source !== "observation"
  ));
  const networks = Object.fromEntries(Object.entries(past.networks).filter(([code]) => code in carried.networks));
  return { ...carried, frames: { ...past.frames, ...Object.fromEntries(ahead) }, networks };
}

/** How far through its life, 0 to 1, a storm was at the window's end. */
const lived = (p: Json) => Math.min(1, (END_MS - Date.parse(p.born_at)) / Math.max(1, Date.parse(p.last_seen) - Date.parse(p.born_at)));

/** A storm still seen this shortly before the window's end is a live one's, as the tracker's newest scan is. */
const ACTIVE_MS = 15 * 60_000;

/**
 * The window's storms as they were at its end: one seen until then is still
 * going, where its path had got to, and has merged into nothing yet. What it
 * came to later (its peak, its rating) the archive does not tell apart, and stays.
 */
export function stormsThen(past: Json): Json {
  const features = past.features.filter((f: Json) => Date.parse(f.properties.born_at) < END_MS).map((f: Json) => {
    const p = f.properties;
    if (Date.parse(p.last_seen) < END_MS - ACTIVE_MS) return f;
    const path = p.path.type === "LineString" ? p.path.coordinates : [p.path.coordinates];
    const upTo = Math.max(1, Math.round(lived(p) * path.length));
    const walked = path.slice(0, upTo);
    const at = walked[walked.length - 1];
    const [lons, lats] = [0, 1].map((i) => walked.map((c: number[]) => c[i]));
    return {
      ...f,
      geometry: { type: "Point", coordinates: at },
      properties: {
        ...p,
        last_seen: iso(Math.min(Date.parse(p.last_seen), END_MS - 5 * 60_000)),
        status: "active",
        merged_into: null,
        bbox: { west: Math.min(...lons), south: Math.min(...lats), east: Math.max(...lons), north: Math.max(...lats) },
        path: walked.length > 1 ? { type: "LineString", coordinates: walked } : { type: "Point", coordinates: at },
      },
    };
  });
  return { ...past, features };
}

/** How far a stand-in outline is from its storms, degrees of latitude. */
const OUTLINE_DEG = 0.08;

/**
 * The window's groups as they were at its end: those two or more storms were
 * still going in. The archive keeps no outline of a past moment (its
 * geometries are empty), so one is made: an octagon around each storm.
 */
export function groupsThen(past: Json, storms: Json): Json {
  const active: Json[] = storms.features.filter((f: Json) => f.properties.status === "active");
  const features = past.features.map((group: Json) => {
    const members = active.filter((f) => f.properties.group === group.id);
    const octagon = ({ geometry: { coordinates: [lon, lat] } }: Json) => [[0, 1, 2, 3, 4, 5, 6, 7, 0].map((k) => [
      Number((lon + (OUTLINE_DEG / Math.cos((lat * Math.PI) / 180)) * Math.cos((k * Math.PI) / 4)).toFixed(4)),
      Number((lat + OUTLINE_DEG * Math.sin((k * Math.PI) / 4)).toFixed(4)),
    ])];
    return {
      ...group,
      geometry: { type: "MultiPolygon", coordinates: members.map(octagon) },
      properties: { ...group.properties, last_seen: iso(END_MS - 5 * 60_000), storms: members.map((f) => f.id) },
    };
  }).filter((group: Json) => group.properties.storms.length > 1);
  return { ...past, features };
}

/** The window's volumes with nothing scanned after its end: a radar's own scan runs past the step it is of. */
export function volumesThen(past: Json): Json {
  const until = (at: string) => iso(Math.min(Date.parse(at), END_MS));
  return {
    ...past,
    volumes: past.volumes.map((v: Json) => ({ ...v, scanned_at: until(v.scanned_at), oldest_scan_at: until(v.oldest_scan_at) })),
  };
}

/** The window's last strikes in the live cache's shape: the newest thousand. */
export const strikesThen = (past: Json): Json => past.strikes
  .filter((s: Json) => s.time_wall <= END_MS)
  .sort((a: Json, b: Json) => a.time_wall - b.time_wall)
  .slice(-1000)
  .map((s: Json) => ({ lat: s.lat, lon: s.lon, time: s.time_wall }));

/**
 * The window's sweeps, and the products the backend did not make then: the
 * coefficient and ZDR at a German radar's lowest tilt, shear and divergence
 * at every dealiased velocity tilt of a German or French one, and of a Czech
 * one from 3.2 degrees up. Scans after the window's end are left out.
 */
export function sweepsThen(past: Json): Json {
  const started = (tilts: Json[]) => (tilts ?? []).map((tilt) => ({
    ...tilt, scans: tilt.scans.filter((scan: Json) => Date.parse(scan.scanned_at) <= END_MS),
  })).filter((tilt) => tilt.scans.length);
  const as = (tilts: Json[], quantity: string, change: Json = {}) => tilts.map((tilt) => ({
    ...tilt,
    scans: tilt.scans.map((scan: Json) => ({ ...scan, ...change, path: scan.path.replace(/[A-Z]+\.mcsw$/, `${quantity}.mcsw`) })),
  }));
  const sites = past.sites.map((site: Json) => {
    const reflectivity = started(site.reflectivity);
    const velocity = started(site.velocity);
    const lowest = site.network === "de" ? reflectivity.slice(0, 1) : [];
    const sheared = !["de", "fr", "cz"].includes(site.network) ? [] : velocity.filter((tilt) => (
      tilt.scans.every((scan: Json) => scan.dealiased) && (site.network !== "cz" || tilt.elevation_deg >= 3.2)
    ));
    const newest = [...reflectivity, ...velocity].flatMap((tilt) => tilt.scans.map((scan: Json) => scan.scanned_at)).sort().at(-1);
    const made = (kept: Json[], standIn: Json[]) => (kept?.length ? started(kept) : standIn);
    return {
      ...site, newest, reflectivity, velocity,
      rhohv: made(site.rhohv, as(lowest, "RHOHV", { nyquist_m_s: null, dealiased: false })),
      zdr: made(site.zdr, as(lowest, "ZDR", { nyquist_m_s: null, dealiased: false })),
      shear: made(site.shear, as(sheared, "SHEAR")),
      divergence: made(site.divergence, as(sheared, "DIVSHEAR")),
    };
  }).filter((site: Json) => site.reflectivity.length);
  return { ...past, sites };
}

/** A recorded answer moved onto the new clock. */
export const carriedOver = (answer: RecordedResponse, fromMs: number): RecordedResponse => (
  answer.json === undefined ? answer : { ...answer, json: moved(answer.json, RECORDED_AT - fromMs) }
);
