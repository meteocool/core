/**
 * Reading one storm's volume at the voxels of another of a different size,
 * for the strip round a cloud where its neighbour is coarser or finer
 * (`widen` in cellVolumeLayer.ts).
 *
 * A strip is up to a few hundred thousand voxels, worked out on the main
 * thread as storms come in ahead of a flight, so the loop below makes
 * nothing for the garbage collector: written with a small array for each
 * voxel's corners, it held a warm phone's picture for a tenth of a second.
 */

/** Places along one axis of a strip: where each goes, the voxel below it in the volume read, and how far on from that it is, 0 to 1. */
export interface StripPlaces {
  count: number;
  place: Int32Array;
  low: Int32Array;
  share: Float64Array;
}

/** Room for the places of a strip `most` long. */
export const stripPlaces = (most: number): StripPlaces => ({
  count: 0, place: new Int32Array(most), low: new Int32Array(most), share: new Float64Array(most),
});

/**
 * Two bytes a voxel of `from`, blended between its voxels at each place of
 * the strip `xs` by `ys` on one layer, into a layer of `into`. `fromLayer`
 * and `intoLayer` are the layers' first voxels; `fromWidth` and `intoWidth`
 * their rows, in voxels.
 */
export function blendLayer(
  into: Uint8Array, intoLayer: number, intoWidth: number, from: Uint8Array, fromLayer: number, fromWidth: number, xs: StripPlaces, ys: StripPlaces,
): void {
  const below = 2 * fromWidth;
  for (let j = 0; j < ys.count; j += 1) {
    const north = ys.share[j];
    const fromRow = fromLayer + ys.low[j] * fromWidth;
    const intoRow = intoLayer + ys.place[j] * intoWidth;
    for (let i = 0; i < xs.count; i += 1) {
      const at = 2 * (fromRow + xs.low[i]);
      const a = from[at];
      const b = from[at + 2];
      const c = from[at + below];
      const d = from[at + below + 2];
      const e = from[at + 1];
      const f = from[at + 3];
      const g = from[at + below + 1];
      const h = from[at + below + 3];
      // No echo at any corner is none between them, as in most of a strip; `into` begins empty.
      if ((a | b | c | d | e | f | g | h) === 0) continue;
      const east = xs.share[i];
      const to = 2 * (intoRow + xs.place[i]);
      const south = a + (b - a) * east;
      into[to] = south + (c + (d - c) * east - south) * north;
      const other = e + (f - e) * east;
      into[to + 1] = other + (g + (h - g) * east - other) * north;
    }
  }
}
