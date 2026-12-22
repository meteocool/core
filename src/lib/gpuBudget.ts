/**
 * What the maps may hold in memory, which on a phone is far less than on a
 * desktop: mostly the 3D map's GPU textures, and the flat map's radar tiles.
 *
 * iOS kills an app's web content process once it passes 2 GB, WebGL included,
 * and the app reloads the page: on an iPhone 16 Pro that happened every few
 * pans and zooms in the 3D map (October 2026). Measured at that phone's
 * viewport, the 3D map held 600 MB of WebGL on opening and peaked past 1 GB
 * while being moved, most of it the textures MapLibre drapes over the terrain.
 * A desktop browser has the room, so only handheld devices are held back.
 */
import { DeviceDetect as dd } from "./DeviceDetect";
import type { VolumeQuantity } from "./volumeVelocity";

/**
 * The layer types MapLibre draws into a texture and drapes over the terrain.
 * Every run of them between two layers that stand up (extrusions, the storm
 * volumes, circles, labels) is a texture of its own for every terrain tile.
 */
const DRAPED = new Set(["background", "fill", "line", "raster", "hillshade", "color-relief"]);

/** The canvas's pixel ratio on a handheld device: a phone's 3x is 2.25 times the pixels of 2x. */
const HANDHELD_PIXEL_RATIO = 2;

/**
 * The side of the texture each terrain tile is draped with on a handheld
 * device, in pixels. MapLibre's own is twice its 1024-pixel terrain tile,
 * about 21 MB per tile with its mipmaps; this is a quarter of that.
 */
export const HANDHELD_DRAPE_SIZE = 1024;

/**
 * How many squares across a terrain tile is drawn in for its depth on a
 * handheld device (layers/terrain.ts), which only says whether a hill hides
 * a place's name. MapLibre draws it in the ground's own 128, a hundred
 * thousand corners to a tile, every frame the camera moves: a flight's ten
 * tiles were as many corners again as the ground itself.
 */
export const HANDHELD_DEPTH_MESH = 64;

/**
 * How many zoom levels of tiles MapLibre keeps off screen on a handheld
 * device. Its default, 5, keeps up to 30 tiles per source at a phone's
 * viewport, for each of the basemap, the terrain and every radar network.
 */
export const HANDHELD_TILE_CACHE_ZOOM_LEVELS = 1;

/** A megabyte, in bytes. */
const MB = 1024 * 1024;

/** The side of a radar tile of the flat map, in pixels. */
export const RADAR_TILE_SIZE = 512;

/**
 * The bytes one radar tile holds, in JavaScript and as much again on the GPU:
 * a byte a pixel and band. Packed (layers/packTiles.ts), a tile is one band,
 * its values, or two at the antialiased edge of a network's ground.
 */
export function tileBytes(bands = 1, size = RADAR_TILE_SIZE): number {
  return size * size * bands;
}

/** A packed radar tile, the common case, in bytes. */
export const RADAR_TILE_BYTES = tileBytes(1);

/**
 * What each radar layer of the flat map may keep in tiles on a handheld
 * device, in bytes of values (each has its texture beside it).
 *
 * Playback keeps the tiles of every step it has shown, so a loop never
 * fetches or decodes them twice. A tile is a quarter of a megabyte of values
 * in JavaScript and as much again on the GPU, and DWD and every network keep
 * their own. At 512 tiles a layer, a few loops held over a gigabyte on an
 * iPhone 16 Pro, and opening the 3D map on top of that passed iOS's 2 GB for
 * a web view (October 2026). 32 MB, 128 tiles, is about six frames of a
 * phone's screen; the frames past those come from the decoded tiles
 * (`decodedTileBytes`) or are read again.
 */
const HANDHELD_RADAR_LAYER_BYTES = 32 * MB;

/** How many tiles each radar layer of the flat map keeps on a handheld device. */
export const HANDHELD_RADAR_TILE_CACHE = HANDHELD_RADAR_LAYER_BYTES / RADAR_TILE_BYTES;

