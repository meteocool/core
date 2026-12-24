/**
 * Where the storm tour's camera stands, said the way a tour thinks of it:
 * looking at a point in the storm, from this side, this steeply, from this
 * far off. And the way back: where a point in the storm is on the screen,
 * for the labels and the drawings laid over it.
 *
 * The 3D map's camera is said another way (lib/studio/scene.ts,
 * `StudioCamera`): by the point on the ground in the middle of the screen
 * and a zoom. A part of a storm is kilometres above the ground, so the
 * ground the camera looks at is somewhere behind it, and how far depends on
 * the tilt. `cameraOf` works that out, with the map's heights drawn as tall
 * as it draws them (layers/terrain.ts, `VERTICAL_SCALE`).
 *
 * Pure: the ground is read through the function it is given, and the screen
 * through the matrix the map hands its own layers.
 */
import { VERTICAL_SCALE } from "../../../layers/terrain";
import { wrap180 } from "../flight/geo";
import { mercatorOf } from "../planes";
import type { StudioCamera } from "../scene";
import type { Ground, Place } from "./anatomy";

/** The Earth round the equator, metres: what Mercator's unit is worth there. */
const EARTH_M = 40075016.686;
/** The size of the world at zoom 0, as the 3D map counts it, pixels. */
const WORLD_PX = 512;
/** How far the tour's camera tilts at most, and how far a raised view may: short of the map's own limit in Studio. */
const PITCH_MOST = 85;
const LOOK_MOST = 88;
/** How far over the ground under it the camera stays, metres as drawn. */
const CLEAR_M = 900;

const RAD = Math.PI / 180;
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

export interface TourView {
  /** What the camera looks at: a place in the storm, true metres above the sea. */
  lon: number;
  lat: number;
  altitude: number;
  /** The compass direction it looks in, and how far from straight down, degrees. */
  bearing: number;
  pitch: number;
  /** How far from that place the eye is, metres as the map draws them. */
  distanceM: number;
  /**
   * How far above the middle of the screen that place is shown, as a share
   * of half its height: what leaves room under it for the tour's caption.
   */
  raise: number;
}

export interface Viewport {
  width: number;
  height: number;
}

/** Mercator's unit square back to degrees. */
function lonLatOf(x: number, y: number): [number, number] {
  return [x * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD];
}

/** What a metre is worth in Mercator's units at a latitude, as the map draws there. */
const metreAt = (lat: number) => 1 / (EARTH_M * Math.cos(lat * RAD));

/** How far the eye is from the ground in the middle of the screen at a zoom, in Mercator's units. */
const reachOf = (zoom: number, height: number, fov: number) => height / 2 / Math.tan((fov * RAD) / 2) / (WORLD_PX * 2 ** zoom);

/**
 * The map's camera for a view. Where the eye would stand lower than the
 * ground under it allows, the view is taken from steeper, as much as it
 * takes: a storm among mountains is looked at over them.
 *
 * Worked out on the map's own flat sheet, where a bearing is a straight
 * line, with every length at the scale the map draws the subject at.
 */
