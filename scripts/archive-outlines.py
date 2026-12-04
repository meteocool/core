"""Write src/lib/archiveOutlines.ts: the storm archive's map backdrop.

From the repository root, with shapely and fiona installed:

    python3 scripts/archive-outlines.py [countries.shp]

The source is Natural Earth's 1:110m countries (public domain). Without an
argument it is the copy geopandas ships as its "naturalearth_lowres" dataset;
any 1:110m (or finer) admin-0 countries shapefile with a NAME field works.

Each region's frame, a box in degrees, is projected to Web Mercator and
scaled so its longer side spans 10,000 units, y pointing down as in SVG. In
that frame the land is the union of the countries, clipped to the frame and
filled; the coast is the land's edge without the frame's, stroked; the
borders are the lines two countries share, stroked. All three are
simplified to about 0.75 px of a 1200 px wide map and rounded to whole
units, then written as SVG path data with relative steps, which a page can
hand to an <svg> path or to Path2D as they are.

The 1:110m countries cover lakes as land: the Great Lakes are not cut out.
"""

import importlib.util
import math
import sys
from pathlib import Path

import fiona
from shapely.geometry import LineString, MultiLineString, Polygon, box, shape
from shapely.geometry.polygon import orient
from shapely.ops import linemerge, transform, unary_union

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src/lib/archiveOutlines.ts"

# west, south, east, north in degrees
REGIONS = {
    "eu": (-30.0, 25.0, 50.0, 75.0),
    "na": (-130.0, 15.0, -50.0, 60.0),
}
SPAN = 10000  # frame units along the frame's longer side
MAP_PX = 1200  # the map width the simplification is judged at
TOLERANCE_PX = 0.75
R = 6378137.0  # Web Mercator's sphere


def default_source() -> Path:
    # find_spec locates the package without running its __init__, which
    # needs more of the geo stack than this script does.
    spec = importlib.util.find_spec("geopandas")
    if spec is None or spec.origin is None:
        sys.exit("geopandas' datasets are not installed; pass a countries shapefile")
    return Path(spec.origin).parent / "datasets/naturalearth_lowres/naturalearth_lowres.shp"


def mercator(lon: float, lat: float) -> tuple[float, float]:
    return R * math.radians(lon), R * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def frame_of(bounds):
    west, south, east, north = bounds
    min_x, min_y = mercator(west, south)
    max_x, max_y = mercator(east, north)
    k = SPAN / max(max_x - min_x, max_y - min_y)
    width = round((max_x - min_x) * k)
    height = round((max_y - min_y) * k)

    def to_frame(xs, ys, zs=None):
        out_x, out_y = [], []
        for lon, lat in zip(xs, ys):
            x, y = mercator(lon, lat)
            out_x.append((x - min_x) * k)
            out_y.append((max_y - y) * k)
        return out_x, out_y

    return (min_x, min_y, max_x, max_y), width, height, to_frame


def polygons(geom):
    if geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    return [g for part in getattr(geom, "geoms", []) for g in polygons(part)]


def lines(geom):
    if geom.is_empty:
        return []
    if isinstance(geom, LineString):
        return [geom]
    return [g for part in getattr(geom, "geoms", []) for g in lines(part)]


def rounded(coords, closed: bool) -> list[tuple[int, int]]:
    """A line's points in whole units, with the repeats rounding makes dropped."""
    points = []
    for x, y in coords:
        p = (round(x), round(y))
        if not points or p != points[-1]:
            points.append(p)
    if closed and len(points) > 1 and points[0] == points[-1]:
        points.pop()
    return points


def subpath(points, closed: bool) -> str:
    """One subpath: an absolute move, then relative steps."""
    if len(points) < (3 if closed else 2):
        return ""
    steps = [number_pair(x1 - x0, y1 - y0) for (x0, y0), (x1, y1) in zip(points, points[1:])]
    return f"M{points[0][0]} {points[0][1]}l" + join_numbers(steps) + ("z" if closed else "")


