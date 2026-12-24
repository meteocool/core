/**
 * Which language the frontend speaks: the browser's (in the apps, the web
 * view's, which is the phone's system language).
 *
 * Its preference list is read in order and the first language we have wins,
 * so a reader with de-AT ahead of en-GB gets German. English otherwise.
 * `?lang=de` on the URL overrides it, for links and for checking a
 * translation without changing the system language.
 *
 * Pure but for the defaults, which read the page: the tests hand it the
 * sources.
 */
export const LOCALES = [
  "en", "de", "fr", "it", "es", "pl", "nl", "cs", "sk", "hu", "ro", "lt", "et", "hr", "da", "fi", "sv", "nb", "is",
] as const;
export type AppLocale = (typeof LOCALES)[number];

/** The URL parameter that overrides the browser's language. */
export const LANG_KEY = "lang";

/**
 * Norwegian is written in Bokmål here. Older systems say "no" for it, and a
 * reader set to Nynorsk reads Bokmål far more easily than English.
 */
const ALIASES: Record<string, AppLocale> = { no: "nb", nn: "nb" };

/** "de-AT", "de_DE", "DE" -> "de"; null for a language we do not have. */
export function normaliseLocale(tag: string | null | undefined): AppLocale | null {
  const subtag = String(tag ?? "").trim().toLowerCase().split(/[-_]/)[0];
  const language = ALIASES[subtag] ?? subtag;
  return (LOCALES as readonly string[]).includes(language) ? (language as AppLocale) : null;
}

interface Sources {
  /** `?lang=` on the page URL. */
  url?: string | null;
  /** The browser's preference list. */
  browser?: readonly string[];
}

function pageSources(): Sources {
  let url: string | null = null;
  try {
    url = new URL(window.location.href).searchParams.get(LANG_KEY);
  } catch { /* no location: not a page */ }
  const browser = typeof navigator === "undefined"
    ? []
    : (navigator.languages?.length ? navigator.languages : [navigator.language]);
  return { url, browser };
}

export function chooseLocale(sources: Sources = pageSources()): AppLocale {
  return normaliseLocale(sources.url)
    ?? (sources.browser ?? []).map(normaliseLocale).find((l): l is AppLocale => l !== null)
    ?? "en";
}

/**
 * The locale numbers and dates are written in: the browser's own variety of
 * the page's language where it has one (en-GB for a British reader of the
 * English page, with its 24-hour clock), else the page's language. Where a
 * page's words are set in it too, the numbers in its sentences read as those
 * in its figures do (13'497 for de-CH in both, never 13.497 in one).
 */
export function formatLocale(language: string, browser: readonly string[] = pageSources().browser ?? []): string {
  const want = language.toLowerCase().split("-")[0];
  const match = browser.find((tag) => tag && tag.toLowerCase().split(/[-_]/)[0] === want);
  if (!match) return language;
  try {
    return Intl.getCanonicalLocales(match.replace(/_/g, "-"))[0] ?? language;
  } catch {
    return language;
  }
}
