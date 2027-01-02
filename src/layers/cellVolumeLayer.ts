/**
 * Every storm's volume, drawn into the 3D map, with the one a reader opened cut.
 *
 * `CellCutaway` renders one volume in a panel with a camera of its own, which
 * is the right place to study a storm and the wrong place to see where it is.
 * This puts them all on the map at once: the same field and the same shader,
 * standing on the ground each storm is over, at the scale of the terrain, as
 * a sky of clouds. The one being inspected is sliced along its track, as the
 * panel cuts it; every other one that could be opened is peeled: its faint
 * envelope left out, as far towards the strongest echo as the peel says
 * (lib/peel.ts). A cut shows a storm's core from one side; the peel shows
 * where in the cloud the intensity sits, which is the question a map full
 * of storms is asking. One the radars did not see well enough to open is
 * held whole: its inside is interpolation.
 *
 * ## Styles
 *
 * The same field can be drawn six ways (lib/cloudStyle.ts), and the reader
 * picks: the lit cloud described above, the field as unlit see-through
 * light from its faintest echo up, a surface at every tenth dBZ, nested, a
 * white cloud in sunlight, plain or with its hull tinted by the column
 * under it, or a dot a voxel. One program draws all but the last: the ray,
 * the box, the cut and the depth are the same, and only what a sample along
 * the ray adds differs. The dots are not marched at all and have a program
 * of their own (cloudPoints.ts), drawn from the same textures, boxes, peel
 * and planes. The peel works on each from its own floor; the cut leaves a
 * flat face in the radar's colours on the cloud, the light and the white
 * cloud, opens the shells hollow, and takes the dots on its far side away.
 *
 * ## How a Raymarcher Gets onto a MapLibre Map
 *
 * MapLibre has no volume primitive and never will. It has
 * `CustomLayerInterface`, which hands over the GL context and the
 * `modelViewProjectionMatrix` for the frame and leaves the drawing to the
 * layer. A matrix is all a raymarcher needs, because the march happens in the
 * box's own space and the matrix is only used to work out where each ray
 * enters it.
 *
 * ## Why the Box Is a Unit Cube
 *
 * The obvious model matrix leaves the box in Mercator units, where the whole
 * world is 0 to 1 and a 40 km storm is about a thousandth of that. Marching a
 * ray through numbers that small in `highp float` bands visibly. So the model
 * matrix maps the unit cube onto the box instead: the shader marches [0,1] in
 * each axis, the texture lookup is the position itself, and the precision
 * problem never arises.
 *
 * Mercator's y runs south, which is why the scale below is negative on that
 * axis. Without it the storm is mirrored north to south, which looks almost
 * right and is completely wrong.
 *
 * ## Between two scans
 *
 * Studio plays the storms as a film (lib/studio/scene.ts), and the radar
 * sees them every five minutes. Between two scans this draws both: the
 * earlier scan's clouds carried forward along the storms' motion by the
 * share of the five minutes gone, the later one's carried back by the share
 * still to come, so the two stand on top of each other wherever the motion
 * was right (lib/cloudMotion.ts), and each weighted by how near the moment
 * is to its own scan. A storm moves across, and grows or dies where it is,
 * rather than fading out in one place and in at another.
 *
 * Weighted in its density, not in its colour: opacity through a cloud is
 * the exponent of its density summed along the ray, so two copies of one
 * cloud at weights that add to one stop exactly the light the cloud does,
 * where two copies faded in colour would stand half as opaque at the middle
 * of every step, or twice. Its light is its own, unweighted: each copy is
 * shaded as the whole cloud would be, so a storm half way between two scans
 * is no brighter or darker for it. Carried by its model matrix, so a tile
 * moves as a whole box and nothing samples across its seam; one offset and
 * one weight a cloud, both uniforms, so a frame of a blend uploads nothing.
 *
 * The shells are surfaces, and two copies of a surface are two surfaces,
 * not one in between. Both are carried as the clouds are, and only at the
 * middle third of the step do they hand over, each one's surfaces fading by
 * their alpha as the other's come in, so a shell moves with its storm and
 * changes shape once, softly, rather than standing doubled for the whole
 * five minutes.
 *
 * What it costs: every cloud twice, and each copy, half as dense, would
 * march twice as deep into a storm before it is opaque enough to stop, four
 * times the frame. So a copy stops where it has stopped its own share of
 * the light a ray stops at (`OPAQUE`): with the other copy over or under
 * it, nothing past that point could show. Twice the frame, then, for the
 * minutes between two scans.
 *
 * ## Depth
 *
 * The volume is depth-*tested* but does not depth-*write*: terrain and other
 * storms occlude it, and it does not carve holes in whatever is drawn after
 * it. `gl_FragDepth` comes from the point where the ray enters the storm
 * rather than from the fullscreen triangle, or the whole box would sit at one
 * depth and either float in front of everything or vanish behind it.
 *
 * And it is put into the depth range MapLibre is drawing with, by hand.
 * MapLibre draws its 3D layers (the terrain, the extrusions, this) into
 * `[0, 0.995]` or so, not `[0, 1]`, and `glDepthRange` maps only the depth a
 * triangle interpolates: a depth written to `gl_FragDepth` is taken as it is.
 * Written as `[0, 1]`, every storm stood half a percent behind its true depth.
 * Close up that is nothing. Zoomed out, where every depth on screen crowds up
 * against 1, it is more than the gap between a storm and the ground behind
 * it: over the Alps with terrain on, the clouds vanished.
 *
 * ## Coloured by the Wind
 *
 * Every cloud can be coloured by its radial velocity instead of its
 * reflectivity (lib/volumeVelocity.ts), all of them at once: one quantity for
 * the map, as for the panel. The march, the peel, the cut and the opacity are
 * the same in every style; wherever a style shows the radar's palette, the
 * colour comes from the cloud's velocity plane instead, a texture of its own
 * held only while velocity is shown. A cloud whose plane is not there, not
 * yet or not at all, is grey. The tinted style's hull stays white: its tint
 * is the strongest echo in the column, which says nothing about a wind one
 * radar measured along its beam. Velocity is a second program of each kind,
 * built the first time it is asked for, so the reflectivity map runs the
 * shaders it always ran. A storm seen through in a flight keeps its cores in
 * the radar's palette: they are the strongest echo along each ray, which has
 * no wind of its own.
 *
 * A flight colours one storm by its wind and leaves the rest as they are
 * (`CloudsLayer.setInspection`, `paint`). That is the same second program
 * for every cloud of the frame, with the wind switched on a cloud at a time
 * (`uWind`): a cloud it is off for reads its reflectivity's colour and its
 * tint there as the first program does.
 *
 * ## A bubble of clear air
 *
 * A flight can clear the cloud from round its aircraft (`CloudsLayer.setBubble`)
 * to look at a storm from inside it. That is a sphere taken off the near end
 * of every ray that begins inside it, as a cut is taken off by its plane: the
 * march begins where the ray leaves the sphere, and what echo is there is a
 * face in the radar's colours, as a cut's is (`bubbleWall`). A ray from an
 * eye outside the sphere goes through it without a step, and meets the same
 * face where it leaves. The face is laid exactly there, and not where a
 * step happens to fall: a step is as long as a small bubble is wide. And a
 * small bubble has less of a face (`ClearBubble.face`), down to none: all
 * of its wall is in one colour, and is left the cloud's own. Round as it is
 * drawn, where the aircraft in it is its own size and the storm taller than
 * it is: in the cube's own kilometres, which are true ones, it is as much
 * less high than it is wide.
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as GlMap } from "maplibre-gl";
import { drawnPart, echoPart, holdsAny, overlap, tilePart } from "../lib/volumeBox";
import { NEAR_BLOCK, reachKey } from "../lib/echoNear";
import type { EchoNear, EchoReach } from "../lib/echoNear";
import { echoNearOf } from "../lib/echoNearJobs";
import type { BoxPart } from "../lib/volumeBox";
import { cameraOf, farToNear, nearToFar } from "../lib/drawOrder";
import { stormsOf, tileEdges, type TileEdges } from "../lib/tileStorms";
import type { Cutaway, CutawayHeader } from "../lib/cellCutaway";
import type { CloudDeck } from "../lib/cloudDeck";
import { dbzColour } from "../lib/cellVolume";
import { HULL_TINT, SHELL_STEP, SHELL_TOP, STYLE_FIELD } from "../lib/cloudStyle";
import type { CloudStyle } from "../lib/cloudStyle";
import { peelLow, peelShare } from "../lib/peel";
import { COARSE_ZOOM } from "../lib/volumeLevels";
import { carryPlane, MAX_PLANES, PLANE_TOP_KM } from "../lib/studio/planes";
import type { ClipPlane } from "../lib/studio/planes";
import {
  motionTakenOut, radarInBox, REFLECTIVITY, repaints, showsVelocity, VELOCITY_GLSL, velocityRampTexture,
  velocityTexture, withVelocity,
} from "../lib/volumeVelocity";
import type { VolumePaint } from "../lib/volumeVelocity";
import { sameTilt, TILT_GLSL, TILTS_MOST } from "../lib/tiltLight";
import type { TiltLight } from "../lib/tiltLight";
import { cloudsRelit } from "../lib/gpuBudget";
import { VERTICAL_SCALE } from "./terrain";
import { blendLayer, stripPlaces } from "./wideCopy";
import type { StripPlaces } from "./wideCopy";
import { pointGrid, POINTS_FRAGMENT, pointStride, pointsVertex } from "./cloudPoints";

/**
 * Reflectivity below this is drizzle or the fringe of the anvil: where the
 * cloud style starts to show, and what a storm is measured above whatever
 * style it is drawn in (`solidKm2`, `coreDbz`).
 */
const DBZ_LOW = STYLE_FIELD.cloud.floor;
/** Where the echo is as opaque as it gets; see `CellCutaway` for the reasoning. */
const DBZ_HIGH = DBZ_LOW + STYLE_FIELD.cloud.band;
/**
 * How far a scenic sky's cloud may stand out past the echo it is made from
 * (`CloudsLayer.setScenic`): kilometres east-west, north-south and upwards,
 * and from how far below a style's floor it draws. The box a cloud is
 * marched in is that much larger.
 */
const SCENIC_REACH = { km: [6.5, 6.5, 3], dbz: 10 } as const;
/**
 * A scenic sky whose cloud stands out further than that says so in a line
 * of its own, `#define SKY_REACH_KM vec4(west, east, south, north)`: read
 * here, not by the shader.
 */
const SKY_REACH = /^#define SKY_REACH_KM vec4\(([^)]*)\)/m;
/** And from how high up it stands out that far, km, in another: `#define SKY_REACH_FROM_KM 9.5`. From the sea for a sky that says nothing. */
const SKY_REACH_FROM = /^#define SKY_REACH_FROM_KM ([0-9.]+)/m;
/**
 * A sky whose cloud is blown one way reads that way as `uSkyWind`, a unit
 * east and north, and says its own in a third line, `#define SKY_WIND
 * vec2(east, north)`: what it is given until it is told another
 * (`CloudsLayer.setSkyWind`).
 */
const SKY_WIND = /^#define SKY_WIND vec2\(([^)]*)\)/m;
function windOf(sky: string | null): [number, number] {
  const said = sky?.match(SKY_WIND)?.[1].split(",").map(Number);
  return said?.length === 2 && said.every(Number.isFinite) ? [said[0], said[1]] : [0, 1];
}
/** And how far it is blown, km downwind, upwind and to either side, in a fourth: `#define SKY_OUT_KM vec3(20.0, 3.0, 8.0)`, read as `uSkyOut`. */
const SKY_OUT = /^#define SKY_OUT_KM vec3\(([^)]*)\)/m;
function outOf(sky: string | null): [number, number, number] {
  const said = sky?.match(SKY_OUT)?.[1].split(",").map(Number);
  return said?.length === 3 && said.every(Number.isFinite) ? [said[0], said[1], said[2]] : [0, 0, 0];
}
/** Another way for such a sky's cloud to be blown and how far (`outOf`), and how far it then stands out past its echo, km west, east, south and north. */
export interface SkyWind {
  toward: readonly [number, number];
  outKm: readonly [number, number, number];
  reachKm: readonly [number, number, number, number];
}
/**
 * What a scenic sky is lit by (`CloudsLayer.setLight`): the way to the sun,
 * kilometres east, north and up, which it and its light read as `uSkySun`;
 * and whatever else its own GLSL asks for, by the names it has there.
 */
export interface SkyLight {
  toward: readonly [number, number, number];
  uniforms: Readonly<Record<string, readonly [number, number, number]>>;
}
/** How a scenic sky's light is exposed: what is shown of it is 1 - exp(-this * light). */
export const SKY_EXPOSURE = "2.4";
/** How far a sky's cloud stands out sideways, km west, east, south and north: what it says, or `SCENIC_REACH`. */
function reachOf(sky: string | null): [number, number, number, number] {
  const said = sky?.match(SKY_REACH)?.[1].split(",").map(Number);
  const [x, y] = SCENIC_REACH.km;
  return said?.length === 4 && said.every((km) => Number.isFinite(km) && km >= 0) ? [said[0], said[1], said[2], said[3]] : [x, x, y, y];
}
/**
 * A sky that looks for its echo no further from a point than it says, in a
 * line of its own, has the air that is clear as far as that passed over
 * unasked (lib/echoNear.ts): `#define SKY_ECHO_NEAR_KM vec4(aside, highFrom,
 * highAside, below)`, km to either side, from how high up further and how
 * far then, and below; and where it draws rain, the height the rain under it
 * is read at, in another, `#define SKY_RAIN_FROM_KM 2.10`. It must draw
 * nothing where the strongest echo that near is `SCENIC_REACH.dbz` under the
 * style's floor or weaker. Read here, and by the shader only as a switch.
 */
const SKY_ECHO_NEAR = /^#define SKY_ECHO_NEAR_KM vec4\(([^)]*)\)/m;
const SKY_RAIN_FROM = /^#define SKY_RAIN_FROM_KM ([0-9.]+)/m;
export function echoReachOf(sky: string | null): EchoReach | null {
  const said = sky?.match(SKY_ECHO_NEAR)?.[1].split(",").map(Number);
  if (said?.length !== 4 || !said.every((km) => Number.isFinite(km) && km >= 0)) return null;
  const rain = Number(sky?.match(SKY_RAIN_FROM)?.[1]);
  return { asideKm: said[0], highFromKm: said[1], highAsideKm: said[2], belowKm: said[3], rainFromKm: Number.isFinite(rain) ? rain : null };
}
/** The unit the echo near each block of a cloud is read from, past every other. */
const ECHO_NEAR_UNIT = 10;
/** What is drawn so far of a picture whose clouds are drawn nearest first. */
const BEFORE_UNIT = 11;
/** And how far off that is, for the satellite's deck to be laid among it. */
const BEFORE_WAY_UNIT = 12;
/** And how far off the core of a storm seen through is (`CORE_FRONT_GLSL`). */
const CORE_WAY_UNIT = 14;
/** The ground's depths under a picture of clouds, past the deck's units too. */
const GROUND_UNIT = 15;
/**
 * How much of a cloud's place in the picture must have been drawn on since
 * that was last looked at, to look again; and how often a frame it is looked
 * at at the most. Each time ends a pass of the graphics card's and costs as
 * much as a small cloud, and the nearest few clouds hide nearly all that is
 * ever hidden.
 */
const LOOK_AGAIN = 0.5;
const LOOKS_MOST = 2;
/** A cloud whose blocks are not worked out yet: one block, with the strongest echo there is near it, so nothing is passed over. */
const ALL_NEAR: EchoNear = { size: [1, 1, 1], block: NEAR_BLOCK, most: new Uint8Array([255]) };
/** The styles, as the raymarcher numbers them; `points` is not one of its own, see cloudPoints.ts. */
const STYLE_INDEX: Record<CloudStyle, number> = { cloud: 0, glow: 1, shells: 2, sky: 3, tinted: 4, points: 0 };
/**
 * How opaque a shell is, the faintest and from `SHELL_SOLID_DBZ` up: the
 * outer ones are tinted glass, so a storm left whole still hints at what is
 * in it, and the rest are solid. Much clearer than this and a rain shield
 * is a dozen panes of glass behind one another, none of them a surface.
 */
const SHELL_ALPHA_MIN = 0.5;
const SHELL_SOLID_DBZ = 40;
/**
 * How much storm the peel stops at, in voxels: the strongest this many are
 * what is left standing. A threshold taken from the single strongest voxel
 * peels down to nothing (one bright pixel of clutter, or a core too small to
 * see from a map), so the stopping point is where this much echo remains.
 * At 250 by 250 by 500 m a voxel, this is about 9 km3 of storm.
 */
const PEEL_CORE_VOXELS = 300;
/** The softness of the peel's edge, in dBZ: as wide as the unpeeled ramp. */
const PEEL_BAND = DBZ_HIGH - DBZ_LOW;
/** How opaque a ray gets before it stops: nothing behind that shows through. */
const OPAQUE = 0.985;
/** And how much of what is behind still shows there, as a shader has it: half a byte more, as a picture keeps its opacity in bytes. */
export const HIDDEN_GLSL = (1 - OPAQUE + 0.5 / 255).toFixed(4);
/** Opacity per kilometre of fully dense storm; see the shader's march. */
const OPACITY_PER_KM = 0.62;
/**
 * The same for the glow, far less: light, not a body. At 1.2 the tens of
 * kilometres of weak echo a ray crosses in a rain shield added up to a green
 * wall, and the glow was the cloud without its shading. At this a ray
 * through a whole shield is still a veil, and what shows through it is the
 * light the cores give off (`GLOW_LIGHT`).
 */
const GLOW_OPACITY_PER_KM = 0.4;
/**
 * How much light the glow gives off for the light it stops, the faintest
 * echo and the strongest: weak echo is about as bright as it is opaque, a
 * core several times so, which is what lets it shine through the veil in
 * front of it and bloom where it is thick.
 */
const GLOW_LIGHT: [number, number] = [0.8, 2.6];
/**
 * The same for the sky's white cloud, which is nearly opaque a few hundred
 * metres in, as a real one is; and what its own shadows count it as, less,
 * or every side turned from the sun is black. Strings, to be GLSL floats.
 */
const SKY_OPACITY_PER_KM = "4.5";
const SKY_SHADOW_PER_KM = "1.4";
/**
 * A scenic sky's finer march (the shader's SKY_FINE): the shortest step it
 * takes through a cloud's edge, km; the most of them to one of the usual
 * steps; how many a ray has before it goes on in the usual ones; and how
 * far apart the texels of the sky's detail are, km, which is what says how
 * blurred to read it from far off.
 */
const SKY_FINE = { stepKm: "0.07", most: 8, budget: 32, texelKm: "0.05" } as const;
/** Where the sun is, in kilometres: from the west, a little south of it, about 33 degrees up. */
const SUN = [-0.8, -0.25, 0.55] as const;
const SUN_GLSL = `vec3(${SUN.map((part) => part.toFixed(2)).join(", ")})`;

/**
 * A scenic sky's light, worked out once for each cloud and kept in a texture
 * (the shader's `skyLit`, of a sky that reads it): how much cloud lies
 * between each point and the sun, and how open the sky is above it. The sun
 * moves once in a while (`setLight`) and a cloud does not change, so a ray's
 * samples read what they would otherwise each work out, and a shadow can be
 * as long as the cloud is tall.
 *
 * - `shrink`: how many of the cloud's voxels to one of the light's, each way.
 * - `steps`, `firstKm`, `growth`: the way to the sun, in steps that begin at
 *   `firstKm` and each grow by `growth`: some sixty kilometres in all.
 * - `fromKm`: where it starts. A point's own edge of the cloud is not in
 *   its own light.
 * - `pastKm`: how far past its tile's side a cloud's edge is taken to go on
 *   as it is there, where no tile's light is there to read; see "A tile's
 *   side" above the shaders (`lightFragment`).
 * - `perKm`: how the kilometres of cloud are kept in a byte, as exp(-perKm * km).
 * - `aboveKm`, `aboveSteps`: how far overhead the sky is looked for.
 * - `skyPerKm`: how much less open the sky is for each kilometre of cloud overhead.
 */
const LIGHT = {
  shrink: [4, 4, 2], steps: 40, firstKm: 0.3, growth: 1.07, fromKm: 0.25, pastKm: 3, perKm: 0.35,
  aboveKm: 6, aboveSteps: 10, skyPerKm: 0.45,
} as const;

/**
 * Where the anvils lie (`ANVIL_MAP`), as a sky reads it at a place in a
 * cloud's cube: none where the cloud has no place in the map.
 */
const ANVIL_READ = `
uniform highp sampler3D uAnvilMap;
uniform vec4 uMapGrid;     // where in the map a place in the cube is: a scale and an offset, east and north
uniform vec3 uMapHeight;   // and a height: the map's floor, km, how many km it is high, and 1 if the cloud is in it at all
/** How steady the rain is here, 0 for showers to 1, at any height: kept in the lowest layer. */
float skySteadyAt(vec3 p) {
  return uMapHeight.z < 0.5 ? 0.0 : textureLod(uAnvilMap, vec3(p.xy * uMapGrid.xy + uMapGrid.zw, 0.5 / uMapHeight.y), 0.0).g;
}
float skyAnvilAt(vec3 p) {
  if (uMapHeight.z < 0.5) return 0.0;
  // Read round, not straight from one texel to the next: they are a kilometre or two wide, and an anvil's underside
  // would be folded like paper where they meet. A cubic spline over four by four of them, in four reads between texels.
  vec2 size = vec2(textureSize(uAnvilMap, 0).xy);
  vec2 at = (p.xy * uMapGrid.xy + uMapGrid.zw) * size - 0.5;
  vec2 f = fract(at), f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0;
  vec2 low = w0 + w1, high = 1.0 - low;
  vec2 from = (floor(at) - 0.5 + w1 / low) / size, to = (floor(at) + 1.5 + w3 / high) / size;
  float deep = (p.z * uExtentKm.z - uMapHeight.x) / uMapHeight.y;
  return (textureLod(uAnvilMap, vec3(from, deep), 0.0).r * low.x + textureLod(uAnvilMap, vec3(to.x, from.y, deep), 0.0).r * high.x) * low.y
    + (textureLod(uAnvilMap, vec3(from.x, to.y, deep), 0.0).r * low.x + textureLod(uAnvilMap, vec3(to, deep), 0.0).r * high.x) * high.y;
}
`;

/** The texture unit a scenic sky's noise is read from (`ScenicPass.noise`): past velocity's. */
const NOISE_UNIT = 5;
/** And the one a sky reads a cloud's volume from with its smaller copies (`uVolumeSoft`), for a field less fine than a voxel. */
const SOFT_UNIT = 6;
/**
 * How much of the tiles round it that copy holds, km to each side of its
 * own tile (`wideApron` for the voxels): a sky's cloud is pushed about by a couple of kilometres and its
 * outline read a few voxels coarse, and both have to find the neighbour's
 * echo where they come out in it, or the cloud stops or jumps at the side.
 */
const WIDE_KM = 3;
/** How far into the tiles round it a cloud is drawn at any height, km: what its push and its coarse outline come to. */
const SKIRT_KM = 2.6;
/** The texture unit a cloud's light is read from; see `LIGHT`. */
const LIGHT_UNIT = 7;
/** And the one the anvil map is read from. */
const ANVIL_UNIT = 8;
/** The first of the units a cloud's neighbours' lights are read from while its own is worked out: one each. */
const NEAR_UNIT = 9;
/**
 * The anvil map: where the anvils of all the clouds held lie, in one
 * texture over all their tiles, for a sky that draws anvils
 * (`lightFragment`). An anvil is blown tens of kilometres from its storm,
 * across the sides of its tile and of the next, and tiles come coarse and
 * fine side by side: worked out tile by tile it ended at every side.
 *
 * `texels` across a coarse tile (about two kilometres each), `margin` of
 * them empty all round, `layers` a kilometre apart from `underKm` under
 * where the sky's anvils begin. No more than `tiles` coarse tiles each
 * way: clouds further out have no anvil. Made again when the clouds held
 * change, but not more often than `everyMs`.
 *
 * It also says where the rain is steady (`STEADY`), which takes more than
 * one tile to tell as well.
 */
const ANVIL_MAP = { texels: 32, margin: 4, layers: 6, underKm: 1, tiles: 24, everyMs: 700 } as const;

/** A number as a GLSL float. */
const glsl = (value: number): string => value.toFixed(2);

/**
 * Steady rain, told from showers by how even the echo is: by how many
 * decibels a place differs from the map a few kilometres round it (its
 * coarser copy, `lod`), on average over `texels` of the map every way. Under
 * `even` of them it is all steady, over `uneven` none of it: winter rain
 * over Offenbach had 0.5 to 1.3, an overcast with rain 1.1 to 3.6, and
 * fields of showers 2.3 and more. The echo is the strongest in the lowest
 * `heightsKm`, kept as a byte from `floorDbz` over `bandDb`; what is
 * under `wetDbz` does not count, and it has to rain over this much of the
 * ground round about (`wide`): a lone weak shower is even too.
 */
const STEADY = {
  texels: 4, lod: 2, even: 1.3, uneven: 2.2, heightsKm: [0.75, 1.75, 2.75, 3.75], floorDbz: 8, bandDb: 50, wetDbz: [12, 17], wide: [0.25, 0.5],
} as const;

interface AnvilMap {
  /**
   * What each place's echo counts for, with smaller copies; in its second channel, where a cloud is drawn;
   * and in its third, how strong the echo is low down (`STEADY`).
   */
  echo: WebGLTexture;
  /** Where the anvils lie; and in the second channel of its lowest layer, how steady the rain is. */
  anvil: WebGLTexture;
  size: [number, number];
  /** Its west and south sides, in coarse tiles (`tilePlace`), bar the margin. */
  x: number;
  y: number;
  texelKm: number;
  /** What it was made from, when, and a number no other map or light has had. */
  from: string;
  at: number;
  stamp: number;
}

/**
 * Where a cloud's tile lies among the coarse tiles: its west and south
 * sides counted in them, north being up, and its size. Null for a volume
 * with no tile, or one coarser than those.
 */
function tilePlace({ tile }: CutawayHeader): { x: number; y: number; size: number } | null {
  if (!tile || tile[0] < COARSE_ZOOM) return null;
  const size = 1 / 2 ** (tile[0] - COARSE_ZOOM);
  return { x: tile[1] * size, y: -(tile[2] + 1) * size, size };
}
/**
 * Kilometres to a unit of Mercator, for the ground the sky's noise is laid
 * on: about the scale at mid-latitudes. What matters is that every tile
 * shares the frame, not how true a kilometre it is.
 */
const NOISE_KM_PER_MERCATOR = 30000;
/**
 * The least a storm has to show to be drawn: this much of its silhouette, in
 * km2, at least half opaque at the map's tilt; see `solidKm2`. A 2 by 2 km
 * core stands clear of the basemap at the zoom a region is looked at; below
 * it, what is drawn is a wisp or a tint.
 */
