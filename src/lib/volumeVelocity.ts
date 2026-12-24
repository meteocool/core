/**
 * Radial velocity in a storm's volume: what the cutaway, the CAPPI and the
 * 3D map's clouds are coloured by when a reader asks for the wind rather
 * than the rain.
 *
 * ## The Shape Is Still the Rain's
 *
 * Velocity colours a storm; it does not shape it. Opacity comes from
 * reflectivity and confidence exactly as in the reflectivity picture, with
 * the same ramp, the same peel, the same cut and the same light, and only
 * the colour is looked up from the velocity byte. So a storm is the same
 * cloud in every mode, and switching shows where in it the wind runs toward
 * the radar and where away, not a different object. Where the velocity
 * radar's beams did not reach, or found no echo, the storm is drawn grey
 * rather than left out: its shape is still measured, by the radars that saw
 * its rain.
 *
 * ## One Radar's Wind
 *
 * A volume's velocity is one radar's, the nearest that reached it, and
 * comes as an object of its own beside the volume, fetched only while a
 * velocity quantity is shown (cellCutaway.ts `loadVelocity`): a reader who
 * looks at the rain downloads no wind. Velocity is measured along the beam,
 * so two radars read two different numbers at one voxel, both right, and a
 * picture mixing them would show a wind blowing two ways at once. The
 * caption names the radar, because green and red mean toward and away from
 * it and from nowhere else. Until the object has come, and for a volume
 * with none, the storm is grey.
 *
 * ## Storm-Relative Velocity
 *
 * Taken out per sample in the shader, as the site sweep's shader does per
 * pixel (layers/siteSweep.ts): `v - V cos(az - heading)`, with `az` the
 * bearing from the velocity radar to the sample. The motion is the one site
 * mode takes out (`srvMotionInUse` in stores.ts), so a motion set by hand on
 * the radar tray's dial is the motion here too, and two pictures of one
 * storm agree. Plain velocity is the same draw with nothing taken out.
 */
import { volumeVelocityTable } from "../colormaps";
import { radarSite } from "./radarSites";
import { compassPoint } from "./srvMotion";
import { KM_PER_DEGREE } from "./stormFrame";
import type { CutawayHeader, VelocityHeader } from "./volumeDecode";
import type { Motion } from "./sweepGeometry";
import type { Translate } from "../locale/t";

/** What the storm volumes are coloured by: the rain, the wind along the beam, or that wind less the storm's own motion. */
export type VolumeQuantity = "reflectivity" | "velocity" | "srv";

/** The three, in the order the controls offer them. */
export const VOLUME_QUANTITIES: readonly VolumeQuantity[] = ["reflectivity", "velocity", "srv"];

/** Whether a quantity is drawn from the velocity plane, and so needs it on the GPU. */
export const showsVelocity = (quantity: VolumeQuantity): boolean => quantity !== "reflectivity";

/** A storm standing still: what plain velocity takes out. */
const STILL: Motion = { speedMs: 0, headingDeg: 0 };

/** What the volumes are coloured by, and the motion storm-relative velocity takes out. */
export interface VolumePaint {
  quantity: VolumeQuantity;
  /** The motion SRV takes out (`srvMotionInUse`); the other two ignore it. */
  motion: Motion;
}

/** The rain, as every volume was drawn before velocity. */
export const REFLECTIVITY: VolumePaint = { quantity: "reflectivity", motion: STILL };

/** What the shader takes out: the storm's motion for SRV, nothing for plain velocity, which is SRV of a storm standing still. */
export function motionTakenOut(paint: VolumePaint): Motion {
  return paint.quantity === "srv" ? paint.motion : STILL;
}

/**
 * Whether going from one paint to the next changes a pixel: another
 * quantity, or for SRV another motion taken out. The motion is passed on
 * with every change of the selected storm, which in reflectivity changes
 * nothing, and a picture drawn again for it is a raymarch for nothing.
 */
export function repaints(previous: VolumePaint | null, next: VolumePaint): boolean {
  if (!previous || previous.quantity !== next.quantity) return true;
  const [was, is] = [motionTakenOut(previous), motionTakenOut(next)];
  return was.speedMs !== is.speedMs || was.headingDeg !== is.headingDeg;
}

/**
 * Where the velocity radar stands in a box's own frame, in kilometres east
 * and north of its centre, from where its velocity object says it stands;
 * null without one. Both raymarchers march in this frame: the panel's
 * directly, and the map's as its unit cube times the box's extent.
 *
 * Flat, on the box's own latitude, as the box itself is laid out. Measured
 * against the great circle between 44 and 56 degrees north, a radar up to
 * 250 km off lands within 1.7 degrees of its own azimuth to the box, which
 * changes the motion taken out by at most 0.6 m/s for a storm doing 20 m/s:
 * about one step of the byte.
 */
