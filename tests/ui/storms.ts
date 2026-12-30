import type { Page, Route } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FIXTURES, fixtureFile, isStormGroups, readRecording, type RecordedResponse } from "./offline";

/**
 * Storms for the UI tests.
 *
 * `/storms` is recorded (fixtures/api/GET_storms.json); a storm's own answer,
 * `/storms/{id}`, is not, as the app asks for none while it is recorded. So
 * each recorded storm's detail is made from its list copy, with no history.
 *
 * A recording seldom has a KONRAD3D cell: DWD finds them in convective
 * weather only. The specs about one take a pair kept from the recording of
 * 2026-10-11 (fixtures/konrad3d/tracks.json), moved onto the recording's
 * clock, each the primary track of its storm (`konrad3dStorms`). Specs that
 * need another storm (outside Germany, a box of sky's) make their own
 * around a recorded volume (`stormOfVolume`). Either is served beside the
 * recorded ones through `serveStorms`.
 */

type Json = Record<string, any>;

type Stand = { storm: Json; detail: Json };

const FIVE_MINUTES = 5 * 60_000;
const ISO_TIME = /"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)"/g;

/** A recorded answer's body, as the fixture keeps it. */
export const recorded = (name: string): Json => (JSON.parse(
  readFileSync(path.join(FIXTURES, "api", `${name}.json`), "utf8"),
) as RecordedResponse).json as Json;

/** A storm id for a KONRAD3D code, in the backend's shape, the code's digits in it. */
export const stormIdOf = (code: string): string => `01K${code}Z`.slice(0, 26).padEnd(26, "Z");

/** The patch a recorded volume is said to be cut from, as the backend will name it. */
export const patchOf = (volume: Json): string => `meteocool/tracker/${volume.network}/stand-in/patch/${volume.system ?? volume.code}`;

const bounds = (coordinates: number[][]) => ({
  west: Math.min(...coordinates.map((c) => c[0])),
  south: Math.min(...coordinates.map((c) => c[1])),
  east: Math.max(...coordinates.map((c) => c[0])),
  north: Math.max(...coordinates.map((c) => c[1])),
});

/** A storm and its detail, from one recorded KONRAD3D track. */
export function stormOfTrack(track: Json): Stand {
  const p = track.properties;
  const coordinates: number[][] = track.geometry.type === "LineString" ? track.geometry.coordinates : [track.geometry.coordinates];
  const last = coordinates[coordinates.length - 1];
  const id = stormIdOf(p.code);
  const storm = {
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: last },
    properties: {
      id,
      born_at: p.first_seen,
      last_seen: p.last_seen,
      status: p.active ? "active" : "ended",
      merged_into: null,
      primary_track: p.code,
      primary_product: "dwd/konrad3d",
      primary_domain: "de",
      heading_deg: p.series?.[p.series.length - 1]?.heading_deg ?? null,
      speed_kmh: p.series?.[p.series.length - 1]?.speed_kmh ?? null,
      severity: p.max_severity,
      peak_dbz: p.max_dbz,
      hail: p.hail_ever,
      meso: p.meso_ever,
      placement: p.placement ?? null,
      bbox: bounds(coordinates),
      path: coordinates.length > 1 ? { type: "LineString", coordinates } : { type: "Point", coordinates: last },
      tracks: [{ product: "dwd/konrad3d", domain: "de", track: p.code }],
    },
  };
  const detail = {
    storm,
    konrad3d: [track],
    tracks: [],
  };
  return { storm, detail };
}

/**
 * A storm only meteocool's tracker follows, around one recorded volume: the
 * storm the box is a part of, outside Germany if the volume is.
 */
