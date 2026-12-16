import { cleanupConnectionStatus } from "./connectionStatus";
import { cleanupDegradedStatus } from "./degradedStatus";
import { cleanupNetworkStatus } from "./networkStatus";
import { cleanupPageZoomGuard } from "./pageZoom";
import { cleanupRecovery } from "./recovery";
import { cleanupRequestTiming } from "./requestTiming";
import { cleanupWakeup } from "./wakeup";

/**
 * Tear down page-level monitoring only when the document is truly unloading.
 *
 * A persisted `pagehide` puts the document into the browser's back-forward
 * cache with its JS state intact; cleaning up there strips the `pageshow`
 * and connectivity listeners needed once the user navigates Back.
 */
export function registerPageHideCleanup(): () => void {
  if (typeof window === "undefined") return () => undefined;
  const target = window;
  const onPageHide = (event: PageTransitionEvent) => {
    if (event.persisted) return;
    cleanupNetworkStatus();
    cleanupRequestTiming();
    cleanupDegradedStatus();
    cleanupConnectionStatus();
    cleanupPageZoomGuard();
    cleanupWakeup();
    cleanupRecovery();
  };
  target.addEventListener("pagehide", onPageHide);
  return () => target.removeEventListener("pagehide", onPageHide);
}
