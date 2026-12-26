/**
 * The ground a flight turns its eye to before that ground's own tiles are in:
 * the same imagery a few hundred kilometres to a tile, under the sharp one,
 * and the basemap as coarse, for its water (water.ts).
 *
 * Where a sharp tile is still on its way MapLibre draws a coarser one, but
 * only one it is drawing already. Level, the eye sees the ground from a few
 * kilometres ahead on; turned straight down it sees the ground under it, of
 * which nothing is held, and the map's dark background showed until it came.
 * A tile as wide as this one reaches from the horizon to under the aircraft,
 * so it is there whichever way the eye turns, and it is a handful of them.
 *
 * The imagery with the satellite basemap only: the drawn map has none.
 */
import type { Map as GlMap, RasterLayerSpecification, RasterSourceSpecification, VectorSourceSpecification } from "maplibre-gl";
import { BASEMAP_SOURCE, IMAGERY } from "../../../layers/maplibreStyle";

export const FAR_GROUND = "flight-far-ground";
/** The basemap's coarse tiles, read for their water; their layer draws nothing, and is there so that they are loaded. */
export const FAR_WATER = "flight-far-water";

/** The deepest it goes: 600 km across at the equator, 300 km at 60° north. */
export const FAR_GROUND_ZOOM = 6;

function remove(gl: GlMap): void {
  for (const id of [FAR_GROUND, FAR_WATER]) {
    if (gl.getLayer(id)) gl.removeLayer(id);
    if (gl.getSource(id)) gl.removeSource(id);
  }
}

/** Put them on the map, the imagery under the sharp one and looking the same; again after every new style. */
function add(gl: GlMap): void {
  remove(gl);
  const { sources, layers } = gl.getStyle();
  const basemap = sources[BASEMAP_SOURCE] as VectorSourceSpecification | undefined;
  if (basemap) {
    gl.addSource(FAR_WATER, { ...basemap, maxzoom: FAR_GROUND_ZOOM });
    // Under everything, so that nothing drawn is split round it.
    gl.addLayer({ id: FAR_WATER, type: "fill", source: FAR_WATER, "source-layer": "water", paint: { "fill-opacity": 0 } }, layers[0]?.id);
  }
  const source = sources[IMAGERY] as RasterSourceSpecification | undefined;
  const layer = layers.find(({ id }) => id === IMAGERY) as RasterLayerSpecification | undefined;
  if (!source || !layer) return;
  gl.addSource(FAR_GROUND, { ...source, maxzoom: FAR_GROUND_ZOOM });
  gl.addLayer({ ...layer, id: FAR_GROUND, source: FAR_GROUND }, IMAGERY);
}

/** Handed to the 3D map with the rest of the flight's code (support.ts). */
export const farGround = { add, remove };
