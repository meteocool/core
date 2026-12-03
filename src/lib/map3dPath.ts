/**
 * The 3D map's own page, 3d.html: the same app as the root, opened on the 3D
 * view, under its own title and description so search can offer it beside
 * the flat map (worker/seo.ts). The app reads its path as a link to the 3D
 * map (lib/urlState.ts).
 *
 * Kept free of browser globals, so the Worker can import it.
 */
export const MAP_3D_PATH = "/3d.html";

/** The capability the 3D map's page opens on. */
export const MAP_3D_LAYER = "cells3d";

/** Whether `pathname` is the 3D map's page, by its file or its short names (which the Worker redirects, the dev server not). */
export function isMap3dPath(pathname: string): boolean {
  return pathname === MAP_3D_PATH || pathname === "/3d" || pathname === "/3d/";
}
