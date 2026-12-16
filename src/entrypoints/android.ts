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
import { DeviceDetect as dd } from "../lib/DeviceDetect";
import { requestNativeSettings } from "../lib/nativeBridge";
import { enterFlightPage, followFlightPageHash, isFlightPageHash, showFlightPage } from "../lib/studio/flightPage";

// `#meteoair` makes this the flight's own page in the app as on the web (lib/studio/flightPage.ts):
// settled before the app is made, and again whenever the hash changes its mind.
const flightPage = isFlightPageHash(window.location.hash);
if (flightPage) enterFlightPage();
followFlightPageHash(flightPage);

initNetworkStatus();
initRequestTiming();
// After initRequestTiming(): the first evaluation reads that rolling window.
initDegradedStatus();
// After initDegradedStatus() and initNetworkStatus(): the machine reads both verdicts.
initConnectionStatus();
initPageZoomGuard();
initWakeup();
initRecovery();
registerPageHideCleanup();

// Held until the chosen language's strings are in (src/locale/i18n.ts),
// so the first paint is not English for a moment before it switches. Not at
// all where the page has said the browser cannot run it (src/browserCheck.js).
const app = unsupportedBrowser ? null : i18nReady.then(() => mount(App, {
  target: document.body,
  props: {
    device: "android",
    postInitCb(layermanager) {
      if (dd.isAndroid()) requestNativeSettings();
      if (flightPage) void showFlightPage(layermanager);
    },
  },
}));

export default app;

registerServiceWorker();
