/**
 * The lights of the towns and the roads under a flight by night (night.ts):
 * where the map has streets and houses, lamps. They come on as the sun goes
 * down, and are no layers at all by day.
 *
 * The map's own layers on the map's own source, so they lie on the ground as
 * its roads do, over the light the rest of the ground is drawn in
 * (groundLight.ts) and not dimmed by it. A town is a pattern of lamps, as
 * many to a dot of the picture near as far: from high up each is a street,
 * from low down a house.
 */
import type { ExpressionSpecification, FilterSpecification, Map as GlMap } from "maplibre-gl";
import { BASEMAP_SOURCE } from "../../../layers/maplibreStyle";

const TOWNS = "flight-town-lights";
const CITIES = "flight-city-lights";
const WORKS = "flight-works-lights";
const ROADS = "flight-road-lights";
const COMING = "flight-road-headlights";
const GOING = "flight-road-taillights";
const STREETS = "flight-street-lights";
const LAYERS = [CITIES, TOWNS, WORKS, ROADS, COMING, GOING, STREETS] as const;

/** How opaque each is at night. */
const FULL: Record<(typeof LAYERS)[number], number> = { [CITIES]: 0.85, [TOWNS]: 0.95, [WORKS]: 0.9, [ROADS]: 0.1, [COMING]: 0.75, [GOING]: 0.6, [STREETS]: 0.75 };

const SIZE = 256;
/** The lamps' colours: old sodium ones, and the white ones that are taking their place. */
const LAMPS = [[255, 176, 88], [255, 196, 120], [255, 222, 176], [238, 240, 255]] as const;

/** Lamps strewn over a square that fits onto itself at its edges: `many` of them, in clumps and along streets, each with a little light round it. */
function lamps(many: number, seed: number, white: number): { width: number; height: number; data: Uint8ClampedArray } {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const light = new Float32Array(SIZE * SIZE * 3);
  const lay = (x: number, y: number, strength: number, reach: number, lamp: readonly number[]) => {
    const around = Math.ceil(reach * 2.5);
    for (let dy = -around; dy <= around; dy += 1) {
      for (let dx = -around; dx <= around; dx += 1) {
        const [px, py] = [Math.floor(x) + dx, Math.floor(y) + dy];
        const off = ((px + 0.5 - x) ** 2 + (py + 0.5 - y) ** 2) / reach ** 2;
        const at = 3 * ((((py % SIZE) + SIZE) % SIZE) * SIZE + (((px % SIZE) + SIZE) % SIZE));
        for (let channel = 0; channel < 3; channel += 1) light[at + channel] += (lamp[channel] / 255) * strength * Math.exp(-off);
      }
    }
  };
  // Streets: short straight runs of lamps, and single ones between.
  for (let placed = 0; placed < many;) {
    const lamp = LAMPS[random() < white ? 2 + Math.floor(random() * 2) : Math.floor(random() * 2)];
    const [x, y, way] = [random() * SIZE, random() * SIZE, random() * Math.PI];
    const run = random() < 0.55 ? 3 + Math.floor(random() * 7) : 1;
    const apart = 4 + random() * 4;
    for (let i = 0; i < run; i += 1) {
      const strength = 0.35 + 0.65 * random() ** 2;
      const [lx, ly] = [x + Math.cos(way) * apart * i, y + Math.sin(way) * apart * i];
      lay(lx, ly, strength, 0.75, lamp);
      lay(lx, ly, strength * 0.08, 3.2, lamp);
    }
    placed += run;
  }
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let at = 0; at < SIZE * SIZE; at += 1) {
    const [red, green, blue] = [0, 1, 2].map((channel) => 1 - Math.exp(-1.6 * light[at * 3 + channel]));
    const most = Math.max(red, green, blue, 1e-4);
    data.set([(red / most) * 255, (green / most) * 255, (blue / most) * 255, most * 255], at * 4);
  }
  return { width: SIZE, height: SIZE, data };
}