const SOLID_KM2_MIN = 4;
/** The tilt a storm's silhouette is measured at: the one the 3D map opens at. */
const VIEW_PITCH_DEG = 55;
/**
 * Samples along a ray across the whole width of a 160-voxel box: fewer than
 * the panel uses, since this shares a frame. A smaller box gets
 * proportionally fewer, so a ray samples the same distance per step whatever
 * box it crosses: a tile of 104 voxels takes 83. A ray that crosses less of
 * the box takes fewer still; see the shader.
 */
const STEPS = 128;
/** The box `STEPS` is counted for, in voxels across: the 40 km box before tiles. */
const STEPS_VOXELS = 160;
/**
 * How far from an opened storm the cut reaches, in km: every cloud whose box
 * comes this close to where the cut passes through is cut by the same plane.
 *
 * Whatever storm or scan it is from. Cut by storm, a neighbour that the
 * backend counts as a storm of its own (its peak a few dBZ apart, one tile
 * over) stood whole beside the face and hid it, and so did the newer scan's
 * tiles around a storm kept open past its scan. Not every cloud on the map:
 * the cut-away side is half the map, gone. At the tilt a storm opens at the
 * camera stands about 30 km off, so this clears the ground between the two,
 * and puts the edge of what is cut past the sides of the screen.
 */
const CUT_REACH_KM = 40;
/**
 * How many planes the shader cuts one cloud by: Studio's section planes
 * (lib/studio/planes.ts), a slab among them being two.
 */
const CLIP_PLANES = MAX_PLANES * 2;
/**
 * The texture units the velocity programs read a cloud's plane and the
 * velocity palette from: past the volume's, the palette's and the column's,
 * so no unit is read as both a 2D and a 3D texture.
 */
const VELOCITY_UNIT = 3;
const VELOCITY_RAMP_UNIT = 4;

const VERTEX = `#version 300 es
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

/**
 * The white cloud's shape and light, as the map draws it: what a point of
 * the radar's field is as cloud (`skyBody` for its shadows, `skyDensity` for
 * what is seen) and the light that reaches it (`skyLight`). The one part of
 * the shader with another to take its place: `CloudsLayer.setScenic`.
 */
const SKY_PLAIN = `/**
 * How much cloud a point is, for its shadows: the inner part of its edge
 * only. The hull that is seen is the edge with billows eaten out of it
 * (skyDensity), and shadows cast by the whole edge fell on it from cloud
 * that was no longer there, which mottled every top grey.
 */
float skyBody(vec3 p) {
  vec2 field = sampleField(p);
  return smoothstep(mix(uLow, uHigh, 0.25), uHigh, field.x) * field.y;
}

/**
 * How much cloud a point is, its edge broken into billows.
 *
 * The radar's field is smooth at the scale of a voxel, and a cloud drawn from
 * it alone is a blob. Two octaves of noise, about 2.5 km and 800 m across,
 * eat into its soft edge and leave its inside solid, so the hull is lumpy as
 * a cumulus is and the storm keeps its shape. Only where the edge is: no
 * noise is worked out inside the cloud or outside it.
 */
float skyDensity(vec3 p, vec2 field) {
  float body = smoothstep(uLow, uHigh, field.x) * field.y;
  if (body <= 0.0 || body >= 1.0) return body;
  vec3 w = worldKm(p);
  float n = 0.6 * noise3(w * vec3(0.4, 0.4, 0.5)) + 0.4 * noise3(w * vec3(1.3, 1.3, 1.5));
  return clamp((body - 0.5 * n) / (1.0 - 0.5 * n), 0.0, 1.0);
}

/**
 * The light that reaches a point of the cloud: the sun's, through what of
 * the cloud stands between them, and the sky's, through what is overhead.
 *
 * Four samples towards the sun, spaced wider as they go out to 3 km, and two
 * straight up: six lookups a step, what the cloud spends on its gradient.
 */
vec3 skyLight(vec3 p, float heightKm, float towardSun) {
  vec3 sun = normalize(SUN);
  float depth = 0.0;
  float last = 0.0;
  for (int k = 0; k < 4; k += 1) {
    float at = 0.25 + 0.2375 * float(k * k + k);
    depth += skyBody(p + sun * at / uExtentKm) * (at - last);
    last = at;
  }
  depth *= ${SKY_SHADOW_PER_KM};
  // Light scattered many times gets further into a cloud than the first
  // bounce does: a second, fainter falloff keeps a deep shadow grey, not black.
  float sunlit = 0.7 * exp(-depth) + 0.3 * exp(-0.15 * depth);
  float over = (skyBody(p + vec3(0.0, 0.0, 0.6 / uExtentKm.z)) * 0.6
    + skyBody(p + vec3(0.0, 0.0, 1.8 / uExtentKm.z)) * 1.2) * ${SKY_SHADOW_PER_KM};
  // The sky lights the top of a cloud, and the ground, darker, its base. Not
  // all of it from straight up: the side of a tower under its own top still
  // sees half the sky, so what is overhead takes only some of it away.
  float open = (0.45 + 0.55 * exp(-0.5 * over)) * mix(0.55, 1.0, clamp(heightKm / 9.0, 0.0, 1.0));
  // A little brighter looking into the sun, where light comes through the edge.
  float phase = 0.88 + 0.55 * pow(max(towardSun, 0.0), 6.0);
  return SUNLIGHT * sunlit * phase * 1.25 + SKYLIGHT * open * 0.5;
}

`;

/**
 * The shaders a sky's light is worked out with, one layer of a texture at
 * a draw. A sky that reads its light brings the functions they ask it for,
 * which it compiles only under SKY_BAKE (and SKY_BLOW):
 *
 * - `echo`: what a cloud's echo counts for towards an anvil
 *   (`skyAnvilEcho`), drawn into the anvil map over the cloud's tile.
 * - `blow`: where the anvils lie by all that echo (`skyAnvilBlown`), the
 *   whole map at once; see `ANVIL_MAP`.
 * - `steady`: how steady the rain is (`STEADY`), by the same echo.
 * - `sun`: a cloud's own light (`LIGHT`): its cloud, anvil and all
 *   (`skyCover`), followed towards the sun and upwards from each texel.
 *
 * A tile's side: a cloud's volume is its own tile's and no other's. Its
 * anvil is read from the map, which has no tiles. A ray to the sun that
 * leaves the tile reads the rest of its way from the light of the tile it
 * enters, which was worked out before this one's and holds just that.
 * Where there is no such tile, or none of this tile's size, the cloud's
 * edge is taken to go on as it is at the side for `pastKm`, as a shadow
 * sample's does, and beyond that there is taken to be none, except where
 * the rain is steady (`STEADY`): there it goes on as far as that does.
 */
const lightFragment = (sky: string, step: "echo" | "blow" | "steady" | "sun") => `#version 300 es
precision highp float;
precision highp sampler3D;
#define SKY_BAKE 1
${step === "blow" ? "#define SKY_BLOW 1" : ""}

uniform float uDbzFloor;
uniform float uDbzScale;
uniform float uLow;
uniform float uHigh;
uniform vec3 uExtentKm;
uniform vec3 uBoxMin;
uniform vec3 uBoxMax;
uniform vec2 uLightSize;   // the texture drawn into, in texels
uniform float uSlice;      // and how high the layer drawn is in it, 0 to 1
uniform vec2 uTileMin;     // the tile itself in the cube: all of it, bar its apron
uniform vec2 uTileMax;
uniform vec3 uSkySun;
#define SUN uSkySun

${step === "sun" ? ANVIL_READ : `float skyAnvilAt(vec3 p) { return 0.0; }`}
${step === "blow" ? `
uniform highp sampler3D uEcho;   // the map's echo, and in its second channel where there is a cloud to draw
uniform float uTexelKm;
float skyEchoBy(vec2 km) { return textureLod(uEcho, vec3((gl_FragCoord.xy + km / uTexelKm) / uLightSize, uSlice), 0.0).r; }
` : ""}
${sky}

out vec4 light;
${step === "echo" ? `
uniform vec4 uRect;        // the tile in the map, texels: its corner and its size
uniform float uHeightKm;
uniform float uEchoLod;    // the copy of the volume a quarter of a texel is read from
const float LOW_KM[${STEADY.heightsKm.length}] = float[](${STEADY.heightsKm.map(glsl).join(", ")});

void main() {
  vec2 across = (gl_FragCoord.xy - uRect.xy) / uRect.zw;
  float height = uHeightKm / uExtentKm.z;
  float echo = 0.0, strength = 0.0;
  // The most of four places in the texel: a tower narrower than one is not to fall between two.
  for (int i = 0; i < 4; i += 1) {
    vec2 place = across + vec2(i % 2 == 0 ? -0.25 : 0.25, i < 2 ? -0.25 : 0.25) / uRect.zw;
    if (height < 1.0) echo = max(echo, skyAnvilEcho(vec3(mix(uTileMin, uTileMax, place), height), uEchoLod));
    float most = ${glsl(STEADY.floorDbz)};
    for (int k = 0; k < ${STEADY.heightsKm.length}; k += 1) {
      most = max(most, skyFieldAt(vec3(mix(uTileMin, uTileMax, place), LOW_KM[k] / uExtentKm.z), uEchoLod).x);
    }
    strength += 0.25 * (most - ${glsl(STEADY.floorDbz)}) / ${glsl(STEADY.bandDb)};
  }
  light = vec4(echo, 1.0, strength, 1.0);
}` : step === "steady" ? `
uniform highp sampler3D uEcho;

void main() {
  float uneven = 0.0, counted = 0.0;
  for (int j = -${STEADY.texels}; j <= ${STEADY.texels}; j += 1) {
    for (int i = -${STEADY.texels}; i <= ${STEADY.texels}; i += 1) {
      vec3 at = vec3((gl_FragCoord.xy + vec2(i, j)) / uLightSize, 0.5);
      float here = textureLod(uEcho, at, 0.0).b;
      float wet = smoothstep(${glsl(STEADY.wetDbz[0])}, ${glsl(STEADY.wetDbz[1])}, here * ${glsl(STEADY.bandDb)} + ${glsl(STEADY.floorDbz)});
      uneven += wet * abs(here - textureLod(uEcho, at, ${glsl(STEADY.lod)}).b);
      counted += wet;
    }
  }
  float even = 1.0 - smoothstep(${glsl(STEADY.even)}, ${glsl(STEADY.uneven)}, ${glsl(STEADY.bandDb)} * uneven / max(counted, 1.0));
  light = vec4(0.0, even * smoothstep(${glsl(STEADY.wide[0])}, ${glsl(STEADY.wide[1])}, counted / ${glsl((2 * STEADY.texels + 1) ** 2)}), 0.0, 1.0);
}` : step === "blow" ? `
void main() {
  // How much of the ground round here has a cloud, from a copy of the map four texels coarse.
  float covered = textureLod(uEcho, vec3(gl_FragCoord.xy / uLightSize, uSlice), 2.0).g;
  light = vec4(skyAnvilBlown(covered), 0.0, 0.0, 1.0);
}` : `
uniform vec4 uLightGrid;   // where in a light a place in the cube is kept, a neighbour's as this one's
uniform highp sampler3D uSunX;    // the light of the tile next to this one towards the sun, east or west,
uniform highp sampler3D uSunY;    // north or south,
uniform highp sampler3D uSunXY;   // and both
uniform vec3 uSunHas;         // which of the three there are
uniform vec2 uSunWay;         // and which way they lie, east and north

vec3 lightGrid(vec3 p) { return vec3(p.xy * uLightGrid.xy + uLightGrid.zw, p.z); }

void main() {
  // The place in the cube this texel is for.
  vec3 p = vec3((gl_FragCoord.xy / uLightSize - uLightGrid.zw) / uLightGrid.xy, uSlice);
  vec3 sun = normalize(SUN) / uExtentKm;
  float through = 0.0;
  float at = ${LIGHT.fromKm};
  float stride = ${LIGHT.firstKm};
  float past = 0.0;
  for (int k = 0; k < ${LIGHT.steps}; k += 1) {
    vec3 q = p + sun * (at + 0.5 * stride);
    if (q.z > 1.0) break;
    // Out of the tile, into the next one towards the sun: the rest of the way is what that one's light holds, from where this stretch began.
    vec2 gone = step(uTileMax, q.xy) - step(q.xy, uTileMin);
    if (gone != vec2(0.0)) {
      float kept = -1.0;
      vec3 began = p + sun * (at - ${LIGHT.fromKm});
      vec3 there = lightGrid(vec3(began.xy - gone * (uTileMax - uTileMin), began.z));
      if (gone == uSunWay) { if (uSunHas.z > 0.5) kept = textureLod(uSunXY, there, 0.0).r; }
      else if (gone == vec2(uSunWay.x, 0.0)) { if (uSunHas.x > 0.5) kept = textureLod(uSunX, there, 0.0).r; }
      else if (gone == vec2(0.0, uSunWay.y)) { if (uSunHas.y > 0.5) kept = textureLod(uSunY, there, 0.0).r; }
      if (kept >= 0.0) {
        through += -log(max(kept, 0.004)) / ${LIGHT.perKm};
        break;
      }
    }
    if (any(lessThan(q.xy, vec2(0.0))) || any(greaterThan(q.xy, vec2(1.0)))) {
      // In steady rain it does go on: where the next tile is of another size there is no light to read, and a sheet has no side there.
      past += stride * (1.0 - skySteadyAt(q));
      if (past > ${LIGHT.pastKm}.0) break;
    }
    through += skyCover(q) * stride;
    // Nothing a byte can tell from darker still.
    if (through * ${LIGHT.perKm} > 5.6) break;
    at += stride;
    stride *= ${LIGHT.growth};
  }
  float above = 0.0;
  float rise = ${(LIGHT.aboveKm / LIGHT.aboveSteps).toFixed(3)};
  for (int k = 0; k < ${LIGHT.aboveSteps}; k += 1) {
    vec3 q = p + vec3(0.0, 0.0, (${LIGHT.fromKm} + (float(k) + 0.5) * rise) / uExtentKm.z);
    if (q.z > 1.0) break;
    above += skyCover(q) * rise;
  }
  light = vec4(exp(-${LIGHT.perKm} * through), exp(-${LIGHT.skyPerKm} * above), 0.0, 1.0);
}`}`;

/**
 * How far off something is, km, as a byte keeps it (`fragWay`): finely close
 * by, coarsely far off, where it matters less. The GLSL of it, and of the way back.
 */
export const WEAVE_WAY_GLSL = `float wayKept(float km) { return clamp(log2(1.0 + 4.0 * max(km, 0.0)) / 12.0, 0.0, 1.0); }
float wayOf(float kept) { return (exp2(12.0 * kept) - 1.0) / 4.0; }`;

/** How much nearer than the cloud a storm's core stands in cloud has to be to be another's, km: that cloud is drawn a little outside its echo. */
const OWN_CLOUD_KM = "5.0";

/**
 * Nearer than how far off, as `wayKept` has it, cloud is in front of the storm
 * a flight sees through, at one point of the picture: by the cores' own
 * picture, of all the rays also where this one is of every fourth (uWeave),
 * of how far off the cloud they stand in begins (scenicPass.ts). 0 where
 * there is none.
 */
export const CORE_FRONT_GLSL = `uniform sampler2D uCoreWay;
uniform bool uCored;
float coreFront() {
  if (!uCored) return 0.0;
  vec4 core = texelFetch(uCoreWay, ivec2(gl_FragCoord.xy) * int(uWeave.z) + ivec2(uWeave.xy), 0);
  return core.a > 0.0 ? wayKept(wayOf(min(core.r / core.a, 1.0)) - ${OWN_CLOUD_KM}) : 0.0;
}`;

/** Whether a sky is one that is marched in two kinds of step; see `marchSky`. */
const isFine = (sky: string): boolean => /^#define SKY_FINE\b/m.test(sky);
/**
 * Whether a sky's clouds can be drawn a quarter at a time (layers/rayWeave.ts):
 * the finer one, and any other that says so in a line of its own, `#define
 * SKY_WOVEN 1`. Not the map's own, which is never drawn into a picture apart.
 */
const isWoven = (sky: string): boolean => isFine(sky) || /^#define SKY_WOVEN\b/m.test(sky);
const WEAVE_GLSL = `#define WOVEN 1
/*
 * Where this picture is one of four that are woven into one of twice its
 * size (layers/rayWeave.ts): which of each two by two points of that one its
 * own are, and how many of them go to one of its own each way, 1 for none of
 * this. And how far off the cloud of each is, weighed by its opacity, with
 * that beside it: twice over. Once for whoever lays something among the clouds
 * (the satellite's deck), and there a storm peeled and the face of a cut are
 * right at the eye, for nothing to be laid over them. And once as it is
 * (seenAlong), for the next picture to know where it has gone.
 */
uniform vec3 uWeave;
uniform float uWayKm;      // what one of clip space's w is worth, km
uniform float uStagger;    // how much further on each ray's steps start this time than the first: see the dither in main
/*
 * What the clouds nearer the eye have drawn of this picture already, where
 * they are drawn first; see "Nearest first" in the layer's render.
 */
uniform sampler2D uBefore;
uniform bool uNearFirst;
layout(location = 1) out vec4 fragWay;
float wayAlong = 0.0, waySum = 0.0;
float seenAlong = 0.0, seenSum = 0.0;
// How much of it is well in front of the core of a storm a flight sees through (stormOutline.ts), and nearer than what that is.
float frontSum = 0.0, frontAt = 0.0;
${WEAVE_WAY_GLSL}
/** How far off a point of the cube is, as a byte keeps it. */
float wayTo(vec3 p) { return wayKept((uForward * vec4(p, 1.0)).w * uWayKm); }
${CORE_FRONT_GLSL}`;

const fragment = (sky: string): string => `#version 300 es
precision highp float;
precision highp sampler3D;

uniform sampler3D uVolume;
uniform sampler2D uRamp;
uniform mat4 uInverse;     // clip space back to the unit cube
uniform mat4 uForward;     // and out again, for the depth of the entry point
uniform vec2 uViewport;
uniform vec3 uExtentKm;    // what one unit of the cube is worth, per axis
uniform int uPlaneCount;   // how many planes cut this cloud: the opened storm's one, or Studio's
uniform vec3 uPlaneNormal[${CLIP_PLANES}];
uniform vec3 uPlanePoint[${CLIP_PLANES}];
/*
 * Where a cut is a window (a flight's): the first plane cuts only the rays
 * that go through its frame. Along the plane, 1 at the frame's edge either
 * way from the point (uFrameAlong); and the cube's heights it stands between
 * (uFrameHeights), none for a plane with no frame.
 */
uniform vec3 uFrameAlong;
uniform vec2 uFrameHeights;
bool cutRay = false;       // whether a plane cuts this ray at all
uniform float uDbzFloor;
uniform float uDbzScale;
uniform float uSteps;
uniform float uLow;        // where the echo starts to show, which the peel raises
uniform float uHigh;       // and where it is as opaque as it gets
uniform int uStyle;        // 0 a lit cloud, 1 unlit light, 2 nested surfaces, 3 a white cloud, 4 tinted; see lib/cloudStyle.ts
uniform float uDim;        // how much of its opacity a storm keeps: less for one not seen well enough to open
uniform float uWeight;     // how much of its density a cloud keeps between two scans; see "Between two scans"
uniform float uOpaque;     // how opaque a ray gets before nothing behind can show: its weight's share of OPAQUE
uniform vec2 uDepthRange;  // the near and far of glDepthRange, which gl_FragDepth is not mapped by
uniform sampler2D uGround; // the ground's depths under each point of the picture, where it has them (uGrounded)
uniform bool uGrounded;
uniform vec3 uBoxMin;      // the part of the cube that is drawn: all of it, bar a tile's apron
uniform vec3 uBoxMax;
uniform sampler2D uColumn; // the strongest echo in each column, for tinted; see columnMax
uniform vec4 uWorld;       // the cube's corner and size on the ground, in km of one frame for every tile
uniform vec4 uGlow;        // a light inside the clouds: where, in that frame and km up, and how bright; see setGlow
uniform vec4 uBubble;      // a bubble of clear air: its middle in the cube, and how far it reaches, km as drawn; none at 0
uniform float uBubbleFace; // and how much of the echo on its wall is drawn in the radar's colours, 0 to 1

layout(location = 0) out vec4 fragColour;
${isWoven(sky) ? WEAVE_GLSL : ""}

#ifdef VELOCITY
${VELOCITY_GLSL}
uniform float uWind;       // 1 where this cloud is coloured by the wind, 2 where by one radar's tilts, 0 where by its reflectivity
${TILT_GLSL}
#endif

vec3 unproject(vec2 ndc, float z) {
  vec4 p = uInverse * vec4(ndc, z, 1.0);
  return p.xyz / p.w;
}

/**
 * Where a ray enters and leaves the drawn part of the unit cube.
 *
 * The drawn part, not the cube: a tile's texture runs a voxel into each
 * neighbour so the field interpolates across the seam, and that voxel is the
 * neighbour's to draw. Marching it here too would draw the seam twice.
 */
bool hitBox(vec3 origin, vec3 direction, out float near, out float far) {
  vec3 inverse = 1.0 / direction;
  vec3 a = (uBoxMin - origin) * inverse;
  vec3 b = (uBoxMax - origin) * inverse;
  vec3 low = min(a, b), high = max(a, b);
  near = max(max(low.x, low.y), low.z);
  far = min(min(high.x, high.y), high.z);
  return far > max(near, 0.0);
}

vec2 sampleField(vec3 p) {
  vec2 raw = texture(uVolume, p).rg;
  return vec2(raw.r * 255.0 / uDbzScale + uDbzFloor, raw.g);
}

/**
 * The gradient, corrected for the box not being a cube in the world.
 *
 * A step of 1/160 along x is 250 m and the same step along z is 500 m, so a
 * gradient taken in cube units lights the storm as though it were twice as
 * tall as it is.
 */
vec3 fieldNormal(vec3 p, float step) {
  vec3 d = vec3(step, 0.0, 0.0);
  float dx = dot(sampleField(p + d.xyz) - sampleField(p - d.xyz), vec2(0.02, 1.0)) / uExtentKm.x;
  float dy = dot(sampleField(p + d.zxy) - sampleField(p - d.zxy), vec2(0.02, 1.0)) / uExtentKm.y;
  float dz = dot(sampleField(p + d.yzx) - sampleField(p - d.yzx), vec2(0.02, 1.0)) / uExtentKm.z;
  vec3 g = vec3(dx, dy, dz);
  return length(g) > 1e-6 ? normalize(-g) : vec3(0.0, 0.0, 1.0);
}

vec3 paint(float dbz) {
  return texture(uRamp, vec2(clamp((dbz + 32.0) / 96.0, 0.0, 1.0), 0.5)).rgb;
}

/**
 * The colour of a point of the field wherever a style shows the radar's
 * palette: its reflectivity's, or with velocity compiled in, the wind's
 * there. The cube's middle is the box's centre and its sides are the box's
 * extent, so the second argument is the point in kilometres east and north
 * of the centre, the frame uRadarKm is in.
 */
vec3 colourAt(vec3 p, float dbz) {
#ifdef VELOCITY
  if (uWind > 1.5) return tiltColour(paint(dbz), (p.xy - 0.5) * uExtentKm.xy, p.z * uExtentKm.z);
  return uWind > 0.5 ? velocityColour(p, (p.xy - 0.5) * uExtentKm.xy) : paint(dbz);
#else
  return paint(dbz);
#endif
}

/** The depth of a point in the cube, in the range MapLibre is drawing with. */
float depthOf(vec3 p) {
  vec4 clip = uForward * vec4(p, 1.0);
  return mix(uDepthRange.x, uDepthRange.y, clamp(0.5 + 0.5 * clip.z / clip.w, 0.0, 1.0));
}

/**
 * How much of the storm a sample is, 0 to 1.
 *
 * The cloud is nearly solid a little above its floor, which is what gives it
 * an outside. The light rises slowly over the whole of its range instead, so
 * the weak echo around a core tints it and does not hide it.
 */
float densityOf(vec2 field) {
  if (uStyle == 1) {
    float t = clamp((field.x - uLow) / (uHigh - uLow), 0.0, 1.0);
    return t * t * t * field.y;
  }
  return smoothstep(uLow, uHigh, field.x) * field.y;
}

vec4 accumulated = vec4(0.0);
bool wrote = false;
// How opaque this ray gets before nothing behind can show: uOpaque, or less where cloud in front of this one hides some of it already.
float opaqueAt = 1.0;
// How far along its ray the sample being lit is, km: for a sky that fades with distance.
float rayKm = 0.0;
// And how high the eye is, km: the air is thicker low down.
float eyeKm = 0.0;
// And which way it looks, a unit east, north and up in true kilometres.
vec3 rayWay = vec3(0.0, 0.0, -1.0);
// The angle between this pixel's ray and its neighbour's: what a pixel covers, a kilometre away, in km.
float pixelRad = 0.0;
// The part of this ray inside a bubble of clear air, from where to where along it, which is not marched: none where
// the two are the same. And whether the bubble's wall, where the ray leaves it, is still to be laid.
float gapFrom = 0.0;
float gapTo = 0.0;
bool wallDue = false;

/**
 * A surface's opacity, for a cloud at uWeight: the share of it that lets
 * two copies, one over the other at weights adding to one, stop what the
 * surface alone does. Left as it is at a weight of one.
 */
float weighed(float alpha) {
  return uWeight >= 1.0 ? alpha : 1.0 - pow(1.0 - min(alpha, 0.999), uWeight);
}

void lay(vec3 colour, float alpha) {
${isWoven(sky) ? `  waySum += (1.0 - accumulated.a) * alpha * wayAlong;
  seenSum += (1.0 - accumulated.a) * alpha * seenAlong;
  if (wayAlong < frontAt) frontSum += (1.0 - accumulated.a) * alpha;` : ""}
  accumulated.rgb += (1.0 - accumulated.a) * colour * alpha;
  accumulated.a += (1.0 - accumulated.a) * alpha;
}

/**
 * The wall of a bubble of clear air, where a ray leaves it: the echo there
 * in the radar's colours, as a cut's face is, opaque from \`high\` and as
 * much of it as a bubble that large shows (uBubbleFace). Laid exactly
 * where the ray leaves and not where its first step falls: a step is as
 * long as a small bubble is wide, and its wall stood in the weave's dots.
 */
void bubbleWall(vec3 origin, vec3 direction, float dt, float high) {
  wallDue = false;
  if (uBubbleFace <= 0.002) return;
  vec3 p = origin + direction * gapTo;
  vec2 field = sampleField(p);
  vec2 behind = sampleField(p + direction * dt * 0.5);
  float here = smoothstep(uLow, high, field.x) * field.y;
  float there = smoothstep(uLow, high, behind.x) * behind.y;
  float alpha = weighed(clamp((here + there) * 1.05, 0.0, 1.0)) * uBubbleFace;
  if (alpha <= 0.002) return;
  if (!wrote) {
    gl_FragDepth = depthOf(p);
    wrote = true;
  }
#ifdef WOVEN
  seenAlong = wayTo(p);
#endif
  lay(colourAt(p, field.x) * 1.12, alpha);
}

