/**
 * The place a view from the ground is asked for, and that place made coarse.
 *
 * The reader's own position is theirs. The view needs it exactly, to stand
 * them on their own ground, and keeps it only for as long as it is up, in
 * the page's memory: it is in no link, no storage and no request. Whatever
 * of the view is put where it could be read later (the 3D map's camera as
 * the view comes up and goes away, which the address follows) is told the
 * middle of the tenth of a degree the place is in, some kilometres off. A
 * point picked on the map is treated the same: the view cannot tell whose it is.
 *
 * Nothing is imported here: the app's own code asks for the view through
 * this (request.ts), and the rest of it loads only once it is up.
 */

/** A place to stand: degrees. */
export interface Spot {
  lon: number;
  lat: number;
}

/** The side of the cell a place is made coarse to, degrees: about 11 km north to south, and 7 across in the middle of Europe. */
export const COARSE_DEG = 0.1;

/** The middle of the cell a place is in. */
export function coarse({ lon, lat }: Spot, cell = COARSE_DEG): Spot {
  const middle = (degrees: number) => Number(((Math.floor(degrees / cell) + 0.5) * cell).toFixed(6));
  return { lon: middle(lon), lat: middle(lat) };
}
