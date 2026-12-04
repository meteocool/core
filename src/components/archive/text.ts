/**
 * The archive page's words, and which language it speaks: a catalogue of its
 * own per language (locale/archive/archive-text-<lang>.json), added to
 * svelte-i18n under `archive_page.`. The page reads no other words, so it
 * sets svelte-i18n up itself and leaves the app's catalogues (locale/i18n.ts)
 * out: a reader from a search waits on none of them.
 *
 * English is in the page's own bundle: it stands in for anything not yet
 * translated, and for the whole page where the reader's language is slow or
 * will not load. The reader's language (locale/choose.ts) is a chunk of its
 * own, fetched by this page alone; the page waits for it a moment, as the
 * app does for its catalogue, and switches over if it lands later.
 *
 * svelte-i18n's locale is the reader's own variety of that language
 * (`formatLocale`: de-CH, en-GB), its words found under the language's: the
 * one locale the whole page writes its numbers and dates in, in its
 * sentences as in its figures.
 */
import { addMessages, init, locale } from "svelte-i18n";
import en from "../../locale/archive/archive-text-en.json";
import { chooseLocale, formatLocale } from "../../locale/choose";

type Catalogue = Record<string, string>;

const files = import.meta.glob<Catalogue>(
  ["../../locale/archive/archive-text-*.json", "!../../locale/archive/archive-text-en.json"],
  { import: "default" },
);

/** How long the first paint waits for the reader's language before going ahead in English. */
const READY_WAIT_MS = 1500;

addMessages("en", { archive_page: en });

locale.subscribe((tag) => {
  if (tag && typeof document !== "undefined") document.documentElement.lang = tag;
});

/** Settles once the page can speak: in the reader's language, or in English while that is on its way or will not come. */
export async function loadArchiveText(language: string = chooseLocale()): Promise<void> {
  const file = language === "en" ? undefined : files[`../../locale/archive/archive-text-${language}.json`];
  if (!file) {
    await init({ fallbackLocale: "en", initialLocale: formatLocale("en") });
    return;
  }
  const words = file().then((catalogue) => {
    addMessages(language, { archive_page: catalogue });
    return true;
  }, () => false);
  const inTime = await Promise.race([
    words,
    new Promise<false>((resolve) => { setTimeout(() => resolve(false), READY_WAIT_MS); }),
  ]);
  await init({ fallbackLocale: "en", initialLocale: formatLocale(inTime ? language : "en") });
  if (!inTime) {
    void words.then((landed) => {
      if (landed) void locale.set(formatLocale(language));
    });
  }
}
