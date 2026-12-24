/**
 * Studio's and the flight's strings in the reader's language.
 *
 * They are a third of all the strings and few readers open either, so every
 * language but English keeps them apart from its catalogue, in a chunk
 * fetched with the code that reads them and left out of the service worker's
 * precache (vite.config.ts). English has them in its catalogue, the fallback.
 */
import { addMessages } from "svelte-i18n";
import { chooseLocale } from "./choose";

const catalogues = import.meta.glob<Record<string, unknown>>("./studio/studio-text-*.json", { import: "default" });

/** Settles once they are in. Never rejects: without its chunk, Studio opens in English. */
export async function loadStudioText(): Promise<void> {
  const language = chooseLocale();
  const load = catalogues[`./studio/studio-text-${language}.json`];
  if (!load) return;
  try {
    addMessages(language, { studio: await load() } as Parameters<typeof addMessages>[1]);
  } catch { /* offline, or a tab older than the deploy */ }
}