const kind = (...kinds: string[]) => ["in", ["get", "kind"], ["literal", kinds]] as unknown as FilterSpecification;
const polygons = (filter: FilterSpecification) => ["all", ["==", ["geometry-type"], "Polygon"], filter] as unknown as FilterSpecification;

function add(gl: GlMap, before?: string): void {
  if (!gl.getSource(BASEMAP_SOURCE)) return;
  const pictures: Array<[string, ReturnType<typeof lamps>]> = [[CITIES, lamps(950, 11, 0.35)], [TOWNS, lamps(680, 5, 0.3)], [WORKS, lamps(380, 23, 0.8)]];
  for (const [name, picture] of pictures) if (!gl.hasImage(name)) gl.addImage(name, picture, { pixelRatio: 1.5 });
  const town = (id: string, layer: string, filter: FilterSpecification) => gl.addLayer({
    id, type: "fill", source: BASEMAP_SOURCE, "source-layer": layer, filter: polygons(filter),
    paint: { "fill-pattern": id, "fill-opacity": 0, "fill-antialias": false },
  }, before);
  town(CITIES, "landcover", kind("urban_area"));
  town(TOWNS, "landuse", kind("residential", "neighbourhood", "urban_area"));
  town(WORKS, "landuse", kind("industrial", "commercial", "railway", "aerodrome"));
  const width = (least: number, most: number) => ["interpolate", ["linear"], ["zoom"], 8, least, 14, most] as unknown as ExpressionSpecification;
  // The traffic on a motorway: a faint glow, and in it what comes, white, beside what goes, red. And the lamps along a main road.
  gl.addLayer({
    id: ROADS, type: "line", source: BASEMAP_SOURCE, "source-layer": "roads", filter: kind("highway"),
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#ffc98c", "line-width": width(1.1, 3), "line-blur": width(0.6, 2), "line-opacity": 0 },
  }, before);
  gl.addLayer({
    id: COMING, type: "line", source: BASEMAP_SOURCE, "source-layer": "roads", filter: kind("highway"), minzoom: 8,
    layout: { "line-cap": "round" },
    paint: { "line-color": "#fff0d6", "line-width": width(0.7, 1.5), "line-offset": width(-0.5, -1.6), "line-dasharray": [0, 6.3], "line-opacity": 0 },
  }, before);
  gl.addLayer({
    id: GOING, type: "line", source: BASEMAP_SOURCE, "source-layer": "roads", filter: kind("highway"), minzoom: 8,
    layout: { "line-cap": "round" },
    paint: { "line-color": "#ff5b38", "line-width": width(0.6, 1.3), "line-offset": width(0.5, 1.6), "line-dasharray": [0, 8.1], "line-opacity": 0 },
  }, before);
  gl.addLayer({
    id: STREETS, type: "line", source: BASEMAP_SOURCE, "source-layer": "roads", filter: kind("major_road"), minzoom: 9,
    layout: { "line-cap": "round" },
    paint: { "line-color": "#ffc486", "line-width": width(0.8, 1.9), "line-dasharray": [0, 5], "line-opacity": 0 },
  }, before);
}

function remove(gl: GlMap): void {
  for (const id of LAYERS) {
    if (gl.getLayer(id)) gl.removeLayer(id);
    if (gl.hasImage(id)) gl.removeImage(id);
  }
}

/** Have them as bright as that, 0 to 1, under the layer `before`: put on the map where they were not and have to be, taken off it where they are out. */
function shine(gl: GlMap, strength: number, before?: string): void {
  if (strength <= 0) {
    remove(gl);
    return;
  }
  if (!gl.getLayer(STREETS)) add(gl, before);
  for (const id of LAYERS) {
    if (gl.getLayer(id)) gl.setPaintProperty(id, gl.getLayer(id)!.type === "line" ? "line-opacity" : "fill-opacity", FULL[id] * strength);
  }
}

export const townLights = { shine, remove };
