/**
 * The storm archive's page (archive.html, at /archive and /archive/YYYY-MM-DD):
 * every day the archive keeps, on a calendar, a map of each day's lightning
 * and its strongest storms, and the way into the map at any of them.
 *
 * A page of its own, not the app: it draws its maps itself and loads none of
 * the app's map code, so a reader from a search lands on words and a picture
 * fast. Always dark. It does not install the app's service worker: a visitor
 * reading about last week's storms has not asked for the app offline; the
 * map installs it once a link opens it. Its words are its own too
 * (components/archive/text.ts), not the app's catalogues.
 */
import "../global.css";
import "../glass.css";
import { mount } from "svelte";
import { startSentry } from "../lib/sentry";
import { loadArchiveText } from "../components/archive/text";

if (import.meta.env.PROD) startSentry();

// The page's ground is night, whatever the reader's system says (src/glass.css keys on these).
document.documentElement.dataset.theme = "dark";
document.documentElement.dataset.chrome = "dark";

// The page's own chunk is fetched while the words load, not after them.
const page = import("../components/archive/ArchivePage.svelte");

const target = document.getElementById("archive-app");

const app = target
  ? Promise.all([page, loadArchiveText()]).then(([{ default: ArchivePage }]) => mount(ArchivePage, { target }))
  : null;

export default app;
