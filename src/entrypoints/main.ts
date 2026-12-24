import { screenshotRequested } from "../lib/screenshot";

// A screenshot is a page nobody looks at for long (lib/screenshot.ts): no
// service worker, no wakes, no position.
const screenshot = screenshotRequested(window.location.href);

import { registerServiceWorker } from "../lib/serviceWorker";
import { mount } from "svelte";
import { initNetworkStatus } from "../lib/networkStatus";
import { initRequestTiming } from "../lib/requestTiming";
import { initDegradedStatus } from "../lib/degradedStatus";
import { initConnectionStatus } from "../lib/connectionStatus";
import { initPageZoomGuard } from "../lib/pageZoom";
import { initWakeup } from "../lib/wakeup";
import { initRecovery } from "../lib/recovery";
import { registerPageHideCleanup } from "../lib/lifecycle";
import App from "../App.svelte";
import { i18nReady } from "../locale/i18n";
import { unsupportedBrowser } from "../lib/browserSupport";
import { linkPlacesView } from "../lib/urlState";
import { get } from "svelte/store";
import { chaseWatched } from "../lib/chase/watch";
import { requestGeolocation } from "../lib/geolocation";
import { placeSuggested } from "../lib/placeSearch";
import { enterFlightPage, followFlightPageHash, isFlightPageHash, showFlightPage } from "../lib/studio/flightPage";

// `#meteoair` makes this the flight's own page (lib/studio/flightPage.ts):
// settled before the app is made, and again whenever the hash changes its mind.
const flightPage = !screenshot && isFlightPageHash(window.location.hash);
if (flightPage) enterFlightPage();
followFlightPageHash(flightPage);

if (import.meta.env.PROD && !screenshot) registerServiceWorker();

initNetworkStatus();
initRequestTiming();
if (!screenshot) {
  // After initRequestTiming(): the first evaluation reads that rolling window.
  initDegradedStatus();
  // After initDegradedStatus() and initNetworkStatus(): the machine reads both verdicts.
  initConnectionStatus();
  initWakeup();
}
initPageZoomGuard();
initRecovery();
registerPageHideCleanup();

// Held until the chosen language's strings are in (src/locale/i18n.ts),
// so the first paint is not English for a moment before it switches. Not at
// all where the page has said the browser cannot run it (src/browserCheck.js).
const app = unsupportedBrowser ? null : i18nReady.then(() => mount(App, {
  target: document.body,
  props: {
    device: "web",
    postInitCb(layermanager) {
      // The flight's page asks nobody where they are: it is about the weather.
      if (flightPage) {
        void showFlightPage(layermanager);
        return;
      }
      if (!screenshot) {
        void requestGeolocation().then((result) => {
          // Marked either way, but flown to only when the link did not say
          // where to look. Otherwise a shared storm is on screen for the second
          // geolocation takes to answer, and then the map leaves it.
          // If the reader already pressed Locate me while startup was pending,
          // locate() owns the camera move and zoom.
          if (layermanager.isLocating()) return;
          // A chase team's link places the view as well: on the team.
          const placed = linkPlacesView() || get(chaseWatched)?.source === "link";
          if (!result.ok) {
            // All of Europe and no way to say where: the place search is one.
            if (!placed) placeSuggested.set(true);
            return;
          }
          layermanager.updateLocation(
            result.fix.lat,
            result.fix.lon,
            result.fix.accuracy,
            false,
            !placed,
          );
        });
      }
    },
  },
}));

export default app;
