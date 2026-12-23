/**
 * The picture a shared link previews as: the map at the link's view, as a
 * wide card.
 *
 * One builder for both ends of a share. The Worker (worker/index.ts) puts it
 * in the OpenGraph tags a messenger reads when it unfurls the link; the share
 * dialog (components/ShareDialog.svelte) shows the same card to the sender
 * before they send it, so what they see is what the receiver will.
 *
 * Pure and free of DOM types: the Worker is checked without them.
 */

/** The card's size, which the OpenGraph tags state alongside it. */
export const PREVIEW_WIDTH = 1200;
export const PREVIEW_HEIGHT = 630;

/** A minute as a link writes it, UTC: `20261123T1405Z`. */
const MOMENT = /^\d{8}T\d{4}Z$/;

/**
 * The moment a link shows, as it writes it: a past window (`from`, `to`)
 * and the frame on screen (`t`). The card is drawn at it, so a link to a
 * past storm previews as that storm, not as the sky when it is unfurled.
 */
export interface PreviewMoment {
  from?: string | null;
  to?: string | null;
  t?: string | null;
}

/** The moment's part of the card's query: each value well-formed, a window only whole. */
function momentQuery({ from, to, t }: PreviewMoment): string {
  const parts: string[] = [];
  if (from && to && MOMENT.test(from) && MOMENT.test(to)) parts.push(`from=${from}`, `to=${to}`);
  if (t && MOMENT.test(t)) parts.push(`t=${t}`);
  return parts.map((part) => `&${part}`).join("");
}

/**
 * The card's path and query for a link's `latLonZ` ("lat,lon,zoom") and the
 * moment it shows; the default view's card, now, without either.
 *
 * latLonZ lands in a URL that is fetched and in an attribute in markup, so it
 * is encoded rather than interpolated raw. Commas are left literal: that is
 * the shape the preview endpoint has always been sent. The moment's values
 * are passed only in their one spelling, which needs no encoding.
 */
export function previewPath(latLonZ: string | null, moment: PreviewMoment = {}): string {
  const encoded = latLonZ ? encodeURIComponent(latLonZ).replaceAll("%2C", ",") : null;
  return `/v3/preview/og.png?aspectRatio=wide&frame=true&${encoded ? `latLonZ=${encoded}` : "default"}${momentQuery(moment)}`;
}

/** The flight page a flight's link opens (src/lib/studio/flightLink.ts), whose card is the flight's. */
const FLIGHT_PAGE = /\/meteoair\.html$/;

/**
 * The card for a share link, by the view and the moment the link opens on;
 * a flight's link by where and when it takes off, as the Worker unfurls it.
 */
export function previewPathFor(link: string): string {
  const { pathname, searchParams } = new URL(link);
  return (FLIGHT_PAGE.test(pathname) && flightPreviewPathOf(searchParams)) || previewPathOf(searchParams);
}

/** How near a flight's card stands over its start: the storms round it, a few hundred kilometres across. */
const FLIGHT_ZOOM = 7;
/** How much radar before a flight's past scan its card's window holds, seconds. */
const FLIGHT_WINDOW_S = 3600;

/**
 * The card for a flight's link (`fly=lat,lon`, and `at=` for a past scan,
 * as src/lib/studio/flightLink.ts writes them): the radar round where it
 * starts, at that scan where it names one. Null for a link that names
 * nowhere a flight can start.
 */
export function flightPreviewPathOf(params: URLSearchParams): string | null {
  const at = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec((params.get("fly") ?? "").trim());
  if (!at) return null;
  const [lat, lon] = [Number(at[1]), Number(at[2])];
  if (!(Math.abs(lat) <= 85 && Math.abs(lon) <= 180)) return null;
  const view = `${lat.toFixed(4)},${lon.toFixed(4)},${FLIGHT_ZOOM}`;
  const moment = Date.parse((params.get("at") ?? "").trim());
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/i.test((params.get("at") ?? "").trim()) || !Number.isFinite(moment)) return previewPath(view);
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").slice(0, 13) + "Z";
  return previewPath(view, { from: stamp(moment - FLIGHT_WINDOW_S * 1000), to: stamp(moment), t: stamp(moment) });
}

/** The card for a link's query: what the Worker reads off the page's own address. */
export function previewPathOf(params: URLSearchParams): string {
  return previewPath(params.get("latLonZ"), { from: params.get("from"), to: params.get("to"), t: params.get("t") });
}