/** The cloud and the light: the field as a medium, denser where the echo is stronger. */
void marchMedium(vec3 origin, vec3 direction, float near, float far, bool cutFace, float dither) {
  // Steps in proportion to the length of the ray inside the box: uSteps for
  // one whole width of it, fewer for a ray that only clips an edge or a
  // corner, and never more than uSteps. Every step then covers about the
  // same distance, so a storm boxed by many tiles costs what its own length
  // of ray does, not a full march per tile it brushes.
  float count = clamp(ceil((far - near) * uSteps), 4.0, uSteps);
  float dt = (far - near) / count;
  vec3 light = normalize(vec3(-0.45, -0.7, 0.75));
  // Opacity per kilometre of storm, not per step. A step in the unit cube
  // is a different distance along every direction (the box is 40 by 40
  // by 16 km), so the step has to be measured in the world before it can
  // mean anything, and measured this way the storm is exactly as opaque
  // here as in the panel.
  float stepKm = dt * length(direction * uExtentKm);

  for (float i = 0.0; i < uSteps; i += 1.0) {
    if (i >= count) break;
    float t = near + dt * (i + dither);
    if (wallDue && t >= gapTo) bubbleWall(origin, direction, dt, min(uHigh, uLow + ${DBZ_HIGH - DBZ_LOW}.0));
    if (t > gapFrom && t < gapTo) continue;
    vec3 p = origin + direction * t;
    vec2 field = sampleField(p);
    float density = densityOf(field);
    if (density <= 0.002) continue;

    if (!wrote) {
      // The first sample that is actually storm is what this pixel's depth is,
      // so the map's own geometry occludes it in the right order.
      gl_FragDepth = depthOf(p);
      wrote = true;
    }
#ifdef WOVEN
    seenAlong = wayTo(p);
#endif

    vec3 colour = colourAt(p, field.x);
    float alpha;
    if (cutFace && i < 1.0) {
      vec2 behind = sampleField(p + direction * dt * 0.5);
      // The face is the echo itself, whatever the style thins it to: a
      // slice through light would be as faint as the light.
      float here = smoothstep(uLow, min(uHigh, uLow + ${DBZ_HIGH - DBZ_LOW}.0), field.x) * field.y;
      float there = smoothstep(uLow, min(uHigh, uLow + ${DBZ_HIGH - DBZ_LOW}.0), behind.x) * behind.y;
      // A face of two copies of one cloud, one over the other, is one face.
      alpha = weighed(clamp((here + there) * 1.05, 0.0, 1.0));
      colour *= 1.12;
    } else if (uStyle == 1) {
      // Unlit: each reflectivity in its own colour, as on the radar beneath,
      // and giving off more light than it stops, the more the stronger it is.
      alpha = clamp(density * uWeight * stepKm * ${GLOW_OPACITY_PER_KM}, 0.0, 1.0);
      float strength = clamp((field.x - uLow) / (uHigh - uLow), 0.0, 1.0);
      colour *= mix(${GLOW_LIGHT[0]}, ${GLOW_LIGHT[1]}, strength * strength);
    } else {
      float lambert = 0.42 + 0.58 * max(dot(fieldNormal(p, dt), light), 0.0);
      alpha = clamp(density * uWeight * stepKm * ${OPACITY_PER_KM}, 0.0, 1.0);
      colour *= lambert;
    }
    lay(colour, alpha);
    if (accumulated.a > opaqueAt) break;
  }
}

/**
 * Reflectivity as the shells see it: the echo, less where the radars saw it
 * poorly, so a surface closes where coverage runs out instead of standing
 * on interpolation.
 */
float seen(vec3 p) {
  vec2 field = sampleField(p);
  return field.x - (1.0 - field.y) * 20.0;
}

/** The shell a reflectivity is inside: its level in dBZ, or far below any for none. */
float shellOf(float dbz) {
  if (dbz < uLow) return -1000.0;
  return max(uLow, min(floor(dbz / ${SHELL_STEP}.0) * ${SHELL_STEP}.0, ${SHELL_TOP}.0));
}

float shellAlpha(float level) {
  return clamp(mix(${SHELL_ALPHA_MIN}, 1.0, (level - ${STYLE_FIELD.shells.floor}.0) / ${SHELL_SOLID_DBZ - STYLE_FIELD.shells.floor}.0), ${SHELL_ALPHA_MIN}, 1.0);
}

vec3 shellNormal(vec3 p, float step) {
  vec3 d = vec3(step, 0.0, 0.0);
  vec3 g = vec3(
    (seen(p + d.xyz) - seen(p - d.xyz)) / uExtentKm.x,
    (seen(p + d.zxy) - seen(p - d.zxy)) / uExtentKm.y,
    (seen(p + d.yzx) - seen(p - d.yzx)) / uExtentKm.z);
  return length(g) > 1e-6 ? normalize(-g) : vec3(0.0, 0.0, 1.0);
}

/** The next shell in from this one, or the outermost from outside them all. */
float shellInside(float level) {
  return level < -500.0 ? uLow : (floor(level / ${SHELL_STEP}.0 + 1e-4) + 1.0) * ${SHELL_STEP}.0;
}

/** The next shell out from this one; far below any from the outermost. */
float shellOutside(float level) {
  if (level <= uLow + 1e-3) return -1000.0;
  return max(uLow, (ceil(level / ${SHELL_STEP}.0 - 1e-4) - 1.0) * ${SHELL_STEP}.0);
}

/** One shell's surface where the ray meets it, from outside it or from within. */
void layShell(float level, vec3 p, vec3 light, vec3 toEye, float step, bool within) {
  if (!wrote) {
    gl_FragDepth = depthOf(p);
    wrote = true;
  }
#ifdef WOVEN
  seenAlong = wayTo(p);
#endif
  vec3 normal = shellNormal(p, step);
  // Lit from the side as the cloud is, and a little from the eye, so a
  // face turned from the light still has a shape. From within, a shell is
  // its own shade: the inside of a bowl, and solid, or an opened storm is
  // a view of whatever stands behind it.
  float lit = 0.34 + 0.5 * max(dot(within ? -normal : normal, light), 0.0) + 0.16 * abs(dot(normal, toEye));
  lay(colourAt(p, level) * (within ? 0.72 * lit : lit), weighed(within ? max(shellAlpha(level), 0.92) : shellAlpha(level)));
}

/**
 * The shells: a surface wherever the ray goes from under a level to over it.
 *
 * Found between two samples and put where the field, taken as a straight
 * line between them, crosses the level, so a surface is smooth at a step
 * that would otherwise terrace it.
 *
 * A storm left whole shows each shell from outside only: the back of one is
 * behind its front, and a ray that enters this box already inside one
 * (through the side of a neighbouring tile of the same storm) draws nothing
 * until it reaches the next. A storm cut open is hollow: the cut is not
 * capped, so the shells stand in it one inside another, and a ray leaving a
 * shell from within draws its inner side. Every tile the cut reaches does,
 * whichever side a ray came in by, so the shells of one storm agree across
 * its tiles.
 */
void marchShells(vec3 origin, vec3 direction, float near, float far, float dither) {
  float count = clamp(ceil((far - near) * uSteps), 4.0, uSteps);
  float dt = (far - near) / count;
  vec3 light = normalize(vec3(-0.45, -0.7, 0.75));
  vec3 toEye = -normalize(direction * uExtentKm);
  bool hollow = cutRay;

  float t0 = near;
  float v0 = seen(origin + direction * near);
  float s0 = shellOf(v0);

  // One sample more than there are steps: the last is where the ray leaves,
  // or a surface in the last part of a step is missed along a tile's side.
  for (float i = 0.0; i <= uSteps; i += 1.0) {
    if (i > count) break;
    float t1 = i < count ? near + dt * (i + dither) : far;
    float v1 = seen(origin + direction * t1);
    float s1 = shellOf(v1);
    // Every level crossed in this step, nearest first: inwards, then outwards.
    for (int crossed = 0; crossed < ${SHELL_TOP / SHELL_STEP + 1}; crossed += 1) {
      float level = shellInside(s0);
      if (level > s1 + 1e-3) break;
      vec3 p = origin + direction * mix(t0, t1, clamp((level - v0) / max(v1 - v0, 1e-4), 0.0, 1.0));
      layShell(level, p, light, toEye, dt, false);
      s0 = level;
      if (accumulated.a > opaqueAt) return;
    }
    for (int crossed = 0; crossed < ${SHELL_TOP / SHELL_STEP + 1}; crossed += 1) {
      if (s0 <= s1 + 1e-3) break;
      if (hollow) {
        vec3 p = origin + direction * mix(t0, t1, clamp((v0 - s0) / max(v0 - v1, 1e-4), 0.0, 1.0));
        layShell(s0, p, light, toEye, dt, true);
        if (accumulated.a > opaqueAt) return;
      }
      s0 = shellOutside(s0);
    }
    t0 = t1;
    v0 = v1;
    s0 = s1;
  }
}

/*
 * The sky and its tint: the storm as a white cloud in sunlight.
 *
 * Lit by a sun that casts shadows rather than by the field's gradient: a
 * real cloud is white because light scatters through it, and grey where the
 * rest of the cloud stands between it and the sun, which a gradient cannot
 * say. So each sample looks towards the sun through a few more of the field,
 * and up through two, for the open sky over it.
 *
 * Everything that differs between tiles is measured in the world, never in
 * a tile's own cube, so the tiles of one storm agree at their seams: the sun
 * is one direction in kilometres, the detail that breaks up the cloud's edge
 * is a noise laid over the ground in one frame for all of them (uWorld), and
 * the column's echo comes from the tile's own texture, which runs a voxel
 * into each neighbour as the volume does. What a tile cannot know is its
 * neighbour's cloud beyond that voxel: a shadow sample past the tile's side
 * reads the edge of its own texture, held, which is close to the
 * neighbour's for the kilometre or two a shadow reaches.
 */

/** Where the sun is, in kilometres: the map's own, or where a scenic sky is told it stands. */
${sky === SKY_PLAIN ? `const vec3 SUN = ${SUN_GLSL};` : "uniform vec3 uSkySun;\n#define SUN uSkySun"}
const vec3 SUNLIGHT = vec3(1.0, 0.97, 0.92);
const vec3 SKYLIGHT = vec3(0.58, 0.65, 0.76);

