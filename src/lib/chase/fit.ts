/** Where something stands on the map, in pixels from the map's corner. */
export interface MapBox {
  right: number;
  bottom: number;
}

/** What the map's buttons take at its right edge, and the player's tray at its foot. */
const BUTTONS_PX = 80;
const TRAY_PX = 200;
/** The gap to what the team is fitted beside or under. */
const GAP_PX = 40;
/** The least width beside the card that is worth fitting a team into. */
const LEAST_WIDTH = 240;
/** The least height left under the card, however far down it goes. */
const LEAST_HEIGHT = 120;

/**
 * The padding that keeps a team clear of what stands on the map: top, right,
 * bottom and left. Beside the team's card where there is width for it; on an
 * upright tablet or half a split map, where the card stands beside the tool
 * rail and little is left, under the card and beside the rail (`rail`, null
 * with none). On a small screen the card is a strip at the top.
 */
export function teamPadding(
  [width, height]: readonly [number, number], card: MapBox | null, rail: MapBox | null, small: boolean,
): [number, number, number, number] {
  if (small || !card) return [130, 70, TRAY_PX, GAP_PX];
  if (width - card.right - GAP_PX - BUTTONS_PX >= LEAST_WIDTH) return [90, BUTTONS_PX, TRAY_PX, card.right + GAP_PX];
  const top = Math.min(card.bottom + GAP_PX, height - TRAY_PX - LEAST_HEIGHT);
  return [top, BUTTONS_PX, TRAY_PX, (rail?.right ?? 0) + GAP_PX];
}