export function stormOfVolume(volume: Json, id: string): Stand {
  const t = volume.reference_time;
  const earlier = new Date(new Date(t).getTime() - 10 * 60_000).toISOString();
  const coordinates = [[volume.lon - 0.05, volume.lat - 0.02], [volume.lon, volume.lat]];
  const track = `meteocool/tracker/${volume.network}/stand-in/core/${volume.code}`;
  const core = (at: string, lon: number, lat: number, peak: number, area: number) => ({
    id: `${track}@${at}`,
    kind: "core",
    valid_at: at,
    parent: patchOf(volume),
    centroid: { type: "Point", coordinates: [lon, lat] },
    peak: { type: "Point", coordinates: [lon, lat] },
    peak_dbz: peak,
    area_km2: area,
    outline: { type: "Polygon", coordinates: [[[lon - 0.03, lat - 0.02], [lon + 0.03, lat - 0.02], [lon, lat + 0.03], [lon - 0.03, lat - 0.02]]] },
  });
  const storm = {
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: [volume.lon, volume.lat] },
    properties: {
      id,
      born_at: earlier,
      last_seen: t,
      status: "active",
      merged_into: null,
      primary_track: track,
      primary_product: "meteocool/tracker",
      primary_domain: volume.network,
      heading_deg: 70,
      speed_kmh: 35,
      severity: 1,
      peak_dbz: volume.peak_dbz ?? 45,
      hail: false,
      meso: false,
      placement: null,
      bbox: bounds(coordinates),
      path: { type: "LineString", coordinates },
      tracks: [{ product: "meteocool/tracker", domain: volume.network, track }],
    },
  };
  const detail = {
    storm,
    konrad3d: [],
    tracks: [{
      id: track,
      product: "meteocool/tracker",
      domain: volume.network,
      kind: "core",
      first_seen: earlier,
      last_seen: t,
      active: true,
      max_peak_dbz: volume.peak_dbz ?? 45,
      bbox: bounds(coordinates),
      path: { type: "LineString", coordinates },
      n_features: 2,
      features: [
        core(earlier, coordinates[0][0], coordinates[0][1], (volume.peak_dbz ?? 45) - 3, 18),
        core(t, volume.lon, volume.lat, volume.peak_dbz ?? 45, 24),
      ],
    }],
  };
  return { storm, detail };
}

/**
 * A storm followed for half an hour, now `east` km east of `from` (west
 * where negative) and moving `speed` km a scan to the east.
 */
export function stormGoingEast(from: { latitude: number; longitude: number }, east: number, speed: number): Stand {
  const newest = Math.floor(readRecording().recordedAt / 300_000) * 300_000 - 300_000;
  const lon = (km: number) => from.longitude + km / (111.32 * Math.cos((from.latitude * Math.PI) / 180));
  const lat = from.latitude;
  const track = "meteocool/tracker/de/stand-in/core/coming";
  const id = stormIdOf("coming");
  const features = [6, 5, 4, 3, 2, 1, 0].map((back) => {
    const at = east - back * speed;
    return {
      id: `${track}@${back}`,
      kind: "core",
      valid_at: new Date(newest - back * 300_000).toISOString(),
      centroid: { type: "Point", coordinates: [lon(at), lat] },
      peak: { type: "Point", coordinates: [lon(at), lat] },
      peak_dbz: 55,
      area_km2: 36,
      outline: {
        type: "Polygon",
        coordinates: [[[-3, -0.03], [3, -0.03], [3, 0.03], [-3, 0.03], [-3, -0.03]].map(([km, up]) => [lon(at + km), lat + up])],
      },
    };
  });
  const coordinates = features.map((one) => one.centroid.coordinates);
  const path = { type: "LineString", coordinates };
  const bbox = { west: coordinates[0][0], south: lat, east: coordinates[6][0], north: lat };
  const seen = { first_seen: features[0].valid_at, last_seen: features[6].valid_at };
  const storm = {
    type: "Feature",
    id,
    geometry: features[6].centroid,
    properties: {
      id, born_at: seen.first_seen, last_seen: seen.last_seen, status: "active", merged_into: null,
      primary_track: track, primary_product: "meteocool/tracker", primary_domain: "de",
      heading_deg: 90, speed_kmh: speed * 12, severity: 2, peak_dbz: 55, hail: false, meso: false, placement: null,
      bbox, path, tracks: [{ product: "meteocool/tracker", domain: "de", track }],
    },
  };
  return {
    storm,
    detail: {
      storm,
      konrad3d: [],
      tracks: [{
        id: track, product: "meteocool/tracker", domain: "de", kind: "core", ...seen, active: true, max_peak_dbz: 55,
        bbox, path, n_features: 7, features,
      }],
    },
  };
}