/**
 * What all the radar layers a flat map draws keep between them on a handheld
 * device (lib/idleLayers.ts), in bytes of values. Over Central Europe a
 * phone's screen draws DWD, a few networks and their nowcasts at once, each
 * keeping up to its own 32 MB: a thousand tiles, half a gigabyte of
 * textures, while playing and zooming (October 2026).
 */
const HANDHELD_RADAR_SHARED_BYTES = 80 * MB;

/** How many radar tiles all the layers a flat map draws keep between them on a handheld device. */
export const HANDHELD_RADAR_TILES = HANDHELD_RADAR_SHARED_BYTES / RADAR_TILE_BYTES;

/**
 * What each radar layer of the flat map may keep on a desktop, in bytes of
 * values: 640 tiles, a little more than a full loop of a laptop's screen
 * needs of DWD's at most zooms, beside the decoded tiles.
 */
const DESKTOP_RADAR_LAYER_BYTES = 160 * MB;

/** How many tiles each radar layer of the flat map keeps on a desktop. */
export const DESKTOP_RADAR_TILE_CACHE = DESKTOP_RADAR_LAYER_BYTES / RADAR_TILE_BYTES;

/** The `cacheSize` of a radar layer of the flat map that keeps `desktop` tiles on a desktop. */
export function radarTileCache(desktop = DESKTOP_RADAR_TILE_CACHE, handheld = isHandheld()): number {
  return handheld ? Math.min(desktop, HANDHELD_RADAR_TILE_CACHE) : desktop;
}

/**
 * How many clouds' surroundings and light are worked out again in one frame
 * because a neighbour came in, went or was relit (cellVolumeLayer.ts): each
 * is drawn by what it has until its turn. A dozen storms coming in ahead of
 * a flight had a phone do them all in two or three frames, each of them a
 * tenth of a second; three at a time it is over within a second or two, and
 * no frame is long.
 */
export function cloudsRelit(handheld = isHandheld()): number {
  return handheld ? 3 : 12;
}

/**
 * The most bytes of tiles decoded ahead of playback (lib/decodedTiles.ts).
 *
 * Each is the same allocation OpenLayers is handed, so a tile both hold
 * costs once; past that, this is what playback adds, with no texture of its
 * own. On a phone, 32 MB: eight to a dozen frames of its screen ahead of the
 * needle, a few seconds of the loop, and what the layers keep on the GPU
 * covers much of the rest. Its peaks are what iOS judges the web view by,
 * and decoding further ahead buys little a few seconds cannot. On a
 * desktop, most of a loop at a laptop's screen.
 */
export function decodedTileBytes(handheld = isHandheld()): number {
  return handheld ? 32 * MB : 256 * MB;
}

/**
 * What the radar's frame layer (layers/radarFrames.ts) may keep in tile
 * textures on a handheld device, in bytes: a byte a pixel and band, so 192
 * of the common one-band tile. A phone's screen shows a few dozen tiles of
 * DWD and the networks at once, most of them blank on any but a stormy day,
 * and blanks cost no texture: this is the frame on screen, the one fading
 * out and several frames ahead of the needle, beside the 32 MB decoded ahead
 * of it (`decodedTileBytes`). It replaces the textures every radar layer
 * kept of its own (`HANDHELD_RADAR_SHARED_BYTES`).
 */
const HANDHELD_FRAME_TEXTURE_BYTES = 48 * MB;

/**
 * The same on a desktop: a thousand one-band tiles, a whole loop of a
 * laptop's screen at most zooms, so a loop played once is drawn from the GPU
 * every time round after.
 */
const DESKTOP_FRAME_TEXTURE_BYTES = 256 * MB;

/** The most bytes of tile textures the radar's frame layer keeps. */
export function frameTextureBytes(handheld = isHandheld()): number {
  return handheld ? HANDHELD_FRAME_TEXTURE_BYTES : DESKTOP_FRAME_TEXTURE_BYTES;
}