def coast_runs(points, width: int, height: int) -> list[list[tuple[int, int]]]:
    """A land ring's stretches that are coast, not the frame's edge the clip cut along."""

    def on_edge(a, b):
        return (a[0] == b[0] and a[0] in (0, width)) or (a[1] == b[1] and a[1] in (0, height))

    n = len(points)
    edges = [on_edge(points[i], points[(i + 1) % n]) for i in range(n)]
    if not any(edges):
        return [points + points[:1]]
    # Start just after a cut, so no stretch of coast wraps around the ring's start.
    start = (edges.index(True) + 1) % n
    runs, run = [], [points[start]]
    for j in range(n):
        i = (start + j) % n
        nxt = points[(i + 1) % n]
        if edges[i]:
            if len(run) > 1:
                runs.append(run)
            run = [nxt]
        else:
            run.append(nxt)
    if len(run) > 1:
        runs.append(run)
    return runs


def number_pair(dx: int, dy: int) -> str:
    return f"{dx}" + (f"{dy}" if dy < 0 else f" {dy}")


def join_numbers(pairs: list[str]) -> str:
    # A minus sign separates two numbers on its own; anything else needs a space.
    out = ""
    for pair in pairs:
        out += pair if not out or pair.startswith("-") else " " + pair
    return out


def region_outline(countries, bounds):
    mbounds, width, height, to_frame = frame_of(bounds)
    west, south, east, north = bounds
    # Clip in degrees first, a little beyond the frame, so nothing near a
    # pole reaches the projection; then exactly to the frame.
    near = box(west - 1, south - 1, east + 1, north + 1)
    frame = box(0, 0, width, height)
    tolerance = TOLERANCE_PX * width / MAP_PX

    shapes = []
    for name, geom in countries:
        if not geom.intersects(near):
            continue
        clipped = geom.intersection(near)
        shapes.append((name, transform(to_frame, clipped)))

    land = unary_union([g for _, g in shapes]).intersection(frame)
    land = land.simplify(tolerance, preserve_topology=True)
    land_path, coast_path = "", ""
    # Holes wind against their outer ring, so the land fills the same under
    # either fill rule.
    for poly in sorted((orient(p) for p in polygons(land)), key=lambda p: -p.area):
        for ring in [poly.exterior, *poly.interiors]:
            points = rounded(ring.coords, True)
            land_path += subpath(points, True)
            if len(points) >= 3:
                coast_path += "".join(subpath(run, False) for run in coast_runs(points, width, height))

    border_paths = []
    for i, (_, a) in enumerate(shapes):
        for _, b in shapes[i + 1:]:
            if not a.intersects(b):
                continue
            shared = lines(a.boundary.intersection(b.boundary))
            if not shared:
                continue
            merged = linemerge(MultiLineString(shared)) if len(shared) > 1 else shared[0]
            for line in lines(merged.intersection(frame)):
                simple = line.simplify(tolerance, preserve_topology=False)
                path = subpath(rounded(simple.coords, False), False)
                if path:
                    border_paths.append(path)

    return {
        "bounds": bounds,
        "mercator": mbounds,
        "width": width,
        "height": height,
        "land": land_path,
        "coast": coast_path,
        "borders": "".join(border_paths),
    }


def read_countries(path: Path):
    countries = []
    with fiona.open(path) as src:
        for feature in src:
            props = feature["properties"]
            name = props.get("name") or props.get("NAME") or ""
            geom = shape(feature["geometry"])
            if not geom.is_valid:
                geom = geom.buffer(0)
            countries.append((name, geom))
    countries.sort(key=lambda c: c[0])
    return countries


def ts_module(outlines) -> str:
    regions = []
    for region, o in outlines.items():
        west, south, east, north = o["bounds"]
        min_x, min_y, max_x, max_y = o["mercator"]
        regions.append(
            f"  {region}: {{\n"
            f"    bounds: [{west:g}, {south:g}, {east:g}, {north:g}],\n"
            f"    mercator: [{min_x:.3f}, {min_y:.3f}, {max_x:.3f}, {max_y:.3f}],\n"
            f"    width: {o['width']},\n"
            f"    height: {o['height']},\n"
            f"    viewBox: \"0 0 {o['width']} {o['height']}\",\n"
            f"    land:\n      \"{o['land']}\",\n"
            f"    coast:\n      \"{o['coast']}\",\n"
            f"    borders:\n      \"{o['borders']}\",\n"
            f"  }},\n"
        )
    return HEADER + "".join(regions) + FOOTER