export function radarInBox(
  box: Pick<CutawayHeader, "lon" | "lat">, radar: Pick<VelocityHeader, "site_lon" | "site_lat"> | null | undefined,
): [number, number] | null {
  if (!radar) return null;
  const kmPerDegreeLon = KM_PER_DEGREE * Math.cos((box.lat * Math.PI) / 180);
  return [(radar.site_lon - box.lon) * kmPerDegreeLon, (radar.site_lat - box.lat) * KM_PER_DEGREE];
}

/** The bearing from the radar to a point, both in a box's frame, degrees clockwise from north: the way its beam runs there. */
export function bearingInBox(radarKm: readonly [number, number], pointKm: readonly [number, number]): number {
  const degrees = (Math.atan2(pointKm[0] - radarKm[0], pointKm[1] - radarKm[1]) * 180) / Math.PI;
  return (degrees + 360) % 360;
}

/**
 * The palette byte a sample of the velocity plane is coloured by: the byte
 * itself, or for storm-relative velocity the byte with the motion taken out.
 * The CPU twin of the shaders' `velocityColour`, which the tests hold to
 * `stormRelative`, the sweep's own formula; change one, change both.
 *
 * Put back on the byte scale and kept off the codes 0, 1 and 255, as the
 * sweep's shader does, so a wind past the scale reads as the fastest there
 * is rather than as no echo or a fold. Those three codes stay as they are:
 * there is no wind in them to take a motion out of. Rounded half up, as the
 * shader's `floor(x + 0.5)` does, so the two agree to the byte.
 */
export function paletteByte(
  byte: number, pointKm: readonly [number, number], radarKm: readonly [number, number], motion: Motion,
): number {
  if (byte < 2 || byte > 254 || motion.speedMs === 0) return byte;
  const az = Math.atan2(pointKm[0] - radarKm[0], pointKm[1] - radarKm[1]);
  const relative = (byte - 128) * 0.5 - motion.speedMs * Math.cos(az - (motion.headingDeg * Math.PI) / 180);
  return Math.min(Math.max(Math.floor(relative / 0.5 + 0.5) + 128, 2), 254);
}

/**
 * What a raymarcher's fragment shader needs to colour a sample by the wind,
 * spliced in under `#ifdef VELOCITY` (`withVelocity`). `velocityColour` takes
 * where the sample is in the texture and where it is in kilometres east and
 * north of the box's centre; see `paletteByte` for what it computes.
 *
 * The palette is read with `texelFetch` at the byte itself rather than
 * sampled at (byte + 0.5) / 256. An integer index cannot land between two
 * entries, where a filtered lookup a hair off a texel's centre would blend
 * the fastest wind away (254) with the purple of a fold (255).
 */
export const VELOCITY_GLSL = `
uniform sampler3D uVelocity;      // R8: the velocity radar's vrad-u8 byte for each voxel
uniform sampler2D uVelocityRamp;  // 256 x 1: each byte's colour
uniform vec2 uRadarKm;            // the velocity radar, kilometres east and north of the box's centre
uniform vec2 uMotion;             // what SRV takes out: m/s, and the heading it moves toward, radians from north

/**
 * The wind's colour at a sample: the velocity radar's byte for the voxel it
 * is in, less the storm's motion along the beam for storm-relative velocity.
 */
vec3 velocityColour(vec3 at, vec2 km) {
  int index = int(round(texture(uVelocity, at).r * 255.0));
  if (index >= 2 && index <= 254 && uMotion.x != 0.0) {
    // Clockwise from north, from the radar to the sample: the way the beam runs.
    vec2 fromRadar = km - uRadarKm;
    float az = atan(fromRadar.x, fromRadar.y);
    float relative = float(index - 128) * 0.5 - uMotion.x * cos(az - uMotion.y);
    index = int(clamp(floor(relative / 0.5 + 0.5) + 128.0, 2.0, 254.0));
  }
  return texelFetch(uVelocityRamp, ivec2(index, 0), 0).rgb;
}
`;

const VERSION = "#version 300 es\n";

/**
 * A raymarcher's fragment shader with velocity compiled in: its
 * `#ifdef VELOCITY` parts switched on.
 *
 * A second program rather than a branch on a uniform in one: the
 * reflectivity picture keeps the very shader it had, the same instructions
 * and the same registers, so it draws as before pixel for pixel and at the
 * same cost, and the velocity program is compiled only once a reader first
 * asks for it.
 */
