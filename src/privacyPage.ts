import { chooseLocale } from "./locale/choose";

/**
 * privacy.html is the one address the apps and the map link to, and the
 * English text. A reader of another language is sent on to its page
 * (privacy/<language>.html); `?lang=en`, the language list's own link, stays.
 */
const locale = chooseLocale();
if (locale !== "en") window.location.replace(`/privacy/${locale}.html`);
