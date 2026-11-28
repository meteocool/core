/**
 * The interface the native apps drive the web app through.
 *
 * These globals are a public API: shipped iOS and Android builds call them by
 * name, so a rename here breaks installs already in the wild. Declared in one
 * place, the contract is type-checked instead of hidden behind
 * `(window as any)` casts.
 *
 * Callers, for reference:
 *   ios/meteocool/ViewController.swift, lib/WebSettings.swift
 *   android/app/src/main/java/com/meteocool/ui/map/WebFragment.kt
 */
import type { LayerManager } from "./LayerManager";
import type Settings from "./Settings";

/** The message names the web app posts to the native hosts. */
export type NativeMessage =
  | "requestSettings"
  | "layerSwitcherOpened"
  | "layerSwitcherClosed"
  | "detailSheetExpanded"
  | "detailSheetCollapsed"
  | "drawerOpened"
  | "drawerClosed"
  | "hideControls"
  | "showControls"
  | "impactLight"
  | "impactMedium"
  /** The flight game came up, and went: an app that says it can (`NativeCapabilities.flight`) turns to landscape and puts its bars away meanwhile. */
  | "flightEntered"
  | "flightLeft"
  /** The app's layers button wears the "new" bubble, or puts it away (lib/whatsNew.ts): on every page load, and on every change. */
  | "layerSwitcherNew"
  | "layerSwitcherNotNew"
  /** A link to send, as `share:` and the JSON of a `NativeShare`; see lib/share.ts. */
  | `share:${string}`;

/** The old name, from when only iOS was told. */
export type IosMessage = NativeMessage;

/**
 * What the host can do for the page, declared by the host before the page
 * loads (a document-start script on iOS). Absent in a browser and in builds
 * that predate the feature, so every field is optional and false when missing.
 */
export interface NativeCapabilities {
  /** Presents the system share sheet for a `share:` message. */
  share?: boolean;
  /** Turns to landscape, its bars and buttons away, between `flightEntered` and `flightLeft`; see lib/sideways.ts. */
  flight?: boolean;
  /** Plays a page's video in place; an iOS web view without it plays every video full screen. */
  inlineVideo?: boolean;
}

/**
 * What a `share:` message carries: the link, its title for the sheet's header
 * and a mail's subject, and where on the page the control asking for it is,
 * in CSS pixels from the viewport's corner, for the popover an iPad hangs
 * from it. The rect is optional; without it the sheet hangs from the middle.
 */
export interface NativeShare {
  url: string;
  title: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/** The JS interface the Android host injects under the name `Android`. */
export interface AndroidBridge {
  requestSettings(): void;
  /**
   * The same messages iOS gets on `scriptHandler`. Only Android 4.0 and later
   * define it, so callers must check it exists.
   */
  postMessage?(message: NativeMessage): void;
}

declare global {
  interface Window {
    /** The layer manager. The apps call window.lm.updateLocation(...). */
    lm: LayerManager;

    /** Settings. The apps call window.settings.injectSettings({...}). */
    settings: Settings;

    /** Called by both apps when the app returns to the foreground. */
    enterForeground?: () => void;

    /**
     * Called by iOS when the app leaves the foreground. Defined inside
     * NowcastPlayback's onMount, so it does not exist until that component
     * mounts; an early call from the host is a no-op.
     */
    leaveForeground?: () => void;

    /** Opens the layer switcher. Defined by McLayerSwitcher. */
    openLayerswitcher?: () => void;

    /** What the host can do for the page; see `NativeCapabilities`. */
    nativeCapabilities?: NativeCapabilities;

    /**
     * The link to what is on screen, for a share the host starts itself: iOS
     * offers one when the reader takes a screenshot. Null before the map is
     * up. Defined by lib/share.ts.
     */
    shareLink?: () => { url: string; title: string } | null;

    /** Present only inside the iOS webview. */
    webkit?: {
      messageHandlers: {
        scriptHandler: { postMessage(message: NativeMessage): void };
      };
    };

    /** Debugging handles, attached for use from the console. */
    ll?: unknown;
    radar?: unknown;
    slr?: unknown;
    tc?: unknown;
    pu?: unknown;
  }

  /** Injected by the Android host; absent everywhere else. */
  const Android: AndroidBridge | undefined;
}

/** The Android bridge, if the host injected one: `Android?.` alone throws where it did not. */
const androidBridge = (): AndroidBridge | undefined => (typeof Android === "undefined" ? undefined : Android);

/**
 * Call into the Android host. A Java exception on its side comes back as a
 * thrown "Java exception was raised during method invocation", which is the
 * app's fault and not the page's: it is reported, and the page goes on.
 */
function callAndroid(call: () => void): void {
  try {
    call();
  } catch (error) {
    console.error(error);
  }
}

/**
 * Tell whichever native host the page runs in. A no-op in a browser, and on
 * Android builds older than 4.0, whose bridge only has requestSettings().
 */
export function postToNative(message: NativeMessage): void {
  if (typeof window !== "undefined" && window.webkit?.messageHandlers?.scriptHandler) {
    window.webkit.messageHandlers.scriptHandler.postMessage(message);
    return;
  }
  const android = androidBridge();
  if (typeof android?.postMessage === "function") callAndroid(() => android.postMessage!(message));
}

/**
 * Ask the host for the reader's settings, which it answers through
 * `window.settings.injectSettings`.
 *
 * The last thing App.svelte's setup does, so a throw here failed the whole
 * mount: the Java side of `requestSettings` throws now and then, and the
 * Android page opened in a browser has no bridge to call at all.
 */
export function requestNativeSettings(): void {
  if (typeof window !== "undefined" && window.webkit?.messageHandlers?.scriptHandler) {
    window.webkit.messageHandlers.scriptHandler.postMessage("requestSettings");
    return;
  }
  const android = androidBridge();
  if (typeof android?.requestSettings === "function") callAndroid(() => android.requestSettings());
}

let openDrawers = 0;

/**
 * Marks a drawer or panel as open over the map until the returned function is
 * called: a storm's sheet or corner panel, the model comparison, About,
 * Settings. The host hears `drawerOpened` when the first one opens and
 * `drawerClosed` when the last one goes, so a panel opened over a sheet does
 * not bring the buttons back when it closes.
 *
 * The native buttons float in the map's top corner, where the corner panel
 * sits on a wide screen and where a sheet pulled up reaches on a phone; CSS
 * cannot move them. Android hides them on this; iOS, which keys off
 * `detailSheetExpanded`, ignores it (see `hideNativeControls`). Releasing
 * twice is harmless.
 */
export function holdNativeChrome(): () => void {
  openDrawers += 1;
  if (openDrawers === 1) postToNative("drawerOpened");
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    openDrawers -= 1;
    if (openDrawers === 0) postToNative("drawerClosed");
  };
}

let hidingControls = 0;

/**
 * Hides the apps' floating buttons, and on iOS the logo, until the returned
 * function is called: for a popup the page places where they float, which
 * it cannot see (the radar product menu, the long-press menu).
 *
 * iOS hears `hideControls` when the first one opens and `showControls` when
 * the last one goes; builds from before it ignore both. Android hears a
 * drawer (`holdNativeChrome`), which it already hides its buttons for.
 * Releasing twice is harmless.
 */
export function hideNativeControls(): () => void {
  const releaseChrome = holdNativeChrome();
  hidingControls += 1;
  if (hidingControls === 1) postToNative("hideControls");
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    releaseChrome();
    hidingControls -= 1;
    if (hidingControls === 0) postToNative("showControls");
  };
}