/**
 * How many tiles of the frames coming up the frame layer uploads in one
 * animation frame while nothing waits on them: on a phone few, so that an
 * upload never costs a frame of a pan or a fade; on a desktop more.
 */
export function uploadsPerFrame(handheld = isHandheld()): number {
  return handheld ? 3 : 12;
}

/**
 * How many steps after the one on screen playback uploads ahead: on a phone
 * the next alone. At a phone's screen a frame of DWD and the networks around
 * it is a dozen megabytes of textures, most of their tiles cut at a
 * network's edge and so two bytes a pixel: the frame shown, the one asked
 * for and one more fill most of `frameTextureBytes`, and a second one more
 * would push out the first before it is drawn.
 */
export function uploadAheadSteps(handheld = isHandheld()): number {
  return handheld ? 1 : 2;
}

/**
 * How many tiles are loaded and decoded ahead at once (lib/framePreload.ts):
 * on a phone two, one for each of its workers, so the frame on screen is
 * not kept waiting behind them and the decoding's garbage comes no faster
 * than it is collected; on a desktop eight. What a tile waits for there is
 * its round trip, not its decoding: a laptop's 377 tiles of a timeline were
 * in after 4.2 s four at a time, and after 1.7 s at eight (November 2026).
 */
export function decodeAheadParallel(handheld = isHandheld()): number {
  return handheld ? 2 : 8;
}

/**
 * The most bytes of coarse previews kept of the timeline's frames
 * (lib/previewTiles.ts): each is the part of a tile a few zooms up that the
 * map is looking at, some tens of kilobytes, so every frame of a phone's
 * screen fits in a few megabytes, and of a desktop's in a few dozen. Over
 * a dozen networks at once, a phone's is 5 to 7 MB (November 2026).
 */
export function previewBytes(handheld = isHandheld()): number {
  return handheld ? 12 * MB : 48 * MB;
}

/**
 * How many previews are loaded at once: many more than the tiles decoded
 * ahead (`decodeAheadParallel`), on a phone as well. Each is a kilobyte or
 * two on the wire, so what they wait for is the round trip, not the bytes or
 * the decoding, and over HTTP/2 the round trips overlap: a desktop's two
 * hundred took four seconds six at a time and half a second at sixteen; on
 * a link with 200 ms of latency a phone's hundred and fifty came after the
 * hand had crossed the timeline at eight, and within 2.5 s at thirty-two
 * (November 2026).
 */
export function previewParallel(): number {
  return 32;
}

/**
 * How many workers decode value tiles (layers/packTiles.ts): two on a phone,
 * whose cores the page and the GPU need as well; on a desktop, one per core
 * to spare, up to four.
 */
export function decodeWorkers(cores: number | undefined, handheld = isHandheld()): number {
  if (handheld || !cores) return 2;
  return Math.max(2, Math.min(4, cores - 1));
}

/**
 * What the terrain's drapes may hold between them while flying, in bytes
 * (layers/flightGround.ts): a desktop's dozen or two tiles seen from above
 * at MapLibre's full 2048 pixels, and from a cockpit looking at the horizon,
 * up to 180 at 1024, which at a 2x screen is a pixel of drape for a pixel of
 * screen; on a phone, a little more than its own 1024-pixel drapes need from
 * above (`HANDHELD_DRAPE_SIZE`).
 *
 * At 512 MB a low flight over the Alps, a hundred tiles in view, was held to
 * 512-pixel drapes: imagery and relief at half the screen's resolution, sharp
 * only once the aircraft was nearly over them (November 2026).
 */
export function flightDrapeBytes(handheld = isHandheld()): number {
  return handheld ? 160 * MB : 1024 * MB;
}

/** A phone or a tablet: an app's webview, or a browser that is touched and cannot hover. */
export function isHandheld(): boolean {
  if (dd.isApp()) return true;
  if (typeof window === "undefined") return false;
  return Boolean(window.matchMedia?.("(pointer: coarse)").matches && !window.matchMedia?.("(hover: hover)").matches);
}

