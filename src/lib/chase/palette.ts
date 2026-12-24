/**
 * The eight colours a chase team and its members are drawn in.
 *
 * The chase API gives a team and each member an index 0 to 7 and no colour:
 * the colours are the clients', and every client has these eight in this
 * order, so a member is the same colour on every screen. They are Okabe and
 * Ito's eight, chosen to stay apart for a reader who cannot tell red from
 * green or blue from yellow. The black is last, as the least like a colour.
 *
 * A mark in one of them is drawn with a white edge (`CHASE_EDGE`): they sit
 * on radar echoes of every hue, and on a light or a dark map.
 */
export const CHASE_PALETTE = [
  "#E69F00", // 0 orange
  "#56B4E9", // 1 sky blue
  "#009E73", // 2 bluish green
  "#F0E442", // 3 yellow
  "#0072B2", // 4 blue
  "#D55E00", // 5 vermillion
  "#CC79A7", // 6 reddish purple
  "#000000", // 7 black
] as const;

/** The edge every mark in a palette colour is drawn with. */
export const CHASE_EDGE = "#FFFFFF";

/** The colour of an index; one out of range, or none, wraps round to one that is. */
export function chaseColour(index: number | null | undefined): string {
  const n = CHASE_PALETTE.length;
  const i = typeof index === "number" && Number.isFinite(index) ? Math.trunc(index) : 0;
  return CHASE_PALETTE[((i % n) + n) % n];
}