float hash3(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

/** Smooth value noise, 0 to 1, a cell a unit across. */
float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

/** A point of the cube in kilometres of the world, the same frame in every tile. */
vec3 worldKm(vec3 p) {
  return vec3(uWorld.xy + p.xy * uWorld.zw, p.z * uExtentKm.z);
}

/**
 * A cloud's light as it was worked out for it (\`LIGHT\`), for a sky that
 * reads it: the kilometres of cloud between a point and the sun, and how
 * open the sky is above it, 0 to 1.
 */
uniform highp sampler3D uLight;
uniform vec4 uLightGrid;      // where in it a place in the cube is kept: a scale and an offset; see \`lightGrid\` in the layer
vec3 lightGrid(vec3 p) { return vec3(p.xy * uLightGrid.xy + uLightGrid.zw, p.z); }
vec2 skyLit(vec3 p) {
  vec2 kept = textureLod(uLight, lightGrid(p), 0.0).rg;
  return vec2(-log(max(kept.r, 0.004)) / ${LIGHT.perKm}, kept.g);
}
/** And where the anvils lie, as its sky worked that out for all the clouds (the sky's \`skyAnvilBlown\`), 0 to 1. */
${ANVIL_READ}

${sky}
#ifdef SKY_ECHO_NEAR_KM
/*
 * The strongest echo this sky could be shown anywhere in the block of the
 * cloud a point is in, dBZ (lib/echoNear.ts): worked out once a cloud, and
 * never less than the sky itself would find from there.
 */
uniform highp sampler3D uNear;
uniform vec3 uNearCells;   // how many blocks the cube is, each way; nought before a cloud's are worked out
float echoNear(vec3 p) {
  ivec3 block = clamp(ivec3(floor(p * uNearCells)), ivec3(0), textureSize(uNear, 0) - 1);
  return texelFetch(uNear, block, 0).r * 255.0 / uDbzScale + uDbzFloor;
}
#endif
/** The strongest echo in the column over this point of the ground, in dBZ. */
float columnMax(vec3 p) {
  return texture(uColumn, p.xy).r * 255.0 / uDbzScale + uDbzFloor;
}

/**
 * The white cloud, and with uStyle 4 its hull tinted by the column under it.
 *
 * What it costs: per sample that is cloud, the six lookups of its light
 * (what the cloud spends on its gradient), one of a 2D texture for the
 * tint, and two octaves of noise, arithmetic only, where the edge is. And
 * it stops sooner: nearly opaque, a ray is done a few hundred metres into
 * the cloud, where the cloud's runs on through kilometres of it.
 */
#ifdef SKY_FINE
/*
 * The same cloud from a sky that has finer detail than a ray's steps can
 * show (it defines SKY_FINE): marched in two kinds of step.
 *
 * A cloud is opaque a few hundred metres in, so all that is seen of it is
 * its edge, and at one length of step the edge gets two or three samples
 * while the clear air in front gets the rest. Here the usual long steps
 * only look for cloud (skyFinePhase false: the sky answers with its detail
 * blurred over the step, all but the tips of what is there). Where one
 * finds some, the ray goes back to the step before and on in short ones,
 * lit and laid, until it is opaque or has been through a long step's worth
 * of clear air or of rain, where the long steps take over again: they lay
 * rain as they go, and go back only for cloud.
 *
 * A short step is no shorter than a pixel is wide where the cloud is
 * (pixelRad): far off they are the long ones, and nothing is spent on what
 * could not be seen. And a ray has only so many of them: past that it goes
 * on in long steps, lit as it goes, so it always reaches the far side.
 */
void marchSky(vec3 origin, vec3 direction, float near, float far, bool cutFace, float dither) {
  float count = clamp((far - near) * uSteps, 4.0, uSteps);
  float dt = (far - near) / count;
  float kmPerT = length(direction * uExtentKm);
  float stepKm = dt * kmPerT;
  eyeKm = max(origin.z * uExtentKm.z, 0.0);
  rayWay = direction * uExtentKm / kmPerT;
  float towardSun = dot(rayWay, normalize(SUN));
  // How deep in the picture the ray begins, and how much deeper it gets on its way.
  vec3 deeper = vec3(uForward[0].w, uForward[1].w, uForward[2].w);
  float deep = dot(deeper, origin) + uForward[3].w, deepens = dot(deeper, direction);
#ifdef VELOCITY
  bool tinted = uWind < 0.5 && uStyle == 4;
#else
  bool tinted = uStyle == 4;
#endif

  float t = near + dt * dither;
  if (cutFace) {
    // The face of a cut is the radar's, as in every style: it is what a cut is for.
    vec3 p = origin + direction * t;
    vec2 field = sampleField(p);
    vec2 behind = sampleField(p + direction * dt * 0.5);
    float here = smoothstep(uLow, uHigh, field.x) * field.y;
    float there = smoothstep(uLow, uHigh, behind.x) * behind.y;
    float alpha = weighed(clamp((here + there) * 1.05, 0.0, 1.0));
    if (alpha > 0.002) {
      gl_FragDepth = depthOf(p);
      wrote = true;
      seenAlong = wayTo(p);
      lay(colourAt(p, field.x) * 1.12, alpha);
    }
    t += dt;
  }

  // How many short steps to a long one: none shorter than ${SKY_FINE.stepKm} km, or than a pixel is wide where the ray comes in.
  float pixelKm = pixelRad * near * kmPerT;
  float ratio = clamp(stepKm / max(${SKY_FINE.stepKm}, 1.25 * pixelKm), 1.0, ${SKY_FINE.most}.0);
  bool refines = ratio >= 1.5;
  float fineDt = refines ? dt / ratio : dt;
  // Every sample is lit where there are no short steps to go back for.
  bool fine = !refines;
  // A long step looks for cloud with its detail blurred over the step.
  float seekLod = log2(max(stepKm / ${SKY_FINE.texelKm}, 1.0));
  // Nothing before this is marched a second time.
  float done = near;
  float clear = 0.0;
  float spent = 0.0;

  // And where the last long step was that found none.
  float sought = near;
  // Whether the ray came into the tile inside a cloud, as far as is known: from the tile next to it, where it met that cloud's surface.
  bool came = near > 0.0;

  // Every long step, every short one, and a turn spent each time the ray goes back.
  for (float i = 0.0; i < uSteps + ${SKY_FINE.budget * 2}.0; i += 1.0) {
    if (t >= far) {
      // The last of the way is looked at too, where it is shorter than a long step: cloud
      // that only starts there would be missed, and stand cut off flat in the next tile.
      if (fine || t - dt >= far - 0.02 * dt) break;
      t = far - 0.01 * dt;
    }
    if (wallDue && t >= gapTo) bubbleWall(origin, direction, dt, uHigh);
    if (t > gapFrom && t < gapTo) {
      // Through a bubble of clear air in one go: nothing is in it.
      if (gapTo >= far) break;
      t = gapTo;
      done = max(done, t);
      sought = max(sought, t);
      came = false;
      continue;
    }
    vec3 p = origin + direction * t;
    vec2 field = sampleField(p);
    rayKm = t * kmPerT;
    wayAlong = seenAlong = wayKept((deep + deepens * t) * uWayKm);
    // The sky is asked in one place, for a long step and a short one alike. A graphics card works neighbouring rays
    // through the shader together, and all of them through whatever any one of them runs: asked in two places, the
    // rays at a cloud's edge, some looking and some drawing, each waited out both. The long steps keep each ray's
    // own start for all that: taken at the same places by every ray, a wisp thinner than a long step is found by a
    // whole patch of them or by none, and stands in shards where it stood in grain.
    skyFinePhase = fine;
    if (fine) {
      skyStepKm = fineDt * kmPerT;
      // Detail no finer than shows: a little more than a pixel's width, or what two steps tell apart.
      skyLod = log2(max(max(1.2 * pixelRad * rayKm, 0.5 * fineDt * kmPerT) / ${SKY_FINE.texelKm}, 1.0));
    } else {
      skyLod = seekLod;
    }
    float density = skyDensity(p, field);
    if (!fine) {
      if (density <= 0.002) {
        came = false;
        sought = t;
        t += dt;
        continue;
      }
      if (!lastRain) {
        fine = true;
        clear = 0.0;
        skyFaced = false;
        t = max(sought, done) + fineDt * dither;
        continue;
      }
    }
    float part;
    if (fine) {
      part = min(fineDt, far - t);
      done = t + part;
      t = done;
    } else {
      // Rain has no surface to go back for: laid for the way up to here, and on in long steps. In short ones a ray
      // through a few kilometres of it had none left for the cloud over it, whose underside then stood in ribs.
      part = min(t - done, dt);
      done = sought = t;
      t += dt;
    }
    if (fine && refines) {
      spent += 1.0;
      if (spent > ${SKY_FINE.budget}.0) {
        refines = false;
        fineDt = dt;
      }
    }
    if (density <= 0.002) {
      came = false;
      clear += 1.0;
      if (refines && clear > ratio) fine = false;
      continue;
    }
    clear = lastRain ? clear + 1.0 : 0.0;
    if (refines && clear > ratio) fine = false;
    if (!wrote) {
      gl_FragDepth = depthOf(p);
      wrote = true;
    }
    if (came && lastFirm > 0.0) {
      // Which way it faces is asked back there, or the cloud is lit as if it began at the tile's side: a fold along it.
      for (float back = 0.15; back < 1.0; back += 0.15) {
        vec3 before = p - direction * (back / kmPerT);
        skyDensity(before, sampleField(before));
        if (lastInside <= 0.05 || back > 0.8) {
          faceSky(before);
          break;
        }
      }
      skyDensity(p, field);
    }
    came = false;
    vec3 colour = skyLight(p, p.z * uExtentKm.z, towardSun);
    if (tinted) {
      float dbz = columnMax(p);
      float tint = clamp((dbz - ${HULL_TINT.from}.0) / ${HULL_TINT.full - HULL_TINT.from}.0, 0.0, 1.0);
      colour *= mix(vec3(1.0), paint(dbz), ${HULL_TINT.strength} * tint * tint * (3.0 - 2.0 * tint));
    }
    colour = 1.0 - exp(-${SKY_EXPOSURE} * colour);
    lay(colour, 1.0 - exp(-density * uWeight * part * kmPerT * ${SKY_OPACITY_PER_KM}));
    if (accumulated.a > opaqueAt) break;
  }
}
#else
void marchSky(vec3 origin, vec3 direction, float near, float far, bool cutFace, float dither) {
  // Not a whole number of steps: rounded, the step changes length from one
  // ray to the next where the rounding does, and a thin cloud has a line
  // of dots along there. The last step is what is left of one.
  float count = clamp((far - near) * uSteps, 4.0, uSteps);
  float dt = (far - near) / count;
  float stepKm = dt * length(direction * uExtentKm);
  float towardSun = dot(normalize(direction * uExtentKm), normalize(SUN));
#ifdef WOVEN
  // How deep in the picture the ray begins, and how much deeper it gets on its way.
  vec3 deeper = vec3(uForward[0].w, uForward[1].w, uForward[2].w);
  float deep = dot(deeper, origin) + uForward[3].w, deepens = dot(deeper, direction);
#endif
#ifdef VELOCITY
  // The tint is the column's strongest echo, which says nothing about the
  // wind: a white hull, coloured by the wind only where it is cut.
  bool tinted = uWind < 0.5 && uStyle == 4;
#else
  bool tinted = uStyle == 4;
#endif

  for (float i = 0.0; i < uSteps; i += 1.0) {
    if (i >= count) break;
    float part = min(count - i, 1.0);
    float t = near + dt * (i + dither * part);
    if (wallDue && t >= gapTo) bubbleWall(origin, direction, dt, uHigh);
    if (t > gapFrom && t < gapTo) continue;
    vec3 p = origin + direction * t;
#ifdef SKY_ECHO_NEAR_KM
    // Clear air, as far as this sky looks from here: one lookup says so, where the sky would take several and its noise.
    if (!(cutFace && i < 1.0) && echoNear(p) < uLow - ${SCENIC_REACH.dbz}.25) continue;
#endif
    vec2 field = sampleField(p);
    if (cutFace && i < 1.0) {
      // The face of a cut is the radar's, as in every style: it is what a cut is for.
      vec2 behind = sampleField(p + direction * dt * 0.5);
      float here = smoothstep(uLow, uHigh, field.x) * field.y;
      float there = smoothstep(uLow, uHigh, behind.x) * behind.y;
      float alpha = weighed(clamp((here + there) * 1.05, 0.0, 1.0));
      if (alpha <= 0.002) continue;
      if (!wrote) {
        gl_FragDepth = depthOf(p);
        wrote = true;
      }
#ifdef WOVEN
      seenAlong = wayTo(p);
#endif
      lay(colourAt(p, field.x) * 1.12, alpha);
      continue;
    }
    rayKm = t * stepKm / dt;
#ifdef WOVEN
    wayAlong = seenAlong = wayKept((deep + deepens * t) * uWayKm);
#endif
    float density = skyDensity(p, field);
    if (density <= 0.002) continue;
    if (!wrote) {
      gl_FragDepth = depthOf(p);
      wrote = true;
    }
    vec3 colour = skyLight(p, p.z * uExtentKm.z, towardSun);
    if (tinted) {
      // One more lookup a step, of a small 2D texture; see hullTint.
      float dbz = columnMax(p);
      float tint = clamp((dbz - ${HULL_TINT.from}.0) / ${HULL_TINT.full - HULL_TINT.from}.0, 0.0, 1.0);
      colour *= mix(vec3(1.0), paint(dbz), ${HULL_TINT.strength} * tint * tint * (3.0 - 2.0 * tint));
    }
    // Exposed as film is: a sunlit top just short of white, a shadow grey.
    colour = 1.0 - exp(-${SKY_EXPOSURE} * colour);
    // Weighted here only: its shadows (skyLight) are the whole cloud's.
    lay(colour, 1.0 - exp(-density * uWeight * stepKm * part * ${SKY_OPACITY_PER_KM}));
    if (accumulated.a > opaqueAt) break;
  }
}
#endif

void main() {
  opaqueAt = uOpaque;
#ifdef WOVEN
  frontAt = coreFront();
  if (uNearFirst) {
    // Behind cloud as good as opaque: not marched at all.
    float open = 1.0 - texelFetch(uBefore, ivec2(gl_FragCoord.xy), 0).a;
    if (open <= ${HIDDEN_GLSL}) discard;
    opaqueAt = min(uOpaque, 1.0 - ${HIDDEN_GLSL} / open);
  }
#endif
  vec2 ndc = (gl_FragCoord.xy / uViewport) * 2.0 - 1.0;
  vec3 origin = unproject(ndc, -1.0);
  vec3 direction = normalize(unproject(ndc, 1.0) - origin);
#ifdef SKY_FINE
  // The next pixel's ray, in kilometres as this one's: the angle between the two.
  vec2 beside = ndc + vec2(2.0 / uViewport.x, 0.0);
  vec3 other = normalize((unproject(beside, 1.0) - unproject(beside, -1.0)) * uExtentKm);
  pixelRad = length(other - normalize(direction * uExtentKm)) / uWeave.z;
#endif

  float near, far;
  if (!hitBox(origin, direction, near, far)) discard;
  near = max(near, 0.0);

  // The cuts, trimmed off the ray rather than tested per sample, so the exposed
  // face lands exactly on the plane instead of on whichever step came first.
  // One plane for the storm a reader has opened and the clouds around it, or
  // for whatever is seen through its frame;
  // Studio's section planes for every cloud, each taking its own side away.
  bool cutFace = false;
  for (int k = 0; k < ${CLIP_PLANES}; k += 1) {
    if (k >= uPlaneCount) break;
    float facing = dot(direction, uPlaneNormal[k]);
    float atPlane = dot(uPlanePoint[k] - origin, uPlaneNormal[k]);
    if (k == 0 && uFrameHeights.y > uFrameHeights.x) {
      // Past the frame, or away from it, a ray goes as if there were no cut;
      // and so does one that meets the plane from the half that stands: what
      // is behind the frame is never taken away, from whichever side.
      if (facing > -1e-6) continue;
      float t = atPlane / facing;
      vec3 met = origin + direction * t;
      if (t <= 0.0 || abs(dot(met - uPlanePoint[0], uFrameAlong)) > 1.0 || met.z < uFrameHeights.x || met.z > uFrameHeights.y) continue;
    }
    cutRay = true;
    if (abs(facing) < 1e-6) {
      if (atPlane < 0.0) discard;
    } else {
      float t = atPlane / facing;
      if (facing > 0.0) far = min(far, t);
      else if (t > near) { near = t; cutFace = true; }
    }
  }
  if (far <= near) discard;

  // A bubble of clear air round a flight's aircraft: a ray that begins in it
  // begins where it leaves it, and one from outside goes through it without a
  // step. Where either leaves it is the bubble's wall (bubbleWall).
  if (uBubble.w > 0.0) {
    vec3 drawn = uExtentKm * vec3(1.0, 1.0, ${VERTICAL_SCALE.toFixed(3)});
    vec3 from = (origin - uBubble.xyz) * drawn;
    vec3 along = direction * drawn;
    float a = dot(along, along), b = dot(from, along);
    float inside = b * b - a * (dot(from, from) - uBubble.w * uBubble.w);
    if (inside > 0.0) {
      float root = sqrt(inside);
      float enters = (-root - b) / a, leaves = (root - b) / a;
      if (leaves > near && enters < far) {
        if (leaves >= far) {
          // It ends in the bubble: as far as where it goes in, then.
          far = max(enters, near);
        } else {
          wallDue = true;
          gapTo = leaves;
          if (enters <= near) near = leaves;
          gapFrom = max(enters, near);
        }
      }
    }
    if (far <= near) discard;
  }

  // The ground ends a ray. Its depth is tested where a ray first meets cloud
  // and nowhere after, so a cloud standing on far ground was drawn whole, the
  // part behind the ground with it, or not at all, by whichever side of the
  // ground its first step fell: a hazed ground under rain, and streaks along
  // the horizon. Where the depths can be read, the ray stops there.
  if (uGrounded) {
    float deep = texelFetch(uGround, ivec2(gl_FragCoord.xy), 0).r;
    // The open sky is as deep as depth goes, and ends nothing.
    if (deep < 1.0) {
      float level = 2.0 * (deep - uDepthRange.x) / (uDepthRange.y - uDepthRange.x) - 1.0;
      vec4 from = uForward * vec4(origin, 1.0);
      vec4 along = uForward * vec4(direction, 0.0);
      float turns = along.z - level * along.w;
      if (abs(turns) > 1e-9) {
        float t = (level * from.w - from.z) / turns;
        if (t > 0.0) far = min(far, t);
      }
      if (far <= near) discard;
    }
  }

  // Where in its first step each ray starts, so the steps do not band: interleaved gradient noise, not a hash's white
  // noise. Its neighbours differ evenly, so what is left of the steps is a fine, even weave that the picture's
  // stretch over the map (scenicPass.ts) smooths away, not grain in clumps.
#ifdef WOVEN
  // Where every fourth ray is drawn, each two by two start a quarter step apart, or the weave of every other point
  // runs in stripes; and elsewhere each time, as their pictures are added up: what is left of it goes with that.
  float stagger = uStagger + dot(uWeave.xy, vec2(0.5, 0.75));
#else
  float stagger = 0.0;
#endif
  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + stagger);
  if (uStyle == 2) marchShells(origin, direction, near, far, dither);
  else if (uStyle >= 3) marchSky(origin, direction, near, far, cutFace, dither);
  else marchMedium(origin, direction, near, far, cutFace, dither);

  if (!wrote) discard;
  // Premultiplied: a storm the radars did not see well enough to
  // open is drawn fainter whole, so the map says which storms have a picture.
  fragColour = accumulated * uDim;
#ifdef WOVEN
  fragWay = vec4(waySum, seenSum, frontSum, accumulated.a) * uDim;
#endif
}`;

/** The shader a sky is marched by, with that sky in it: as the layer links it, for what is tested of its text. */
export const marchShader = (sky: string): string => fragment(sky);

/** How much of its opacity a storm keeps when its coverage is below the floor for opening. */
export const DIM_UNOPENABLE = 0.45;

/* Column-major 4x4 helpers, in the layout WebGL and MapLibre both use.
   Written here rather than pulled from gl-matrix: it is two functions, and
   gl-matrix reaches this project only as one of MapLibre's own dependencies,
   which is not something to start importing from. */
/** Anything indexable by 16 numbers: MapLibre hands over gl-matrix's own type. */
export type Mat4 = ArrayLike<number>;

export function multiply(a: Mat4, b: Mat4): Float64Array {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r] * b[c * 4]
        + a[4 + r] * b[c * 4 + 1]
        + a[8 + r] * b[c * 4 + 2]
        + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export function invert(m: Mat4): Float64Array | null {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  const d = 1 / det;
  return new Float64Array([
    (a11 * b11 - a12 * b10 + a13 * b09) * d, (a02 * b10 - a01 * b11 - a03 * b09) * d,
    (a31 * b05 - a32 * b04 + a33 * b03) * d, (a22 * b04 - a21 * b05 - a23 * b03) * d,
    (a12 * b08 - a10 * b11 - a13 * b07) * d, (a00 * b11 - a02 * b08 + a03 * b07) * d,
    (a32 * b02 - a30 * b05 - a33 * b01) * d, (a20 * b05 - a22 * b02 + a23 * b01) * d,
    (a10 * b10 - a11 * b08 + a13 * b06) * d, (a01 * b08 - a00 * b10 - a03 * b06) * d,
    (a30 * b04 - a31 * b02 + a33 * b00) * d, (a21 * b02 - a20 * b04 - a23 * b00) * d,
    (a11 * b07 - a10 * b09 - a12 * b06) * d, (a00 * b09 - a01 * b07 + a02 * b06) * d,
    (a31 * b01 - a30 * b03 - a32 * b00) * d, (a20 * b03 - a21 * b01 + a22 * b00) * d,
  ]);
}


/**
 * The near and far of `glDepthRange` as they now are. From MapLibre's own
 * note of what it last set where that still holds: asking the GPU waits for
 * everything drawn so far this frame, with nothing else on the page moving
 * until it answers. A reach into MapLibre's internals (6.x); a MapLibre
 * without them, or one whose note may be stale, is asked as before.
 */
export function depthRangeSet(map: GlMap | null, context: WebGL2RenderingContext): [number, number] {
  const noted = (map as unknown as { painter?: { context?: { depthRange?: { current?: unknown; dirty?: unknown } } } } | null)
    ?.painter?.context?.depthRange;
  const current = noted?.current;
  if (noted?.dirty === false && Array.isArray(current) && current.length === 2 && current.every((part) => typeof part === "number")) {
    return current as [number, number];
  }
  const [near, far] = context.getParameter(context.DEPTH_RANGE) as Float32Array;
  return [near, far];
}

export function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) ?? "volume shader would not compile");
  }
  return shader;
}

/** A column-major 4x4 applied to a point, returning clip-space x, y, z, w. */
export function apply(m: Mat4, x: number, y: number, z: number): [number, number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
    m[3] * x + m[7] * y + m[11] * z + m[15],
  ];
}

const CORNERS: Array<[number, number, number]> = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];

/** A box's twelve edges, as pairs of `CORNERS`: those that differ along one axis, which is one bit of the index. */
const BOX_EDGES: Array<[number, number]> = CORNERS.flatMap((_, a) => [1, 2, 4]
  .map((bit) => [a, a | bit] as [number, number])
  .filter(([from, to]) => from !== to));

/** The corners of the drawn part of a box, in its unit cube. */
function cornersOf(box: { min: [number, number, number]; max: [number, number, number] }): Array<[number, number, number]> {
  return CORNERS.map(([x, y, z]) => [
    x ? box.max[0] : box.min[0], y ? box.max[1] : box.min[1], z ? box.max[2] : box.min[2],
  ]);
}

/** A part of a picture, in its points: where it begins, and how many it is across and up. */
type Rect = [number, number, number, number];
/** How many points two parts of a picture share. */
export function sharedPoints(a: Rect, b: Rect): number {
  const across = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
  const up = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]);
  return Math.max(0, across) * Math.max(0, up);
}

/**
 * The part of the screen a box can cover, in pixels, or null if none of it.
 *
 * Every cloud is a fullscreen triangle whose fragments march only where the
 * ray meets the box. With one cloud that was fine, but a dozen is a dozen
 * fullscreen raymarches a frame. Scissoring each to the rectangle its eight
 * corners project to keeps the cost to the pixels the storm is on, which at the zoom a whole region is looked at is a small fraction of
 * the screen.
 *
 * A corner behind the camera does not project anywhere meaningful, and from
 * a camera among the storms (Studio's flight) every nearby box has one. So
 * the box is cut at the near plane first: of its twelve edges, those that
 * cross it are cut where they do, and the rectangle is that of the corners
 * in front together with the cuts. A box wholly behind covers nothing; a
 * camera inside one has the cut all round the middle of the screen, and the
 * rectangle comes out as the whole viewport, as it should.
 */
export function screenRect(
  forward: Mat4, corners: ReadonlyArray<[number, number, number]>, width: number, height: number,
): [number, number, number, number] | null {
  const clip = corners.map(([x, y, z]) => apply(forward, x, y, z));
  // How far in front of the near plane (z = -w in clip space) each corner is.
  const front = clip.map(([, , z, w]) => z + w);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (cx: number, cy: number, cw: number) => {
    // On the near plane itself w is tiny but positive for any real projection.
    const w = Math.max(cw, 1e-9);
    const px = (cx / w * 0.5 + 0.5) * width;
    const py = (cy / w * 0.5 + 0.5) * height;
    x0 = Math.min(x0, px); x1 = Math.max(x1, px);
    y0 = Math.min(y0, py); y1 = Math.max(y1, py);
  };
  for (let i = 0; i < clip.length; i += 1) {
    if (front[i] >= 0) add(clip[i][0], clip[i][1], clip[i][3]);
  }
  if (!front.some((distance) => distance >= 0)) return null;
  for (const [a, b] of BOX_EDGES) {
    if ((front[a] >= 0) === (front[b] >= 0)) continue;
    const t = front[a] / (front[a] - front[b]);
    const [ax, ay, , aw] = clip[a];
    const [bx, by, , bw] = clip[b];
    add(ax + (bx - ax) * t, ay + (by - ay) * t, aw + (bw - aw) * t);
  }
  if (x0 === Infinity) return null;
  const left = Math.max(0, Math.floor(Math.max(x0, -1e7)) - 2), bottom = Math.max(0, Math.floor(Math.max(y0, -1e7)) - 2);
  const right = Math.min(width, Math.ceil(Math.min(x1, 1e7)) + 2), top = Math.min(height, Math.ceil(Math.min(y1, 1e7)) + 2);
  return right > left && top > bottom ? [left, bottom, right - left, top - bottom] : null;
}

/**
 * The reflectivity that only a storm's strongest `PEEL_CORE_VOXELS` reach.
 *
 * Counted down a histogram of the stored bytes rather than sorted: a volume
 * is a few million voxels and this runs once per storm. Voxels the radars saw
 * poorly are left out, or a smear of interpolated echo at the edge of
 * coverage can be what the peel stops at. Never below the unpeeled floor, so
 * a weak storm simply does not peel.
 */
function coreDbz(cutaway: Cutaway): number {
  const { voxels, header } = cutaway;
  const counts = new Uint32Array(256);
  for (let i = 0; i < voxels.length; i += 2) {
    if (voxels[i + 1] >= 128) counts[voxels[i]] += 1;
  }
  let remaining = PEEL_CORE_VOXELS;
  let byte = 255;
  for (; byte > 0; byte -= 1) {
    remaining -= counts[byte];
    if (remaining <= 0) break;
  }
  return Math.max(DBZ_LOW, byte / header.dbz_scale + header.dbz_floor - PEEL_BAND);
}

/**
 * The strongest echo aloft in each column of a storm's box, from
 * `HULL_TINT.aloftKm` up, as the stored byte: what `tinted` colours its hull
 * by, x across and y down a texture as big as the box's floor.
 *
 * Worked out from the volume itself rather than fetched as a product of its
 * own: nothing more to load, and it stands exactly under the cloud it
 * colours, apron and all, so neighbouring tiles agree at their seam as their
 * volumes do. An echo the radars saw poorly counts for 20 dBZ less, as the
 * shells take it, or a smear of interpolation at the edge of coverage tints
 * a hull as a core would. Then softened over the eight neighbours of each
 * column, a voxel's width each way: a column maximum is speckled at the
 * scale of a voxel, which on a hull reads as grain, not as a storm. At a
 * tile's side the softening has only its own apron to go on, so there the
 * two tiles can differ by a fraction of a voxel's echo.
 */
export function columnMax(cutaway: Pick<Cutaway, "header" | "voxels">): Uint8Array {
  const { voxels, header } = cutaway;
  const { nx, ny, nz } = header;
  const plane = nx * ny;
  const unseen = 20 * header.dbz_scale;
  const peak = new Float32Array(plane);
  // The first layer whose middle is aloft.
  const lowest = Math.max(0, Math.ceil((HULL_TINT.aloftKm * 1000) / header.step_m[2] - 0.5));
  for (let z = lowest, at = lowest * plane * 2; z < nz; z += 1) {
    for (let i = 0; i < plane; i += 1, at += 2) {
      const value = voxels[at] - (1 - voxels[at + 1] / 255) * unseen;
      if (value > peak[i]) peak[i] = value;
    }
  }
  const soft = new Uint8Array(plane);
  for (let y = 0; y < ny; y += 1) {
    for (let x = 0; x < nx; x += 1) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const row = Math.min(Math.max(y + dy, 0), ny - 1) * nx;
        for (let dx = -1; dx <= 1; dx += 1) {
          sum += peak[row + Math.min(Math.max(x + dx, 0), nx - 1)] * (2 - Math.abs(dx)) * (2 - Math.abs(dy));
        }
      }
      soft[y * nx + x] = Math.round(sum / 16);
    }
  }
  return soft;
}

/**
 * How much of a storm would read as cloud: the area of its silhouette that is
 * at least half opaque, in km2, seen at the tilt the 3D map opens at, from
 * the south or from the west, whichever shows more of it.
 *
 * The list's peak is the composite's, not the box's, and the two can disagree
 * completely: a box filled from sweeps an hour newer than the composite that
 * seeded it, or a shower that is all drizzle, holds a few hundred voxels just
 * over `DBZ_LOW`, where the shader's opacity is still zero. Measured the way
 * the shader draws it (the same ramp, the same confidence, the same opacity
 * per kilometre), so what this calls faint is what the map would have drawn
 * faint.
 *
 * At the map's tilt rather than straight from the side: looked at along the
 * ground, the 40 km of box a wide, thin shield lies across adds up to a solid
 * wall that no camera on the map ever sees. Each voxel's opacity is spread
 * over the bin of the view plane it lands in; from the north or the east the
 * same rays run the other way, and opacity summed along a ray does not care
 * which way.
 */
export function solidKm2(cutaway: Cutaway): number {
  const { voxels, header } = cutaway;
  const { nx, ny, nz } = header;
  const [sx, sy, sz] = header.step_m.map((metres) => metres / 1000);
  const tilt = (VIEW_PITCH_DEG * Math.PI) / 180;
  const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
  // Square bins as fine as the grid across, which is what a reader sees.
  const bin = Math.min(sx, sy);
  // Opacity for each stored reflectivity byte, per voxel and per bin, with
  // the confidence byte's scale folded in, so a voxel costs one multiply.
  const perVoxel = new Float32Array(256);
  for (let byte = 0; byte < 256; byte += 1) {
    const t = Math.min(Math.max((byte / header.dbz_scale + header.dbz_floor - DBZ_LOW) / PEEL_BAND, 0), 1);
    perVoxel[byte] = (t * t * (3 - 2 * t) * OPACITY_PER_KM * sx * sy * sz) / (bin * bin * 255);
  }
  // Optical depth through each bin of the two views: x across and y running
  // up the screen, then y across and x up it.
  const [wideX, wideY] = [Math.ceil((nx * sx) / bin), Math.ceil((ny * sy) / bin)];
  const fromSouth = new Float32Array(wideX * (Math.ceil((ny * sy * cos + nz * sz * sin) / bin) + 1));
  const fromWest = new Float32Array(wideY * (Math.ceil((nx * sx * cos + nz * sz * sin) / bin) + 1));
  let at = 0;
  for (let z = 0; z < nz; z += 1) {
    const up = (z + 0.5) * sz * sin;
    for (let y = 0; y < ny; y += 1) {
      const rowY = Math.floor(((y + 0.5) * sy * cos + up) / bin);
      const acrossY = Math.floor(((y + 0.5) * sy) / bin);
      for (let x = 0; x < nx; x += 1, at += 2) {
        const depth = perVoxel[voxels[at]] * voxels[at + 1];
        if (!depth) continue;
        fromSouth[rowY * wideX + Math.floor(((x + 0.5) * sx) / bin)] += depth;
        fromWest[Math.floor(((x + 0.5) * sx * cos + up) / bin) * wideY + acrossY] += depth;
      }
    }
  }
  // Half opaque is a transmittance of a half, exp(-depth) = 0.5.
  const solid = (depths: Float32Array) => (
    depths.reduce((count, depth) => (depth >= Math.LN2 ? count + 1 : count), 0) * bin * bin
  );
  return Math.max(solid(fromSouth), solid(fromWest));
}

/** Whether a storm would be drawn too faint to make out; see `solidKm2`. */
export const isFaint = (cutaway: Cutaway): boolean => solidKm2(cutaway) < SOLID_KM2_MIN;

/**
 * Each storm's peel floor, by the key each of its tiles is held under: the
 * strongest `coreDbz` among the tiles of one storm that peel, so they peel as
 * one cloud (see `Cloud.peelFloor`). A storm from before tiles, with no
 * `system`, is a storm of its own; one that does not peel stays at `DBZ_LOW`.
 */
export function peelFloors(
  clouds: Iterable<[string, { system: string | null; coreDbz: number; peels: boolean }]>,
): Map<string, number> {
  const held = [...clouds];
  const storms = new Map<string, number>();
  const storm = (key: string, system: string | null) => system ?? key;
  for (const [key, { system, coreDbz, peels }] of held) {
    if (peels) storms.set(storm(key, system), Math.max(storms.get(storm(key, system)) ?? DBZ_LOW, coreDbz));
  }
  return new Map(held.map(([key, { system, peels }]) => [key, peels ? storms.get(storm(key, system))! : DBZ_LOW]));
}

/**
 * Where the cut passes through the opened tile, on the map: through the
 * storm, not the middle of the box (see `locateStorm`), as Mercator x and y
 * and a height in the tile's cube scaled to the map.
 */
export function cutPointOf(model: Mat4, cutaway: Pick<Cutaway, "extentM" | "centreKm">): [number, number, number] {
  const { extentM, centreKm } = cutaway;
  const u = 0.5 + centreKm[0] / (extentM[0] / 1000);
  const v = 0.5 + centreKm[1] / (extentM[1] / 1000);
  return [model[12] + model[0] * u, model[13] + model[5] * v, (centreKm[2] / (extentM[2] / 1000)) * model[10]];
}

/**
 * The cut in one cloud's own cube: the opened tile's plane, carried over.
 *
 * Along the heading, so the normal lies across it. The model matrices only
 * scale and translate, so a point maps across by undoing one and doing the
 * other, and the normal by the ratio of the scales: tiles of one storm differ
 * in scale by the cosine of a few kilometres of latitude.
 */
export function carryCut(
  model: Mat4, opened: Mat4, point: readonly [number, number, number], along: number,
): { normal: [number, number, number]; point: [number, number, number] } {
  return {
    normal: [(Math.cos(along) * model[0]) / opened[0], (-Math.sin(along) * model[5]) / opened[5], 0],
    point: [(point[0] - model[12]) / model[0], (point[1] - model[13]) / model[5], point[2] / model[10]],
  };
}

/**
 * The frame of a cut that is a window, in one cloud's own cube: along the
 * plane, a vector that takes a way from the cut's point to 1 at the frame's
 * edge, and the heights the frame stands between, from the sea up. `half`
 * and `top` are the frame's, in Mercator units, as the map draws them.
 */
export function carryFrame(model: Mat4, along: number, half: number, top: number): { along: [number, number, number]; heights: [number, number] } {
  return {
    along: [(Math.sin(along) * model[0]) / half, (-Math.cos(along) * model[5]) / half, 0],
    heights: [-model[14] / model[10], (top - model[14]) / model[10]],
  };
}

/**
 * How far a cloud's drawn box stands from the cut, on the ground, in km: from
 * the point the cut passes through to the nearest edge of the box, nothing if
 * the point is inside it. `metre` is Mercator units to the metre, at the
 * opened tile.
 */
export function kmFromCut(
  model: Mat4, box: { min: readonly number[]; max: readonly number[] }, point: readonly [number, number, number],
  metre: number,
): number {
  const xs = [model[12] + model[0] * box.min[0], model[12] + model[0] * box.max[0]];
  // Mercator's y runs south, so the cube's y = 1 is the box's smaller y.
  const ys = [model[13] + model[5] * box.min[1], model[13] + model[5] * box.max[1]];
  const dx = Math.max(Math.min(...xs) - point[0], 0, point[0] - Math.max(...xs));
  const dy = Math.max(Math.min(...ys) - point[1], 0, point[1] - Math.max(...ys));
  return Math.hypot(dx, dy) / metre / 1000;
}

/** Whether every corner of a box is on the side of a cut that is gone: then there is nothing of it to draw. */
export function cutAway(
  corners: ReadonlyArray<readonly [number, number, number]>,
  cut: { normal: readonly [number, number, number]; point: readonly [number, number, number] },
): boolean {
  return corners.every((corner) => (
    corner.reduce((sum, value, axis) => sum + cut.normal[axis] * (value - cut.point[axis]), 0) > 0
  ));
}

/**
 * The parts of a cloud's box that are marched, each with the tile it stands
 * over, which orders it among the rest (lib/drawOrder.ts): the box whole,
 * over the cloud's own tile, for `within` null; else the box cut to each of
 * those tiles of it (`setClouds`). A part with no echo in it, or a tile not
 * in the cloud's own, is not drawn at all.
 */
export function drawnPieces(
  header: CutawayHeader, box: BoxPart, within: ReadonlyArray<readonly number[]> | null,
): Array<{ box: BoxPart; tile: readonly number[] | null }> {
  if (within === null) return [{ box, tile: header.tile ?? null }];
  return within.flatMap((tile) => {
    const part = tilePart(header, tile);
    const cut = part && overlap(box, part);
    return cut && holdsAny(cut) ? [{ box: cut, tile }] : [];
  });
}

/** One storm on the map: its field, where its box stands, and its texture once uploaded. */
/**
 * A storm's box for one floor: the part of its cube that is marched, its
 * corners, and for a scenic sky how far its cloud stands out, its tile's
 * sides or no (`spill`: past 0 and 1 where it leaves the cube), which is
 * what the tiles round it are marched for as well.
 */
interface Fitted {
  box: BoxPart;
  corners: Array<[number, number, number]>;
  spill: BoxPart | null;
}

interface Cloud {
  cutaway: Cutaway;
  model: Float64Array;
  /**
   * The part of its unit cube that is marched, and its corners: the tile,
   * bar its apron, cut down to where it holds any echo the style on the map
   * draws (`echoPart`). `boxes` keeps each floor's once it has been worked
   * out, so going back to a style costs nothing.
   */
  box: BoxPart;
  corners: Array<[number, number, number]>;
  boxes: Map<number, Fitted>;
  /** Samples along a ray through it; see `STEPS`. */
  steps: number;
  /** Where its own peel would stop: the reflectivity only its core reaches. */
  coreDbz: number;
  /**
   * Where its peel stops: the strongest `coreDbz` among the tiles of its
   * storm, so one storm's tiles peel as one cloud. Each to its own floor,
   * a weak tile beside a strong one emptied while its neighbour still stood,
   * and the seam between them flickered through every peel.
   */
  peelFloor: number;
  /**
   * The storm it is a tile of, by the code of the tile holding the storm's
   * peak; null where the list does not say, which `stormsOf` then works out.
   */
  system: string | null;
  /** Where its echo reaches its sides, for `stormsOf`; null before tiles. */
  edges: TileEdges | null;
  /** How much of its opacity it keeps; see `DIM_UNOPENABLE`. */
  dim: number;
  /** Whether it peels when not cut; see `setClouds`. */
  peels: boolean;
  /**
   * Which scan it is of while two are drawn: 0 the earlier, 1 the later;
   * null for a cloud that stands on its own scan. See "Between two scans".
   */
  side: 0 | 1 | null;
  /** How far its storm went from its scan to the other, in Mercator units; see lib/cloudMotion.ts. */
  drift: readonly [number, number];
  /** The parts of its tile it is drawn over, null for all of it; see `setClouds`. */
  within: ReadonlyArray<readonly number[]> | null;
  texture: WebGLTexture | null;
  /**
   * Its volume again with its smaller copies and more of the tiles round it
   * (`WIDE_KM`), made the first time a sky reads it (`SOFT_UNIT`), which
   * tiles it was made from, and which of its sides (west, east, south,
   * north) have none next to them.
   */
  wide: WebGLTexture | null;
  wideFrom: string;
  bare: readonly [number, number, number, number];
  /** Its light (`LIGHT`), made the first time a sky reads it, and the band of echo it was made for. */
  light: WebGLTexture | null;
  lightFor: number;
  /**
   * What its light was made from besides itself (the anvil map and its
   * neighbours as they were then; see `light`), and a number no other
   * light or map has had, for its own neighbours to tell it by.
   */
  lightFrom: string;
  lightStamp: number;
  /** The strongest echo in each of its columns, for `tinted`; made the first time that style draws it. */
  column: WebGLTexture | null;
  /**
   * The strongest echo near each of its blocks (lib/echoNear.ts), for a sky
   * that passes over clear air by it, and the reach it was worked out for:
   * asked for the first time such a sky draws it, and there a little later.
   */
  near: WebGLTexture | null;
  nearFor: string;
  /**
   * Its velocity plane on the GPU, held only while velocity is shown and
   * only once its volume's velocity has come (`Cutaway.velocity`); see
   * `uploadVelocity`. Without it the cloud is drawn grey.
   */
  velocity: WebGLTexture | null;
  /** The plane `velocity` was made from, so one that lands later goes up then. */
  velocityFrom: Uint8Array | null;
  /** Where its velocity radar stands, km east and north of its centre (`radarInBox`); the centre for none. */
  radarKm: [number, number];
}

/**
 * What `setClouds` works out of a volume, each a pass over its voxels, kept
 * as long as the volume is: Studio hands the same volumes back scan after
 * scan as a scene plays, and a pass over each of a scan's on the frame its
 * storms come in would hold the frame up.
 */
interface Measured {
  edges: TileEdges | null;
  coreDbz: number | null;
  boxes: Map<number, Fitted>;
}
const measured = new WeakMap<Cutaway, Measured>();

/** The drift of a cloud that goes nowhere. */
const STILL: readonly [number, number] = [0, 0];

function measuredOf(cutaway: Cutaway): Measured {
  let known = measured.get(cutaway);
  if (!known) {
    known = { edges: tileEdges(cutaway), coreDbz: null, boxes: new Map() };
    measured.set(cutaway, known);
  }
  return known;
}

/** A storm's own `coreDbz`, worked out once. */
function coreOf(cutaway: Cutaway): number {
  const known = measuredOf(cutaway);
  known.coreDbz ??= coreDbz(cutaway);
  return known.coreDbz;
}

/**
 * How much of its density each scan's clouds keep `fraction` of the way from
 * the earlier to the later, in a style: in proportion, or for the shells,
 * whose copies are surfaces, handed over in the middle third (see "Between
 * two scans").
 */
export function blendWeights(fraction: number, style: CloudStyle): [number, number] {
  const f = Math.min(Math.max(fraction, 0), 1);
  if (style !== "shells") return [1 - f, f];
  const t = Math.min(Math.max((f - 1 / 3) * 3, 0), 1);
  const later = t * t * (3 - 2 * t);
  return [1 - later, later];
}

/**
 * A cloud's model matrix carried `fraction` of the way from its scan to the
 * other along its storm's drift: the earlier scan's forward by that share
 * of it, the later one's back by the rest.
 */
export function carried(model: Float64Array, side: 0 | 1, drift: readonly [number, number], fraction: number): Float64Array {
  const share = side === 0 ? fraction : fraction - 1;
  const out = new Float64Array(model);
  out[12] += drift[0] * share;
  out[13] += drift[1] * share;
  return out;
}

/** The picture a scenic sky's clouds are drawn in, and which rays of them, where that is not all. */
export interface CloudPicture {
  width: number;
  height: number;
  woven: WovenRays | null;
  /** What one of clip space's w is worth in it, km, by which each point of it says how far off its cloud is (`fragWay`); 0 where it does not. */
  wayKm: number;
  /** The ground's depths under each of its points, as a shader reads them, to end a ray at the ground; null where there are none to read. */
  ground: WebGLTexture | null;
}
/**
 * Every fourth ray of a picture twice the size (layers/rayWeave.ts): what to
 * draw them with, which of each two by two they are, what one of clip
 * space's w is worth, km, and how much further on their steps start than the
 * time before, 0 to 1 of a step.
 */
export interface WovenRays {
  main: Mat4;
  turn: readonly [number, number];
  wayKm: number;
  stagger: number;
}

/**
 * What a scenic sky draws besides its clouds' shape, for one context: its
 * sun, and the picture its clouds are drawn in before they are laid over the
 * map. Whoever has such a sky brings this with it (`CloudsLayer.setScenic`,
 * layers/scenicPass.ts): none of it is part of the map.
 */
export interface ScenicPass {
  /** The sun, in the open sky: behind the clouds, which are drawn after it, and the ground. */
  drawSun(main: Mat4): void;
  /**
   * Draw what follows into a picture `scale` of the map's each way, with the
   * map's depths in it: its size, or null where this machine will have none
   * and the clouds go straight onto the map. Given what they are to be drawn
   * with (`main`), by a sky that can, it may have only every fourth ray of
   * them drawn, others each time, and the rest taken from the pictures before
   * (layers/rayWeave.ts): then what to draw them with instead, and which rays.
   */
  begin(mapWidth: number, mapHeight: number, scale: number, main: Mat4 | null): CloudPicture | null;
  /** Lay that picture over the map, which is drawn onto again after. */
  end(mapWidth: number, mapHeight: number): void;
  /**
   * The storm a flight sees through (`CloudsLayer.setInspection`): what of
   * these clouds' echo is `low` dBZ or stronger and within `reachKm` of
   * where the storm is looked into, in the radar's colours (`ramp`), over
   * the clouds, whatever cloud is in front of it there, with a light round it
   * where other cloud hides it, that has come up since `pickedAt`
   * (`performance.now`). Between `begin` and `end` where there is such a
   * picture, before the clouds are drawn into it: then it returns how far off
   * the cloud the cores stand in begins, as `fragWay` says it, for the clouds
   * to say what of them is in front (`CORE_FRONT_GLSL`), null where this machine cannot, and the
   * light is there regardless. Where there is no such picture, as small as
   * one (`scale`), after the clouds. All of its rays every time, also where
   * the clouds have only every fourth of theirs drawn: the cores' own
   * matrices are those of the whole picture.
   */
  drawCores(
    cores: readonly StormCore[], low: number, reachKm: number, ramp: WebGLTexture,
    mapWidth: number, mapHeight: number, scale: number, pickedAt: number,
  ): WebGLTexture | null;
  /**
   * The satellite's cloud deck (`CloudsLayer.setDeck`), into whatever the
   * clouds are about to be drawn into, `width` by `height`: its bases worked
   * out from `stationM`, metres above the sea, its shapes as they have
   * drifted `seconds` into the flight, and its rays stepped `share` as finely
   * as at full detail. Before the clouds, which are drawn over it, and of the
   * same rays (`woven`). Or after them, over what of them is further off
   * than it and under the rest: then `before` is the texture units
   * `drawnSoFar` has put the clouds and how far off they are at, and what
   * that is told in (`CloudPicture.wayKm`; 0, and it is under them all), and
   * `coreUnit`, the unit of how far off the cores of a storm seen through are, null for none.
   */
  drawDeck(
    deck: CloudDeck, stationM: number, seconds: number, main: Mat4, width: number, height: number, share: number, woven: WovenRays | null,
    before?: { unit: number; wayUnit: number; wayKm: number; coreUnit: number | null },
  ): void;
  /**
   * What is drawn of the picture so far, bound to a texture unit for what is
   * drawn next to read: a copy, since a picture cannot be read while it is
   * drawn into. Between `begin` and `end`, and only where `begin` had a picture.
   * With `wayUnit`, how far off it is as well, where the picture says.
   */
  drawnSoFar?(unit: number, wayUnit?: number): void;
  /**
   * Fill that picture where the cockpit will be drawn over it
   * (layers/cockpitMask.ts), for no ray to be marched there: false where
   * there is none, or where it is not known. Right after `begin`.
   */
  fillCockpit?(): boolean;
  /**
   * Keep the shadows these clouds throw up to date (layers/cloudShadow.ts),
   * for whatever else of the flight's is shaded by them: every frame, before
   * anything else is drawn, with the band of echo the clouds are drawn from
   * (`low` to `high`, dBZ) and where they begin, km. `casters` is asked only
   * when there is something to do. Leaves the map's framebuffer bound.
   */
  castShadows?(casters: () => ShadowCaster[], low: number, high: number, baseKm: number, main: Mat4): void;
  /**
   * The noise a sky reads as `uNoise`, a 3D texture that repeats, made the
   * first time it is asked for: only of a sky that declares it, and only
   * while a frame is drawn.
   */
  noise?(): WebGLTexture | null;
  /** The bubble of clear air round a flight's aircraft (`CloudsLayer.setBubble`): the deck is cleared from it too. None for null. */
  setBubble?(bubble: ClearBubble | null): void;
  dispose(): void;
}

/** One cloud as its shadow is made from it; see `ScenicPass.castShadows`. */
export interface ShadowCaster {
  cutaway: Cutaway;
  texture: WebGLTexture;
  /** Its unit cube in Mercator, and the part of the cube that is drawn. */
  model: Mat4;
  box: BoxPart;
  /** How much of its opacity it keeps. */
  dim: number;
  /** Where the anvils lie in it, for a sky that works that out: the map of them, its number, and where in it a place in the cube is (`ANVIL_READ`). */
  anvils: {
    texture: WebGLTexture;
    stamp: number;
    grid: [number, number, number, number];
    height: [number, number, number];
  } | null;
}

/** One cloud of a storm seen through, as the layer has just drawn it; see `ScenicPass.drawCores`. */
export interface StormCore {
  cutaway: Cutaway;
  texture: WebGLTexture;
  /** Its unit cube to clip space, and back. */
  forward: Mat4;
  inverse: Mat4;
  /** Where the storm is looked into, on the ground, in its cube. */
  at: [number, number];
  /** Samples along a ray across its whole width, and how much of its density it keeps between two scans. */
  steps: number;
  weight: number;
  /** The part of its cube it is drawn in, where it is drawn over only some of its tile; see `drawnPieces`. */
  part?: BoxPart;
}

/** A storm a flight looks into, as the layer draws it; see `CloudsLayer.setInspection`. */
/**
 * A bubble of clear air round a flight's aircraft: where the aircraft is,
 * how high, metres above the sea, how far the bubble reaches, metres as it
 * is drawn, and where the eye stands from the aircraft, metres north, east
 * and up as they are drawn.
 */
export interface ClearBubble {
  lon: number;
  lat: number;
  altitude: number;
  radius: number;
  /** How much of the echo on its wall is drawn in the radar's colours, 0 to 1: less on a small one. */
  face: number;
  eye: { north: number; east: number; up: number };
}

export interface Inspection {
  key: string;
  style: CloudStyle | null;
  peel: number;
  at?: readonly [number, number];
  paint?: VolumePaint;
  /** One radar's scan to light it by, tilt by tilt (lib/tiltLight.ts), in place of its own colours. */
  tilt?: TiltLight;
}

export interface CloudsLayer extends CustomLayerInterface {
  /**
   * Replace the set of storms drawn; ones already uploaded are kept, not reloaded.
   *
   * Keyed by the volume's path, not the core's code: a code is a grid
   * position, unique only within one scan, so the same code can name two
   * different storms (or two scans of one) at the same time.
   *
   * `peels: false` holds a storm whole: one the radars did not see well
   * enough to open, whose layers are interpolation, so peeling them shows
   * nothing about where the intensity sits.
   *
   * `side` and `drift` are for two scans drawn at once (`setBlend`): which
   * of the two a cloud is of, and how far its storm went from one to the
   * other, in Mercator units.
   *
   * `within` draws a tile's cloud over only these tiles of it (its quarters,
   * theirs), null or left out for all of it: a coarse tile drawn beside the
   * finer tiles of its storm, over the ground they leave. Its texture is the
   * same however much of it is drawn.
   */
  setClouds(clouds: ReadonlyArray<{
    key: string; cutaway: Cutaway; dim?: number; peels?: boolean; system?: string | null;
    side?: 0 | 1 | null; drift?: readonly [number, number]; within?: ReadonlyArray<readonly number[]> | null;
  }>): void;
  /**
   * How far between its two scans a blend stands, 0 the earlier to 1 the
   * later; null for none, where every cloud is drawn whole where it is. A
   * frame of a blend only moves this: see "Between two scans".
   */
  setBlend(fraction: number | null): void;
  /**
   * Open one storm, by the key it was handed over under, with a cut at this
   * heading. Every cloud near it is cut by the same plane (`CUT_REACH_KM`),
   * so the cut runs across the storm rather than stopping at the tile's
   * edge, and nothing stands whole in front of the face. Through `at`,
   * longitude and latitude, where it is given; else through the storm's middle.
   *
   * With a `halfKm`, the cut is a window: a frame that far to either side of
   * its point and up to `PLANE_TOP_KM`, as it is drawn (studioPlanesLayer.ts).
   * What is seen through the frame is cut, every cloud in front of it gone
   * however near; whatever is seen past the frame, and all that stands behind
   * it, is as it is without a cut, as is all of it from the other side.
   */
  setCut(key: string | null, headingDeg: number, at?: readonly [number, number] | null, halfKm?: number | null): void;
  /**
   * Draw one storm another way than the rest, to look into it: the cloud
   * handed over under `key` and every one near it (`CUT_REACH_KM`, as a cut
   * reaches), in `style` and peeled to `peel`, whatever the map's own are.
   * Or, for no style, seen through: drawn as the rest are, with what `peel`
   * would leave of the cloud style's laid over it by a scenic sky's pass
   * (`ScenicPass.drawCores`), which is the only one to have such a picture.
   * `at` is where the storm is, as longitude and latitude, where that is
   * known better than by its tile: what the clouds near it are near.
   * With a `paint`, those clouds are coloured by that quantity whatever the
   * map's own is (`setPaint`), and the rest by the map's: one storm by its
   * wind, among storms left as they are.
   * With a `tilt`, those clouds are lit by one radar's scan instead
   * (lib/tiltLight.ts): the slice its lit tilt passes through in the
   * radar's colours, the rest greyed, and what no tilt sees in a colour of
   * its own.
   * None for null.
   */
  setInspection(inspection: Inspection | null): void;
  /** Paint the storms in this radar palette, by the name the settings store it under. */
  setColormap(name: string): void;
  /**
   * Colour every storm by this quantity, taking this motion out for
   * storm-relative velocity. Each storm's velocity is what its volume holds
   * (`Cutaway.velocity`), put there by whoever fetches it: on the way into a
   * velocity quantity the planes held go up with the next frame, and one
   * that comes later with the next frame after it, which its fetcher asks
   * for; until then a storm is grey. On the way out they are let go at once.
   */
  setPaint(paint: VolumePaint): void;
  /** Draw the storms this way; see lib/cloudStyle.ts. */
  setStyle(style: CloudStyle): void;
  /**
   * Draw the white cloud from another description of its shape and light,
   * GLSL in place of `SKY_PLAIN` with the same three functions, or from the
   * map's own again for null. Studio's flight has one, of clouds to fly
   * among rather than to read a storm from, and brings it with it: it is
   * not part of the map. With it comes what else such a sky draws (`pass`).
   */
  setScenic(sky: string | null, pass?: ((context: WebGL2RenderingContext, map: GlMap | null) => ScenicPass) | null): void;
  /**
   * Blow a scenic sky's cloud another way than its own (`SKY_WIND`), or its
   * own again for null. Every cloud's box, light and anvil is worked out
   * again for it, so not something to do every frame.
   */
  setSkyWind(wind: SkyWind | null): void;
  /**
   * Light a scenic sky by this: told with the sky, before it is drawn, and
   * whenever its sun has moved. Another place of the sun has every cloud's
   * light worked out again (`cloudsRelit` a frame), so not every frame.
   */
  setLight(light: SkyLight): void;
  /**
   * A light inside the clouds, for a scenic sky to shine with (lightning):
   * where it is, how many kilometres up, and how bright, 0 to 1. None for null.
   */
  setGlow(glow: { lon: number; lat: number; km: number; brightness: number } | null): void;
  /**
   * Clear the cloud from round a flight's aircraft, as far as the bubble
   * reaches, for every ray that begins inside it; null for none. See "A
   * bubble of clear air".
   */
  setBubble(bubble: ClearBubble | null): void;
  /**
   * Stand every storm's box anew: as tall as the map draws heights now
   * (`VERTICAL_SCALE`), and lower by as many true metres as `sunk` says for
   * where it stands, by none for null. For a view from the ground, which
   * sees the far ones go down behind the earth's curve.
   */
  restand(sunk: ((lon: number, lat: number) => number) | null): void;
  /**
   * The satellite's cloud deck, drawn under the storms wherever it measured
   * a cloud top, from a base worked out from `stationM`, where the stations
   * put the clouds' base, metres above the sea (lib/cloudDeck.ts); none for
   * null. Drawn by a scenic sky's pass alone (`ScenicPass.drawDeck`), so only
   * in a flight, and even with no storm to draw.
   */
  setDeck(deck: CloudDeck | null, stationM: number): void;
  /** How far into the flight it is, seconds: what the deck's shapes have drifted and billowed by, and a scenic sky's puffs welled up (its `uSkyClock`). */
  setDeckClock(seconds: number): void;
  /**
   * March the clouds in this share of their usual steps, 1 down to a half
   * or so: coarser, and that much cheaper, for a view that has to keep
   * moving. At 0 they are not drawn at all. And a scenic sky's clouds in a
   * picture this share of the map's each way (`scale`).
   */
  setDetail(share: number, scale?: number): void;
  /**
   * Thin every storm to this peel, 0 whole to 1 down to its core (lib/peel.ts).
   * `own` says the reader set it themself: then it is drawn wherever the
   * camera stands, where a style's default comes in only close up.
   */
  setPeel(peel: number, own: boolean): void;
  /**
   * Cut every cloud by Studio's section planes, in place of the opened
   * storm's own cut; null hands the cutting back to `setCut`. Every cloud,
   * not only those near one: a section plane is the reader's own, placed
   * where they want the map to end.
   */
  setSections(planes: readonly ClipPlane[] | null): void;
}

/**
 * Every storm with a volume, drawn at once: the one a reader opened cut, the rest peeled.
 *
 * One layer rather than one per storm, so they share a program and are drawn
 * in a single pass sorted far to near: they are translucent, and translucent
 * things composite correctly only drawn back to front. Boxes of neighbouring
 * cores can overlap, where the order is only approximately right; the clouds
 * are soft enough there that it does not show.
 */
export function makeCloudsLayer(
  id: string,
  MercatorCoordinate: typeof import("maplibre-gl").MercatorCoordinate,
  initialColormap: string,
  initialStyle: CloudStyle = "cloud",
): CloudsLayer {
  let gl: WebGL2RenderingContext | null = null;
  let map: GlMap | null = null;
  /** The program drawn with: the map's own, or the scenic one while there is one; see `setScenic`. */
  let program: WebGLProgram | null = null;
  let plainProgram: WebGLProgram | null = null;
  let scenicProgram: WebGLProgram | null = null;
  /** The program the `points` style is drawn with; see cloudPoints.ts. */
  let pointsProgram: WebGLProgram | null = null;
  let pointSizeMax = 64;
  /**
   * Each program's sources, and its twin that colours by the wind, built the
   * first time velocity is drawn with it; null where that would not build,
   * and the storms stay coloured by their reflectivity. See "Coloured by the
   * Wind".
   */
  const sources = new Map<WebGLProgram, { vertex: string; fragment: string }>();
  const twins = new Map<WebGLProgram, WebGLProgram | null>();
  /** What the storms are coloured by, and the motion storm-relative velocity takes out. */
  let paint: VolumePaint = REFLECTIVITY;
  /** The velocity palette, and one texel of "no velocity" for a cloud without a plane: held while velocity is shown. */
  let velocityRamp: WebGLTexture | null = null;
  let velocityNone: WebGLTexture | null = null;
  /**
   * What a scenic sky brings besides its shape, made for this context while
   * the sky is drawn; see `ScenicPass`.
   */
  let scenicPass: ScenicPass | null = null;
  let makeScenicPass: ((context: WebGL2RenderingContext, map: GlMap | null) => ScenicPass) | null = null;
  let scenicScale = 0.5;
  let scenicSky: string | null = null;
  /** How far that sky looks for its echo, where it says (`echoReachOf`), as one word too; and what a cloud reads before its blocks are there. */
  let echoReach: EchoReach | null = null;
  let echoKey = "";
  let noNear: WebGLTexture | null = null;
  const repaintSoon = (): void => {
    if (map?.getContainer().isConnected) map.triggerRepaint();
  };
  let rampTexture: WebGLTexture | null = null;
  const clouds = new Map<string, Cloud>();
  let cutKey: string | null = null;
  let cutHeading = 0;
  let cutAt: readonly [number, number] | null = null;
  let cutHalfKm: number | null = null;
  let inspection: Inspection | null = null;
  /** The wind the storm looked into is coloured by, where it is by one of its own. */
  const lookedWind = (): VolumePaint | null => (inspection?.paint && showsVelocity(inspection.paint.quantity) ? inspection.paint : null);
  /** When the storm seen through was picked (`performance.now`): a newer scan of it, and its mark moving with that, is the same one still. */
  let pickedAt = 0;
  let glow: [number, number, number, number] = [0, 0, 0, 0];
  let bubble: ClearBubble | null = null;
  /** The bubble's middle in Mercator, as high as the map draws it: worked out once a frame. */
  let bubbleAt: [number, number, number] | null = null;
  /** How far a storm standing at a place is lowered, true metres; null for none anywhere. See `restand`. */
  let sunk: ((lon: number, lat: number) => number) | null = null;
  /** The satellite's cloud deck, and the stations' base its own bases are worked out from; see `setDeck`. */
  let deck: CloudDeck | null = null;
  let deckStationM = 0;
  let deckSeconds = 0;
  /** How a sky that asks reads a cloud's volume with its smaller copies; see `SOFT_UNIT`. */
  let softSampler: WebGLSampler | null = null;
  /**
   * What the clouds' light is worked out with, for the sky there now, and
   * drawn into; see `LIGHT`. Three programs, a step each (`lightFragment`).
   * Null until a sky reads it; false for a sky they would not build for.
   */
  let lightProgram: { echo: WebGLProgram; blow: WebGLProgram; steady: WebGLProgram; sun: WebGLProgram } | false | null = null;
  /** The last number given to a light or an anvil map; see `Cloud.lightStamp`. */
  let lightStamps = 0;
  /** The anvil maps (`ANVIL_MAP`): one for the clouds of each scan drawn. */
  const anvilMaps = new Map<Cloud["side"], AnvilMap>();
  /** A number for each volume a map was made from, to tell a set of them by. */
  const mapped = new WeakMap<Cutaway, number>();
  let mappedLast = 0;
  /** How far the sky there now stands out past its echo, km west, east, south and north (`reachOf`), and a number for it that no other has had. */
  let reach = reachOf(null);
  let reachId = 0;
  /** The way the sky there now is blown: its own (`windOf`), or another it was told (`setSkyWind`). */
  let ownWind = windOf(null);
  let ownOut = outOf(null);
  let skyWind: SkyWind | null = null;
  const blowing = (): readonly [number, number] => skyWind?.toward ?? ownWind;
  /** How far the sky there now stands out: as the wind it was told has it, for a sky that is blown at all. */
  const reachNow = () => (skyWind && scenicSky !== null && SKY_WIND.test(scenicSky) ? skyWind.reachKm : reachOf(scenicSky));
  /** And from how high up it stands out further than `SCENIC_REACH` does, km (`SKY_REACH_FROM`). */
  let reachFromKm = 0;
  /** What a scenic sky is lit by, and a number for where its sun stands that no other place of it has had; see `setLight`. */
  let skyLight: SkyLight = { toward: SUN, uniforms: {} };
  let sunId = 0;
  /** The clouds as they stood when the last of them had its light, and what it was made for; null while there is any to make. See `light`. */
  let litFor: { band: number; reachId: number; sunId: number; clouds: Array<Pick<Cloud, "cutaway" | "texture" | "side">> } | null = null;
  let lightFrame: WebGLFramebuffer | null = null;
  let detail = 1;
  let colormap = initialColormap;
  let style = initialStyle;
  /** Uniform locations, looked up once per program rather than a dozen times a frame. */
  const uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  /** How far every storm is thinned, and whether the reader chose it; see `setPeel`. */
  let peel = 0;
  let peelOwn = false;
  /** Studio's section planes, while it is open; see `setSections`. */
  let sections: readonly ClipPlane[] | null = null;
  /** How far between two scans the clouds stand; null drawing one. See `setBlend`. */
  let blend: number | null = null;

  /** The palette as a texture the shader looks reflectivity up in, -32 to +64 dBZ. */
  function paintRamp(context: WebGL2RenderingContext): void {
    const ramp = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i += 1) {
      const [r, g, b] = dbzColour(-32 + (i / 255) * 96, colormap);
      ramp.set([r, g, b, 255], i * 4);
    }
    rampTexture ??= context.createTexture();
    context.bindTexture(context.TEXTURE_2D, rampTexture);
    context.texImage2D(context.TEXTURE_2D, 0, context.RGBA, 256, 1, 0, context.RGBA, context.UNSIGNED_BYTE, ramp);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
  }

  /**
   * The unit cube, onto the ground the storm is actually over.
   *
   * The scale is negative on y because Mercator's y runs south and the box's
   * does not; the box sits on the ground, so z starts at zero. Upwards it is
   * stretched as the terrain is, by `VERTICAL_SCALE`, in the matrix only:
   * the shader's kilometres stay true, so a storm is as opaque as it is.
   * And lowered as a whole where it is to stand lower than the flat map
   * has it (`restand`).
   */
  function modelFor(cutaway: Cutaway): Float64Array {
    const { header, extentM } = cutaway;
    const centre = MercatorCoordinate.fromLngLat({ lng: header.lon, lat: header.lat }, 0);
    const metre = centre.meterInMercatorCoordinateUnits();
    const [sx, sy, sz] = [extentM[0] * metre, extentM[1] * metre, extentM[2] * metre * VERTICAL_SCALE];
    const lowered = sunk ? sunk(header.lon, header.lat) * metre * VERTICAL_SCALE : 0;
    return new Float64Array([
      sx, 0, 0, 0,
      0, -sy, 0, 0,
      0, 0, sz, 0,
      centre.x - sx / 2, centre.y + sy / 2, -lowered, 1,
    ]);
  }

  /**
   * The part of a storm's cube that holds anything a style with this floor
   * draws: marched only where there is echo, not the air above the storm's
   * top, nor the empty part of a tile at the storm's edge.
   */
  function boxFor(cutaway: Cutaway, floor: number, scenic = false): Fitted {
    const tile = drawnPart(cutaway.header);
    let echo = echoPart(cutaway, floor - (scenic ? SCENIC_REACH.dbz : 0));
    let spill: BoxPart | null = null;
    if (echo && scenic) {
      // A scenic cloud stands out past its echo, sideways and upwards: room for that, or it is cut off flat at the box.
      const [west, east, south, north] = reach.map((km, side) => (km * 1000) / cutaway.extentM[side < 2 ? 0 : 1]);
      const up = (SCENIC_REACH.km[2] * 1000) / cutaway.extentM[2];
      spill = {
        min: [echo.min[0] - west, echo.min[1] - south, echo.min[2]],
        max: [echo.max[0] + east, echo.max[1] + north, Math.min(echo.max[2] + up, 1)],
      };
      echo = {
        min: [Math.max(spill.min[0], 0), Math.max(spill.min[1], 0), spill.min[2]],
        max: [Math.min(spill.max[0], 1), Math.min(spill.max[1], 1), spill.max[2]],
      };
    }
    const box = echo ? overlap(tile, echo) : tile;
    return { box, corners: cornersOf(box), spill };
  }

  /** A storm's box at the floor of the style on the map, worked out once a floor. */
  function fittedOf(boxes: Cloud["boxes"], cutaway: Cutaway): Fitted {
    const { floor } = STYLE_FIELD[style];
    const scenic = scenicSky !== null && (style === "sky" || style === "tinted");
    // A scenic sky's boxes are kept apart from the map's own for the same floor, and from those of a sky that reaches otherwise.
    const key = scenic ? floor - 1000 * (1 + reachId) : floor;
    let fitted = boxes.get(key);
    if (!fitted) {
      fitted = boxFor(cutaway, floor, scenic);
      // Those of a sky that reached otherwise are not asked for again.
      if (scenic) for (const other of boxes.keys()) if (other < -500) boxes.delete(other);
      boxes.set(key, fitted);
    }
    return fitted;
  }

  /** Put a storm's box at the floor of the style on the map. */
  function fit(cloud: Cloud): void {
    const fitted = fittedOf(cloud.boxes, cloud.cutaway);
    cloud.box = fitted.box;
    cloud.corners = fitted.corners;
    // Its light is worked out for its box, and widens it for what its neighbours blow in (`light`): again, then.
    cloud.lightFrom = "";
    litFor = null;
  }

  function upload(context: WebGL2RenderingContext, cutaway: Cutaway): WebGLTexture {
    const { header } = cutaway;
    const texture = context.createTexture()!;
    context.bindTexture(context.TEXTURE_3D, texture);
    context.pixelStorei(context.UNPACK_ALIGNMENT, 1);
    context.texImage3D(context.TEXTURE_3D, 0, context.RG8, header.nx, header.ny, header.nz, 0,
      context.RG, context.UNSIGNED_BYTE, cutaway.voxels);
    for (const axis of [context.TEXTURE_WRAP_S, context.TEXTURE_WRAP_T, context.TEXTURE_WRAP_R]) {
      context.texParameteri(context.TEXTURE_3D, axis, context.CLAMP_TO_EDGE);
    }
    context.texParameteri(context.TEXTURE_3D, context.TEXTURE_MIN_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_3D, context.TEXTURE_MAG_FILTER, context.LINEAR);
    return texture;
  }

  /** A storm's column maximum (`columnMax`) as a texture, for `tinted`. */
  function uploadColumn(context: WebGL2RenderingContext, cutaway: Cutaway): WebGLTexture {
    const texture = context.createTexture()!;
    context.bindTexture(context.TEXTURE_2D, texture);
    context.pixelStorei(context.UNPACK_ALIGNMENT, 1);
    context.texImage2D(context.TEXTURE_2D, 0, context.R8, cutaway.header.nx, cutaway.header.ny, 0,
      context.RED, context.UNSIGNED_BYTE, columnMax(cutaway));
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
    context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);
    return texture;
  }

  /** The echo near each block of a storm as a texture, on the unit that is active. */
  function uploadNear(context: WebGL2RenderingContext, near: EchoNear): WebGLTexture {
    const texture = context.createTexture()!;
    context.bindTexture(context.TEXTURE_3D, texture);
    context.pixelStorei(context.UNPACK_ALIGNMENT, 1);
    context.texImage3D(context.TEXTURE_3D, 0, context.R8, near.size[0], near.size[1], near.size[2], 0,
      context.RED, context.UNSIGNED_BYTE, near.most);
    for (const axis of [context.TEXTURE_WRAP_S, context.TEXTURE_WRAP_T, context.TEXTURE_WRAP_R]) {
      context.texParameteri(context.TEXTURE_3D, axis, context.CLAMP_TO_EDGE);
    }
    context.texParameteri(context.TEXTURE_3D, context.TEXTURE_MIN_FILTER, context.NEAREST);
    context.texParameteri(context.TEXTURE_3D, context.TEXTURE_MAG_FILTER, context.NEAREST);
    return texture;
  }

  /** Let go of a storm's blocks, if it has them. */
  function dropNear(context: WebGL2RenderingContext | null, cloud: Cloud | undefined): void {
    if (context && cloud?.near) context.deleteTexture(cloud.near);
    if (cloud) cloud.near = null;
  }

  /**
   * Bind what says where a cloud's air is clear, for a sky that reads it
   * (`echoReachOf`), and say how its blocks lie: the cloud's own once they
   * are worked out, and until then one that passes over nothing.
   */
  function bindNear(context: WebGL2RenderingContext, at: (name: string) => WebGLUniformLocation | null, cloud: Cloud): void {
    context.activeTexture(context.TEXTURE0 + ECHO_NEAR_UNIT);
    if (echoReach && cloud.nearFor !== echoKey) {
      const near = echoNearOf(cloud.cutaway, echoReach, repaintSoon);
      if (near) {
        dropNear(context, cloud);
        cloud.near = uploadNear(context, near);
        cloud.nearFor = echoKey;
      }
    }
    const own = echoReach && cloud.nearFor === echoKey ? cloud.near : null;
    noNear ??= uploadNear(context, ALL_NEAR);
    context.bindTexture(context.TEXTURE_3D, own ?? noNear);
    const { nx, ny, nz } = cloud.cutaway.header;
    if (own) context.uniform3f(at("uNearCells"), nx / NEAR_BLOCK[0], ny / NEAR_BLOCK[1], nz / NEAR_BLOCK[2]);
    else context.uniform3f(at("uNearCells"), 0, 0, 0);
    context.activeTexture(context.TEXTURE0);
  }

  /** Let go of a storm's column texture, if it has one. */
  function dropColumn(context: WebGL2RenderingContext | null, cloud: Cloud | undefined): void {
    if (context && cloud?.column) context.deleteTexture(cloud.column);
    if (cloud) cloud.column = null;
  }

  /** Let go of a storm's velocity plane, if it has one up. */
  function dropVelocity(context: WebGL2RenderingContext | null, cloud: Cloud | undefined): void {
    if (context && cloud?.velocity) context.deleteTexture(cloud.velocity);
    if (cloud) {
      cloud.velocity = null;
      cloud.velocityFrom = null;
    }
  }

  /**
   * Every held storm's velocity plane up, and the palette, for the velocity
   * programs to read: those not up yet, which on the first frame after
   * velocity is asked for is all of them, and those whose plane has arrived
   * since the last frame.
   *
   * Done in `render` rather than when asked: MapLibre keeps a copy of the GL
   * state it set (the 2D texture bound to each unit, the unpack alignment)
   * and trusts it, and only a custom layer's `render` is followed by it
   * forgetting that copy. An upload anywhere else would leave it drawing
   * its own next texture with the palette bound in its place.
   */
  function uploadVelocity(context: WebGL2RenderingContext): void {
    velocityRamp ??= velocityRampTexture(context);
    velocityNone ??= velocityTexture(context, { nx: 1, ny: 1, nz: 1 }, null);
    for (const cloud of clouds.values()) {
      if (!cloud.texture) continue;
      const landed = cloud.cutaway.velocity ?? null;
      const plane = landed?.plane ?? null;
      // Reset whenever its texture is let go, so this is "already up, or nothing to put up".
      if (plane === cloud.velocityFrom) continue;
      dropVelocity(context, cloud);
      if (plane) cloud.velocity = velocityTexture(context, cloud.cutaway.header, plane);
      cloud.velocityFrom = plane;
      cloud.radarKm = radarInBox(cloud.cutaway.header, landed?.header) ?? [0, 0];
    }
  }

  /** Every velocity plane let go, and the palette, as reflectivity does not read them. */
  function releaseVelocity(context: WebGL2RenderingContext): void {
    for (const cloud of clouds.values()) dropVelocity(context, cloud);
    if (velocityRamp) context.deleteTexture(velocityRamp);
    if (velocityNone) context.deleteTexture(velocityNone);
    velocityRamp = null;
    velocityNone = null;
  }

  /** A cloud's light is this many texels each way. */
  function lightSize({ header }: Cutaway): number[] {
    return [header.nx, header.ny, header.nz].map((voxels, axis) => Math.max(2, Math.ceil(voxels / LIGHT.shrink[axis])));
  }

  /**
   * Where in a cloud's light a place in its cube is kept, east and north:
   * times the first two, plus the last two. Its outermost texels are for
   * places on the sides of its tile, and not half a texel in from the
   * cube's: so are those of the tile next to it, the same places, and the
   * two lights meet at the side at one value and not at two.
   */
  function lightGrid(cutaway: Cutaway): [number, number, number, number] {
    const tile = drawnPart(cutaway.header);
    const size = lightSize(cutaway);
    const scale = [0, 1].map((axis) => (size[axis] - 1) / size[axis] / (tile.max[axis] - tile.min[axis]));
    return [scale[0], scale[1], 0.5 / size[0] - tile.min[0] * scale[0], 0.5 / size[1] - tile.min[1] * scale[1]];
  }

  /** How many voxels of the tiles round it a cloud's wide copy holds to each side. */
  const wideApron = ({ step_m: [step] }: CutawayHeader) => Math.min(Math.max(Math.ceil((WIDE_KM * 1000) / step), 4), 26);

  /** Where in a cloud's wide copy a place in its cube is kept, as `lightGrid` has it for its light. */
  function wideGrid({ header }: Cutaway): [number, number, number, number] {
    const [ax, ay] = header.apron ?? [0, 0];
    const wide = wideApron(header);
    const grid = [[header.nx, ax], [header.ny, ay]].map(([n, apron]) => {
      const size = n - 2 * apron + 2 * wide;
      return [n / size, (wide - apron) / size];
    });
    return [grid[0][0], grid[1][0], grid[0][1], grid[1][1]];
  }

  /**
   * A cloud's volume with more of the tiles round it: `beside` is them, from
   * the south-west on, row by row, the cloud itself in the middle. Where
   * there is none of its size but tiles of another, coarse beside fine,
   * `others` holds those, and their echo is read at each place. Where there
   * is none at all there is no echo.
   */
  function widen(context: WebGL2RenderingContext, cloud: Cloud, beside: ReadonlyArray<Cloud | null>, others: ReadonlyArray<readonly Cloud[]>): void {
    const { header } = cloud.cutaway;
    const [ax, ay] = header.apron ?? [0, 0];
    const [nx, ny] = [header.nx - 2 * ax, header.ny - 2 * ay];
    const wide = wideApron(header);
    const [width, height] = [nx + 2 * wide, ny + 2 * wide];
    const all = new Uint8Array(width * height * header.nz * 2);
    // The strips of each tile that are wanted: where they begin in it, how many, and where they go.
    const strips = (n: number) => [
      { from: n - wide, many: wide, to: 0 },
      { from: 0, many: n, to: wide },
      { from: 0, many: wide, to: wide + n },
    ];
    const [columns, rows] = [strips(nx), strips(ny)];
    beside.forEach((other, index) => {
      const [column, row] = [columns[index % 3], rows[Math.floor(index / 3)]];
      if (!other) {
        for (const unlike of others[index]) readInto(all, [width, height], cloud, unlike, column, row);
        return;
      }
      const { voxels } = other.cutaway;
      for (let z = 0; z < header.nz; z += 1) {
        for (let y = 0; y < row.many; y += 1) {
          const at = 2 * ((z * header.ny + ay + row.from + y) * header.nx + ax + column.from);
          all.set(voxels.subarray(at, at + 2 * column.many), 2 * ((z * height + row.to + y) * width + column.to));
        }
      }
    });
    cloud.wide ??= context.createTexture()!;
    context.activeTexture(context.TEXTURE0 + SOFT_UNIT);
    context.bindTexture(context.TEXTURE_3D, cloud.wide);
    context.pixelStorei(context.UNPACK_ALIGNMENT, 1);
    context.texImage3D(context.TEXTURE_3D, 0, context.RG8, width, height, header.nz, 0, context.RG, context.UNSIGNED_BYTE, all);
    context.generateMipmap(context.TEXTURE_3D);
    const bare = (index: number) => (beside[index] || others[index].length ? 0 : 1);
    cloud.bare = [bare(3), bare(5), bare(1), bare(7)];
  }

  /** What a tile of another size has of a strip round a cloud's, read between its voxels at each of the strip's. */
  function readInto(
    all: Uint8Array, [width, height]: readonly [number, number], cloud: Cloud, other: Cloud,
    column: { many: number; to: number }, row: { many: number; to: number },
  ): void {
    const [mine, theirs] = [tilePlace(cloud.cutaway.header), tilePlace(other.cutaway.header)];
    if (!mine || !theirs) return;
    const { header, voxels } = other.cutaway;
    const [ax, ay] = header.apron ?? [0, 0];
    const { header: own } = cloud.cutaway;
    // From a place in the wide copy to a voxel of theirs, on either axis: which is below it, and how far on from that.
    const across = (out: StripPlaces, to: number, many: number, axis: 0 | 1) => {
      const [n, apron, size, side] = axis ? [own.ny, own.apron?.[1] ?? 0, header.ny, ay] : [own.nx, own.apron?.[0] ?? 0, header.nx, ax];
      const [from, at] = axis ? [mine.y, theirs.y] : [mine.x, theirs.x];
      const start = to - wideApron(own) + 0.5;
      out.count = 0;
      for (let i = 0; i < many; i += 1) {
        const along = (from + ((start + i) / (n - 2 * apron)) * mine.size - at) / theirs.size;
        if (along < 0 || along > 1) continue;
        const voxel = Math.min(Math.max(side + along * (size - 2 * side) - 0.5, 0), size - 1.001);
        out.place[out.count] = to + i;
        out.low[out.count] = Math.floor(voxel);
        out.share[out.count] = voxel - Math.floor(voxel);
        out.count += 1;
      }
      return out;
    };
    const xs = across(stripPlaces(column.many), column.to, column.many, 0);
    const ys = across(stripPlaces(row.many), row.to, row.many, 1);
    if (!xs.count || !ys.count) return;
    for (let z = 0; z < own.nz; z += 1) {
      const layer = Math.min(Math.round(((z + 0.5) * own.step_m[2]) / header.step_m[2] - 0.5), header.nz - 1);
      blendLayer(all, z * width * height, width, voxels, layer * header.nx * header.ny, header.nx, xs, ys);
    }
  }

  /** Let go of a cloud's light, and of its wide copy; see `LIGHT`. */
  function dropLight(context: WebGL2RenderingContext | null, cloud: Cloud | undefined): void {
    if (!cloud) return;
    if (context && cloud.light) context.deleteTexture(cloud.light);
    cloud.light = null;
    cloud.lightFor = 0;
    cloud.lightFrom = "";
    litFor = null;
    if (context && cloud.wide) context.deleteTexture(cloud.wide);
    cloud.wide = null;
    cloud.wideFrom = "";
  }

  /** And of what the lights are made with. */
  function dropLighting(context: WebGL2RenderingContext): void {
    if (lightProgram) {
      for (const program of [lightProgram.echo, lightProgram.blow, lightProgram.steady, lightProgram.sun]) {
        uniforms.delete(program);
        context.deleteProgram(program);
      }
    }
    lightProgram = null;
    if (lightFrame) context.deleteFramebuffer(lightFrame);
    lightFrame = null;
    for (const map of anvilMaps.values()) {
      context.deleteTexture(map.echo);
      context.deleteTexture(map.anvil);
    }
    anvilMaps.clear();
    litFor = null;
  }

  /**
   * Where in an anvil map a place in a cloud's cube is, east and north:
   * times the first two, plus the last two; and the cloud's tile in the
   * map, texels (its corner, its size). Null for a cloud not in the map.
   */
  function mapGrid(map: AnvilMap, cutaway: Cutaway): { grid: [number, number, number, number]; rect: [number, number, number, number] } | null {
    const place = tilePlace(cutaway.header);
    if (!place) return null;
    const { texels, margin } = ANVIL_MAP;
    const across = place.size * texels;
    const rect: [number, number, number, number] = [(place.x - map.x) * texels + margin, (place.y - map.y) * texels + margin, across, across];
    if (rect[0] < margin || rect[1] < margin || rect[0] + across > map.size[0] - margin || rect[1] + across > map.size[1] - margin) return null;
    const tile = drawnPart(cutaway.header);
    const scale = [0, 1].map((axis) => across / (tile.max[axis] - tile.min[axis]) / map.size[axis]);
    return { grid: [scale[0], scale[1], rect[0] / map.size[0] - tile.min[0] * scale[0], rect[1] / map.size[1] - tile.min[1] * scale[1]], rect };
  }

  /** The anvil map as it lies in a cloud, for a shader that reads it (`ANVIL_READ`); null for a cloud not in one. */
  function anvilsOf(cloud: Cloud): ShadowCaster["anvils"] {
    const map = anvilMaps.get(cloud.side);
    const placed = map ? mapGrid(map, cloud.cutaway) : null;
    // A layer is a kilometre, the lowest of them `underKm` under where the sky's anvils begin: the texture's floor is half a layer lower.
    return placed && { texture: map!.anvil, stamp: map!.stamp, grid: placed.grid, height: [reachFromKm - ANVIL_MAP.underKm - 0.5, ANVIL_MAP.layers, 1] };
  }

  /** Give a program that reads the anvil map the map for a cloud, on its unit. */
  function readAnvils(context: WebGL2RenderingContext, at: (name: string) => WebGLUniformLocation | null, cloud: Cloud): void {
    const anvils = anvilsOf(cloud);
    context.activeTexture(context.TEXTURE0 + ANVIL_UNIT);
    context.bindTexture(context.TEXTURE_3D, anvils?.texture ?? null);
    context.uniform1i(at("uAnvilMap"), ANVIL_UNIT);
    context.uniform4f(at("uMapGrid"), ...(anvils?.grid ?? [0, 0, 0, 0]));
    context.uniform3f(at("uMapHeight"), ...(anvils?.height ?? [0, 1, 0]));
  }

  /** Every cloud as it stands between the sun and the ground, for a scenic sky's shadows: the white ones alone, the radar's colours throw none. */
  const shadowCasters = (): ShadowCaster[] => (style !== "sky" && style !== "tinted" ? [] : [...clouds.values()].flatMap((cloud) => (
    // Between two scans, the later one's.
    !cloud.texture || cloud.side === 0 ? [] : drawnPieces(cloud.cutaway.header, cloud.box, cloud.within).map(({ box }) => ({
      cutaway: cloud.cutaway, texture: cloud.texture!, model: cloud.model, box, dim: cloud.dim, anvils: anvilsOf(cloud),
    })))));

  /**
   * Work out what a sky that reads its light is lit by (`lightFragment`):
   * the anvil map of the clouds held, where they have changed, and the
   * light of each cloud that has none for this band of echo, or whose map
   * or neighbours have changed since. All of it is drawn into textures a
   * layer at a time, reading a cloud's volume as the sky does (`SOFT_UNIT`,
   * bound here and left so), and whatever was being drawn into is drawn
   * into again after.
   *
   * A cloud's light reads the light of the three tiles next to its own
   * towards the sun, of its scan and its size, so the clouds are gone
   * through from the sun's side on, and each finds those done. Every light
   * and map has a number, and a cloud's light keeps those it was made from
   * (`lightFrom`): when one of them comes in, goes or is made again, it no
   * longer matches, and the light is made again too, a few a frame
   * (`cloudsRelit`), and on down the row. A cloud is marched as far as
   * the other clouds' anvils reach into its tile, which is worked out with
   * its light.
   *
   * `wanting` are the clouds this frame draws: one of them with no light
   * at all gets it now.
   */
  function light(context: WebGL2RenderingContext, wanting: ReadonlySet<Cloud>, low: number, high: number): void {
    if (scenicSky === null || lightProgram === false) return;
    const band = low * 1000 + high;
    // As it was when nothing was left to make, as in most frames: working out as much again takes a phone a millisecond or two.
    if (litFor && litFor.band === band && litFor.reachId === reachId && litFor.sunId === sunId && litFor.clouds.length === clouds.size) {
      let index = 0;
      let same = true;
      for (const { cutaway, texture, side } of clouds.values()) {
        const was = litFor.clouds[index];
        index += 1;
        if (was.cutaway === cutaway && was.texture === texture && was.side === side) continue;
        same = false;
        break;
      }
      if (same) return;
    }
    litFor = null;
    const now = performance.now();
    const held = [...clouds.values()].filter((cloud) => cloud.texture);
    let more = false;
    const named = (cutaway: Cutaway): number => {
      if (!mapped.has(cutaway)) mapped.set(cutaway, mappedLast += 1);
      return mapped.get(cutaway)!;
    };

    // The anvil maps to make, a scan's clouds each: those whose clouds are no longer the ones it was made from.
    const scans = new Map<Cloud["side"], Cloud[]>();
    for (const cloud of held) {
      if (!tilePlace(cloud.cutaway.header)) continue;
      const scan = scans.get(cloud.side);
      if (scan) scan.push(cloud);
      else scans.set(cloud.side, [cloud]);
    }
    for (const [side, map] of anvilMaps) {
      if (scans.has(side)) continue;
      context.deleteTexture(map.echo);
      context.deleteTexture(map.anvil);
      anvilMaps.delete(side);
    }
    const making: Array<{ side: Cloud["side"]; scan: Cloud[]; from: string }> = [];
    for (const [side, scan] of scans) {
      const ids = scan.map(({ cutaway }) => named(cutaway)).sort((a, b) => a - b);
      const from = `${band}|${reachId}|${ids.join(",")}`;
      const map = anvilMaps.get(side);
      if (map?.from === from) continue;
      // Tiles come in one after another: not a map for each.
      if (map && now - map.at < ANVIL_MAP.everyMs) more = true;
      else making.push({ side, scan, from });
    }

    // Where each cloud's tile lies among those of its scan and size, and which cloud is at each place.
    const places = new Map<Cloud, { grid: string; x: number; y: number }>();
    const grid = new Map<string, Cloud>();
    for (const cloud of held) {
      const { header } = cloud.cutaway;
      if (!header.tile) continue;
      const [z, x, y] = header.tile;
      const place = { grid: `${cloud.side}|${header.nx},${header.ny},${header.nz}|${header.apron ?? ""}|${header.step_m[2]}|${z}`, x, y };
      places.set(cloud, place);
      grid.set(`${place.grid}/${x}/${y}`, cloud);
    }
    /** The cloud so many tiles east and north of this one's, if it is held. */
    const near = (cloud: Cloud, east: number, north: number): Cloud | null => {
      const place = places.get(cloud);
      return (place && grid.get(`${place.grid}/${place.x + east}/${place.y - north}`)) ?? null;
    };
    // Each cloud's wide copy, where the tiles round it are not those it was made from: the ones drawn with none at once, the rest a few a frame.
    let widening = 0;
    const most = cloudsRelit();
    for (const cloud of held) {
      const beside = [-1, 0, 1].flatMap((north) => [-1, 0, 1].map((east) => (east || north ? near(cloud, east, north) : cloud)));
      const mine = tilePlace(cloud.cutaway.header);
      // Where none of its size is, those of another size that lie there: a coarse tile beside fine ones, and the other way about.
      const others = beside.map((other, index) => {
        if (other || !mine) return [];
        const [x, y] = [mine.x + ((index % 3) - 1) * mine.size, mine.y + (Math.floor(index / 3) - 1) * mine.size];
        return held.filter((far) => {
          const theirs = far === cloud || far.side !== cloud.side ? null : tilePlace(far.cutaway.header);
          return theirs !== null && theirs.size !== mine.size && theirs.x < x + mine.size && theirs.x + theirs.size > x
            && theirs.y < y + mine.size && theirs.y + theirs.size > y;
        });
      });
      const madeOf = beside.map((other, index) => (other ? named(other.cutaway) : others[index].map((far) => named(far.cutaway)).join("+"))).join(",");
      if (cloud.wideFrom === madeOf) continue;
      if (widening >= most && (cloud.wide || !wanting.has(cloud))) {
        more = true;
        continue;
      }
      widening += 1;
      widen(context, cloud, beside, others);
      cloud.wideFrom = madeOf;
    }

    const sun = skyLight.toward;
    const sunWay = [Math.sign(sun[0]), Math.sign(sun[1])];
    /** The three towards the sun: east or west, north or south, and both. */
    const sunward = (cloud: Cloud): Array<Cloud | null> => [
      sunWay[0] ? near(cloud, sunWay[0], 0) : null,
      sunWay[1] ? near(cloud, 0, sunWay[1]) : null,
      sunWay[0] && sunWay[1] ? near(cloud, sunWay[0], sunWay[1]) : null,
    ];
    const made = (cloud: Cloud | null) => (cloud?.light && cloud.lightFor === band ? cloud : null);
    /** What a cloud's light is made from besides itself, as `lightFrom` keeps it. */
    const from = (cloud: Cloud): string => {
      let all = `${band}|${reachId}|${sunId}|${anvilMaps.get(cloud.side)?.stamp ?? 0}|${cloud.wideFrom}`;
      for (const beside of sunward(cloud)) all += `,${made(beside)?.lightStamp ?? 0}`;
      return all;
    };
    const stale = (cloud: Cloud) => !made(cloud) || cloud.lightFrom !== from(cloud);
    if (!making.length && !held.some(stale)) {
      if (!more) litFor = { band, reachId, sunId, clouds: Array.from(clouds.values(), ({ cutaway, texture, side }) => ({ cutaway, texture, side })) };
      else if (map?.getContainer().isConnected) map.triggerRepaint();
      return;
    }
    // From the sun's side on: a tile's number east and north, along the sun's way.
    held.sort((a, b) => {
      const [at, bt] = [places.get(a), places.get(b)];
      return (bt ? bt.x * sun[0] - bt.y * sun[1] : 0) - (at ? at.x * sun[0] - at.y * sun[1] : 0);
    });

    if (!lightProgram) {
      const built: WebGLProgram[] = [];
      try {
        for (const step of ["echo", "blow", "steady", "sun"] as const) {
          const program = context.createProgram()!;
          built.push(program);
          context.attachShader(program, compile(context, context.VERTEX_SHADER, VERTEX));
          context.attachShader(program, compile(context, context.FRAGMENT_SHADER, lightFragment(scenicSky, step)));
          context.linkProgram(program);
          if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error(context.getProgramInfoLog(program) ?? "would not link");
        }
        lightProgram = { echo: built[0], blow: built[1], steady: built[2], sun: built[3] };
      } catch (error) {
        // The sky is drawn all the same, by whatever light an empty texture reads as.
        console.warn("The scenic sky's light would not compile", error);
        for (const program of built) context.deleteProgram(program);
        lightProgram = false;
        return;
      }
    }
    const programs = lightProgram;
    const frame = context.getParameter(context.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const viewport = context.getParameter(context.VIEWPORT) as Int32Array;
    const mask = context.getParameter(context.COLOR_WRITEMASK) as boolean[];
    lightFrame ??= context.createFramebuffer()!;
    context.bindFramebuffer(context.FRAMEBUFFER, lightFrame);
    context.disable(context.BLEND);
    context.disable(context.DEPTH_TEST);
    context.disable(context.SCISSOR_TEST);
    context.disable(context.CULL_FACE);
    context.depthMask(false);
    context.colorMask(true, true, true, true);
    context.clearColor(0, 0, 0, 0);

    /** A texture this size, smooth and held at its edges, with this many smaller copies; no unit is left with it. */
    const textureOf = (format: number, size: readonly number[], levels = 1): WebGLTexture => {
      context.activeTexture(context.TEXTURE0 + ANVIL_UNIT);
      const texture = context.createTexture()!;
      context.bindTexture(context.TEXTURE_3D, texture);
      context.texStorage3D(context.TEXTURE_3D, levels, format, size[0], size[1], size[2]);
      for (const axis of [context.TEXTURE_WRAP_S, context.TEXTURE_WRAP_T, context.TEXTURE_WRAP_R]) {
        context.texParameteri(context.TEXTURE_3D, axis, context.CLAMP_TO_EDGE);
      }
      context.texParameteri(context.TEXTURE_3D, context.TEXTURE_MIN_FILTER, levels > 1 ? context.LINEAR_MIPMAP_LINEAR : context.LINEAR);
      context.texParameteri(context.TEXTURE_3D, context.TEXTURE_MAG_FILTER, context.LINEAR);
      context.bindTexture(context.TEXTURE_3D, null);
      return texture;
    };
    const bind = (unit: number, texture: WebGLTexture | null) => {
      context.activeTexture(context.TEXTURE0 + unit);
      context.bindTexture(context.TEXTURE_3D, texture);
    };
    /** Give a program a cloud's volume, as a sky reads it. */
    const volumeOf = (at: (name: string) => WebGLUniformLocation | null, cloud: Cloud) => {
      const { header, extentM } = cloud.cutaway;
      const tile = drawnPart(header);
      bind(SOFT_UNIT, cloud.wide);
      context.uniform1i(at("uVolumeSoft"), SOFT_UNIT);
      context.uniform4f(at("uWideGrid"), ...wideGrid(cloud.cutaway));
      context.uniform4f(at("uBare"), ...cloud.bare);
      context.uniform1f(at("uLow"), low);
      context.uniform1f(at("uHigh"), high);
      context.uniform3f(at("uExtentKm"), extentM[0] / 1000, extentM[1] / 1000, extentM[2] / 1000);
      context.uniform2f(at("uSkyWind"), ...blowing());
      context.uniform3f(at("uBoxMin"), ...cloud.box.min);
      context.uniform3f(at("uBoxMax"), ...cloud.box.max);
      context.uniform2f(at("uTileMin"), tile.min[0], tile.min[1]);
      context.uniform2f(at("uTileMax"), tile.max[0], tile.max[1]);
      context.uniform1f(at("uDbzFloor"), header.dbz_floor);
      context.uniform1f(at("uDbzScale"), header.dbz_scale);
    };
    /** Draw every layer of a texture with the program in use, `before` each. */
    const layers = (into: WebGLTexture, count: number, before?: (layer: number) => void) => {
      for (let layer = 0; layer < count; layer += 1) {
        context.framebufferTextureLayer(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, into, 0, layer);
        before?.(layer);
        context.drawArrays(context.TRIANGLES, 0, 3);
      }
      context.framebufferTextureLayer(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, null, 0, 0);
    };

    for (const { side, scan, from: madeFrom } of making) {
      const { texels, margin, layers: deep, tiles } = ANVIL_MAP;
      // Over every coarse tile one of these clouds lies in; about the middle of them if they are too many.
      const lying = scan.map((cloud) => tilePlace(cloud.cutaway.header)!);
      const span = [0, 1].map((axis) => {
        const at = lying.map((place) => Math.floor((axis ? place.y : place.x) + place.size / 2));
        const [least, most] = [Math.min(...at), Math.max(...at)];
        const count = Math.min(most - least + 1, tiles);
        return { from: Math.floor((least + most + 1 - count) / 2), count };
      });
      const size: [number, number] = [span[0].count * texels + 2 * margin, span[1].count * texels + 2 * margin];
      let anvils = anvilMaps.get(side);
      if (anvils && (anvils.size[0] !== size[0] || anvils.size[1] !== size[1])) {
        context.deleteTexture(anvils.echo);
        context.deleteTexture(anvils.anvil);
        anvils = undefined;
      }
      // Three sizes of the echo: the coarsest four texels to one, which is what the map's edge is felt in.
      anvils ??= { echo: textureOf(context.RGBA8, [...size, deep], 3), anvil: textureOf(context.RG8, [...size, deep]), size, x: 0, y: 0, texelKm: 1, from: "", at: 0, stamp: 0 };
      anvils.x = span[0].from;
      anvils.y = span[1].from;
      anvilMaps.set(side, anvils);
      const drawn = anvils;

      // Each cloud's echo over its own tile, the most of them where two lie over one ground.
      context.viewport(0, 0, size[0], size[1]);
      for (let layer = 0; layer < deep; layer += 1) {
        context.framebufferTextureLayer(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, drawn.echo, 0, layer);
        context.clear(context.COLOR_BUFFER_BIT);
      }
      context.enable(context.BLEND);
      context.blendEquation(context.MAX);
      context.useProgram(programs.echo);
      const echoAt = (name: string) => uniformOf(context, programs.echo, name);
      const blown: number[][] = [];
      let texelKm = 0;
      let counted = 0;
      for (const cloud of scan) {
        const placed = mapGrid(drawn, cloud.cutaway);
        if (!placed) continue;
        const { header, extentM } = cloud.cutaway;
        const tile = drawnPart(header);
        const { rect } = placed;
        const across = [tile.max[0] - tile.min[0], tile.max[1] - tile.min[1]];
        texelKm += (extentM[0] * across[0]) / 1000 / rect[2];
        counted += 1;
        volumeOf(echoAt, cloud);
        context.uniform4f(echoAt("uRect"), ...rect);
        // A quarter of a texel is this many voxels: the copy of the volume that coarse.
        context.uniform1f(echoAt("uEchoLod"), Math.max(0, Math.log2((header.nx * across[0]) / rect[2] / 2)));
        context.viewport(...rect);
        layers(drawn.echo, deep, (layer) => context.uniform1f(echoAt("uHeightKm"), reachFromKm - ANVIL_MAP.underKm + layer));
        // Where its anvil can lie: as far as its cloud stands out, if it stands that high at all.
        const { spill } = fittedOf(cloud.boxes, cloud.cutaway);
        if (!spill || (spill.max[2] * extentM[2]) / 1000 < reachFromKm - ANVIL_MAP.underKm) continue;
        blown.push([0, 1].flatMap((axis) => [
          Math.max(Math.floor(rect[axis] + ((spill.min[axis] - tile.min[axis]) / across[axis]) * rect[2]), 0),
          Math.min(Math.ceil(rect[axis] + ((spill.max[axis] - tile.min[axis]) / across[axis]) * rect[2]), size[axis]),
        ]));
      }
      context.disable(context.BLEND);
      context.blendEquation(context.FUNC_ADD);
      drawn.texelKm = counted ? texelKm / counted : 1;
      bind(ANVIL_UNIT, drawn.echo);
      context.generateMipmap(context.TEXTURE_3D);

      // And the anvils that echo is blown into, only where any can lie: those places, joined where they overlap.
      for (let joined = true; joined;) {
        joined = false;
        for (let a = 0; a < blown.length && !joined; a += 1) {
          for (let b = a + 1; b < blown.length && !joined; b += 1) {
            const [one, other] = [blown[a], blown[b]];
            if (one[0] >= other[1] || other[0] >= one[1] || one[2] >= other[3] || other[2] >= one[3]) continue;
            blown[a] = [Math.min(one[0], other[0]), Math.max(one[1], other[1]), Math.min(one[2], other[2]), Math.max(one[3], other[3])];
            blown.splice(b, 1);
            joined = true;
          }
        }
      }
      context.viewport(0, 0, size[0], size[1]);
      for (let layer = 0; layer < deep; layer += 1) {
        context.framebufferTextureLayer(context.FRAMEBUFFER, context.COLOR_ATTACHMENT0, drawn.anvil, 0, layer);
        context.clear(context.COLOR_BUFFER_BIT);
      }
      context.useProgram(programs.blow);
      const blowAt = (name: string) => uniformOf(context, programs.blow, name);
      context.uniform1i(blowAt("uEcho"), ANVIL_UNIT);
      context.uniform2f(blowAt("uLightSize"), size[0], size[1]);
      context.uniform1f(blowAt("uTexelKm"), drawn.texelKm);
      context.uniform2f(blowAt("uSkyWind"), ...blowing());
      context.uniform3f(blowAt("uSkyOut"), ...(skyWind?.outKm ?? ownOut));
      context.enable(context.SCISSOR_TEST);
      for (const [west, east, south, north] of blown) {
        if (east <= west || north <= south) continue;
        context.scissor(west, south, east - west, north - south);
        layers(drawn.anvil, deep, (layer) => context.uniform1f(blowAt("uSlice"), (layer + 0.5) / deep));
      }
      context.disable(context.SCISSOR_TEST);
      // And how steady the rain is, over all of the map: the same at every height, so in one layer.
      context.useProgram(programs.steady);
      const steadyAt = (name: string) => uniformOf(context, programs.steady, name);
      context.uniform1i(steadyAt("uEcho"), ANVIL_UNIT);
      context.uniform2f(steadyAt("uLightSize"), size[0], size[1]);
      context.colorMask(false, true, false, false);
      layers(drawn.anvil, 1);
      context.colorMask(true, true, true, true);
      bind(ANVIL_UNIT, null);
      drawn.from = madeFrom;
      drawn.at = now;
      drawn.stamp = lightStamps += 1;
    }

    /**
     * A cloud's box with what the other clouds' stand out into its tile,
     * above where a sky's cloud stands out that far: their anvils.
     */
    const widened = (cloud: Cloud): BoxPart => {
      let { box } = fittedOf(cloud.boxes, cloud.cutaway);
      const place = tilePlace(cloud.cutaway.header);
      if (!place) return box;
      const tile = drawnPart(cloud.cutaway.header);
      const across = [tile.max[0] - tile.min[0], tile.max[1] - tile.min[1]];
      // A little under it: the anvil's underside is not level.
      const floor = Math.min((Math.max(reachFromKm - 1.5, 0) * 1000) / cloud.cutaway.extentM[2], 1);
      for (const other of held) {
        const lying = other === cloud || other.side !== cloud.side ? null : tilePlace(other.cutaway.header);
        const spill = lying && fittedOf(other.boxes, other.cutaway).spill;
        if (!lying || !spill) continue;
        const theirs = drawnPart(other.cutaway.header);
        // From the other's cube to the coarse tiles, and from those to this one's.
        const here = (axis: number, at: number) => {
          const coarse = (axis ? lying.y : lying.x) + ((at - theirs.min[axis]) / (theirs.max[axis] - theirs.min[axis])) * lying.size;
          return tile.min[axis] + ((coarse - (axis ? place.y : place.x)) / place.size) * across[axis];
        };
        // As far as its anvil goes, up there; and lower down as far as it is pushed about, which the wide copy knows of (`WIDE_KM`).
        const [west, east, south, north] = reach.map((km, side) => (Math.max(km - SKIRT_KM, 0) * 1000) / other.cutaway.extentM[side < 2 ? 0 : 1]);
        for (const part of [
          overlap(tile, {
            min: [here(0, spill.min[0]), here(1, spill.min[1]), Math.max(spill.min[2], floor)],
            max: [here(0, spill.max[0]), here(1, spill.max[1]), spill.max[2]],
          }),
          overlap(tile, {
            min: [here(0, spill.min[0] + west), here(1, spill.min[1] + south), spill.min[2]],
            max: [here(0, spill.max[0] - east), here(1, spill.max[1] - north), spill.max[2]],
          }),
        ]) {
          if (part.min.some((least, axis) => least >= part.max[axis])) continue;
          box = {
            min: [0, 1, 2].map((axis) => Math.min(box.min[axis], part.min[axis])) as [number, number, number],
            max: [0, 1, 2].map((axis) => Math.max(box.max[axis], part.max[axis])) as [number, number, number],
          };
        }
      }
      return box;
    };

    context.useProgram(programs.sun);
    const sunAt = (name: string) => uniformOf(context, programs.sun, name);
    context.uniform3f(sunAt("uSkySun"), sun[0], sun[1], sun[2]);
    let again = 0;
    for (const cloud of held) {
      if (!stale(cloud)) continue;
      // One this frame draws with no light at all has it now; the rest a few a frame.
      if (!(wanting.has(cloud) && !made(cloud))) {
        if (again >= most) {
          more = true;
          continue;
        }
        again += 1;
      }
      const box = widened(cloud);
      if (box.min.some((least, axis) => least !== cloud.box.min[axis]) || box.max.some((most, axis) => most !== cloud.box.max[axis])) {
        cloud.box = box;
        cloud.corners = cornersOf(box);
        more = true;
      }
      const size = lightSize(cloud.cutaway);
      if (!made(cloud)) {
        if (cloud.light) context.deleteTexture(cloud.light);
        cloud.light = textureOf(context.RG8, size);
      }
      // Its cloud and the anvils in the sun's way, with the rest of the way from the tiles towards the sun.
      const lit = sunward(cloud).map(made);
      volumeOf(sunAt, cloud);
      readAnvils(context, sunAt, cloud);
      lit.forEach((other, index) => {
        bind(NEAR_UNIT + index, other?.light ?? null);
        context.uniform1i(sunAt(["uSunX", "uSunY", "uSunXY"][index]), NEAR_UNIT + index);
      });
      context.uniform3f(sunAt("uSunHas"), lit[0] ? 1 : 0, lit[1] ? 1 : 0, lit[2] ? 1 : 0);
      context.uniform2f(sunAt("uSunWay"), sunWay[0], sunWay[1]);
      context.uniform2f(sunAt("uLightSize"), size[0], size[1]);
      context.uniform4f(sunAt("uLightGrid"), ...lightGrid(cloud.cutaway));
      context.viewport(0, 0, size[0], size[1]);
      layers(cloud.light!, size[2], (layer) => context.uniform1f(sunAt("uSlice"), (layer + 0.5) / size[2]));
      cloud.lightFor = band;
      cloud.lightStamp = lightStamps += 1;
      cloud.lightFrom = from(cloud);
    }
    for (let index = 0; index < 3; index += 1) bind(NEAR_UNIT + index, null);
    bind(ANVIL_UNIT, null);
    context.bindFramebuffer(context.FRAMEBUFFER, frame);
    context.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    context.colorMask(mask[0], mask[1], mask[2], mask[3]);
    context.activeTexture(context.TEXTURE0);
    // Lights or a map still to be made again, or a box that grew after this frame chose what to draw: another frame.
    if (more && map?.getContainer().isConnected) map.triggerRepaint();
  }

  /** A program from these two shaders, linked, its sources kept for its velocity twin (`twinOf`). */
  function linked(context: WebGL2RenderingContext, vertex: string, fragmentSource: string): WebGLProgram {
    const made = context.createProgram()!;
    context.attachShader(made, compile(context, context.VERTEX_SHADER, vertex));
    context.attachShader(made, compile(context, context.FRAGMENT_SHADER, fragmentSource));
    context.linkProgram(made);
    if (!context.getProgramParameter(made, context.LINK_STATUS)) {
      throw new Error(context.getProgramInfoLog(made) ?? "volume shader would not link");
    }
    sources.set(made, { vertex, fragment: fragmentSource });
    return made;
  }

  /** The shader with this description of the white cloud in it, linked. */
  function link(context: WebGL2RenderingContext, sky: string): WebGLProgram {
    return linked(context, VERTEX, fragment(sky));
  }

  /**
   * A program's twin that colours by the wind: the same shaders with
   * `VELOCITY` defined, built now if it is not yet. Null where it will not
   * build, which is warned of once, and the storms stay coloured by their
   * reflectivity.
   */
  function twinOf(context: WebGL2RenderingContext, base: WebGLProgram): WebGLProgram | null {
    const known = twins.get(base);
    if (known !== undefined) return known;
    const source = sources.get(base);
    let twin: WebGLProgram | null = null;
    try {
      if (!source) throw new Error("no sources kept for it");
      // The points draw their colour in the vertex shader, the march in the fragment one.
      twin = base === pointsProgram
        ? linked(context, withVelocity(source.vertex), source.fragment)
        : linked(context, source.vertex, withVelocity(source.fragment));
    } catch (error) {
      console.warn("A velocity shader would not compile; the storms stay coloured by reflectivity", error);
    }
    twins.set(base, twin);
    return twin;
  }

  /** Let go of a program, and of its twin, its sources and its uniforms with it. */
  function dropProgram(context: WebGL2RenderingContext, base: WebGLProgram | null): void {
    if (!base) return;
    const twin = twins.get(base);
    if (twin) {
      context.deleteProgram(twin);
      sources.delete(twin);
      uniforms.delete(twin);
    }
    twins.delete(base);
    sources.delete(base);
    uniforms.delete(base);
    context.deleteProgram(base);
  }

  /** A uniform's location in a program, looked up once. */
  function uniformOf(context: WebGL2RenderingContext, of: WebGLProgram, name: string): WebGLUniformLocation | null {
    let known = uniforms.get(of);
    if (!known) {
      known = new Map();
      uniforms.set(of, known);
    }
    let location = known.get(name);
    if (location === undefined) {
      location = context.getUniformLocation(of, name);
      known.set(name, location);
    }
    return location;
  }

  /**
   * What a velocity program reads that does not change from one cloud to the
   * next: the palette, and the units the planes are bound to. Units of their
   * own, past the column's, so no unit is read as both a 2D and a 3D texture.
   */
  function velocityUniforms(context: WebGL2RenderingContext, of: WebGLProgram): void {
    context.activeTexture(context.TEXTURE0 + VELOCITY_RAMP_UNIT);
    context.bindTexture(context.TEXTURE_2D, velocityRamp);
    context.uniform1i(uniformOf(context, of, "uVelocityRamp"), VELOCITY_RAMP_UNIT);
    context.uniform1i(uniformOf(context, of, "uVelocity"), VELOCITY_UNIT);
  }

  /**
   * One cloud's velocity plane, or the texel of none, and where its radar
   * stands, for a velocity program; and the wind it is coloured by, with the
   * motion storm-relative velocity takes out, or none where this cloud keeps
   * its reflectivity's colours.
   */
  function cloudVelocity(context: WebGL2RenderingContext, of: WebGLProgram, cloud: Cloud, wind: VolumePaint | null): void {
    context.activeTexture(context.TEXTURE0 + VELOCITY_UNIT);
    context.bindTexture(context.TEXTURE_3D, cloud.velocity ?? velocityNone);
    context.uniform2f(uniformOf(context, of, "uRadarKm"), cloud.radarKm[0], cloud.radarKm[1]);
    const motion = motionTakenOut(wind ?? REFLECTIVITY);
    context.uniform2f(uniformOf(context, of, "uMotion"), motion.speedMs, (motion.headingDeg * Math.PI) / 180);
    context.uniform1f(uniformOf(context, of, "uWind"), wind ? 1 : 0);
  }

  /**
   * One cloud lit by a radar's scan, for a velocity program: where the
   * radar stands in the cloud's own frame, as the wind's radar is placed,
   * its tilts, and which of them is lit.
   */
  function cloudTilt(context: WebGL2RenderingContext, of: WebGLProgram, cloud: Cloud, tilt: TiltLight): void {
    const [east, north] = radarInBox(cloud.cutaway.header, { site_lon: tilt.lon, site_lat: tilt.lat }) ?? [0, 0];
    const tilts = new Float32Array(TILTS_MOST);
    tilt.tilts.slice(0, TILTS_MOST).forEach((degrees, index) => { tilts[index] = (degrees * Math.PI) / 180; });
    context.uniform4f(uniformOf(context, of, "uTiltRadar"), east, north, tilt.heightM / 1000, (tilt.widthDeg * Math.PI) / 360);
    context.uniform1fv(uniformOf(context, of, "uTilts"), tilts);
    context.uniform3i(uniformOf(context, of, "uTiltLit"), Math.min(tilt.tilts.length, TILTS_MOST), tilt.lit, tilt.partial ? 1 : 0);
    context.uniform1f(uniformOf(context, of, "uWind"), 2);
  }

  /**
   * Draw with the scenic sky where one has been handed over, else the
   * map's own; a scenic one that will not compile is let go of with a
   * warning, and the storms stay as the map draws them.
   */
  function useSky(context: WebGL2RenderingContext): void {
    dropProgram(context, scenicProgram);
    scenicProgram = null;
    // Another sky has another shape, and its light is another.
    dropLighting(context);
    for (const cloud of clouds.values()) dropLight(context, cloud);
    if (scenicSky !== null) {
      try {
        scenicProgram = link(context, scenicSky);
      } catch (error) {
        console.warn("The scenic sky would not compile", error);
      }
    }
    scenicPass?.dispose();
    scenicPass = null;
    if (scenicProgram && makeScenicPass) {
      try {
        scenicPass = makeScenicPass(context, map);
        scenicPass.setBubble?.(bubble);
      } catch (error) {
        // The clouds are drawn all the same: straight onto the map, and without a sun.
        console.warn("The scenic sky's own passes would not compile", error);
      }
    }
    program = scenicProgram ?? plainProgram;
  }

  return {
    id,
    type: "custom",
    renderingMode: "3d",

    setClouds(next) {
      const wanted = new Set(next.map((cloud) => cloud.key));
      for (const [key, cloud] of clouds) {
        if (wanted.has(key)) continue;
        if (gl && cloud.texture) gl.deleteTexture(cloud.texture);
        dropColumn(gl, cloud);
        dropNear(gl, cloud);
        dropLight(gl, cloud);
        dropVelocity(gl, cloud);
        clouds.delete(key);
      }
      for (const { key, cutaway, dim = 1, peels = true, system = null, side = null, drift = STILL, within = null } of next) {
        const kept = clouds.get(key);
        if (kept?.cutaway === cutaway) {
          if (peels && !kept.peels) kept.coreDbz = coreOf(cutaway);
          kept.dim = dim;
          kept.peels = peels;
          kept.system = system;
          kept.side = side;
          kept.drift = drift;
          kept.within = within;
          continue;
        }
        if (kept?.texture && gl) gl.deleteTexture(kept.texture);
        dropColumn(gl, kept);
        dropNear(gl, kept);
        dropLight(gl, kept);
        dropVelocity(gl, kept);
        // Steps are counted on the tile, so a step is the same length in every box.
        const tile = drawnPart(cutaway.header);
        const across = Math.max(
          cutaway.header.nx * (tile.max[0] - tile.min[0]), cutaway.header.ny * (tile.max[1] - tile.min[1]),
        );
        const known = measuredOf(cutaway);
        const fitted = fittedOf(known.boxes, cutaway);
        // A pass over every voxel, so only for a storm that will use it.
        const own = peels ? coreOf(cutaway) : DBZ_LOW;
        clouds.set(key, {
          cutaway,
          model: modelFor(cutaway),
          ...fitted,
          boxes: known.boxes,
          steps: Math.max(16, Math.round((STEPS * across) / STEPS_VOXELS)),
          coreDbz: own,
          peelFloor: own,
          system,
          edges: known.edges,
          dim,
          peels,
          side,
          drift,
          within,
          texture: gl ? upload(gl, cutaway) : null,
          column: null,
          near: null,
          nearFor: "",
          wide: null,
          wideFrom: "",
          bare: [0, 0, 0, 0],
          light: null,
          lightFor: 0,
          lightFrom: "",
          lightStamp: 0,
          // Up with the next frame drawn in velocity; see `uploadVelocity`.
          velocity: null,
          velocityFrom: null,
          radarKm: [0, 0],
        });
      }
      const storms = stormsOf([...clouds].map(([key, { cutaway: { header }, system, edges }]) => [
        key, { network: header.network ?? null, tile: header.tile ?? null, system, edges },
      ]));
      const floors = peelFloors([...clouds].map(([key, cloud]) => [key, { ...cloud, system: storms.get(key)! }]));
      for (const [key, floor] of floors) clouds.get(key)!.peelFloor = floor;
    },

    setCut(key, headingDeg, at = null, halfKm = null) {
      cutKey = key;
      cutHeading = headingDeg;
      cutAt = at;
      cutHalfKm = halfKm;
    },

    setColormap(name) {
      colormap = name;
      if (gl) paintRamp(gl);
    },

    setPaint(next) {
      const changed = repaints(paint, next);
      paint = next;
      // Into velocity, the planes go up with the next frame (`uploadVelocity`);
      // out of it, they go now, unless a storm looked into still reads its own.
      if (gl && !showsVelocity(next.quantity) && !lookedWind()) releaseVelocity(gl);
      if (changed && map?.getContainer().isConnected) map.triggerRepaint();
    },

    setPeel(level, own) {
      peel = level;
      peelOwn = own;
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setStyle(next) {
      if (next === style) return;
      style = next;
      for (const cloud of clouds.values()) fit(cloud);
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setScenic(sky, pass = null) {
      if (sky === scenicSky) return;
      scenicSky = sky;
      ownWind = windOf(sky);
      ownOut = outOf(sky);
      echoReach = echoReachOf(sky);
      echoKey = echoReach ? reachKey(echoReach) : "";
      const reaching = reachNow();
      if (reaching.some((km, side) => km !== reach[side])) {
        reach = [reaching[0], reaching[1], reaching[2], reaching[3]];
        reachId += 1;
      }
      reachFromKm = Number(sky?.match(SKY_REACH_FROM)?.[1] ?? 0) || 0;
      makeScenicPass = sky === null ? null : pass;
      for (const cloud of clouds.values()) fit(cloud);
      if (gl) useSky(gl);
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setSkyWind(next) {
      const same = (a: readonly number[], b: readonly number[]) => a.every((part, i) => part === b[i]);
      if (next === skyWind || (next && skyWind && same(next.toward, skyWind.toward) && same(next.outKm, skyWind.outKm) && same(next.reachKm, skyWind.reachKm))) return;
      skyWind = next;
      const reaching = reachNow();
      reach = [reaching[0], reaching[1], reaching[2], reaching[3]];
      // A new number even where it stands out as far: the anvils and the light are told by it, and lie another way now.
      reachId += 1;
      for (const cloud of clouds.values()) fit(cloud);
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setLight(next) {
      if (next === skyLight) return;
      if (next.toward.some((part, axis) => part !== skyLight.toward[axis])) sunId += 1;
      skyLight = next;
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setGlow(next) {
      if (!next || next.brightness <= 0) {
        if (glow[3] === 0) return;
        glow = [0, 0, 0, 0];
      } else {
        const at = MercatorCoordinate.fromLngLat({ lng: next.lon, lat: next.lat }, 0);
        glow = [at.x * NOISE_KM_PER_MERCATOR, at.y * NOISE_KM_PER_MERCATOR, next.km, next.brightness];
      }
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setBubble(next) {
      const was = bubble;
      bubble = next && next.radius > 0 ? next : null;
      scenicPass?.setBubble?.(bubble);
      if ((was || bubble) && map?.getContainer().isConnected) map.triggerRepaint();
    },

    restand(next) {
      sunk = next;
      for (const cloud of clouds.values()) cloud.model = modelFor(cloud.cutaway);
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setDeck(next, stationM) {
      if (next === deck && stationM === deckStationM) return;
      deck = next;
      deckStationM = stationM;
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setDeckClock(seconds) {
      if (seconds === deckSeconds) return;
      deckSeconds = seconds;
      if ((deck || scenicSky !== null) && map?.getContainer().isConnected) map.triggerRepaint();
    },

    setDetail(share, scale = 0.5) {
      // Nothing, for a view that cloud round the eye hides altogether.
      const next = share <= 0 ? 0 : Math.min(Math.max(share, 0.4), 1);
      const size = Math.min(Math.max(scale, 0.2), 1);
      if (next === detail && size === scenicScale) return;
      detail = next;
      scenicScale = size;
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setInspection(next) {
      const samePaint = !next?.paint === !inspection?.paint && !(next?.paint && repaints(inspection?.paint ?? null, next.paint));
      if (next?.key === inspection?.key && next?.style === inspection?.style && next?.peel === inspection?.peel
        && next?.at?.[0] === inspection?.at?.[0] && next?.at?.[1] === inspection?.at?.[1] && samePaint
        && sameTilt(next?.tilt, inspection?.tilt)) return;
      const [was, is] = [inspection?.style === null && inspection.at, next?.style === null && next.at];
      if (is && !(was && Math.hypot(is[0] - was[0], is[1] - was[1]) < 0.15)) pickedAt = performance.now();
      inspection = next;
      // Its wind's planes go as the map's do: now, once nothing reads them.
      if (gl && !showsVelocity(paint.quantity) && !lookedWind()) releaseVelocity(gl);
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setSections(planes) {
      sections = planes ? planes.slice(0, CLIP_PLANES) : null;
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    setBlend(fraction) {
      if (fraction === blend) return;
      blend = fraction;
      if (map?.getContainer().isConnected) map.triggerRepaint();
    },

    onAdd(added: GlMap, context: WebGL2RenderingContext) {
      map = added;
      gl = context;
      plainProgram = link(context, SKY_PLAIN);
      useSky(context);
      try {
        pointsProgram = linked(context, pointsVertex(CLIP_PLANES), POINTS_FRAGMENT);
        pointSizeMax = (context.getParameter(context.ALIASED_POINT_SIZE_RANGE) as Float32Array)[1];
      } catch (error) {
        // Every other style is drawn all the same.
        console.warn("The points style would not compile", error);
      }

      paintRamp(context);

      // Storms handed over before the layer existed get their textures now.
      for (const cloud of clouds.values()) cloud.texture ??= upload(context, cloud.cutaway);
    },

    render(context: WebGL2RenderingContext, options: CustomRenderMethodInput) {
      if (!program) return;
      if (scenicProgram && scenicPass) {
        const { floor, band } = STYLE_FIELD[style];
        scenicPass.castShadows?.(shadowCasters, floor, floor + band, deckStationM / 1000, options.defaultProjectionData.mainMatrix);
      }
      if (scenicProgram && scenicPass && detail > 0) scenicPass.drawSun(options.defaultProjectionData.mainMatrix);
      // Not drawn, the clouds are hidden by cloud round the eye; a storm seen through is to be seen through that too.
      const hidden = detail <= 0;
      // The satellite's deck is drawn on a day with no storm at all, which is when it is most of the sky.
      const decked = deck !== null && scenicPass !== null && !hidden;
      if ((!clouds.size && !decked) || (hidden && !(scenicPass && inspection?.style === null))) return;
      // `mainMatrix`, the one documented to take spherical mercator; see the
      // model matrix above for the space the boxes are built in.
      const whole = options.defaultProjectionData.mainMatrix;
      // One peel for every storm, drawn in full where the reader set it and
      // otherwise only close up; see lib/peel.ts. Standing still: nothing
      // here asks for another frame.
      const peelNow = peel * peelShare(map?.getZoom() ?? 0, peelOwn);
      const [mapWidth, mapHeight] = [context.drawingBufferWidth, context.drawingBufferHeight];
      // A scenic sky is drawn aside, smaller, and laid over the map after; see `ScenicPass`.
      const apart = !hidden && scenicPass && program === scenicProgram && (style === "sky" || style === "tinted")
        ? scenicPass.begin(mapWidth, mapHeight, scenicScale, uniformOf(context, program, "uWeave") === null ? null : whole)
        : null;
      const woven = apart?.woven ?? null;
      const main = woven?.main ?? whole;
      const width = apart ? apart.width : mapWidth;
      const height = apart ? apart.height : mapHeight;
      /*
       * Nearest first, in a picture of their own: each cloud is laid under
       * what is drawn already, and a ray that is hidden by it is not marched.
       * Farthest first, every storm behind the nearest was marched in full
       * and then painted over: among storms or inside of one, most of a
       * frame. A storm peeled is drawn before them all, so that it is over
       * them all, and the rest stay where they are; one seen through is
       * drawn as the rest, and its core over them all after.
       */
      const nearFirst = apart !== null && clouds.size > 0 && scenicPass?.drawnSoFar !== undefined
        && uniformOf(context, program, "uBefore") !== null;
      // Behind the flight deck, as behind a cloud.
      const filled = nearFirst && (scenicPass!.fillCockpit?.() ?? false);
      if (filled) scenicPass!.drawnSoFar!(BEFORE_UNIT);
      // Under the clouds, which are drawn over it; or after them and among them, where they are drawn nearest first.
      if (decked && !nearFirst) scenicPass!.drawDeck(deck!, deckStationM, deckSeconds, main, width, height, detail, woven);

      // Far to near, down the tiles' quadtree from where the camera stands,
      // and by where each box's middle lands in clip space where it cannot
      // say; see lib/drawOrder.ts.
      const unmain = invert(main);
      const camera = unmain ? cameraOf(unmain) : [0.5, 0.5, 0];
      // Between two scans, each cloud carried along its storm and weighted by
      // how near its own scan the moment is; see "Between two scans". One of
      // no weight at all is not drawn.
      const weights = blend === null ? null : blendWeights(blend, style);
      const farFirst = farToNear([...clouds.entries()]
        .filter(([, cloud]) => cloud.texture)
        .flatMap(([key, cloud]) => {
          const side = weights === null ? null : cloud.side;
          const weight = side === null ? 1 : weights![side];
          const model = side === null ? cloud.model : carried(cloud.model, side, cloud.drift, blend!);
          const forward = multiply(main, model);
          // Drawn over part of its tile, each part is drawn and ordered as a tile of its own.
          return drawnPieces(cloud.cutaway.header, cloud.box, cloud.within).map(({ box, tile }) => {
            const corners = cloud.within === null ? cloud.corners : cornersOf(box);
            const [cx, cy] = cloud.within === null ? [0.5, 0.5] : [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2];
            const [, , z, w] = apply(forward, cx, cy, 0.25);
            const rect = weight > 1e-3 ? screenRect(forward, corners, width, height) : null;
            return {
              key, cloud, box, corners, part: cloud.within === null ? null : box,
              model, weight, forward, rect, depth: w > 0 ? z / w : Infinity, tile,
            };
          });
        }), camera);
      // The cut, on the map, carried into each cut tile's cube; see `carryCut`.
      const opened = cutKey !== null && sections === null ? clouds.get(cutKey) : undefined;
      const along = (cutHeading * Math.PI) / 180;
      const cutThrough = opened && cutAt ? MercatorCoordinate.fromLngLat({ lng: cutAt[0], lat: cutAt[1] }, 0) : null;
      const cutPoint = !opened ? null
        : cutThrough ? [cutThrough.x, cutThrough.y, 0] as [number, number, number] : cutPointOf(opened.model, opened.cutaway);
      const metre = opened ? opened.model[0] / opened.cutaway.extentM[0] : 0;
      // The storm looked into, and where it stands: the clouds round it are drawn as it is.
      const inspected = inspection ? clouds.get(inspection.key) : undefined;
      // Told where it is, that is where: whichever of its tiles is held, and through the moment one takes another's place.
      const inspectAt = inspection?.at && MercatorCoordinate.fromLngLat({ lng: inspection.at[0], lat: inspection.at[1] }, 0);
      const inspectPoint = inspectAt ? [inspectAt.x, inspectAt.y, 0] as const
        : inspected ? cutPointOf(inspected.model, inspected.cutaway) : null;
      const inspectMetre = inspectAt ? inspectAt.meterInMercatorCoordinateUnits()
        : inspected ? inspected.model[0] / inspected.cutaway.extentM[0] : 0;
      const isLooked = (key: string, model: Mat4, box: Parameters<typeof kmFromCut>[1]) => inspection !== null && inspectPoint !== null
        && (key === inspection.key || kmFromCut(model, box, inspectPoint, inspectMetre) <= CUT_REACH_KM);
      /*
       * The planes a cloud is cut by. The opened tile's, and every cloud's near
       * enough to stand in front of its face; see `CUT_REACH_KM`. Or Studio's in
       * this cloud's cube: where it stands now, so a storm moves through a plane
       * that stays. One wholly on the side that is gone is not drawn at all.
       * A cut that is a window is every cloud's, and none is gone whole: it is
       * still there past the frame.
       */
      const framed = cutHalfKm !== null && opened !== undefined;
      const cutsOf = (key: string, cloud: Cloud, model: Mat4, box: BoxPart) => {
        const plane = opened !== undefined && cutPoint !== null
          && (framed || key === cutKey || kmFromCut(model, box, cutPoint, metre) <= CUT_REACH_KM)
          ? carryCut(model, opened.model, cutPoint, along)
          : null;
        return { plane, cuts: sections ? sections.map((section) => carryPlane(model, cloud.cutaway.extentM, section)) : plane ? [plane] : [] };
      };
      /*
       * Seen through, a storm's clouds are drawn as the rest, and their cores
       * laid over them all by the pass, from a picture of their own. That is
       * drawn before the clouds where they have one too, for them to say what
       * of them is in front of it; onto the map itself, after them. And with
       * all of its rays, though the clouds may have every fourth of theirs:
       * a core costs a lookup a step, and its steps are not spread (`woven`).
       */
      const drawCores = (): WebGLTexture | null => {
        if (!scenicPass || inspection?.style !== null) return null;
        const cores: StormCore[] = [];
        for (const { key, cloud, box, corners, part, model, weight, forward, rect } of farFirst) {
          if (!rect || !isLooked(key, model, box)) continue;
          const wholly = woven ? multiply(whole, model) : forward;
          const inverse = invert(wholly);
          if (!inverse || (!framed && cutsOf(key, cloud, model, box).cuts.some((cut) => cutAway(corners, cut)))) continue;
          cores.push({
            cutaway: cloud.cutaway, texture: cloud.texture!, forward: wholly, inverse, steps: cloud.steps * (hidden ? 0.5 : detail), weight,
            at: [(inspectPoint![0] - model[12]) / model[0], (inspectPoint![1] - model[13]) / model[5]],
            ...(part ? { part } : {}),
          });
        }
        if (!cores.length) return null;
        // One floor for every cloud of it, the opened one's: each to its own, their cores would not meet at a seam.
        const core = !inspected ? Infinity : inspected.peels ? inspected.peelFloor : coreOf(inspected.cutaway);
        context.enable(context.BLEND);
        context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
        context.enable(context.DEPTH_TEST);
        context.depthFunc(context.LESS);
        context.depthMask(false);
        context.disable(context.CULL_FACE);
        const low = peelLow(DBZ_LOW, core, inspection.peel);
        return scenicPass.drawCores(cores, low, CUT_REACH_KM, rampTexture!, mapWidth, mapHeight, scenicScale, pickedAt);
      };
      const coreWay = apart ? drawCores() : null;
      context.activeTexture(context.TEXTURE0 + CORE_WAY_UNIT);
      context.bindTexture(context.TEXTURE_2D, coreWay);

      // The wind's twin of the program while velocity is shown, and the
      // textures it reads; the rain's own program otherwise, or where the
      // twin would not build.
      // Every cloud's wind, as the map has it, or the looked storm's alone.
      const everyWind = showsVelocity(paint.quantity) ? paint : null;
      const oneWind = lookedWind();
      // Or the looked storm lit by one radar's tilts, which the same twin draws.
      const oneTilt = inspection?.tilt ?? null;
      const marched = everyWind || oneWind || oneTilt ? twinOf(context, program) : null;
      const velocity = marched !== null;
      const drawing = marched ?? program;
      if (velocity) uploadVelocity(context);
      context.useProgram(drawing);
      const at = (name: string) => uniformOf(context, drawing, name);
      if (velocity) velocityUniforms(context, drawing);
      context.activeTexture(context.TEXTURE1);
      context.bindTexture(context.TEXTURE_2D, rampTexture);
      context.uniform1i(at("uRamp"), 1);
      context.uniform1i(at("uVolume"), 0);
      // A unit of its own whether or not the style reads it: two samplers of
      // different kinds on one unit fail the draw.
      context.uniform1i(at("uColumn"), 2);
      // And a sky's blocks of clear air, where it reads them: bound a cloud at a time (`bindNear`).
      const nearAt = at("uNear");
      if (nearAt !== null) context.uniform1i(nearAt, ECHO_NEAR_UNIT);
      context.uniform2f(at("uViewport"), width, height);
      context.uniform3f(at("uWeave"), woven?.turn[0] ?? 0, woven?.turn[1] ?? 0, woven ? 2 : 1);
      context.uniform1f(at("uWayKm"), apart?.wayKm ?? 0);
      context.uniform1f(at("uStagger"), woven?.stagger ?? 0);
      context.uniform1i(at("uBefore"), BEFORE_UNIT);
      context.uniform1i(at("uCoreWay"), CORE_WAY_UNIT);
      context.uniform1i(at("uCored"), coreWay ? 1 : 0);
      context.uniform1i(at("uGround"), GROUND_UNIT);
      context.uniform1i(at("uGrounded"), apart?.ground ? 1 : 0);
      if (apart?.ground) {
        context.activeTexture(context.TEXTURE0 + GROUND_UNIT);
        context.bindTexture(context.TEXTURE_2D, apart.ground);
        context.activeTexture(context.TEXTURE0);
      }
      // Whatever MapLibre has set for this layer; see "Depth" above.
      const [depthNear, depthFar] = depthRangeSet(map, context);
      context.uniform2f(at("uDepthRange"), depthNear, depthFar);
      context.uniform1i(at("uStyle"), STYLE_INDEX[style]);
      context.uniform4f(at("uGlow"), glow[0], glow[1], glow[2], glow[3]);
      // How long a scenic sky's puffs have welled up, where it has them do so.
      const clockAt = at("uSkyClock");
      if (clockAt !== null) context.uniform1f(clockAt, deckSeconds);
      if (program === scenicProgram) {
        for (const [name, value] of [["uSkySun", skyLight.toward], ...Object.entries(skyLight.uniforms)] as const) {
          context.uniform3f(at(name), value[0], value[1], value[2]);
        }
      }
      // A scenic sky's noise, where it reads one.
      const noiseAt = at("uNoise");
      if (noiseAt !== null) {
        context.activeTexture(context.TEXTURE0 + NOISE_UNIT);
        context.bindTexture(context.TEXTURE_3D, scenicPass?.noise?.() ?? null);
        context.uniform1i(noiseAt, NOISE_UNIT);
      }
      // And each cloud's volume a second time, read with its smaller copies:
      // a sampler of that unit's own, so every other read of it is as it was.
      const soft = at("uVolumeSoft") !== null;
      if (soft) {
        if (!softSampler) {
          softSampler = context.createSampler()!;
          for (const axis of [context.TEXTURE_WRAP_S, context.TEXTURE_WRAP_T, context.TEXTURE_WRAP_R]) {
            context.samplerParameteri(softSampler, axis, context.CLAMP_TO_EDGE);
          }
          context.samplerParameteri(softSampler, context.TEXTURE_MIN_FILTER, context.LINEAR_MIPMAP_LINEAR);
          context.samplerParameteri(softSampler, context.TEXTURE_MAG_FILTER, context.LINEAR);
        }
        context.bindSampler(SOFT_UNIT, softSampler);
        context.uniform1i(at("uVolumeSoft"), SOFT_UNIT);
      }
      const field = STYLE_FIELD[style];
      // And each cloud's light, for a sky that reads it: worked out here for those that have none yet.
      const lit = soft && at("uLight") !== null;
      if (lit) {
        light(context, new Set(farFirst.map(({ cloud }) => cloud)), field.floor, field.floor + field.band);
        context.useProgram(drawing);
        context.uniform1i(at("uLight"), LIGHT_UNIT);
      }

      context.enable(context.BLEND);
      if (nearFirst) context.blendFunc(context.ONE_MINUS_DST_ALPHA, context.ONE);
      else context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      context.enable(context.DEPTH_TEST);
      context.depthFunc(context.LESS);
      // Tested but not written: translucent storms that wrote depth would erase
      // whatever is drawn behind them, including each other.
      context.depthMask(false);
      context.disable(context.CULL_FACE);

      if (bubble) {
        const middle = MercatorCoordinate.fromLngLat({ lng: bubble.lon, lat: bubble.lat }, 0);
        bubbleAt = [middle.x, middle.y, bubble.altitude * middle.meterInMercatorCoordinateUnits() * VERTICAL_SCALE];
      } else {
        bubbleAt = null;
      }
      // Peeled, its style says of no part of it how far off it is, so the satellite's deck is laid under it too.
      const ordered = nearFirst ? nearToFar(farFirst, ({ key, model, box }) => Boolean(inspection?.style) && isLooked(key, model, box)) : farFirst;
      // Where the picture has been drawn on since what is drawn of it was last looked at.
      let unseen: Rect[] = [];
      let hiding = filled;
      let looks = 0;

      for (const { key, cloud, box, corners, model, weight, forward, rect } of ordered) {
        if (rect === null) continue;
        const inverse = invert(forward);
        if (!inverse) continue;
        const { header, extentM } = cloud.cutaway;

        const { plane, cuts } = cutsOf(key, cloud, model, box);
        if (!framed && cuts.some((cut) => cutAway(corners, cut))) continue;
        const looked = isLooked(key, model, box);
        const lookedAs = looked ? inspection!.style : null;
        if (hidden) continue;
        // What this cloud is coloured by where a velocity program draws it: the looked storm's own wind first.
        const wind = velocity ? (looked && oneWind) || everyWind : null;

        const drawnAs = lookedAs ?? style;
        const drawnField = lookedAs ? STYLE_FIELD[drawnAs] : field;
        // Not the storm a reader opened, nor the clouds its cut reaches: a
        // cut shows the envelope the peel would take away.
        const peelsNow = (framed || !plane) && cloud.peels;
        // From the style's floor to the storm's core. The top of the ramp
        // stays where the style has it until the peel has thinned the storm
        // to within a cloud's band of it, so a core is never fainter peeled.
        const low = lookedAs
          ? peelLow(drawnField.floor, cloud.peelFloor, inspection!.peel)
          : peelsNow ? peelLow(field.floor, cloud.peelFloor, peelNow) : field.floor;
        const high = Math.max(drawnField.floor + drawnField.band, low + PEEL_BAND);

        if (drawnAs === "points") {
          if (!pointsProgram) continue;
          // Coloured by the wind as the march is, where its twin builds.
          const dotted = velocity ? twinOf(context, pointsProgram) : null;
          const dots = dotted ?? pointsProgram;
          const dot = (name: string) => uniformOf(context, dots, name);
          // How far apart two voxels are on screen where the box's middle is, and where the eye is in its cube.
          const middle = [0, 1, 2].map((axis) => (box.min[axis] + box.max[axis]) / 2) as [number, number, number];
          const [mx, my, , mw] = apply(forward, middle[0], middle[1], middle[2]);
          const gapPx = (dx: number, dy: number): number => {
            const [x, y, , w] = apply(forward, middle[0] + dx, middle[1] + dy, middle[2]);
            return mw > 0 && w > 0 ? Math.hypot((x / w - mx / mw) * width, (y / w - my / mw) * height) / 2 : 0;
          };
          const [ex, ey, ez, ew] = apply(inverse, 0, 0, -1);
          const grid = pointGrid(
            [header.nx, header.ny, header.nz], box,
            pointStride(Math.max(gapPx(1 / header.nx, 0), gapPx(0, 1 / header.ny))),
            ew !== 0 ? [ex / ew, ey / ew, ez / ew] : [0.5, 0.5, 2],
          );
          if (!grid.total) continue;
          context.useProgram(dots);
          // A dot at the edge of its box stands out past it.
          context.disable(context.SCISSOR_TEST);
          context.activeTexture(context.TEXTURE0);
          context.bindTexture(context.TEXTURE_3D, cloud.texture);
          context.uniform1i(dot("uVolume"), 0);
          context.uniform1i(dot("uRamp"), 1);
          if (dotted) {
            velocityUniforms(context, dots);
            cloudVelocity(context, dots, cloud, wind);
            context.uniform3f(dot("uExtentKm"), extentM[0] / 1000, extentM[1] / 1000, extentM[2] / 1000);
          }
          context.uniformMatrix4fv(dot("uForward"), false, new Float32Array(forward));
          context.uniform2f(dot("uViewport"), width, height);
          context.uniform3i(dot("uStart"), ...grid.start);
          context.uniform3i(dot("uCount"), ...grid.count);
          context.uniform3i(dot("uFlip"), ...grid.flip);
          context.uniform3i(dot("uStride"), ...grid.stride);
          // The model's own scales, so the map's stretch upwards is counted.
          context.uniform1f(dot("uTall"), ((model[10] / header.nz) * grid.stride[2]) / ((model[0] / header.nx) * grid.stride[0]));
          context.uniform3f(dot("uBoxMin"), ...box.min);
          context.uniform3f(dot("uBoxMax"), ...box.max);
          context.uniform1f(dot("uDbzFloor"), header.dbz_floor);
          context.uniform1f(dot("uDbzScale"), header.dbz_scale);
          context.uniform1f(dot("uLow"), low);
          context.uniform1f(dot("uHigh"), high);
          context.uniform1f(dot("uDim"), cloud.dim);
          context.uniform1f(dot("uWeight"), weight);
          context.uniform1f(dot("uSizeMax"), pointSizeMax);
          context.uniform1i(dot("uPlaneCount"), cuts.length);
          if (cuts.length) {
            context.uniform3fv(dot("uPlaneNormal"), cuts.flatMap((cut) => cut.normal));
            context.uniform3fv(dot("uPlanePoint"), cuts.flatMap((cut) => cut.point));
          }
          context.drawArrays(context.POINTS, 0, grid.total);
          context.useProgram(drawing);
          continue;
        }

        if (nearFirst) {
          const drawnOn = unseen.reduce((sum, other) => sum + sharedPoints(rect, other), 0);
          if (drawnOn > LOOK_AGAIN * rect[2] * rect[3] && looks < LOOKS_MOST) {
            looks += 1;
            scenicPass!.drawnSoFar!(BEFORE_UNIT);
            unseen = [];
            hiding = true;
          }
          unseen.push(rect);
          context.uniform1i(at("uNearFirst"), hiding ? 1 : 0);
        }
        context.enable(context.SCISSOR_TEST);
        context.scissor(rect[0], rect[1], rect[2], rect[3]);

        if (nearAt !== null) bindNear(context, at, cloud);
        context.activeTexture(context.TEXTURE0);
        context.bindTexture(context.TEXTURE_3D, cloud.texture);
        if (soft) {
          context.activeTexture(context.TEXTURE0 + SOFT_UNIT);
          context.bindTexture(context.TEXTURE_3D, cloud.wide);
          context.uniform4f(at("uWideGrid"), ...wideGrid(cloud.cutaway));
          context.uniform4f(at("uBare"), ...cloud.bare);
          if (lit) {
            context.activeTexture(context.TEXTURE0 + LIGHT_UNIT);
            context.bindTexture(context.TEXTURE_3D, cloud.light);
            context.uniform4f(at("uLightGrid"), ...lightGrid(cloud.cutaway));
            context.uniform2f(at("uSkyWind"), ...blowing());
            readAnvils(context, at, cloud);
          }
          context.activeTexture(context.TEXTURE0);
        }
        context.uniformMatrix4fv(at("uForward"), false, new Float32Array(forward));
        context.uniformMatrix4fv(at("uInverse"), false, new Float32Array(inverse));
        context.uniform3f(at("uExtentKm"), extentM[0] / 1000, extentM[1] / 1000, extentM[2] / 1000);
        context.uniform3f(at("uBoxMin"), ...box.min);
        context.uniform3f(at("uBoxMax"), ...box.max);
        // A scenic sky's cloud is soft at every scale: three steps in four do for it.
        context.uniform1f(at("uSteps"), Math.max(8, Math.round(cloud.steps * detail * (apart ? 0.75 : 1))));
        context.uniform1f(at("uDbzFloor"), header.dbz_floor);
        context.uniform1f(at("uDbzScale"), header.dbz_scale);
        context.uniform1i(at("uStyle"), STYLE_INDEX[drawnAs]);
        if (drawnAs === "sky" || drawnAs === "tinted") {
          // Where the cloud stands now: the billows stay put in the world
          // while a storm moves through them, so its two copies between two
          // scans share theirs, and nothing jumps when the next pair comes up.
          context.uniform4f(at("uWorld"), model[12] * NOISE_KM_PER_MERCATOR, model[13] * NOISE_KM_PER_MERCATOR,
            model[0] * NOISE_KM_PER_MERCATOR, model[5] * NOISE_KM_PER_MERCATOR);
        }
        // Velocity leaves the hull white and reads no column; see "Coloured by the Wind".
        if (drawnAs === "tinted" && !wind) {
          context.activeTexture(context.TEXTURE2);
          cloud.column ??= uploadColumn(context, cloud.cutaway);
          context.bindTexture(context.TEXTURE_2D, cloud.column);
        }
        if (velocity) cloudVelocity(context, drawing, cloud, wind);
        if (velocity && looked && oneTilt) cloudTilt(context, drawing, cloud, oneTilt);

        // The bubble's middle in this cloud's cube: the model is a scale and a place, so one division an axis.
        if (bubbleAt) {
          context.uniform4f(at("uBubble"), (bubbleAt[0] - model[12]) / model[0], (bubbleAt[1] - model[13]) / model[5],
            (bubbleAt[2] - model[14]) / model[10], bubble!.radius / 1000);
          context.uniform1f(at("uBubbleFace"), bubble!.face);
        } else {
          context.uniform4f(at("uBubble"), 0, 0, 0, 0);
        }
        context.uniform1i(at("uPlaneCount"), cuts.length);
        const frame = framed && plane
          ? carryFrame(model, along, cutHalfKm! * 1000 * metre, PLANE_TOP_KM * 1000 * VERTICAL_SCALE * metre) : null;
        context.uniform3f(at("uFrameAlong"), ...(frame?.along ?? [0, 0, 0] as const));
        context.uniform2f(at("uFrameHeights"), ...(frame?.heights ?? [0, 0] as const));
        context.uniform1f(at("uDim"), cloud.dim);
        context.uniform1f(at("uWeight"), weight);
        // Two copies whose transmittances multiply to what one stops at.
        context.uniform1f(at("uOpaque"), 1 - (1 - OPAQUE) ** weight);
        context.uniform1f(at("uLow"), low);
        context.uniform1f(at("uHigh"), high);
        if (cuts.length) {
          context.uniform3fv(at("uPlaneNormal"), cuts.flatMap((cut) => cut.normal));
          context.uniform3fv(at("uPlanePoint"), cuts.flatMap((cut) => cut.point));
        }
        context.drawArrays(context.TRIANGLES, 0, 3);
      }

      context.disable(context.SCISSOR_TEST);
      if (soft) context.bindSampler(SOFT_UNIT, null);
      if (nearFirst) {
        context.uniform1i(at("uNearFirst"), 0);
        if (decked) {
          scenicPass!.drawnSoFar!(BEFORE_UNIT, BEFORE_WAY_UNIT);
          scenicPass!.drawDeck(deck!, deckStationM, deckSeconds, main, width, height, detail, woven,
            { unit: BEFORE_UNIT, wayUnit: BEFORE_WAY_UNIT, wayKm: apart?.wayKm ?? 0, coreUnit: coreWay ? CORE_WAY_UNIT : null });
        }
        for (const unit of [BEFORE_WAY_UNIT, BEFORE_UNIT]) {
          context.activeTexture(context.TEXTURE0 + unit);
          context.bindTexture(context.TEXTURE_2D, null);
        }
        context.activeTexture(context.TEXTURE0);
        context.blendFunc(context.ONE, context.ONE_MINUS_SRC_ALPHA);
      }
      if (coreWay) {
        context.activeTexture(context.TEXTURE0 + CORE_WAY_UNIT);
        context.bindTexture(context.TEXTURE_2D, null);
        context.activeTexture(context.TEXTURE0);
      }
      if (!apart) drawCores();
      context.disable(context.SCISSOR_TEST);
      if (apart) scenicPass?.end(mapWidth, mapHeight);
      context.depthMask(true);
    },

    onRemove(removed: GlMap, context: WebGL2RenderingContext) {
      for (const cloud of clouds.values()) {
        if (cloud.texture) context.deleteTexture(cloud.texture);
        cloud.texture = null;
        dropColumn(context, cloud);
        dropNear(context, cloud);
        cloud.nearFor = "";
        dropLight(context, cloud);
      }
      if (noNear) context.deleteTexture(noNear);
      noNear = null;
      if (softSampler) context.deleteSampler(softSampler);
      softSampler = null;
      dropLighting(context);
      releaseVelocity(context);
      if (rampTexture) context.deleteTexture(rampTexture);
      dropProgram(context, plainProgram);
      dropProgram(context, pointsProgram);
      pointsProgram = null;
      scenicPass?.dispose();
      scenicPass = null;
      dropProgram(context, scenicProgram);
      program = null;
      plainProgram = null;
      scenicProgram = null;
      rampTexture = null;
      gl = null;
      map = null;
    },
  };
}