export function cameraOf(view: TourView, viewport: Viewport, fov: number, ground: Ground = () => 0): StudioCamera {
  const groundAt = (lon: number, lat: number) => Math.max(ground(lon, lat) ?? 0, 0);
  const metre = metreAt(view.lat);
  const [x, y] = mercatorOf(view.lon, view.lat);
  const [east, south] = [Math.sin(view.bearing * RAD), -Math.cos(view.bearing * RAD)];
  const lift = Math.atan(view.raise * Math.tan((fov * RAD) / 2)) / RAD;
  let pitch = clamp(view.pitch, 0, PITCH_MOST);
  let centre: [number, number] = [view.lon, view.lat];
  let reach = view.distanceM * metre;
  let look = pitch;
  for (let attempt = 0; attempt < 12; attempt++) {
    // The eye: back from the subject along the bearing, and up.
    const back = view.distanceM * Math.sin(pitch * RAD) * metre;
    const [eyeX, eyeY] = [x - east * back, y - south * back];
    const eyeUp = view.altitude * VERTICAL_SCALE + view.distanceM * Math.cos(pitch * RAD);
    look = clamp(pitch - lift, 0, LOOK_MOST);
    // The ground the camera looks at is the ground where it looks: found, then found again from there.
    let floor = groundAt(view.lon, view.lat);
    let height = 0;
    for (let pass = 0; pass < 3; pass++) {
      height = Math.max(eyeUp - floor * VERTICAL_SCALE, 1);
      const ahead = height * Math.tan(look * RAD) * metre;
      centre = lonLatOf(eyeX + east * ahead, eyeY + south * ahead);
      floor = groundAt(centre[0], centre[1]);
    }
    reach = (height / Math.cos(look * RAD)) * metre;
    const [eyeLon, eyeLat] = lonLatOf(eyeX, eyeY);
    if (eyeUp >= groundAt(eyeLon, eyeLat) * VERTICAL_SCALE + CLEAR_M || pitch <= 20) break;
    pitch -= 4;
  }
  const zoom = Math.log2(viewport.height / 2 / Math.tan((fov * RAD) / 2) / (WORLD_PX * reach));
  return { lon: centre[0], lat: centre[1], zoom, pitch: look, bearing: ((view.bearing % 360) + 360) % 360, fov };
}

/** The view a camera of the map's already is: looking at the ground in the middle of its screen. */
export function viewOf(camera: StudioCamera, viewport: Viewport, ground: Ground = () => 0): TourView {
  return {
    lon: camera.lon,
    lat: camera.lat,
    altitude: Math.max(ground(camera.lon, camera.lat) ?? 0, 0),
    bearing: camera.bearing,
    pitch: camera.pitch,
    distanceM: reachOf(camera.zoom, viewport.height, camera.fov) / metreAt(camera.lat),
    raise: 0,
  };
}

/** A view on its way from one to another: straight there, turning the short way round, nearing evenly. */
export function mixView(from: TourView, to: TourView, t: number): TourView {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const mix = (a: number, b: number) => a + (b - a) * t;
  return {
    lon: from.lon + wrap180(to.lon - from.lon) * t,
    lat: mix(from.lat, to.lat),
    altitude: mix(from.altitude, to.altitude),
    bearing: from.bearing + wrap180(to.bearing - from.bearing) * t,
    pitch: mix(from.pitch, to.pitch),
    distanceM: Math.exp(mix(Math.log(from.distanceM), Math.log(to.distanceM))),
    raise: mix(from.raise, to.raise),
  };
}

/**
 * How far off a view has to be to hold something so tall and so wide,
 * metres both as drawn, in a screen of this shape with the view raised.
 */
export function distanceFor(tallM: number, wideM: number, viewport: Viewport, fov: number, raise = 0): number {
  const half = Math.tan((fov * RAD) / 2);
  const across = half * (viewport.width / Math.max(viewport.height, 1));
  // Raised, it has the part of the screen above the caption alone.
  const room = Math.max(1 - Math.abs(raise), 0.4);
  return Math.max(tallM / (2 * half * room), wideM / (2 * across)) * 1.2;
}

/** What puts a point of the map on the screen as it is drawn now; see `Stage.projection`. */
export interface Projection {
  matrix: ArrayLike<number>;
  width: number;
  height: number;
}

/** Where a place is on the screen, CSS pixels from its top left; null behind the eye. */
export function screenOf(projection: Projection, place: Place): { x: number; y: number } | null {
  const m = projection.matrix;
  const [x, y] = mercatorOf(place.lon, place.lat);
  const z = (place.altitude * VERTICAL_SCALE) / (EARTH_M * Math.cos(place.lat * RAD));
  const w = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (!(w > 1e-9)) return null;
  const clipX = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
  const clipY = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
  return { x: ((clipX + 1) / 2) * projection.width, y: ((1 - clipY) / 2) * projection.height };
}