export function withVelocity(source: string): string {
  if (!source.startsWith(VERSION)) throw new Error("a raymarcher's shader starts with its version");
  return `${VERSION}#define VELOCITY\n${source.slice(VERSION.length)}`;
}

/**
 * The velocity plane as a texture for the march: an R8 3D texture of its
 * own beside the reflectivity's RG8, uploaded only while velocity is drawn,
 * so the reflectivity picture holds on the GPU what it always held.
 *
 * NEAREST, where the reflectivity is LINEAR, because these bytes are codes
 * as well as values. Filtered, a voxel the radar did not reach (0) beside one
 * of 11 m/s away (150) reads as 26 m/s toward the radar between them, and
 * the purple of a fold (255) smears into the fastest wind away. Nearest
 * gives every sample one voxel's own byte, as the sweep gives every pixel
 * one bin's. The steps between voxels, 250 m across and 500 m up, show as
 * steps of colour inside a cloud whose outline stays smooth, its shape
 * being the filtered reflectivity's.
 *
 * A box without a plane, its object not come yet or not there at all, gets
 * one texel of 0, which draws it grey; so does a plane that is not one byte
 * a voxel of `size`, which a texture would read past the end of.
 */
export function velocityTexture(
  gl: WebGL2RenderingContext, size: Pick<CutawayHeader, "nx" | "ny" | "nz">, plane: Uint8Array | null,
): WebGLTexture {
  const texture = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_3D, texture);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  if (plane && plane.length === size.nx * size.ny * size.nz) {
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, size.nx, size.ny, size.nz, 0, gl.RED, gl.UNSIGNED_BYTE, plane);
  } else {
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 1, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1));
  }
  // Clamped, as the reflectivity is: a ray leaving the box finds its edge, not the far side folded back in.
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
    gl.texParameteri(gl.TEXTURE_3D, axis, gl.CLAMP_TO_EDGE);
  }
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return texture;
}

/**
 * The velocity palette as a 256 by 1 texture, read by byte (`VELOCITY_GLSL`).
 * NEAREST although `texelFetch` ignores filtering: without a filter that
 * needs no mipmaps the texture is incomplete, and reads as black.
 */
export function velocityRampTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const pixels = new Uint8Array(256 * 4);
  volumeVelocityTable().forEach((rgba, byte) => pixels.set(rgba, byte * 4));
  const texture = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

/** A radar's name for a reader, from its node code: what its operator calls it, else the code. */
export function radarName(code: string): string {
  return radarSite(code)?.name ?? code.toUpperCase();
}

/**
 * The line under a picture coloured by the wind, in parts for the caller to
 * join: what the colours mean, whose radar they are toward and away from,
 * how fast a wind it can measure before folding, whether it was unfolded,
 * and for storm-relative velocity what was taken out, all as the volume's
 * velocity object says. For a volume known to have none, only that none
 * reaches the storm, which is why it is grey.
 */
export function velocityCaption(
  velocity: VelocityHeader | null, quantity: VolumeQuantity, motion: Motion, t: Translate,
): string[] {
  if (!velocity) return [t("storm.volume.velocity.none")];
  const parts = [
    t("storm.volume.velocity.legend"),
    t("storm.volume.velocity.from", { values: { radar: radarName(velocity.site) } }),
  ];
  if (velocity.nyquist_m_s != null) {
    parts.push(t("storm.volume.velocity.nyquist", { values: { value: Math.round(velocity.nyquist_m_s) } }));
  }
  if (!velocity.dealiased) parts.push(t("storm.volume.velocity.not_unfolded"));
  if (quantity === "srv") {
    parts.push(motion.speedMs === 0
      ? t("site.srv_hint_badge")
      : t("storm.volume.velocity.relative", {
        values: {
          speed: Math.round(motion.speedMs * 3.6),
          direction: t(`storm.compass.${compassPoint(motion.headingDeg)}`),
        },
      }));
  }
  return parts;
}

/**
 * The velocity palette as a CSS gradient, left to right from `maxMs` toward
 * the radar to `maxMs` away, a stop every metre a second: a scale's bar, or
 * a legend's. The byte of a wind is (v / 0.5) + 128.
 */
export function velocityGradient(maxMs = 30): string {
  const table = volumeVelocityTable();
  const stops = Array.from({ length: 2 * maxMs + 1 }, (_unused, i) => {
    const [r, g, b] = table[128 + (i - maxMs) * 2];
    return `rgb(${r}, ${g}, ${b}) ${((i / (2 * maxMs)) * 100).toFixed(1)}%`;
  });
  return `linear-gradient(to right, ${stops.join(", ")})`;
}