/**
 * The pixel ratio to draw the 3D map at: the screen's own, except on a
 * handheld device whose reader has not asked for full resolution
 * (`fullResolution3d`).
 */
export function mapPixelRatio(devicePixelRatio: number, handheld: boolean, fullResolution = false): number {
  return handheld && !fullResolution ? Math.min(devicePixelRatio, HANDHELD_PIXEL_RATIO) : devicePixelRatio;
}

/**
 * The layer a layer that lies on the ground goes before, so that it shares
 * the draped texture of the layers under it rather than starting another:
 * the first one that stands up. Undefined when none does yet.
 */
export function drapeAnchor(layers: readonly { id: string; type: string }[]): string | undefined {
  return layers.find((layer) => !DRAPED.has(layer.type))?.id;
}

/** One tile's voxels as its volume holds them: 104 across, a neighbour's voxel at each side, and 32 up. */
const TILE_VOXELS = 106 * 106 * 32;
/** One core's tile or one coarse tile: half as many voxels across. */
const CORE_VOXELS = 54 * 54 * 32;
/** One box's from before tiles. */
const BOX_VOXELS = 160 * 160 * 32;

/**
 * How many bytes of 3D texture a voxel of a storm volume takes on the 3D
 * map's GPU while `quantity` is drawn: two for the reflectivity and
 * confidence (RG8), and in the velocity modes one more for the velocity
 * plane (R8), fetched and uploaded only then (lib/volumeVelocity.ts).
 *
 * Not for a volume the list says has no velocity (`velocity_site` null):
 * nothing is fetched for it, and it is drawn grey from a single texel. One
 * whose list entry does not say, an older list or a path built here, is
 * counted as having it, so the budget errs on the side of holding less.
 */
export function bytesPerVoxel(quantity: VolumeQuantity, velocitySite?: string | null): number {
  return quantity !== "reflectivity" && velocitySite !== null ? 3 : 2;
}

/**
 * The 3D textures one listed volume takes on the 3D map's GPU while
 * `quantity` is drawn, which the map's budget (`RESIDENT_BYTES`,
 * caps/Cells3DCapability.ts) is counted in.
 */
export function volumeTextureBytes(
  volume: { tile?: readonly number[] | null; velocity_site?: string | null },
  quantity: VolumeQuantity,
): number {
  // A core's tile and a coarse tile are both half a tile's voxels across.
  const voxels = !volume.tile ? BOX_VOXELS : volume.tile[0] === 10 ? TILE_VOXELS : CORE_VOXELS;
  return voxels * bytesPerVoxel(quantity, volume.velocity_site);
}

/** The most rays a flight's clouds are marched with in a frame: a 2560 by 1440 screen's points. */
export const CLOUD_RAYS_MOST = 2560 * 1440;

/**
 * The share of a screen's points, each way, that a flight's clouds are drawn
 * at: all of them up to `CLOUD_RAYS_MOST`, and on a larger view as many as
 * come to that. Cloud is soft, and a 4K screen at its own size asked for five
 * times a laptop's rays to show little more.
 */
export function cloudPointShare(width: number, height: number): number {
  const points = width * height;
  return points > CLOUD_RAYS_MOST ? Math.sqrt(CLOUD_RAYS_MOST / points) : 1;
}

/** The sharpness of a flight at which its map begins to lose pixels: where a phone starts (flight/pilot.ts). */
export const MAP_WHOLE_QUALITY = 0.45;

/**
 * The points of the screen, each way, a flight's clouds are drawn at for its
 * sharpness. Under `MAP_WHOLE_QUALITY` they lose them faster than the map
 * does: from in among the storms the clouds are half of a phone's frame, and
 * they are soft, where the aircraft and the ground have edges.
 */
export function cloudPoints(quality: number): number {
  const whole = 0.45 + 0.55 * quality;
  return quality >= MAP_WHOLE_QUALITY ? whole : Math.max(0.45, whole * (quality / MAP_WHOLE_QUALITY) ** 0.7);
}
