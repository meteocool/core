import { get } from "svelte/store";
import { besideProduct, radarProducts } from "../stores";
import { fallsBehind } from "./observedProduct";
import type { ObservedProduct } from "./observedProduct";
import { besideFor } from "./sideBySide";

/** What the second map drew last, which it opens on again. */
let last: ObservedProduct | null = null;
besideProduct.subscribe((product) => { last = product ?? last; });

/** Open the second map beside the radar map, or put it away. */
export function toggleBeside(): void {
  const { chosen, scans } = get(radarProducts);
  besideProduct.update((open) => (open ? null : besideFor(chosen, last, (product) => !fallsBehind(product, scans))));
}