/** The recorded storms, each with a detail made from its list copy. */
export function recordedStorms(): Stand[] {
  const file = fixtureFile("GET", new URL("http://localhost/storms"));
  if (!existsSync(file)) return [];
  const answer = JSON.parse(readFileSync(file, "utf8")) as RecordedResponse;
  if (answer.status !== 200) return [];
  return ((answer.json as Json).features as Json[]).map((storm) => ({ storm, detail: { storm, konrad3d: [], tracks: [] } }));
}

/**
 * The kept KONRAD3D tracks, every time in them moved by the same amount, so
 * that the newest is the newest five-minute scan before the recording.
 */
export function konrad3dTracks(): Json[] {
  const text = readFileSync(path.join(FIXTURES, "konrad3d", "tracks.json"), "utf8");
  const tracks = JSON.parse(text) as Json[];
  const newest = Math.max(...tracks.map((track) => Date.parse(track.properties.last_seen)));
  const shift = Math.floor(readRecording().recordedAt / FIVE_MINUTES) * FIVE_MINUTES - FIVE_MINUTES - newest;
  return JSON.parse(text.replace(ISO_TIME, (_, time: string) => JSON.stringify(new Date(Date.parse(time) + shift).toISOString())));
}

/** A storm for each kept KONRAD3D track, the track its primary one. */
export function konrad3dStorms(): Stand[] {
  return konrad3dTracks().map(stormOfTrack);
}

/** The recorded groups of storms, or a backend's answer from before them: a 404. */
export function recordedGroups(): RecordedResponse {
  const file = fixtureFile("GET", new URL("http://localhost/storms/groups"));
  if (!existsSync(file)) return { status: 404, contentType: "application/json", json: { detail: "Not Found" } };
  return JSON.parse(readFileSync(file, "utf8")) as RecordedResponse;
}

/** Answer `/storms` and `/storms/{id}` from these storms, and `/storms/groups` as recorded. */
export function answerStorms(route: Route, url: URL, storms: Stand[]): Promise<void> {
  if (isStormGroups(url)) {
    const groups = recordedGroups();
    return route.fulfill({ status: groups.status, json: groups.json });
  }
  const id = /^\/storms\/([^/]+)$/.exec(url.pathname)?.[1];
  if (id) {
    const found = storms.find(({ storm }) => storm.id === id);
    return found
      ? route.fulfill({ json: found.detail })
      : route.fulfill({ status: 404, json: { detail: "unknown storm" } });
  }
  return route.fulfill({ json: { type: "FeatureCollection", features: storms.map(({ storm }) => storm) } });
}

/** Serve these storms, beside the recorded ones, for the rest of the test. */
export async function serveStorms(page: Page, extra: Stand[]): Promise<void> {
  const storms = [...recordedStorms(), ...extra];
  await page.route(/\/storms(\/|\?|$)/, (route) => answerStorms(route, new URL(route.request().url()), storms));
}

/**
 * The recorded volumes with every one of `network`'s a scan behind its radar,
 * for the rest of the test: the moment between the radar's scan and its
 * volumes, which a recording happens on only by chance.
 */
export async function volumesBehind(page: Page, network: string): Promise<void> {
  const answer = recorded("GET_cells_volumes");
  const earlier = (time: string) => new Date(Date.parse(time) - FIVE_MINUTES).toISOString();
  const volumes = (answer.volumes as Json[]).map((volume) => (volume.network === network
    ? { ...volume, reference_time: earlier(volume.reference_time) }
    : volume));
  await page.route("**/cells/volumes**", (route) => route.fulfill({ json: { ...answer, volumes } }));
}
