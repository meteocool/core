/**
 * Where a storm's top is, for the view from the ground to point at.
 *
 * A storm is marked at the middle of the tile of sky it was listed in
 * (flight/marks.ts), and its highest cloud is rarely over that point. From
 * an aircraft the difference is nothing; from the ground, 30 km off, a label
 * at the tile's middle stands beside the tower it names, and says the
 * height of whatever echo is over the middle. So the echo is read in
 * columns round the mark, and the highest of them is the storm's top, and
 * where the label goes.
 */
import { destination } from "../flight/geo";
import { echoTop } from "../flight/marks";

/** How far round a mark its top is looked for, metres, and in how many steps each way: about a tile of the finer storms. */
const REACH_M = 7500;
const STEPS = 2;

export interface Top {
  lon: number;
  lat: number;
  /** True metres above the sea. */
  top: number;
}

/**
 * The highest echo top in the columns round a place: `echo` reads the
 * radar's field at a point. The middle column's own where several are as
 * high; null where there is no echo in any, which is also where the map
 * holds no volume there yet.
 */
export function highestTop(
  echo: (lon: number, lat: number, altitude: number) => number | null, lon: number, lat: number, reachM = REACH_M, steps = STEPS,
): Top | null {
  let best: Top | null = null;
  let nearest = Infinity;
  for (let row = -steps; row <= steps; row += 1) {
    const [, north] = destination(lon, lat, 0, (row * reachM) / steps);
    for (let column = -steps; column <= steps; column += 1) {
      const [east] = destination(lon, north, 90, (column * reachM) / steps);
      const top = echoTop((altitude) => echo(east, north, altitude));
      const off = Math.hypot(row, column);
      if (top === null || (best && (top < best.top || (top === best.top && off >= nearest)))) continue;
      best = { lon: east, lat: north, top };
      nearest = off;
    }
  }
  return best;
}
