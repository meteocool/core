/**
 * The ground under the radar on the map of a flight seen from outside
 * (minimap.ts): the sea and the lakes with their shores, the larger rivers,
 * and the borders. No more than says where the weather is; the radar is
 * read over it.
 *
 * From the basemap's own vector tiles (layers/protomaps.ts), each drawn once
 * into a picture as large as a radar tile, and laid under those the same way.
 */
import type RenderFeature from "ol/render/Feature";
import { belowMinZoom, mapEndpoint } from "../../../layers/protomaps";
import TrimmedMVT from "../../../layers/trimmedMVT";
import { timedFetch } from "../../../lib/timedFetch";

/** The tiles, as `tileUrl` fills them in. */
export const GROUND_TILES = `${mapEndpoint}/{z}/{x}/{y}.mvt`;
/** Asked for no coarser and no finer than these zooms: on a map this small a shore is exact enough at the last. */
export const GROUND_ZOOMS: [number, number] = [3, 9];
/** A tile's picture's side, pixels, and its side in its own numbers. */
const SIDE_PX = 512;
const EXTENT = 4096;

/**
 * Water solid and dark: neighbours overlap by a hair, which would show as a
 * line through anything seen through, and rain's palest blue has to stand
 * out from it. The shore a good deal lighter, as it is what is looked for.
 */
const WATER = "#1b3145";
const SHORE = "rgba(150, 190, 220, 0.75)";
const RIVER = "rgba(150, 190, 220, 0.4)";
const BORDER = "rgba(242, 244, 247, 0.5)";
const REGION = "rgba(242, 244, 247, 0.22)";

/** What a tile's feature is drawn as; null for what this map leaves out. */
export function groundLook(layer: string, kind: string | undefined, type: string): { fill?: string; stroke: string; width: number; dash?: number[] } | null {
  if (type === "Point" || type === "MultiPoint") return null;
  if (layer === "water") return type.endsWith("Polygon") ? { fill: WATER, stroke: SHORE, width: 2 } : kind === "river" ? { stroke: RIVER, width: 1.5 } : null;
  if (layer !== "boundaries") return null;
  if (kind === "country" || kind === "unrecognized_country") return { stroke: BORDER, width: 2, dash: [9, 6] };
  return kind === "region" ? { stroke: REGION, width: 1.5, dash: [5, 6] } : null;
}

/** Draw a tile's features at `zoom` into a square of `side` pixels: the water first, whatever the tile's order. */
export function drawGround(context: CanvasRenderingContext2D, features: readonly RenderFeature[], zoom: number, side: number): void {
  const scale = side / EXTENT;
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const layer of ["water", "boundaries"]) {
    for (const feature of features) {
      if (feature.get("layer") !== layer || belowMinZoom(feature, zoom)) continue;
      const look = groundLook(layer, feature.get("kind") as string | undefined, feature.getType());
      if (!look) continue;
      const flat = feature.getFlatCoordinates();
      const ends = (feature.getEnds() ?? [flat.length]);
      context.beginPath();
      let at = 0;
      for (const end of ends) {
        for (let from = at; from < end; from += 2) {
          if (from === at) context.moveTo(flat[from] * scale, flat[from + 1] * scale);
          else context.lineTo(flat[from] * scale, flat[from + 1] * scale);
        }
        if (look.fill) context.closePath();
        at = end;
      }
      if (look.fill) {
        context.fillStyle = look.fill;
        context.fill("evenodd");
      }
      context.strokeStyle = look.stroke;
      context.lineWidth = look.width;
      context.setLineDash(look.dash ?? []);
      context.stroke();
    }
  }
}

let format: TrimmedMVT | null = null;

/** A tile's picture; null for one the tileset does not have. */
export async function loadGroundTile(url: string): Promise<HTMLCanvasElement | null> {
  const response = await timedFetch(url);
  if (response.status === 404 || response.status === 204) return null;
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  format ??= new TrimmedMVT({ layers: ["water", "boundaries"] });
  const features = format.readFeatures(await response.arrayBuffer());
  const picture = document.createElement("canvas");
  picture.width = SIDE_PX;
  picture.height = SIDE_PX;
  const context = picture.getContext("2d");
  if (!context) return null;
  const zoom = Number(/\/(\d+)\/\d+\/\d+\.mvt/.exec(url)?.[1] ?? 0);
  drawGround(context, features, zoom, SIDE_PX);
  return picture;
}

/** Let go of a picture: Safari keeps a canvas's memory until it is collected, unless it is made empty. */
export function freeGroundTile(picture: HTMLCanvasElement): void {
  picture.width = 0;
  picture.height = 0;
}