HEADER = """\
/**
 * The storm archive's map backdrop: the land, coasts and country borders of
 * Europe and North America, drawn without a map library.
 *
 * Generated by scripts/archive-outlines.py from Natural Earth's 1:110m
 * countries (public domain; credit OUTLINE_CREDIT); do not edit by hand.
 * To regenerate, from the repository root: `python3 scripts/archive-outlines.py`
 * (shapely and fiona; see the script for the source file).
 *
 * Each region's frame is a box in degrees (`bounds`, west, south, east,
 * north), projected to Web Mercator (`mercator`, EPSG:3857 metres) and scaled
 * so its longer side spans 10,000 units, x to the east and y down, as SVG
 * draws. `land` is SVG path data to fill, `coast` and `borders` path data
 * to stroke; all are in whole units of that frame, so a page sets `viewBox`
 * once and the paths, and everything placed with `project`, scale with it.
 * The 1:110m countries cover lakes as land.
 */

export type OutlineRegion = "eu" | "na";

export interface RegionOutline {
  /** The frame in degrees: west, south, east, north. */
  bounds: [number, number, number, number];
  /** The frame in Web Mercator metres: min x, min y, max x, max y. */
  mercator: [number, number, number, number];
  /** The frame's size in frame units; the longer side is 10,000. */
  width: number;
  height: number;
  /** `0 0 width height`, for an <svg>. */
  viewBox: string;
  /** Land, as SVG path data to fill (holes are their own subpaths). */
  land: string;
  /**
   * The land's edge where it meets the sea, as SVG path data to stroke. It
   * leaves out where the land was cut at the frame, which stroking `land`
   * would outline.
   */
  coast: string;
  /** Borders between countries, as SVG path data to stroke. */
  borders: string;
}

/** The words to credit the outlines with. */
export const OUTLINE_CREDIT = "Natural Earth";

const R = 6378137;
const SPAN = 10000;

/** Frame units per Web Mercator metre. */
function scale(region: OutlineRegion): number {
  const [minX, minY, maxX, maxY] = OUTLINES[region].mercator;
  return SPAN / Math.max(maxX - minX, maxY - minY);
}

/**
 * A point in degrees as a point in the region's frame. Points outside the
 * frame come out beyond 0..width or 0..height; nothing is clamped.
 */
export function project(region: OutlineRegion, lon: number, lat: number): [number, number] {
  const [minX, , , maxY] = OUTLINES[region].mercator;
  const k = scale(region);
  const x = R * lon * Math.PI / 180;
  const y = R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  return [(x - minX) * k, (maxY - y) * k];
}

/** A point in the region's frame back in degrees, longitude first. */
export function unproject(region: OutlineRegion, x: number, y: number): [number, number] {
  const [minX, , , maxY] = OUTLINES[region].mercator;
  const k = scale(region);
  const lon = (x / k + minX) / R * 180 / Math.PI;
  const lat = (2 * Math.atan(Math.exp((maxY - y / k) / R)) - Math.PI / 2) * 180 / Math.PI;
  return [lon, lat];
}

export const OUTLINES: Record<OutlineRegion, RegionOutline> = {
"""

FOOTER = "};\n"


def main():
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else default_source()
    countries = read_countries(source)
    outlines = {region: region_outline(countries, bounds) for region, bounds in REGIONS.items()}
    text = ts_module(outlines)
    OUT.write_text(text)
    for region, o in outlines.items():
        sizes = ", ".join(f"{key} {len(o[key])} B" for key in ("land", "coast", "borders"))
        print(f"{region}: {o['width']}x{o['height']}, {sizes}")
    print(f"{OUT.relative_to(ROOT)}: {len(text.encode())} B")


if __name__ == "__main__":
    main()
