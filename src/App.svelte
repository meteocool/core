<script lang="ts">
// The libraries' stylesheets, first, under everything of ours (see the file).
import "./vendor.css";
import { onDestroy, tick } from "svelte";
import { derived, get } from "svelte/store";
// The catalogues and the language in use, set up before anything renders.
import "./locale/i18n";
import { loadStudioText } from "./locale/studio";
import { _, locale } from "svelte-i18n";

import { io } from "socket.io-client";
import type { Socket } from "socket.io-client";
import { fromLonLat, toLonLat, transformExtent } from "ol/proj";
import Point from "ol/geom/Point";
import Map from "./components/Map.svelte";
import MapLoading from "./components/MapLoading.svelte";
import Lazy from "./components/Lazy.svelte";
import Guide3D from "./components/Guide3D.svelte";
import BackFrom3D from "./components/BackFrom3D.svelte";
import PeelSlider from "./components/PeelSlider.svelte";
import { DEFAULT_CLOUD_STYLE, mapStyleOf } from "./lib/cloudStyle";
import { FEATURES } from "./features";
import {
  FLIGHT_BASEMAP, STUDIO_BASEMAP, flightPlanAsked, flightReplan, flightRequest, studioFlightOnly, studioFlying, studioOpen, tourRequest,
} from "./lib/studio/store";
import { closeStudio, openFlightPlan, openStudio, studioOffered } from "./lib/studio/session";
import { canWatchSky, skywatchRequest, watchSkyHere } from "./lib/studio/skywatch/request";
import Logo from "./components/Logo.svelte";
import NowcastPlayback from "./components/NowcastPlayback.svelte";
import ArchiveFrame from "./components/ArchiveFrame.svelte";
import BottomToolbar from "./components/BottomToolbar.svelte";
import ToolRail from "./components/ToolRail.svelte";
import ValueReadout from "./components/ValueReadout.svelte";

import RadarCapability from "./caps/RadarCapability";

import { INSPECT_MARK_PX, LayerManager } from "./lib/LayerManager";
import { capabilityEnabled } from "./caps/enabled";
import { progress } from "./lib/progress";
import Settings from "./lib/Settings";
import type { SettingValue } from "./lib/Settings";
import { resolveBaseLayer as resolveSettingBaseLayer } from "./lib/baseLayers";

import { tileRefreshSignal } from "./stores";
import type { StormMarkToggle } from "./stores";
import {
  bottomToolbarMode,
  colorSchemeDark,
  cellLayerVisible, hiddenStormMarks, cells3dFailed, cells3dLoading, cells3dVisible, cloudStyle, cycloneLayerVisible, lastFocus, observedProduct,
  layerswitcherVisible,
  capLatestObservation, capTimeIndicator, cutRotationDeg, stormDetails,
  lightningLayerVisible, logoStyle,
  mapBaseLayer, mapExtent4326, modelCompareAt, networkStatus, playbackRunning, browsingFrames, precacheForecast, radarColormap, radarCrossfade,
  radarColorScheme, selectedStorm, sharedActiveCap, smallScreen, snowLayerVisible, terrain3dVisible,
  toolbarVisible, fullResolution3d, unit, playbackFromStart, sectionSync, radarExplainerOpen, radarInfoOpen, unavailableRadarInfo, meetYouCoolOpen,
  shareDialog,
  mapView, satelliteInfoOpen, siteMarksVisible, siteMode, srvManualMotion, zoomlevel, stationChoice, stationLayerVisible, selectedStation,
  chaseMode, chaseOthers, flashLayerVisible, motionLayerVisible,
  archiveStep, archiveWindow, socketDown, inspectLatLon, pointMenuAt,
  besideProduct, measuring, readingValues, sectionAiming, sectionLine, sectionPlacing, strikesNear, toolRailOpen,
} from "./stores";
import { cleanupStatusFeed, initStatusFeed, refreshStatus } from "./lib/statusFeed";
import { archiveStrikes } from "./lib/ArchiveStrikes";
import { shownIn } from "./lib/archive";
import { parseStationChoice } from "./lib/stations";
import { satelliteFor } from "./lib/weatherSatellites";
import { DEFAULT_MANUAL_MOTION, formatManualMotion, parseManualMotion, sameManualMotion } from "./lib/srvMotion";

// The app's own stylesheets, over its components' (see the file).
import "./app.css";
import { websocketBaseUrl } from "./urls";
import { isPageHidden, onVisibilityChange, onWake, wake, whenVisible, wokeWithin } from "./lib/wakeup";
import { createSocketVisibilityController } from "./lib/socketVisibility";
import { retryFailedTiles } from "./lib/tileStatus";
import { installScrollbars } from "./lib/scrollbars";
import { fetchCurrentVolumes, fetchLightningCache, fetchMesocyclones, quietly } from "./api";
import type { CurrentVolumes, Progress, RadarVolume } from "./api";
import { showsLatestFrame } from "./lib/freshness";
import { DEFAULT_PRODUCT, parseObservedProduct } from "./lib/observedProduct";
import { nextSelection } from "./lib/cellSelection";
import { applyLinkedChoices, openingLink, startUrlState } from "./lib/urlState";
import { followLinkedFrames } from "./lib/linkedFrame";
import { exposeShareLink } from "./lib/share";
import { applyScreenshotLook, isScreenshot, markScreenshotReady, SCREENSHOT_CLASS, whenDrawn } from "./lib/screenshot";
import { setElementCentre } from "./lib/viewCentre";
import type { ClientToServerEvents, ServerToClientEvents } from "./api/events";
import { cleanupUIConstants, initUIConstants, setSolidGlassWhileMoving } from "./layers/ui";
import { watchForSlowDevice } from "./lib/slowDevice";
import makeLightningLayer, { setStrikeClock } from "./layers/lightning";
import StrikeManager, { LIVE_STRIKE_BATCH_MS, MAX_STRIKES } from "./lib/StrikeManager";
import { nearestStrikes, strikeSearchBox } from "./lib/nearestStrikes";
import { coalesce } from "./lib/coalesce";
import MesoCycloneManager from "./lib/MesoCycloneManager";
import StormManager from "./lib/StormManager";
import { offerVolumes, startStormResolver } from "./lib/stormResolver";
import { startApproachFeed } from "./lib/approachFeed";
import { existedBy, isResolution, selectionKey, withStorm } from "./lib/stormSelection";

import makeMesocycloneLayer from "./layers/mesocyclones";
import { mesoRadiusPx } from "./lib/mesocyclones";
import makeCellLayer from "./layers/cells";
import makeStormGroupLayer from "./layers/stormGroups";
import makeCellPulseLayer from "./layers/cellPulse";
import makeCloudHints from "./layers/cloudHints";
import makeRadarSiteMarks, { MIN_ZOOM as SITE_MARKS_MIN_ZOOM } from "./layers/radarSiteMarks";
import makeSiteSweepLayer from "./layers/siteSweep";
import makeBeamRings from "./layers/beamRings";
import SiteSweepManager, { readThrough } from "./lib/SiteSweepManager";
import { NETWORKS } from "./layers/network";
import { dwdAttribution } from "./layers/attributions";
import { VolumeFeed } from "./lib/scans";
import { detourOrigin, forget3DOrigin, openCloudIn3D, origin3D, registerOpen3D, returnFrom3D } from "./lib/open3d";
import { registerOpenRadar } from "./lib/openRadar";
import { isMeetYouCoolHash } from "./lib/meetYouCoolLink";
/* The storm panel is loaded when a storm is opened, not with the page: the
   history charts, the lineage graph (dagre) and the two 3D pictures are a
   third of the app's code, and most sessions never tap a storm. */
const loadStormDetails = () => import("./components/StormDetails.svelte");
const loadCellSheet = () => import("./components/CellSheet.svelte");
const loadRadarExplainer = () => import("./components/RadarExplainer.svelte");
const loadShareDialog = () => import("./components/ShareDialog.svelte");
const loadBesideMap = () => import("./components/BesideMap.svelte");
// A radar's own page: the panel and its country's texts, both chunks of
// their own (lib/radarInfoLoad.ts), loaded together when it is opened.
const loadRadarInfo = (code: string, language: string | null | undefined) => () => Promise.all([
  import("./components/RadarInfo.svelte"),
  import("./lib/radarInfoLoad").then(({ loadRadarInfo: load }) => load(code, language)),
]);
const loadSatelliteInfo = () => import("./components/SatelliteInfo.svelte");
/* Closed with the radar, so the next one opened does not open on its page. */
$: if (!$siteMode) radarInfoOpen.set(false);
/* A greyed radar's page, which has no site mode to go with. One page at a
   time: another radar opened, or the open one's page, puts it away. The
   open radar stays open under it. */
let infoSite: string | null = null;
siteMode.subscribe((mode) => {
  if (mode && mode.site !== infoSite) unavailableRadarInfo.set(null);
  infoSite = mode?.site ?? null;
});
radarInfoOpen.subscribe((open) => { if (open) unavailableRadarInfo.set(null); });
// "meet you cool", the radars' dating screen: its component and every
// country's texts, all chunks of their own, loaded when it is opened. It
// opens only from a link with `#meetyoucool`, nothing in the app leading to
// it for now; going back past the hash closes it, and closing it
// takes the hash off again, so a reload does not reopen it.
const loadMeetYouCool = () => Promise.all([
  import("./components/MeetYouCool.svelte"),
  import("./lib/radarInfoLoad").then(({ loadAllRadarInfo }) => loadAllRadarInfo(get(locale))),
]);
const followMeetYouCoolHash = () => meetYouCoolOpen.set(isMeetYouCoolHash(window.location.hash));
followMeetYouCoolHash();
window.addEventListener("hashchange", followMeetYouCoolHash);
onDestroy(() => window.removeEventListener("hashchange", followMeetYouCoolHash));
function closeMeetYouCool() {
  meetYouCoolOpen.set(false);
  if (isMeetYouCoolHash(window.location.hash)) {
    history.replaceState(history.state, "", `${window.location.pathname}${window.location.search}`);
  }
}
// The model comparison too: its charts and the forecast fetch are for the
// few who open it.
const loadModelCompare = () => import("./components/ModelCompare.svelte");
const loadStormSheet = () => Promise.all([loadCellSheet(), loadStormDetails()]);
const loadCompare = (sheet: boolean) => () => Promise.all([loadModelCompare(), sheet ? loadCellSheet() : null]);
import StormSelectionHint from "./components/StormSelectionHint.svelte";
import PointMenu from "./components/PointMenu.svelte";
import PlaceSearch from "./components/PlaceSearch.svelte";
import PointMore from "./components/PointMore.svelte";
import { currentPress } from "./lib/mapPress";
import { haptic } from "./lib/haptics";
import SectionHint from "./components/SectionHint.svelte";
import SectionPanel from "./components/SectionPanel.svelte";
import makeSectionLine from "./layers/sectionLine";
import MeasureManager, { measureThrough } from "./lib/MeasureManager";
import { railFits } from "./lib/toolRail";
import SectionManager, { sectionsThrough } from "./lib/SectionManager";
import { DeviceDetect as dd } from "./lib/DeviceDetect";
import { labelsOnly } from "./layers/vector";
import PrecipitationTypesCapability from "./caps/PrecipitationTypesCapability";
import CloudsCapability from "./caps/CloudsCapability";
import RainTotalsCapability from "./caps/RainTotalsCapability";
import Cells3DCapability from "./caps/Cells3DCapability";
import { radolanOverlay } from "./layers/dwd";
import { dropEarlierFrames, forgetEarlierFrames } from "./layers/valueTiles";
import { stopPacking } from "./layers/packTiles";
import { releaseMap } from "./lib/hiddenMaps";
import { isHandheld } from "./lib/gpuBudget";
import LightningCapability from "./caps/LightningCapability";
import makeStationLayer from "./layers/stations";
import makeFlightTrackLayer from "./layers/flightTracks";
import { flightTracks, selectedFlightTrack, startFrom } from "./lib/studio/flightTracks";
import FlightTrackCard from "./components/FlightTrackCard.svelte";
import StationManager from "./lib/StationManager";
import { startStationDefault } from "./lib/StationDefault";
import makeMotionArrowLayer from "./layers/motionArrows";
import MotionArrowManager from "./lib/MotionArrowManager";
import makeFlashLayer from "./layers/flashes";
import FlashManager from "./lib/FlashManager";
import makeChaseLayer from "./layers/chase";
import makeChaseTeamLayer from "./layers/chaseTeam";
import { installChaseBridge } from "./lib/chase/bridge";
import { watchFromLink } from "./lib/chase/fromLink";
import { currentLocale } from "./locale/t";
import { shownSightings } from "./lib/chase/sightings";
import { withoutOldSightings } from "./lib/chase/team";
import { chaseField, chaseTeam, chaseWatched, wishField } from "./lib/chase/watch";
import ChaseTeamPanel from "./components/ChaseTeamPanel.svelte";
import ChaseManager from "./lib/ChaseManager";
import type { ShownStation } from "./lib/stations";
const loadStationDetails = () => import("./components/StationDetails.svelte");
const loadStationSheet = () => Promise.all([loadCellSheet(), loadStationDetails()]);

export let device;
export let postInitCb;

/**
 * Whether this is the flight's own page (meteoair.html): the radar map with
 * nothing over it and nothing on it to open, under that page's own words,
 * and the 3D map only as the flight draws it.
 */
const flightOnly = get(studioFlightOnly);

dd.set(device);

// The native wrappers need CSS hooks the web build must not get: the toolbar
// has to clear the home indicator, and iOS's safe-area insets differ from
// Android's. Set on both <html> and <body> so rules can hang off either.
if (dd.isApp()) {
  document.documentElement.classList.add("is-app");
  document.body.classList.add("is-app");
  if (dd.isIos()) {
    document.documentElement.classList.add("is-ios");
    document.body.classList.add("is-ios");
  }
}

/**
 * The basemap the system colour scheme asks for.
 *
 * Dark chrome over the light basemap is the one combination the glass cannot
 * look right in (see the header of src/glass.css), and it is exactly where a
 * dark-mode browser used to land, because the scheme and the basemap were
 * independent settings with independent defaults.
 */
function systemBaseLayer() {
  return get(colorSchemeDark) ? "dark" : "light";
}

/** The basemap a `mapBaseLayer` setting means; see lib/baseLayers.ts. */
function resolveBaseLayer(value: SettingValue): string {
  return resolveSettingBaseLayer(value, get(colorSchemeDark));
}

/**
 * The merged composite used to be a switch in Settings, `layerEuropeComposite`;
 * it is one of the products the tray's picker offers now. A reader who had it
 * on keeps it, as the picker's choice, unless they have made one there since.
 */
function migrateEuropeComposite() {
  try {
    if (localStorage.getItem("layerEuropeComposite") === "true" && localStorage.getItem("radarProduct") === null) {
      localStorage.setItem("radarProduct", "merged");
    }
    localStorage.removeItem("layerEuropeComposite");
  } catch {
    // Storage blocked: nothing was kept to carry over.
  }
}

initUIConstants();   // reads prefers-color-scheme into colorSchemeDark

/* Set before Settings is constructed: its constructor only fires a callback
   when the effective value DIFFERS from the declared default, so with nothing
   stored the store would otherwise stay on the initial value it was declared
   with in stores.ts. */
mapBaseLayer.set(systemBaseLayer());
migrateEuropeComposite();

/* Whether the app the page runs in has turned storm chasing mode on or off
   itself (lib/chase/bridge.ts): its word holds for the page load. */
let chaseModeFromApp = false;
window.settings = new Settings({
  experimentalFeatures: {
    type: "boolean",
    default: false,
    cb: () => {
      // reportToast(`Experimental features ${value}`);
    },
  },
  mapRotation: {
    type: "boolean",
    default: false,
  },
  /* The glass over the map goes solid while the map moves: smoother on a slow
     phone, a visible flicker everywhere else. See layers/ui.ts, and
     lib/slowDevice.ts for when it turns itself on. */
  solidGlassWhileMoving: {
    type: "boolean",
    default: false,
    cb: (value) => setSolidGlassWhileMoving(Boolean(value)),
  },
  /**
   * Standing notices the reader has closed, as a comma-separated list of
   * message hashes. Written by lib/Toast.ts, which explains the keying; no
   * `cb`, because nothing reacts to it; it is read when a notice is raised.
   */
  dismissedNotices: {
    type: "string",
    default: "",
  },
  precacheForecast: {
    type: "boolean",
    default: true,
    cb: (val) => {
      precacheForecast.set(Boolean(val));
    },
  },
  /* Each step of playback fading from the one before, in the radar's values
     (layers/radarFrames.ts). On unless turned off. */
  radarCrossfade: {
    type: "boolean",
    default: true,
    cb: (value) => {
      radarCrossfade.set(Boolean(value));
    },
  },
  /* What draws the flat map's radar: "frames", one layer of its own WebGL2
     that switches each source to its next frame whole, or "tiles", a tile
     layer per source, as before it. Read when a map is built; "frames" falls
     back to "tiles" where the browser has no WebGL2 (layers/radarDrawing.ts). */
  radarRenderer: {
    type: "string",
    default: "frames",
  },
  mapBaseLayer: {
    type: "string",
    default: "system",
    cb: (val) => {
      // Studio draws on its own basemap; the map's is back once it closes.
      if (!get(studioOpen)) mapBaseLayer.set(resolveBaseLayer(val));
    },
  },
  /* The basemap meteocool Studio draws on, apart from the map's own; see
     STUDIO_BASEMAP. */
  studioBaseLayer: {
    type: "string",
    default: STUDIO_BASEMAP,
    cb: () => {
      if (get(studioOpen)) mapBaseLayer.set(drawnBaseLayer());
    },
  },
  radarColorMapping: {
    type: "string",
    default: "classic",
    cb: (value) => {
      radarColorScheme.set(String(value));
      radarColormap.set(String(value));
    },
  },
  capability: {
    type: "string",
    default: "radar",
  },
  layerMesocyclones: {
    type: "boolean",
    default: true,
    cb: (value) => {
      cycloneLayerVisible.set(Boolean(value));
    },
  },
  layerCells: {
    type: "boolean",
    default: true,
    cb: (value) => {
      cellLayerVisible.set(Boolean(value));
    },
  },
  /* What the map key has turned off, as a comma-separated list (stores.ts `StormMarkToggle`). */
  hiddenStormMarks: {
    type: "string",
    default: "",
    cb: (value) => {
      hiddenStormMarks.set(new Set(String(value ?? "").split(",").filter(Boolean) as StormMarkToggle[]));
    },
  },
  // Off where the build does not offer them (features.ts), so one turned on before, or by a link, cannot stick with no way back.
  layer3dCells: {
    type: "boolean",
    default: false,
    cb: (value) => {
      cells3dVisible.set(FEATURES.konradCells && Boolean(value));
    },
  },
  layer3dTerrain: {
    type: "boolean",
    default: true,
    cb: (value) => {
      terrain3dVisible.set(Boolean(value));
    },
  },
  playbackFromStart: {
    type: "boolean",
    default: false,
    cb: (value) => {
      playbackFromStart.set(Boolean(value));
    },
  },
  // The cross-section's player and the map's tied together (SectionManager).
  sectionSync: {
    type: "boolean",
    default: false,
    cb: (value) => {
      sectionSync.set(Boolean(value));
    },
  },
  layer3dFullResolution: {
    type: "boolean",
    default: false,
    cb: (value) => {
      fullResolution3d.set(Boolean(value));
    },
  },
  /* How the 3D map draws its storms (lib/cloudStyle.ts): one the map offers.
     A Studio-only style is Studio's to set, on the store alone. Where the
     choice is not offered (features.ts), the default, so a style kept from
     another deployment or named by a link cannot stick with no way back. */
  layer3dStyle: {
    type: "string",
    default: DEFAULT_CLOUD_STYLE,
    cb: (value) => {
      cloudStyle.set(FEATURES.stormStyles ? mapStyleOf(value) : DEFAULT_CLOUD_STYLE);
    },
  },
  radarLegendUnit: {
    type: "string",
    default: "pictogram",
    cb: (value) => {
      unit.set(value === "dbz" ? "dbz" : "pictogram");
    },
  },
  radarProduct: {
    type: "string",
    default: DEFAULT_PRODUCT,
    cb: (value) => {
      observedProduct.set(parseObservedProduct(value));
    },
  },
  layerSnow: {
    type: "boolean",
    default: true,
    cb: (value) => {
      snowLayerVisible.set(Boolean(value));
    },
  },
  latLonZ: {
    type: "string",
    default: "49.0,11.0,6",
    source: "url",
  },
  // The wrappers draw their own chrome, so the logo and the layer-switcher
  // button are off there. Enforced in the callback as well as the default,
  // because both are URL-sourced and ?logo=full would otherwise put the web
  // logo back inside the app.
  logo: {
    type: "string",
    default: dd.isApp() ? "none" : "full",
    source: "url",
    cb: (value) => {
      logoStyle.set(dd.isApp() ? "none" : String(value));
    },
  },
  layerswitcher: {
    type: "string",
    default: dd.isApp() ? "no" : "yes",
    source: "url",
    cb: (value) => {
      if (dd.isApp()) {
        layerswitcherVisible.set("no");
        return;
      }
      layerswitcherVisible.set(value === "no" ? "no" : "yes");
    },
  },
  toolbar: {
    type: "string",
    default: "yes",
    source: "url",
    cb: (value) => {
      toolbarVisible.set(value === "no" ? "no" : "yes");
      if (value !== "yes") {
        bottomToolbarMode.set("hidden");
        document.documentElement.style.setProperty("--attributions-bottom-padding", "0px");
      }
    },
  },
  layerLightning: {
    type: "boolean",
    default: true,
    cb: (value) => {
      lightningLayerVisible.set(Boolean(value));
    },
  },
  /* The radars' own marks on the flat map, the way into site mode
     (lib/SiteSweepManager.ts). On unless turned off in Settings. */
  layerSites: {
    type: "boolean",
    default: true,
    cb: (value) => {
      siteMarksVisible.set(Boolean(value));
      if (!value) siteMode.set(null);
    },
  },
  /* The storm motion set by hand on site mode's dial, as "heading,km/h", for
     storm-relative velocity with no storm selected or when the reader
     prefers their own (lib/srvMotion.ts). */
  srvMotion: {
    type: "string",
    default: formatManualMotion(DEFAULT_MANUAL_MOTION),
    cb: (value) => {
      const motion = parseManualMotion(value);
      if (!sameManualMotion(get(srvManualMotion), motion)) srvManualMotion.set(motion);
    },
  },
  /* DWD's weather stations over the radar map (lib/StationManager.ts). Off
     unless turned on by the player's pill, or over a dry Germany by
     `stationsAuto`. */
  layerStations: {
    type: "boolean",
    default: false,
    cb: (value) => {
      stationLayerVisible.set(Boolean(value));
    },
  },
  /* Whether they come on by themselves over a dry Germany
     (lib/StationDefault.ts): until the reader first switches them. */
  stationsAuto: {
    type: "boolean",
    default: true,
  },
  /* The radar tools' rail on a wide screen, unfolded or a pill (ToolRail). */
  toolRailOpen: {
    type: "boolean",
    default: true,
    cb: (value) => {
      toolRailOpen.set(Boolean(value));
    },
  },
  /* The rain's motion as arrows over the radar map (lib/MotionArrowManager.ts).
     Off unless turned on in Settings or the tool rail. */
  layerMotion: {
    type: "boolean",
    default: false,
    cb: (value) => {
      motionLayerVisible.set(Boolean(value));
    },
  },
  /* The satellites' lightning flashes over the radar map (lib/FlashManager.ts).
     Off unless turned on in the storm key. */
  layerFlashes: {
    type: "boolean",
    default: false,
    cb: (value) => {
      flashLayerVisible.set(FEATURES.satelliteLightning && Boolean(value));
    },
  },
  /* Storm chasing mode over the radar map (lib/ChaseManager.ts). Off unless
     turned on in Settings, where only a build that offers it has the switch. */
  chaseMode: {
    type: "boolean",
    default: false,
    cb: (value) => {
      // Not while the app the page runs in has said which it is, for this page load.
      if (!chaseModeFromApp) chaseMode.set(FEATURES.chaseMode && Boolean(value));
    },
  },
  /* The public map of chasers (lib/chase/watch.ts): on unless turned off. */
  chaseOthers: {
    type: "boolean",
    default: true,
    cb: (value) => {
      chaseOthers.set(Boolean(value));
    },
  },
  /* The one parameter the weather stations show (lib/stations.ts). */
  stationParameter: {
    type: "string",
    default: "wind",
    cb: (value) => {
      stationChoice.set(parseStationChoice(value));
    },
  },
  // A picture of the map for a headless renderer; see lib/screenshot.ts. Last,
  // so it has the final word over logo, layerswitcher and toolbar above.
  screenshot: {
    type: "string",
    default: "no",
    source: "url",
    cb: (value) => {
      if (!isScreenshot(value)) return;
      document.documentElement.classList.add(SCREENSHOT_CLASS);
      logoStyle.set("none");
      layerswitcherVisible.set("no");
      toolbarVisible.set("no");
      bottomToolbarMode.set("hidden");
    },
  },
});
/* A link says which overlays the sender had on, and what they showed (the
   product, the storm marks, the stations' parameter). Held for this page load
   only, and before the stores below first read their settings, so the layers
   come up the way the link says without the link rewriting the reader's own
   choices. */
applyLinkedChoices(window.settings);
/* The flight's own page shows the weather and nothing to tap on it: no storm
   marks, stations, radars or arrows. Held for this page load, as a link's
   choices are, so the reader's own are not touched. */
if (flightOnly) {
  for (const key of ["layerCells", "layerStations", "layerSites", "layerMotion", "layerFlashes"]) window.settings.override(key, false);
  // And on the dark basemap, which that page's words are set over.
  window.settings.override("mapBaseLayer", "dark");
  bottomToolbarMode.set("hidden");
}

/* A screenshot draws the radar, the strikes and the cyclones once, and keeps
   nothing up to date: no socket, no timers, no cells or "3D" tags. */
const screenshot = isScreenshot(window.settings.get("screenshot"));
// A picture has no frame rate to judge.
if (!screenshot) watchForSlowDevice(window.settings);
// Held like a link's overlays, so the reader's own setting is not touched.
// The tracks are only asked for once the map has drawn, so they would land
// on the picture after it was declared finished.
if (screenshot) window.settings.override("layerCells", false);
// The basemap and palette a picture was asked for, held the same way. Before
// the maps are built, so they come up in that look; see lib/screenshot.ts.
if (screenshot) applyScreenshotLook(window.settings, window.location.search);

const [lightningSource, lightningLayer] = makeLightningLayer();
lightningLayerVisible.subscribe((value) => {
  lightningLayer.setVisible(value);
  window.settings.set("layerLightning", value);
});
lightningLayerVisible.set(window.settings.getBoolean("layerLightning"));

const nb = progress();
/** How recent a wake makes a socket reconnect's own resync redundant. */
const SOCKET_RESYNC_QUIET_MS = 15_000;
// WebSocket first: socket.io's default opens a long-polling transport and
// upgrades it, which is three requests and a sticky-session hazard before the
// first poke. Polling is the fallback for a network that blocks it, but only
// with `tryAllTransports`: without it engine.io opens the first transport
// on every attempt and a network that blocks WebSockets never gets a poke.
const radarSocketIO: Socket<ServerToClientEvents, ClientToServerEvents> = io(`${websocketBaseUrl}/radar`, {
  transports: ["websocket", "polling"],
  tryAllTransports: true,
  autoConnect: !screenshot && !isPageHidden(),
});
/* A socket that comes back has missed whatever was poked while it was gone,
   and nothing else says so: the map would keep the frames it had until the
   next poke, minutes away. So a reconnect resyncs, unless a wake has just
   done that (coming back to the page reconnects the socket too). */
let socketConnectedBefore = false;
const socketVisibility = createSocketVisibilityController({
  screenshot,
  isSocketDown: () => get(socketDown),
  isSocketConnected: () => radarSocketIO.connected,
  setSocketDown: (down) => socketDown.set(down),
  connectSocket: () => radarSocketIO.connect(),
  disconnectSocket: () => radarSocketIO.disconnect(),
});
radarSocketIO.on("connect", () => {
  console.log("radar/forecast websocket connected!");
  socketVisibility.onSocketConnect();
  if (socketConnectedBefore && !wokeWithin(SOCKET_RESYNC_QUIET_MS)) wake("socket reconnected");
  socketConnectedBefore = true;
});

/* A socket that is gone says nothing of what it would have nudged: the map
   would stand still with every layer it feeds. Once it has been gone a
   while (a blip reconnects within seconds), `socketDown` says so, the
   status sheet tells the reader, and the map asks on a timer of its own
   (below). From the start too: a socket that never connects is as gone. */
radarSocketIO.on("disconnect", socketVisibility.socketLost);
radarSocketIO.on("connect_error", socketVisibility.socketLost);
socketVisibility.socketLost();
const unsubscribeSocketVisibility = onVisibilityChange(socketVisibility.onVisibilityChange);
onDestroy(() => {
  unsubscribeSocketVisibility();
  socketVisibility.destroy();
});

/* What is late, judged by the backend (lib/statusFeed.ts): asked for now,
   when it says something changed, on waking and on its own timer. */
if (!screenshot) initStatusFeed();
onDestroy(cleanupStatusFeed);
radarSocketIO.on("status", () => whenVisible("status", () => void refreshStatus()));

const strikemgr = new StrikeManager(MAX_STRIKES, lightningSource);

const [mesocycloneSource, mesocycloneLayer] = makeMesocycloneLayer();
const mesocyclonemgr = new MesoCycloneManager(100, mesocycloneSource);
cycloneLayerVisible.subscribe((value) => window.settings.set("layerMesocyclones", value));
/* DWD publishes one current file and nothing keeps a series: a past window has no mesocyclones. */
derived([cycloneLayerVisible, archiveWindow], ([value, past]) => value && shownIn(past, "mesocyclones"))
  .subscribe((value) => mesocycloneLayer.setVisible(value));
// This restored the *lightning* store from the mesocyclone setting, so the
// mesocyclone layer never came back and the lightning visibility read three
// lines above was immediately overwritten.
cycloneLayerVisible.set(window.settings.getBoolean("layerMesocyclones"));

const [pulseSource, pulseLayer, stopPulse, crowded] = makeCellPulseLayer();
const [cellSource, cellLayer] = makeCellLayer(crowded);
/* The storms that are one system, outlined under their marks (layers/stormGroups.ts). */
const [stormGroupSource, stormGroupLayer] = makeStormGroupLayer();
const stormmgr = new StormManager(cellSource, pulseSource, stormGroupSource);
onDestroy(stopPulse);
/* From a seed to its storm, and the storm to its detail; see lib/stormResolver.ts. */
const stormResolver = startStormResolver(nb);
onDestroy(stormResolver.stop);
/* The storms on their way to the player's point, for the line over it; see lib/approachFeed.ts. */
const approachFeed = FEATURES.stormApproach && !screenshot && !flightOnly ? startApproachFeed() : null;
onDestroy(() => approachFeed?.stop());
cellLayerVisible.subscribe((value) => {
  stormmgr.enable(Boolean(value));
  window.settings.set("layerCells", value);
  if (value) stormmgr.reload(get(mapExtent4326), { force: true, nanobar: nb });
});
cellLayerVisible.set(window.settings.getBoolean("layerCells"));
hiddenStormMarks.subscribe((hidden) => window.settings.set("hiddenStormMarks", [...hidden].join(",")));

/**
 * Cells are drawn on every observed frame, the newest and the earlier ones,
 * and never on the nowcast, which has no detections to show.
 *
 * Marks left at the present while the radar under them moves sit beside
 * echoes they have nothing to do with, and read as a tracker that has lost
 * its storms. On an earlier frame the manager rewinds every track to that
 * moment out of the answer it already holds (see lib/stormMarks.ts): no request,
 * and cheap enough to follow a playback or a scrub frame by frame.
 *
 * The test is the frame on screen against the newest one the grid holds, not
 * the `live` store the pill uses: that is also cleared when the radar is
 * stale or a grid request fails, even though the frame has not changed.
 * The test is also one-way on purpose:
 * both stores at 0 means no grid has arrived, which is a page that has not
 * loaded its radar or is not showing radar at all, and there is no frame there
 * for the cells to disagree with. Hiding is for the case we can positively
 * see, where the player is parked somewhere the storms are not.
 *
 * The manager keeps running throughout: this hides the drawing and keeps the
 * data, so coming back to the live edge costs no refetch.
 */
/** The frame the cells were last drawn for, so a move to another one is seen. */
let cellsAt: "hidden" | "now" | number = "hidden";
derived(
  [cellLayerVisible, capTimeIndicator, capLatestObservation, archiveStep],
  ([wanted, shown, newest, step]): "hidden" | "now" | number => {
    if (!wanted) return "hidden";
    // In a past window every step is a moment the storms are rewound to, its end included.
    if (step !== null) return step;
    if (showsLatestFrame(shown, newest)) return "now";
    return shown < newest ? shown : "hidden";
  },
).subscribe((at) => {
  const value = at !== "hidden";
  if (value) stormmgr.showAt(at === "now" ? null : at * 1000);
  cellLayer.setVisible(value);
  // The ping only ever marks cells the tracks layer is already drawing, so it
  // appears and disappears with it rather than carrying a rule of its own.
  pulseLayer.setVisible(value);
  stormGroupLayer.setVisible(value);
  // The panel stays open on another frame its storm is drawn on: the newest,
  // or an earlier one it had already appeared by. Before that, or with the
  // marks hidden, it would be a panel about a storm the map is not showing.
  // A grid refresh on the live frame is not another frame.
  const current = get(selectedStorm);
  if (at !== cellsAt && current && !(at === "now" || (at !== "hidden" && existedBy(current, at * 1000)))) {
    selectedStorm.set(null);
  }
  cellsAt = at;
});
// A live storm's age counts from the newest scan, not the clock (lib/cellPulse.ts `liveReference`).
capLatestObservation.subscribe((newest) => stormmgr.setNewestScan(newest > 0 ? newest * 1000 : null));

/* Trial: a "3D" tag beside every storm core the 3D map can cut open, and the
   way there (see layers/cloudHints.ts). Only where that map is offered, and,
   like the cells, only on the newest observation, which is the scan the cores
   were found in; in a past window on every step, each with its own cores.
   A core older than that radar is tagged grey. */
const hintsWanted = capabilityEnabled("cells3d") && !screenshot && !flightOnly;
const hints = makeCloudHints();
const cloudHintLayer = hints.layer;
derived(
  [capTimeIndicator, capLatestObservation, hiddenStormMarks, archiveWindow],
  ([shown, newest, hidden, past]) => hintsWanted && (past ? shown > 0 : showsLatestFrame(shown, newest))
    && !hidden.has("volume"),
).subscribe((value) => cloudHintLayer.setVisible(value));

const cloudHints = new VolumeFeed<CurrentVolumes>(
  () => fetchCurrentVolumes(quietly, { at: get(archiveStep) }).catch(() => null),
  (answer) => {
    const volumes = (answer.volumes ?? []) as RadarVolume[];
    hints.setClouds(volumes);
    // And for a storm opened on this map, the box its patch is in.
    offerVolumes(volumes);
  },
);

/* Site mode: a mark on every radar, greyed where it has no sweeps lately,
   and tapped, that radar's own sweep drawn in its polar bins over the
   dimmed composites, with rings of beam height (lib/SiteSweepManager.ts). Not
   in a screenshot, which is of the composites. */
const siteMarks = makeRadarSiteMarks();
const siteSweep = makeSiteSweepLayer();
const beamRings = makeBeamRings();
const siteCredit = (network: string) => (network === "de"
  ? dwdAttribution
  : NETWORKS.find((candidate) => candidate.code === network)?.attribution ?? null);
const siteSweeps = new SiteSweepManager(siteMarks, siteSweep, beamRings, siteCredit);
readThrough(siteSweeps);
/* The cross-section (lib/SectionManager.ts): a line the reader draws on the
   flat map from the point menu or the tool rail, and the section along it in
   a panel. Its layer carries the line and its two handles. */
const sectionLineLayer = makeSectionLine();
const sections = new SectionManager(sectionLineLayer);
sectionsThrough(sections);
/* The tool rail's measured line (lib/MeasureManager.ts), drawn as that is. */
const measureLayer = makeSectionLine({ plain: true });
const measure = new MeasureManager(measureLayer);
measureThrough(measure);
const closeSection = () => sections.close();
/* One sheet at a time: a storm, a station or the model comparison opened
   puts the section away, and a section drawn puts them away. */
selectedStorm.subscribe((storm) => { if (storm && get(sectionLine)) closeSection(); });
selectedStation.subscribe((station) => { if (station) closeSection(); });
modelCompareAt.subscribe((compare) => { if (compare && get(sectionLine)) closeSection(); });
sectionLine.subscribe((line) => {
  if (!line) return;
  selectedStation.set(null);
  selectedStorm.set(null);
  modelCompareAt.set(null);
});
siteMarksVisible.set(!screenshot && window.settings.getBoolean("layerSites"));
siteMarksVisible.subscribe((value) => {
  if (!screenshot) window.settings.set("layerSites", value);
});
/* The weather stations over the radar map, from the timeline's frame; not
   in a screenshot, which is of the radar. */
const stationLayer = makeStationLayer();
const stationmgr = new StationManager(stationLayer, nb);
onDestroy(() => stationmgr.destroy());
stationLayerVisible.set(!screenshot && window.settings.getBoolean("layerStations"));
stationLayerVisible.subscribe((value) => {
  if (screenshot) return;
  // Not what the setting already says: switched by hand.
  if (value !== window.settings.getBoolean("layerStations")) window.settings.set("stationsAuto", false);
  window.settings.set("layerStations", value);
});
stationChoice.subscribe((choice) => window.settings.set("stationParameter", choice));
/* The reader's own meteoair flights, for two hours after they were flown
   (layers/flightTracks.ts); tapped, a card to fly one again or delete it,
   and on the flight's own page its plan, to change and fly again. Not in a
   screenshot, nor over a past window's radar: only flights in live weather
   are kept (lib/studio/flight/trackRecorder.ts). */
const flightTrackLayer = makeFlightTrackLayer();
onDestroy(() => flightTrackLayer.dispose());
const flightTracksWanted = !screenshot;
archiveWindow.subscribe((past) => {
  flightTrackLayer.layer.setVisible(flightTracksWanted && !past);
  if (past) selectedFlightTrack.set(null);
});
/* The rain's motion arrows over the radar map, the newest; not in a
   screenshot, which is of the radar. */
const motionArrows = makeMotionArrowLayer();
const motionmgr = new MotionArrowManager(motionArrows, nb);
onDestroy(() => motionmgr.destroy());
motionLayerVisible.set(!screenshot && window.settings.getBoolean("layerMotion"));
motionLayerVisible.subscribe((value) => {
  if (!screenshot) window.settings.set("layerMotion", value);
});
/* The satellites' lightning flashes over the radar map, the newest. */
const flashes = makeFlashLayer();
const flashmgr = new FlashManager(flashes, nb);
onDestroy(() => flashmgr.destroy());
if (FEATURES.satelliteLightning) {
  flashLayerVisible.set(!screenshot && window.settings.getBoolean("layerFlashes"));
  flashLayerVisible.subscribe((value) => {
    if (!screenshot) window.settings.set("layerFlashes", value);
  });
}
/* Storm chasing mode: the storms' tracks ahead, range rings and a ruler
   from the reader, and the locate button following them. Not in a
   screenshot, and nothing at all while it is off. */
const chase = makeChaseLayer();
new ChaseManager(chase, !screenshot, () => lm.follow.stop());
/* A chase team, watched: from a link someone opened, or the one the app the
   page runs in names (lib/chase/watch.ts). Drawn whether or not the reader's
   own storm chasing mode is on: whoever opens a team's link has never seen
   that setting. */
const chaseTeamLayer = makeChaseTeamLayer();
if (FEATURES.chaseMode) {
  chaseMode.set(!screenshot && window.settings.getBoolean("chaseMode"));
  chaseMode.subscribe((value) => {
    if (!screenshot && !chaseModeFromApp) window.settings.set("chaseMode", value);
  });
  if (!screenshot) {
    chaseTeam.subscribe((view) => chaseTeamLayer.setTeam(view));
    // The language too: a sighting's label says the time of day.
    derived([chaseTeam, locale], (values) => values).subscribe(([view]) => {
      chaseTeamLayer.setSightings(shownSightings(view, currentLocale()));
    });
    chaseField.subscribe((teams) => chaseTeamLayer.setField(teams));
    // The API says nothing when a sighting's time is over: looked for once a minute.
    setInterval(() => {
      const view = get(chaseTeam);
      const fresh = withoutOldSightings(view, Date.now());
      if (fresh !== view) chaseTeam.set(fresh);
    }, 60_000);
    // The public map of chasers: while the switch is on and there is a reason to look.
    chaseOthers.set(window.settings.getBoolean("chaseOthers"));
    chaseOthers.subscribe((value) => window.settings.set("chaseOthers", value));
    derived([chaseOthers, chaseMode], (values) => values).subscribe(([others, mode]) => {
      wishField({ api: websocketBaseUrl, others, mode });
    });
    installChaseBridge({
      api: websocketBaseUrl,
      // The app's word for this page load: it outranks the stored setting and is not stored.
      setMode: (on) => {
        chaseModeFromApp = true;
        chaseMode.set(on);
      },
    });
    if (!dd.isApp()) watchFromLink(websocketBaseUrl);
  }
}
/* One sheet at a time: a storm opened puts the station's away, and back. */
selectedStorm.subscribe((storm) => { if (storm) selectedStation.set(null); });
selectedStation.subscribe((station) => { if (station) selectedStorm.set(null); });

/* Kept once the dial comes to rest: a drag turns it through dozens of
   headings, and each would be a write. */
srvManualMotion.set(parseManualMotion(window.settings.get("srvMotion")));
let srvMotionWrite: ReturnType<typeof setTimeout> | undefined;
srvManualMotion.subscribe((motion) => {
  clearTimeout(srvMotionWrite);
  srvMotionWrite = setTimeout(() => window.settings.set("srvMotion", formatManualMotion(motion)), 400);
});

/* The marks for the radars in view, once the map settles where they are
   drawn at all; in a past window, as they were on the step on screen. */
derived([mapExtent4326, zoomlevel, siteMarksVisible, archiveStep], (values) => values).subscribe(([extent, zoom, shown]) => {
  // Past the marks' least zoom, which OpenLayers takes as exclusive.
  if (extent && shown && zoom > SITE_MARKS_MIN_ZOOM) void siteSweeps.listViewport(extent);
});

/* `run` is the scan of a KONRAD3D run that has just landed. Its cores are
   usually not built yet, and fetched only now the tags stood a scan behind
   until the next run; they are waited for (see lib/scans.ts). Without one, a
   wait already under way goes on: a network's run landing says nothing of
   whether DWD's cores are built yet. */
async function reloadCloudHints(run?: number, bar: Progress = nb) {
  if (!hintsWanted) return;
  const at = get(archiveStep);
  const answer = await fetchCurrentVolumes(bar, { at }).catch(() => null);
  // A window's step moved on while it was asked for: that step's are on their way.
  if (get(archiveStep) !== at) return;
  if (answer) cloudHints.offer(answer);
  if (run !== undefined) cloudHints.follow(run);
}

/* In a past window the tags are the step's, asked for again with every step,
   an earlier one as well as a later; the newest again once it is left. */
let hintsAt: number | null = null;
archiveStep.subscribe((at) => {
  if (at === hintsAt) return;
  hintsAt = at;
  cloudHints.reset();
  void reloadCloudHints(undefined, quietly);
});

/* The panel is a property of a selection and cannot outlive one. Anything that
   drops the selection (the map background, the layer switcher, the scrubber
   leaving the live edge) therefore closes it without having to remember to. */
selectedStorm.subscribe((storm) => {
  if (!storm) stormDetails.set(false);
});

/* So is the slice. Every storm opens cut along its own track: an angle turned
   for the last one means nothing for this one, whose track points somewhere
   else. Reset on the selection instead of on the cutaway mounting, where it
   used to be, so walking the family re-cuts each cell it lands on, and a link
   restoring a storm cut at some angle can set the angle after the storm
   without the panel's mount undoing it. Keyed on the storm, not on the
   object: a refresh hands the same storm over as a fresh copy every few
   minutes, and that is not a new storm. Nor is finding the storm a tapped
   cell or box belongs to (`isResolution`). */
{
  let cutFor: import("./lib/stormSelection").StormSelection | null = null;
  selectedStorm.subscribe((storm) => {
    const same = selectionKey(storm) === selectionKey(cutFor) || isResolution(cutFor, storm);
    cutFor = storm;
    if (!same) cutRotationDeg.set(0);
  });
}

/**
 * The drawer holds one thing: tapping a storm while the model comparison is
 * open replaces it, as tapping a second storm replaces the first.
 */
derived(selectedStorm, (storm) => Boolean(storm))
  .subscribe((storm) => { if (storm) modelCompareAt.set(null); });

/**
 * And playback puts it away: the frames it steps through are the map, which
 * the comparison's drawer covered.
 */
playbackRunning.subscribe((running) => { if (running) modelCompareAt.set(null); });

/**
 * Closing the player, or its return to the live frame, lets the frames it
 * stepped through go; see `forgetEarlierFrames`.
 */
let playerOpen = false;
bottomToolbarMode.subscribe((mode) => {
  if (playerOpen && mode !== "player") forgetEarlierFrames();
  playerOpen = mode === "player";
});

const closeCompare = () => modelCompareAt.set(null);
const closeStation = () => selectedStation.set(null);
/** A box of sky's sheet closes the selection: it leaves no marks on the flat map behind it. */
const closeStorm = () => selectedStorm.set(null);
/** Whether the selected storm stands cut open on the 3D map behind its sheet. */
$: cutOpen = $sharedActiveCap === "cells3d";
/** A storm with no KONRAD3D history to scroll through rests in a short sheet there. */
$: compactSheet = Boolean($selectedStorm && !$selectedStorm.cell);
/**
 * The phone's sheet closing: back to the marks for a storm on the flat map
 * (lib/cellSelection.ts `afterClose`), the whole selection for a box of sky
 * with no storm found, which has no marks to go back to.
 */
function closeSheet() {
  const storm = get(selectedStorm);
  if (storm && !storm.id && !storm.cell) closeStorm();
  else stormDetails.set(false);
}

// Storms are fetched for what is on screen, so they follow the map rather
// than a timer. The manager ignores a move that stays inside what it already
// holds, which is most of them.
mapExtent4326.subscribe((extent) => {
  void stormmgr.reload(extent, { nanobar: nb }).then((drawn) => { if (drawn) approachFeed?.look(); });
});

// The event is a nudge, not the storms: only the ones in view are worth
// asking for, and only once someone is looking. A hidden tab takes the newest
// on its way back. The open storm's detail is asked for again with them.
radarSocketIO.on("storms", () => {
  // The live sky's: a past window ignores it until it is left.
  if (get(archiveWindow)) return;
  whenVisible("storms", () => {
    // After the map's, whose storms it takes where they cover its point.
    void stormmgr.reload(get(mapExtent4326), { force: true, nanobar: nb }).then(approachFeed?.refresh);
    stormResolver.refresh();
  });
});

// Gathered for a moment rather than drawn one by one: each strike on its own
// reclustered all of them and redrew the whole map, many times a second in a
// thunderstorm. See lib/coalesce.ts.
const liveStrikes = coalesce<{ lon: number; lat: number; time: number }>(
  (strikes) => strikemgr.addLiveStrikes(strikes),
  LIVE_STRIKE_BATCH_MS,
);
radarSocketIO.on("lightning", (data) => { if (!get(archiveWindow)) liveStrikes.push(data); });
radarSocketIO.on("motion", (event) => motionmgr.received(event));
onDestroy(() => liveStrikes.cancel());
window.ll = lightningLayer;
// A payload that is not a list (an error body, a half-delivered response) is
// skipped, keeping the cyclones already shown, rather than thrown on.
radarSocketIO.on("mesocyclones", (data) => {
  if (!Array.isArray(data) || get(archiveWindow)) return;
  mesocyclonemgr.setAll(data);
});

// Both managers cap themselves by count, but nothing ever dropped features for
// being old: fadeStrikes/fadeCyclones existed and were never called, so a quiet
// day left half-hour-old strikes on the map until the ring buffer wrapped.
const FADE_INTERVAL_MS = 5 * 60 * 1000;
let fadeInterval: number | undefined;
let fadeDelay: number | undefined;
let lastFadeAt = Date.now();
const runFade = () => {
  lastFadeAt = Date.now();
  // A past window's strikes are the step's half hour, drawn anew on every step.
  if (get(archiveWindow)) return;
  strikemgr.fadeStrikes();
  mesocyclonemgr.fadeCyclones();
};
const stopFade = () => {
  window.clearTimeout(fadeDelay);
  fadeDelay = undefined;
  window.clearInterval(fadeInterval);
  fadeInterval = undefined;
};
const startFadeInterval = () => {
  if (screenshot || fadeInterval !== undefined || isPageHidden()) return;
  fadeInterval = window.setInterval(runFade, FADE_INTERVAL_MS);
};
const scheduleFade = () => {
  stopFade();
  if (screenshot || isPageHidden()) return;
  const remaining = Math.max(0, FADE_INTERVAL_MS - Math.max(0, Date.now() - lastFadeAt));
  if (remaining < FADE_INTERVAL_MS) {
    fadeDelay = window.setTimeout(() => {
      fadeDelay = undefined;
      if (isPageHidden()) return;
      runFade();
      startFadeInterval();
    }, remaining);
    return;
  }
  startFadeInterval();
};
if (!screenshot) {
  startFadeInterval();
  const unsubscribeFadeVisibility = onVisibilityChange((visible) => {
    if (!visible) {
      stopFade();
      return;
    }
    if (Date.now() - lastFadeAt >= FADE_INTERVAL_MS) runFade();
    scheduleFade();
  });
  onDestroy(() => {
    unsubscribeFadeVisibility();
    stopFade();
  });
}

// Was `export let lm`, assigned from inside the component: an outward binding
// for a named import that nothing used, and a prop you cannot write to in
// Svelte 5. It is reachable as window.lm, which is what the apps call.
const lm = new LayerManager({
  settings: window.settings,
  nanobar: nb,
  // The flight's own page opens on the radar, whatever map was up last.
  initialCapability: flightOnly ? "radar" : openingLink.layer,
  capabilities: [
    {
      name: "radar",
      capability: RadarCapability,
      additionalLayers: [
        stormGroupLayer, pulseLayer, cellLayer, cloudHintLayer, mesocycloneLayer, ...flashes.layers, lightningLayer,
        motionArrows.layer, ...chase.layers, ...chaseTeamLayer.layers, flightTrackLayer.layer, stationLayer.layer,
        labelsOnly(),
        radolanOverlay({ networks: true }),
        siteSweep.layer, beamRings.layer, siteMarks.layer, sectionLineLayer.layer, measureLayer.layer,
      ],
      options: {
        nanobar: nb,
        socket_io: radarSocketIO,
        screenshot,
      },
    },
    {
      name: "lightning",
      capability: LightningCapability,
      additionalLayers: [labelsOnly()],
      options: {
        nanobar: nb,
        hasBaseLayer: true,
        socket: radarSocketIO,
      },
    },
    {
      name: "cells3d",
      capability: Cells3DCapability,
      // No OpenLayers layers: MapLibre draws this one. The bare ol/Map it still
      // receives is the camera the layer switcher previews and the shared View
      // rides on. On meteoair's own page it draws the whole sky, its weak rain
      // as well as its storms; a flight from the map flies among storms.
      options: { nanobar: nb, hasBaseLayer: true, fillSky: flightOnly },
    },
    {
      name: "precipTypes",
      capability: PrecipitationTypesCapability,
      additionalLayers: [labelsOnly(), radolanOverlay()],
      options: {
        nanobar: nb,
      },
    },
    {
      name: "clouds",
      capability: CloudsCapability,
      additionalLayers: [labelsOnly()],
      options: {
        nanobar: nb,
        screenshot,
      },
    },
    {
      name: "rainTotals",
      capability: RainTotalsCapability,
      additionalLayers: [labelsOnly()],
      options: {
        nanobar: nb,
        screenshot,
      },
    }].filter((descriptor) => capabilityEnabled(descriptor.name))
    // The rain totals' map only in a build that offers it: without the flag no link opens it either.
    .filter((descriptor) => descriptor.name !== "rainTotals" || FEATURES.rainTotals)
    // A screenshot is of the radar map. Without the 3D one, MapLibre and the
    // storm volumes are never loaded.
    .filter((descriptor) => !screenshot || descriptor.name === "radar"),
});
window.lm = lm;

/* The tool rail's Lightning: the strikes nearest the flat map's middle, looked
   for again as they arrive and as the map moves, and the map taken to them.
   Not on a screen without the rail, nor in a build without it. */
function findStrikes() {
  if (!FEATURES.radarTools || !railFits(window.innerWidth, window.innerHeight, dd.isApp())) return;
  const flat = lm.maps[0];
  const [centre, size] = [flat.getView().getCenter(), flat.getSize()];
  if (!centre || !size) return;
  const inView = Math.hypot(...size) / 2 * (flat.getView().getResolution() ?? 0);
  strikesNear.set(nearestStrikes(centre, lightningSource.getFeaturesInExtent(strikeSearchBox(centre, inView))
    .map((strike) => (strike.getGeometry() as Point).getCoordinates()), inView));
}
lightningSource.on("change", findStrikes);
onDestroy(mapView.subscribe(findStrikes));
/** The least zoom it goes to a storm at: a storm and what is around it. */
const LIGHTNING_ZOOM = 8;
function goToLightning() {
  const spot = get(strikesNear);
  if (!spot) return;
  const view = lm.maps[0].getView();
  lightningLayerVisible.set(true);
  view.animate({ center: spot, zoom: Math.max(view.getZoom() ?? 0, LIGHTNING_ZOOM), duration: 500 });
}

/* The 3D map drapes the same radar frame the flat map is showing, so the two
   never disagree about what the weather is. RadarCapability already resolves
   which frame is current and what its tiles are; this forwards it, with its
   scan, instead of working it out a second time. The 3D map waits for the
   storms' volumes to reach that scan; see lib/scans.ts. */
const cells3d = lm.getCapability("cells3d") as Cells3DCapability | undefined;
const radarCap = lm.getCapability("radar") as RadarCapability | undefined;
/* A link that says whether the sender had the stations on is shown as it says. */
if (radarCap && !screenshot && !flightOnly && openingLink.overlays?.stations === undefined && !openingLink.station) {
  onDestroy(startStationDefault(radarCap, window.settings));
}
if (cells3d && radarCap) {
  // HX and the networks, whichever product the flat map draws: the storms on
  // the 3D map are the column already, and are judged against these scans.
  // In a past window, the step on screen's: the scan its storms are from.
  const forwardRadarFrame = () => {
    const at = get(archiveStep);
    if (at !== null) {
      const observed = radarCap.observedAt(at);
      cells3d.setRadarFrame(observed?.url ?? null, at, observed?.tiles);
      return;
    }
    const step = radarCap.getMostRecentObservation();
    const frame = radarCap.clientGrid?.[step];
    cells3d.setRadarFrame(frame?.url ?? null, step, frame?.tiles);
  };
  // The networks' own newest frames go the same way: the 3D map drapes them
  // over their countries, cut out of DWD's frame as the flat map does.
  const forwardNetworkFrames = () => {
    const at = get(archiveStep);
    cells3d.setNetworkFrames(at === null ? radarCap.liveNetworkFrames() : radarCap.observedAt(at)?.networks ?? {});
  };
  radarCap.addObserver((subject) => {
    if (subject === "grid") {
      forwardRadarFrame();
      if (get(archiveWindow)) forwardNetworkFrames();
    }
    if (subject === "networks") {
      forwardRadarFrame();
      forwardNetworkFrames();
    }
  });
  archiveStep.subscribe(() => {
    forwardRadarFrame();
    forwardNetworkFrames();
  });
  // A new run means new cells as well as a new frame. Not in a hidden tab,
  // where it was the cells and megabytes of volumes for nobody; the newest
  // run is fetched on the way back. Nor in a past window, which no run changes.
  radarSocketIO.on("cells", () => {
    if (!get(archiveWindow)) whenVisible("cells3d", () => cells3d.newRun());
  });
  // And every network's runs, which have no KONRAD3D run to follow, as they
  // are built; in a hidden tab, once, on the way back.
  radarSocketIO.on("volumes", () => {
    if (!get(archiveWindow)) whenVisible("cells3dVolumes", () => cells3d.newVolumes());
  });
  // The same strikes the flat map is drawing, read out of its ring buffer
  // rather than collected a second time off the socket.
  cells3d.setStrikeSource(lightningSource);
  // And the frames of the last two hours, for an earlier scan the reader
  // picks to have its own radar under it, as the flat map would show it.
  cells3d.setRadarHistory((step) => radarCap.observedAt(step));
}

/* The tags are judged against the same radar: a frame landing ahead of its
   scan's cores takes their tags off, and the cores landing (the nudges
   below) put them back. */
if (radarCap && hintsWanted) {
  // In a past window, the step on screen's.
  const forwardHintRadar = () => {
    const at = get(archiveStep);
    const observed = at === null ? null : radarCap.observedAt(at);
    hints.setRadar(at === null ? radarCap.liveRadarScans() : { scan: observed ? at : null, networks: observed?.networks ?? {} });
  };
  radarCap.addObserver((subject) => {
    if (subject === "grid" || subject === "networks") forwardHintRadar();
  });
  archiveStep.subscribe(forwardHintRadar);
}

// The cores are rebuilt with each run, so the tags follow the same nudge.
// Without the loading bar: a refresh of something already on screen.
// None of the three in a past window: they are the live sky's.
radarSocketIO.on("cells", (cells) => {
  if (get(archiveWindow)) return;
  whenVisible("cloudHints", () => void reloadCloudHints(Math.floor(cells.reference_time / 1000), quietly));
});
// A radar published new sweeps: the open one's are refetched, in a visible tab.
radarSocketIO.on("sweeps", (event) => {
  if (get(archiveWindow)) return;
  whenVisible("siteSweeps", () => void siteSweeps.sitePublished(event.site));
});

// And with each network's runs as they are built, which no KONRAD3D run announces.
radarSocketIO.on("volumes", () => {
  if (get(archiveWindow)) return;
  whenVisible("cloudHints", () => void reloadCloudHints(undefined, quietly));
});
void reloadCloudHints();

// Thin scrollbars that show only while something scrolls; see lib/scrollbars.ts.
installScrollbars();

// The panels' "open in 3D" links and the tags above all switch through this,
// and the way back (see below) through the same manager.
if (cells3d) registerOpen3D(() => lm.setTarget("cells3d", "map"), (cap) => lm.setTarget(cap, "map"));
/* A storm panel's radars open in site mode, which is the flat map's: from
   the 3D map that is a switch, not a detour to come back from. */
registerOpenRadar(() => {
  if (get(sharedActiveCap) === "radar") return;
  forget3DOrigin();
  lm.setTarget("radar", "map");
});

/*
 * A phone has room for the 3D map or the flat map's playback, not both.
 *
 * The 3D map is kept when the reader leaves it, so coming back is instant,
 * and playback keeps every frame it steps through. Together they passed
 * iOS's 2 GB for a web view on an iPhone 16 Pro, which killed it (October
 * 2026). So stepping through frames, by Play or by a hand on the strip, lets
 * the 3D map go, to be built again when it is next opened (the player itself
 * is always open, so opening it says nothing), and opening the 3D map lets
 * playback's frames go at once:
 * closing the player only lets them go on the flat map's next drawn frame,
 * which does not come while the 3D map is on screen.
 */
if (cells3d && isHandheld()) {
  browsingFrames.subscribe((browsing) => { if (browsing) cells3d.unload(); });
}
sharedActiveCap.subscribe((cap) => { if (cap === "cells3d") dropEarlierFrames(); });
/*
 * A flight wants all the memory a phone has, and the flat maps' is let go
 * of at take-off rather than once they have been hidden a while: their
 * frames and tiles, their drawings, the workers that pack their tiles. All
 * of it comes back on demand, slower, once the reader is on the radar map
 * again. The 3D map lets go of what Studio kept for itself (`setFlying`).
 */
studioFlying.subscribe((flying) => {
  if (!flying) return;
  dropEarlierFrames();
  radarCap?.stopPreload();
  for (const map of lm.maps) if (!map.getTarget()) releaseMap(map);
  stopPacking();
});

/*
 * The flight over, and the reader back on a flat map: the 3D map goes
 * altogether, rather than being kept for a quick way back. It holds the
 * flight's whole world (terrain, imagery, the storms' volumes, Studio's
 * layer), which is the most memory the page ever has, and the flat map is
 * where the reader chose to be. Built again the next time it is opened.
 * Once Studio is gone, which still talks to it on the way out.
 */
let flightWasUp = false;
const noteFlight = () => {
  if (get(studioOpen) && (get(studioFlying) || get(flightPlanAsked) || get(studioFlightOnly) || get(flightRequest))) flightWasUp = true;
};
const unloadAfterFlight = () => {
  if (!flightWasUp || get(studioOpen)) return;
  if (get(sharedActiveCap) !== "cells3d") {
    flightWasUp = false;
    void tick().then(() => cells3d?.unload());
    return;
  }
  // Studio closed on the 3D map, and the reader stays on it: a later switch is their own, which keeps it.
  // Unless the same change goes on to the flat map (the flight's page does), which it has by the next tick.
  void tick().then(() => {
    if (!get(studioOpen) && get(sharedActiveCap) === "cells3d") flightWasUp = false;
  });
};
for (const store of [studioOpen, studioFlying, flightPlanAsked, flightRequest]) store.subscribe(noteFlight);
studioOpen.subscribe(unloadAfterFlight);
sharedActiveCap.subscribe(unloadAfterFlight);

/*
 * The way back from a detour to the 3D map: a tag or a panel's "open on the
 * 3D map" took the reader there from the flat map, and a button on the 3D
 * map takes them back (lib/open3d.ts). The camera settles to nadir and
 * north-up over the view they left first, so the flat map appears where the
 * 3D one landed and nothing jumps. A storm open at the time stays open, on
 * the flat map's sheet.
 *
 * Only for a detour. A 3D map picked from the switcher or opened by a link
 * has nothing to go back to, and the origin is forgotten as soon as the
 * reader is on any other map by their own doing.
 */
sharedActiveCap.subscribe((cap) => { if (cap !== "cells3d") forget3DOrigin(); });
// Studio is a mode of the 3D map, and goes with it.
sharedActiveCap.subscribe((cap) => { if (cap !== "cells3d") closeStudio(); });
// Its button, where this build offers it (features.ts); a Studio link opens it regardless (lib/urlState.ts).
const studioOnOffer = FEATURES.studio && studioOffered();
const loadStudio = () => Promise.all([import("./components/studio/Studio.svelte"), loadStudioText()])
  .then(([module]) => module);
// The view from the ground (lib/studio/skywatch), which takes Studio's place on the map while it is asked for.
const loadSkywatch = () => import("./components/skywatch/Skywatch.svelte");
let leaving3D = false;
function backFrom3D(): void {
  const origin = origin3D();
  if (!origin || leaving3D || !cells3d) return;
  leaving3D = true;
  cells3d.leave(origin.view).finally(() => {
    leaving3D = false;
    returnFrom3D();
  });
}

/**
 * Whether this is a device with a real pointer that can hover.
 *
 * Asked once. A touch screen reports neither, and a hover cursor there is a
 * style nobody can see bought with a hit test on every frame of every drag.
 */
const finePointer = typeof window === "undefined" || !window.matchMedia
  ? null
  : window.matchMedia("(hover: hover) and (pointer: fine)");

/*
 * Tapping a storm opens its history, and tapping the map beside everything on
 * it the precipitation at that point (`askHere`), so an object under the
 * finger always goes before the place it is at. `forEachFeatureAtPixel` stops
 * at the first cell feature under the finger, which may be the path or the
 * forecast dots as easily as the centroid; they all carry their track's code.
 *
 * A cell before a "3D" tag, when the finger is on both: the tag sits beside
 * its core, which is usually inside a cell, so it caught taps aimed at the
 * cell and switched maps instead of opening the storm. The 3D map ranks the
 * two the same way. The tag answers where no cell is under the finger.
 */
/*
 * The first hit test on a page costs 150 ms whatever it asks: OpenLayers
 * times canvas readback three ways, 50 ms each, to choose how to read its
 * hit-detection canvas, and only then answers. That was the first hover over
 * the map, or the first tap on a storm, freezing the map. Asking any question
 * once the map is drawn and the page is idle pays it while nobody is waiting.
 * The benchmark is OpenLayers' own and runs once for the page, and any drawn
 * vector layer gets it there.
 */
function whenIdle(task: () => void) {
  // Missing from older Safari, whatever the DOM types say.
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(task, { timeout: 5000 });
  else window.setTimeout(task, 2000);
}

lm.forEachMap((map) => {
  /* `mapExtent4326` is published on moveend, so on a cold load (where the
     view comes from the URL before the map has a target) it stays null until
     the user pans, and the layer would sit empty behind a map full of storms.
     The first completed render is when there is a viewport to ask about. */
  map.once("rendercomplete", () => {
    if (!screenshot) whenIdle(() => map.hasFeatureAtPixel([0, 0]));
    const size = map.getSize();
    if (!size) return;
    stormmgr.reload(transformExtent(
      map.getView().calculateExtent(size),
      "EPSG:3857",
      "EPSG:4326",
    ) as [number, number, number, number], { nanobar: nb });
  });

  /**
   * The storm a mesocyclone's ring under `pixel` turns in: the tracked one
   * nearest it (lib/mesocyclones.ts). Measured against the ring as drawn
   * rather than hit-tested, the icon being hollow where a finger lands.
   * DWD's only: a rotation signature opens what it says (`signatureAt`).
   */
  const mesocycloneStorm = (pixel: number[]): string | undefined => {
    if (!mesocycloneLayer.getVisible() || !cellLayer.getVisible()) return undefined;
    const meso = mesocycloneSource.getClosestFeatureToCoordinate(
      map.getCoordinateFromPixel(pixel),
      (feature) => feature.get("source") !== "meteocool",
    );
    if (!meso) return undefined;
    // EPSG:3857 already, as the manager files them.
    const at = (meso.getGeometry() as Point).getCoordinates();
    const [x, y] = map.getPixelFromCoordinate(at);
    if (Math.hypot(x - pixel[0], y - pixel[1]) > mesoRadiusPx(meso.get("intensity")) + 4) return undefined;
    const [lon, lat] = toLonLat(at);
    return stormmgr.stormAtMesocyclone(lon, lat) ?? undefined;
  };

  /** Where the rotation signature under `pixel` stands, as [lon, lat]; undefined with none there. */
  const signatureAt = (pixel: number[]): [number, number] | undefined => {
    if (!mesocycloneLayer.getVisible()) return undefined;
    const at = map.forEachFeatureAtPixel(
      pixel,
      (feature) => (feature.get("source") === "meteocool" ? feature.getGeometry() : undefined),
      { layerFilter: (layer) => layer === mesocycloneLayer, hitTolerance: 8 },
    );
    return at instanceof Point ? toLonLat(at.getCoordinates()) as [number, number] : undefined;
  };

  if (map.get("capability") === "radar") {
    onDestroy(sections.attach(map));
    onDestroy(measure.attach(map));
  }

  /**
   * A tap on none of the marks puts away what a tap beside it does: a
   * station's sheet, the selected storm, and, past its reach, an open radar,
   * and then only it, since the storm a storm-relative sweep is read against
   * stays selected. Whether there was any of it.
   */
  const putAway = (coordinate: number[]): boolean => {
    let open = false;
    if (stationLayer.layer.getVisible() && get(selectedStation)) {
      selectedStation.set(null);
      open = true;
    }
    if (get(siteMode)) {
      const [lon, lat] = toLonLat(coordinate);
      if (!siteSweeps.reaches(lon, lat)) {
        siteSweeps.close();
        return true;
      }
    }
    if (get(cellLayerVisible) && get(selectedStorm)) {
      selectedStorm.set(null);
      stormDetails.set(false);
      open = true;
    }
    return open;
  };

  /**
   * What is falling here: the tapped point's precipitation in the tray, as
   * the point menu's "Radar" opens it. With a point up, a tap elsewhere lets
   * it go, and its "More" with it, and the next tap asks again; one on its
   * own marker opens the rest there is to ask (PointMenu).
   *
   * Only where the tray can answer: on the radar, at its full size, with its
   * player up and not under a phone's sheet, and not in a past window, which
   * has no strip for a point.
   */
  const askHere = (coordinate: number[]) => {
    if (map.get("capability") !== "radar" || map.getTargetElement()?.id !== "map") return;
    if (get(smallScreen) && (get(sectionLine) || get(modelCompareAt))) return;
    const asked = get(inspectLatLon);
    if (asked) {
      const [x, y] = map.getPixelFromCoordinate(fromLonLat([asked[1], asked[0]]));
      const [tapX, tapY] = map.getPixelFromCoordinate(coordinate);
      if (Math.hypot(x - tapX, y - tapY) <= INSPECT_MARK_PX) {
        pointMenuAt.set(asked);
        return;
      }
      inspectLatLon.set(null);
      return;
    }
    if (get(bottomToolbarMode) !== "player" || get(archiveWindow)) return;
    haptic("tick");
    const [lon, lat] = toLonLat(coordinate);
    inspectLatLon.set([lat, lon]);
  };

  /* The press a tap came from, kept from its release: the tap itself is only
     reported once a second one has had its chance, and another press may have
     begun by then. */
  let press = currentPress();
  map.on("click", () => { press = currentPress(); });

  map.on("singleclick", (event) => {
    /* A line being drawn takes the tap as its next end, before anything
       under it; and a tap on one of its handles is a hold that did not move. */
    if (sections.aiming) {
      const [lon, lat] = toLonLat(event.coordinate);
      sections.aimedAt(lon, lat);
      return;
    }
    if (sections.placing) {
      const [lon, lat] = toLonLat(event.coordinate);
      sections.endAt(lon, lat);
      return;
    }
    if (measure.placing) {
      measure.tapAt(toLonLat(event.coordinate) as [number, number]);
      return;
    }
    if (sections.handleAt(map, event.pixel as [number, number]) || measure.handleAt(map, event.pixel as [number, number])) return;
    /* The release of a hold, whose answer is the point menu: a mark under the
       finger does not open over it. */
    if (press.held) {
      putAway(event.coordinate);
      return;
    }
    /* A radar's mark opens it in site mode, before anything under it: the
       mark is a fixed place, and a storm passing over it is tapped beside it.
       Tapped again, the open radar closes, as its tray's close does; a greyed
       radar's page likewise. */
    if (siteMarks.layer.getVisible()) {
      const radar = map.forEachFeatureAtPixel(
        event.pixel,
        (feature) => {
          const code = feature.get("radarSite") as string | undefined;
          return code ? { code, unavailable: feature.get("unavailable") === true } : undefined;
        },
        { layerFilter: (layer) => layer === siteMarks.layer, hitTolerance: 4 },
      );
      if (radar?.unavailable) {
        if (get(unavailableRadarInfo) === radar.code) {
          unavailableRadarInfo.set(null);
          return;
        }
        radarInfoOpen.set(false);
        unavailableRadarInfo.set(radar.code);
        return;
      }
      if (radar) {
        if (get(siteMode)?.site === radar.code) siteSweeps.close();
        else siteSweeps.open(radar.code);
        return;
      }
    }
    /* A rotation signature: what it says, in the point menu at its place,
       before any storm under it. DWD's detections open the storm they turn
       in, below. */
    const signature = signatureAt(event.pixel);
    if (signature) {
      pointMenuAt.set([signature[1], signature[0]]);
      return;
    }
    const cellsShown = get(cellLayerVisible);
    const code = cellsShown
      ? map.forEachFeatureAtPixel(
        event.pixel,
        // Not a mark fading out for good (lib/stormEasing.ts): what it was is gone.
        (feature) => (feature.get("leaving") ? undefined : feature.get("storm") as string | undefined),
        { layerFilter: (layer) => layer === cellLayer, hitTolerance: 6 },
      ) ?? mesocycloneStorm(event.pixel)
      : undefined;
    /* One of the reader's own flights, where no storm is: its card, at the
       tap. Any other tap puts an open one away (FlightTrackCard.svelte). */
    if (!code && flightTrackLayer.layer.getVisible()) {
      const track = map.forEachFeatureAtPixel(
        event.pixel,
        (feature) => feature.get("flightTrack") as string | undefined,
        { layerFilter: (layer) => layer === flightTrackLayer.layer, hitTolerance: 8 },
      );
      if (track && flightOnly) {
        // The flight's own page has no card: the flight's plan, as that one took off.
        const flown = get(flightTracks).find((one) => one.id === track);
        const start = flown ? startFrom(flown.first) : null;
        if (start) flightReplan.set({ start, track: { id: track, from: "start" } });
        return;
      }
      if (track) {
        const [lon, lat] = toLonLat(event.coordinate);
        selectedFlightTrack.set({ id: track, at: [lon, lat] });
        return;
      }
    }
    if (!code && cloudHintLayer.getVisible()) {
      const cloud = map.forEachFeatureAtPixel(
        event.pixel,
        (feature) => feature.get("cloud") as RadarVolume | undefined,
        { layerFilter: (layer) => layer === cloudHintLayer, hitTolerance: 4 },
      );
      if (cloud) {
        openCloudIn3D(cloud);
        return;
      }
    }
    /* A weather station, where no storm is: its values in a sheet. Any
       other tap puts an open one away. */
    if (!code && stationLayer.layer.getVisible()) {
      const station = map.forEachFeatureAtPixel(
        event.pixel,
        (feature) => feature.get("observed") as ShownStation | undefined,
        { layerFilter: (layer) => layer === stationLayer.layer, hitTolerance: 10 },
      );
      if (station) {
        selectedStation.set(station);
        return;
      }
    }
    /* Nothing under the finger. What was open goes, and that is all the tap
       does; with nothing to put away, it asks about the place. */
    if (!code) {
      if (!putAway(event.coordinate) && press.plain) askHere(event.coordinate);
      return;
    }
    const current = get(selectedStorm);
    const next = nextSelection(
      { code: current?.id ?? (current?.cell ? `cell:${current.cell.code}` : null), details: get(stormDetails) },
      code,
      get(smallScreen),
    );
    const tapped = stormmgr.stormFor(code);
    // A storm the map holds, kept with what is known of it if it is the open
    // one; a mark of the open selection the map does not hold (a cell's
    // forecast before its storm is found) leaves it as it is.
    if (tapped) selectedStorm.set(withStorm(current, tapped));
    stormDetails.set(next.details);
  });

  /*
   * The cursor says what is clickable, which on a map is otherwise invisible.
   *
   * A storm centroid is a 6px dot among a screenful of radar; nothing about it
   * says it answers a click, and on a desktop the pointer is the one channel
   * that can say so without drawing anything.
   *
   * It runs the same hit tests as the tap above, each with its tolerance, so
   * the pointer can never promise a mark that a click would then miss: a
   * radar's mark, a cell, a cloud's tag, a weather station. Written on
   * the map's own viewport rather than on the shared `#map` target, so a
   * capability switch cannot leave another one wearing this one's cursor.
   *
   * While a cross-section or a measured line waits for an end, a click
   * places that and nothing else, so the cursor says only whether it can go
   * here.
   */
  let cursor = "";
  const viewport = map.getViewport();
  const wear = (next: string) => {
    if (next === cursor) return;
    cursor = next;
    viewport.style.cursor = next;
  };
  if (map.get("capability") === "radar") {
    onDestroy(sectionPlacing.subscribe(() => wear("")));
    onDestroy(sectionAiming.subscribe((aiming) => wear(aiming ? "crosshair" : "")));
    onDestroy(measuring.subscribe((end) => wear(end ? "crosshair" : "")));
  }
  const hits = (pixel: number[], layer: unknown, hitTolerance: number) => map.hasFeatureAtPixel(pixel, {
    layerFilter: (candidate) => candidate === layer,
    hitTolerance,
  });
  map.on("pointermove", (event) => {
    // Nothing to say mid-drag: the cursor belongs to the pan for its duration,
    // and hit-testing every frame of one buys a style nobody is looking at.
    if (!finePointer?.matches || event.dragging) return;
    if (sections.aiming) {
      wear("crosshair");
      return;
    }
    if (sections.placing) {
      const [lon, lat] = toLonLat(event.coordinate);
      wear(sections.pointAt(lon, lat) ? "crosshair" : "not-allowed");
      return;
    }
    if (measure.placing) {
      wear("crosshair");
      measure.hoverAt(toLonLat(event.coordinate) as [number, number]);
      return;
    }
    const over = (siteMarks.layer.getVisible() && hits(event.pixel, siteMarks.layer, 4))
      || map.hasFeatureAtPixel(event.pixel, {
        layerFilter: (layer) => (layer === cellLayer && get(cellLayerVisible))
          || (layer === cloudHintLayer && layer.getVisible()),
        hitTolerance: 6,
      })
      || (stationLayer.layer.getVisible() && hits(event.pixel, stationLayer.layer, 10))
      || (flightTrackLayer.layer.getVisible() && hits(event.pixel, flightTrackLayer.layer, 8))
      || (get(cellLayerVisible) && mesocycloneStorm(event.pixel) !== undefined)
      || signatureAt(event.pixel) !== undefined;
    wear(over ? "pointer" : "");
  });
  /* A pointer that leaves over a cell never reports leaving it. */
  viewport.addEventListener("pointerleave", () => wear(""));
});

window.settings.setCb("mapRotation", (value) => {
  lm.setRotationEnabled(Boolean(value));
});
window.settings.setCb("latLonZ", (value) => {
  if (!value) return;
  const parts = String(value).split(",");
  if (parts.length !== 3) return;
  const [lat, lon, z] = parts.map(parseFloat);
  const view = lm.getCurrentMap()?.getView();
  if (!view) return;
  // The middle of the map element, which is what a URL's latLonZ records.
  view.setZoom(z);
  setElementCentre(view, fromLonLat([lon, lat]));
});

// Both of these used to finish a nanobar task keyed on the global `URL`
// constructor rather than on a URL string, and neither had a matching start.
async function reloadLightning() {
  const step = get(archiveStep);
  if (step !== null) {
    void showArchivedStrikes(step);
    return;
  }
  const strikes = await fetchLightningCache(nb).catch(() => null);
  if (!strikes || get(archiveWindow)) return;
  // Added to those here, which are the last half hour's: the cache is only the newest thousand.
  strikemgr.fadeStrikes();
  strikemgr.addStrikes(strikes.map((strike) => ({ lon: strike.lon, lat: strike.lat, time: Math.round(strike.time) })));
}

async function reloadCyclones() {
  if (get(archiveWindow)) return;
  const detections = await fetchMesocyclones(nb).catch(() => null);
  if (!Array.isArray(detections)) return;
  mesocyclonemgr.setAll(detections);
}

/**
 * A past window's strikes (lib/archive.ts): the half hour up to its step
 * (`archiveStep`), from the archive in three-hour pieces, aged against that
 * step. No socket strikes and no cache of the newest while one is open.
 */
async function showArchivedStrikes(step: number) {
  const strikes = await archiveStrikes.at(step);
  if (!strikes || get(archiveStep) !== step) return;
  strikemgr.clearAll();
  strikemgr.addStrikes(strikes.map((strike) => ({ lon: strike.lon, lat: strike.lat, time: strike.time_wall })));
}

/* Into a window, out of one, and every step in one. */
let strikesWindow: import("./lib/archive").ArchiveWindow | null = null;
derived([archiveWindow, archiveStep], (values) => values).subscribe(([past, step]) => {
  archiveStrikes.setWindow(past);
  setStrikeClock(past ? () => (get(archiveStep) ?? past.end) * 1000 : null);
  if (past !== strikesWindow) {
    const left = strikesWindow !== null && past === null;
    strikesWindow = past;
    liveStrikes.cancel();
    strikemgr.clearAll();
    if (left) {
      void reloadLightning();
      void reloadCyclones();
    }
  }
  if (step !== null) void showArchivedStrikes(step);
});

/* Storms: every one that overlapped the window, asked for once it opens; the live ones again once it is left. */
archiveWindow.subscribe((past) => {
  if (past) mesocyclonemgr.clearAll();
  if (stormmgr.setWindow(past)) stormmgr.reload(get(mapExtent4326), { force: true, nanobar: nb });
});

const lightningLoaded = reloadLightning();
const cyclonesLoaded = reloadCyclones();

/* The frame a link names, on a page without the player to take it: a
   screenshot's, or an embed's without the toolbar. Fixed for the page load,
   as the toolbar is only ever set by its address. */
if (radarCap && (get(toolbarVisible) !== "yes" || flightOnly)) onDestroy(followLinkedFrames(radarCap));

if (screenshot && radarCap) {
  const radar = radarCap;
  // A picture of a past window (a shared link's card) is of its frames, not
  // the live ones loaded first: waited for once the link has opened it. One
  // that never opens is the picture's timeout. A picture's page is closed
  // once taken, so the subscription is left to go with it.
  const shown = openingLink.window && openingLink.layer !== "cells3d"
    ? new Promise<void>((resolve) => {
      archiveWindow.subscribe((past) => { if (past) resolve(); });
    }).then(() => radar.whenLoaded())
    : radar.loaded;
  whenDrawn(
    radar.getMap(),
    Promise.allSettled([shown, lightningLoaded, cyclonesLoaded]),
    markScreenshotReady,
  );
}


/* Everything that has to happen when the page starts running again. The web
   never reached this: the hook existed for the two native apps to call, and
   nothing in the browser called it, so a tab that had been asleep sat on its
   expired frames until the next poke happened to arrive. lib/wakeup.ts is the
   browser's side of it. */
const unsubscribeWake = onWake(() => {
  // A picture is taken once; the entrypoint does not watch for wakes either.
  if (screenshot) return;
  lastFocus.set(new Date());
  if (window.matchMedia) {
    colorSchemeDark.set(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark )").matches);
  }
  /* socket.io's reconnect backoff is a timer, and it was suspended along with
     everything else, so the socket can sit disconnected for minutes after we
     are back. The poke that refreshes the map comes over it. */
  socketVisibility.onWake();
  if (radarSocketIO.disconnected) radarSocketIO.connect();
  /* The cells follow the map and the socket, and neither moves for a page
     that was away or a fetch that failed: nothing else would ask again. */
  void stormmgr.reload(get(mapExtent4326), { force: true, nanobar: nb }).then(approachFeed?.refresh);
  stormResolver.refresh();
  /* The map on screen catches up on what only switching to it fetches, and
     the tiles lost while the network was down are asked for again: neither
     OpenLayers nor MapLibre retries a tile that failed. */
  lm.resync();
  if (retryFailedTiles()) lm.forEachMap((map) => map.render());
  reloadLightning();
  reloadCyclones();
  void reloadCloudHints();
  stationmgr.resync();
  motionmgr.resync();
  flashmgr.resync();
  void refreshStatus();
});
onDestroy(unsubscribeWake);

/* With the socket gone, what it would have nudged is asked for every
   minute instead: the timeline and every network's newest frame, the
   strikes, the storms and the cells (the status has its own timer,
   lib/statusFeed.ts). Not in a hidden tab, which catches up on waking; not
   in a past window, which nothing nudges. */
const SOCKET_DOWN_REFRESH_MS = 60_000;
let socketDownTick: number | undefined;
function refreshWithoutSocket() {
  if (get(archiveWindow)) return;
  radarCap?.reloadAll();
  void reloadLightning();
  void reloadCyclones();
  void stormmgr.reload(get(mapExtent4326), { force: true, nanobar: quietly }).then(approachFeed?.refresh);
  stormResolver.refresh();
  void reloadCloudHints(undefined, quietly);
  cells3d?.newRun();
}
const unsubscribeSocketDown = socketDown.subscribe((down) => {
  window.clearInterval(socketDownTick);
  socketDownTick = down
    ? window.setInterval(() => whenVisible("socketDown", refreshWithoutSocket), SOCKET_DOWN_REFRESH_MS)
    : undefined;
});
onDestroy(() => {
  unsubscribeSocketDown();
  window.clearInterval(socketDownTick);
});

/* The apps call this directly. Routed through wake() so a native foreground
   and the browser signals that accompany it still only resync once. */
window.enterForeground = () => wake("native bridge");

/* The scheme can flip while the app is open, and the chrome follows it live,
   so the map has to as well or they end up disagreeing. Only while the basemap
   follows the system: writable.set() with an unchanged value notifies nobody,
   so the immediate first call here is a no-op. */
/** Whether the map is the flight's: flying, or Studio up for the flight alone. */
function flightsMap(): boolean {
  return get(studioOpen) && (get(studioFlying) || get(flightPlanAsked) || get(studioFlightOnly));
}
/**
 * The basemap on the map now: the flight's while it is the flight's, Studio's own while it is open, the map's otherwise.
 * The map's too under a storm's tour that Studio is up for alone: the reader is on their own map, looking at one storm of it.
 */
function drawnBaseLayer(): string {
  if (flightsMap()) return resolveBaseLayer(FLIGHT_BASEMAP);
  const studios = get(studioOpen) && !get(tourRequest)?.alone;
  return resolveBaseLayer(window.settings.get(studios ? "studioBaseLayer" : "mapBaseLayer"));
}
const baseLayerSub = colorSchemeDark.subscribe(() => {
  mapBaseLayer.set(drawnBaseLayer());
});
onDestroy(baseLayerSub);
// Into Studio and out of it, and into a flight and out of it, the basemap changes hands.
for (const store of [studioOpen, studioFlying, flightPlanAsked, studioFlightOnly]) {
  onDestroy(store.subscribe(() => mapBaseLayer.set(drawnBaseLayer())));
}

const refreshSub = tileRefreshSignal.subscribe((n) => {
  if (n > 0) lm.refreshTiles();
});
onDestroy(refreshSub);

/* Coming back online does not make OpenLayers re-request the tiles that failed
   while it was down, so nothing recovers on its own. That is what the banner's
   retry button was for; with the banner folded into the Latest pill there is no
   button, so the reconnection does it. */
let wasOnline = true;
const reconnectSub = networkStatus.subscribe(({ online }) => {
  if (online && !wasOnline) tileRefreshSignal.update((n) => n + 1);
  wasOnline = online;
});
onDestroy(reconnectSub);
onDestroy(cleanupUIConstants);

/* The URL from here on: the rest of the opening link, once there is data for
   it, then the address bar kept in step with the page, and Back and Forward. */
// Not on the flight's own page, whose address is the page's and says nothing of the map.
if (!flightOnly) {
  onDestroy(startUrlState({
    lm, settings: window.settings, stormmgr, stationmgr, cells3d, nanobar: nb,
  }));
}
onDestroy(exposeShareLink());

if (postInitCb) postInitCb(lm);

</script>

<style>
  :global(body) {
    margin: 0;
    padding: 0;
    overflow: hidden;
    /* The basemap earth colour, so nothing flashes under the tiles. */
    background-color: var(--mc-map-bg);
    color: var(--mc-text);
    font-family: var(--mc-font);
  }

  /* The one loading bar; lib/NanobarWrapper.ts builds it and runs it. Its
     fill used to be the bare class `.bar`, which also styled every bar of
     the chart skeletons (ChartSkeleton.svelte) with this one's glow. */
  :global(.nanobar) {
    position: fixed;
    left: 0;
    width: 100%;
    height: 2px;
    z-index: var(--mc-z-nanobar);
    top: var(--mc-safe-top);
    pointer-events: none;
  }
  :global(.nanobar-fill) {
    width: 0;
    height: 2px;
    background: var(--mc-brand);
    border-radius: 0 2px 2px 0;
    /* No glow: hard against the top edge, a blur can only spread downwards,
       and under the line it read as a second, fainter bar. */
  }

  /* .sl-toast-stack and the sl-alert parts live in src/glass.css. */

  /* The page itself is never zoomable.
     `manipulation` was not enough: it only turns off double-tap-to-zoom and
     still permits pinch, and the platforms treat a double-tap that turns into a
     drag as a pinch, which is how a double tap on the loop button in the
     player ended up zooming the whole page. `pan-x pan-y` allows scrolling and
     nothing else, so the diagnostics panel still scrolls, the map still pans,
     and the only zoom left anywhere is the map's own.
     Not `none`: that would take scrolling with it. Elements that want the whole
     gesture (the strip's swipe, the pill) still set `none` for themselves. */
  /* Anchored rather than floating over the tap: the map animates under a
     popup, and a panel that chases the storm is harder to read than one that
     stays put. Above the toolbar, clear of the bottom tray. */
  /* The drawer material (src/glass.css) supplies the fill, blur, shadow and
     ink; this is the frame. It does not scroll itself: the content scrolls
     inside it, so what runs past the top and bottom can fade out into the
     glass. A mask on the frame would fade the glass along with it. */
  .cell-details-panel {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: var(--mc-z-details);
    display: flex;
    flex-direction: column;
    max-width: min(392px, calc(100vw - 24px));
    max-height: calc(100vh - 24px);
    overflow: hidden;
    border: 1px solid var(--mc-drawer-edge);
    border-radius: var(--mc-radius-tray);
    box-sizing: border-box;
  }
  .cell-details-panel > .scroll {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 16px var(--mc-drawer-pad) var(--mc-fade-bottom);
    -webkit-mask-image: linear-gradient(to bottom,
      transparent, #000 var(--mc-fade-top),
      #000 calc(100% - var(--mc-fade-bottom)), transparent);
    mask-image: linear-gradient(to bottom,
      transparent, #000 var(--mc-fade-top),
      #000 calc(100% - var(--mc-fade-bottom)), transparent);
  }

  /* The bottom trays step aside for a sheet on a phone.

     The sheet is most of the screen there, and what is left of the map is the
     strip below it, which is exactly where the scale, the clock and the
     playback controls sit. Hidden through a class on <body>, which CellSheet
     sets while any sheet is up, rather than by not rendering them: the player
     owns subscriptions to the radar grid and its own playback state, and
     tearing that down and rebuilding it every time a sheet opens would be a
     lot of machinery moved for a visual answer. Both trays carry
     .bottomToolbar. */
  :global(body.cell-details-open .bottomToolbar) {
    display: none;
  }

  /* MapLibre is appended into the map element rather than replacing it, so it
     has to be told to fill it; OpenLayers sizes its own viewport. */
  :global(.maplibre-host) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }

  :global(*) {
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    touch-action: pan-x pan-y;
  }
</style>

{#if !dd.isApp() && !flightOnly}
  <Logo layerManager={lm} />
{/if}

<!-- toolbarVisible holds "yes"/"no", and "no" is a truthy string: testing the
     store itself left ?toolbar=no showing the whole toolbar. -->
{#if $toolbarVisible === "yes" && !flightOnly}
  <BottomToolbar layerManager={lm} />
{/if}

<!-- The second map of the tool rail's "Side by side". Before the first in the
     page, whose buttons stand over the two. -->
{#if $besideProduct}
  <Lazy load={loadBesideMap} floating let:module>
    <svelte:component this={module.default} layerManager={lm} mouse={finePointer?.matches ?? false} />
  </Lazy>
{/if}
<Map layerManager={lm} />
{#if FEATURES.placeSearch && $toolbarVisible === "yes" && !flightOnly && $sharedActiveCap === "radar"}
  <PlaceSearch layerManager={lm} />
{/if}
<!-- The glass veil over the map while the 3D map is brought up for the
     first time; gated on the active map as well, so switching away during
     the bring-up takes it with it. -->
{#if ($cells3dLoading || $cells3dFailed) && $sharedActiveCap === "cells3d"}
  <MapLoading failed={$cells3dFailed} onretry={() => cells3d?.retry()} />
{/if}
<!-- The way back to the map a tag or a panel came from; over the loading veil
     too, which may be failing. -->
{#if $detourOrigin && $sharedActiveCap === "cells3d" && $toolbarVisible === "yes" && !flightOnly}
  <BackFrom3D onback={backFrom3D} />
{/if}
<!-- The 3D map's legend and peel, once it is up. In the apps as
     well: their own chrome is the zoom, locate and compass column, and none
     of this is in it. A toolbar asked away is a display that wants none of
     it either. -->
{#if $sharedActiveCap === "cells3d" && !$cells3dLoading && !$cells3dFailed && $toolbarVisible === "yes"}
  {#if $studioOpen && $skywatchRequest && cells3d}
    <Lazy load={loadSkywatch} floating let:module>
      <svelte:component this={module.default} stage={cells3d} request={$skywatchRequest} />
    </Lazy>
  {:else if $studioOpen && cells3d}
    <!-- Studio takes the map's own chrome for looking away: its tools and
         timeline stand where the legend and the peel's tray do. -->
    <Lazy load={loadStudio} floating let:module>
      <svelte:component this={module.default} stage={cells3d} />
    </Lazy>
  {:else if !flightOnly}
    <!-- Not while a storm is open: a cut storm does not peel. -->
    {#if !$selectedStorm}
      <PeelSlider openStudio={cells3d && studioOnOffer && !$smallScreen ? openStudio : null}
        openFlight={cells3d && FEATURES.meteoair ? openFlightPlan : null}
        openSky={canWatchSky(lm, $cells3dFailed) ? () => watchSkyHere(lm) : null} />
    {/if}
    <Guide3D />
  {/if}
{/if}
{#if !flightOnly}
  <PointMenu layerManager={lm} />
  {#if !screenshot}<PointMore layerManager={lm} />{/if}
  <FlightTrackCard layerManager={lm} />
  <!-- A link's team; the app that names its own shows it itself. -->
  {#if $chaseWatched?.source === "link" && $sharedActiveCap === "radar"}
    <ChaseTeamPanel layerManager={lm} />
  {/if}
{/if}

<!-- The open radar's own page goes with the radar: closing the radar closes it. -->
{#if $radarInfoOpen && $siteMode}
  {#key `${$siteMode.site}:${$locale}`}
    <Lazy load={loadRadarInfo($siteMode.site, $locale)} floating let:module={[{ default: RadarInfo }, info]}>
      <svelte:component this={RadarInfo} code={$siteMode.site} {info}
        on:close={() => radarInfoOpen.set(false)}
        on:explain={() => { radarInfoOpen.set(false); radarExplainerOpen.set(true); }} />
    </Lazy>
  {/key}
{:else if $unavailableRadarInfo}
  <!-- A greyed mark's radar: its page alone, saying why there is nothing to open. -->
  {#key `${$unavailableRadarInfo}:${$locale}`}
    <Lazy load={loadRadarInfo($unavailableRadarInfo, $locale)} floating let:module={[{ default: RadarInfo }, info]}>
      <svelte:component this={RadarInfo} code={$unavailableRadarInfo} {info} unavailable
        on:close={() => unavailableRadarInfo.set(null)}
        on:explain={() => { unavailableRadarInfo.set(null); radarExplainerOpen.set(true); }} />
    </Lazy>
  {/key}
{/if}

{#if $satelliteInfoOpen}
  <!-- On the satellite that sees the clouds in view. -->
  <Lazy load={loadSatelliteInfo} floating let:module>
    <svelte:component this={module.default} first={satelliteFor(get(mapView)?.lon)} on:close={() => satelliteInfoOpen.set(false)} />
  </Lazy>
{/if}

{#if $meetYouCoolOpen}
  <Lazy load={loadMeetYouCool} floating let:module={[{ default: MeetYouCool }, radars]}>
    <svelte:component this={MeetYouCool} {radars} on:close={closeMeetYouCool} />
  </Lazy>
{/if}

{#if $radarExplainerOpen}
  <Lazy load={loadRadarExplainer} floating let:module>
    <svelte:component this={module.default} on:close={() => radarExplainerOpen.set(false)} />
  </Lazy>
{/if}

{#if $shareDialog}
  <!-- Keyed: a second press shares what is on screen now, from a fresh dialog. -->
  {#key $shareDialog}
    <Lazy load={loadShareDialog} floating let:module>
      <svelte:component this={module.default} {...$shareDialog} on:close={() => shareDialog.set(null)} />
    </Lazy>
  {/key}
{/if}


{#if $selectedStorm && $stormDetails}
  {#if $smallScreen}
    <!-- One glass sheet for whatever storm was tapped. On the 3D map, a storm
         KONRAD3D does not track is cut open on the map itself, so its sheet
         is only as tall as what it holds (a few facts and the dial that turns
         the cut) until it is pulled up for how the volume was built. -->
    <Lazy load={loadStormSheet} floating let:module>
      <svelte:component this={module[0].default} fitAtRest={cutOpen && compactSheet} onClose={closeSheet}
        let:expanded let:expand>
        <svelte:component this={module[1].default} selection={$selectedStorm}
          compact={cutOpen && compactSheet} {expanded} {expand} />
      </svelte:component>
    </Lazy>
  {:else}
    <div class="cell-details-panel mc-drawer">
      <div class="scroll mc-selectable">
        <Lazy load={loadStormDetails} let:module>
          <svelte:component this={module.default} selection={$selectedStorm} />
        </Lazy>
      </div>
    </div>
  {/if}
{:else if $selectedStorm && $smallScreen}
  <StormSelectionHint selection={$selectedStorm} />
{:else if ($sectionAiming || $sectionPlacing) && $sharedActiveCap === "radar"}
  <SectionHint onCancel={closeSection} />
{:else if $modelCompareAt}
  <!-- The model comparison, opened from the dry-weather strip: the same
       drawer a storm's details take, sheet on a phone and corner panel on a
       desktop. Keyed on the place and range: the panel fetches once, on
       mount. The sheet opens at full height: it is charts to read, and at
       half they were a strip of axis labels. -->
  {#key `${$modelCompareAt.lat},${$modelCompareAt.lon},${$modelCompareAt.hours ?? 24}`}
    <Lazy load={loadCompare($smallScreen)} floating let:module={[{ default: ModelCompare }, sheet]}>
      {#if sheet}
        <svelte:component this={sheet.default} onClose={closeCompare} full>
          <svelte:component
            this={ModelCompare}
            lat={$modelCompareAt.lat}
            lon={$modelCompareAt.lon}
            initialHours={$modelCompareAt.hours ?? 24}
            onClose={closeCompare} />
        </svelte:component>
      {:else}
        <div class="cell-details-panel mc-drawer">
          <div class="scroll mc-selectable">
            <svelte:component
              this={ModelCompare}
              lat={$modelCompareAt.lat}
              lon={$modelCompareAt.lon}
              initialHours={$modelCompareAt.hours ?? 24}
              onClose={closeCompare} />
          </div>
        </div>
      {/if}
    </Lazy>
  {/key}
{/if}

<!-- A weather station tapped on the radar map: a sheet on a phone that
     pulls up for its history, the corner drawer on a desktop, as a storm's. -->
{#if $selectedStation && $sharedActiveCap === "radar"}
  {#if $smallScreen}
    <Lazy load={loadStationSheet} floating let:module>
      <svelte:component this={module[0].default} onClose={closeStation}>
        <svelte:component this={module[1].default} station={$selectedStation} />
      </svelte:component>
    </Lazy>
  {:else}
    <div class="cell-details-panel mc-drawer">
      <div class="scroll mc-selectable">
        <Lazy load={loadStationDetails} let:module>
          <svelte:component this={module.default} station={$selectedStation} onClose={closeStation} />
        </Lazy>
      </div>
    </div>
  {/if}
{/if}

<!-- The cross-section along the line the reader drew: a sheet on a phone that
     stays short, the corner drawer on a desktop, as a station's. -->
{#if $sectionLine && $sharedActiveCap === "radar"}
  {#if $smallScreen}
    <Lazy load={loadCellSheet} floating let:module>
      <svelte:component this={module.default} onClose={closeSection} expandable={false}>
        <SectionPanel onClose={closeSection} onRetry={() => sections.retry()}
          onPlayPause={() => sections.playPause()} onSeek={(step) => sections.seek(step)}
          onShown={(covering) => sections.keepInSight(covering, true)} />
      </svelte:component>
    </Lazy>
  {:else}
    <div class="cell-details-panel mc-drawer">
      <div class="scroll">
        <SectionPanel onClose={closeSection} onRetry={() => sections.retry()}
          onPlayPause={() => sections.playPause()} onSeek={(step) => sections.seek(step)}
          onShown={(covering) => sections.keepInSight(covering, false)} />
      </div>
    </div>
  {/if}
{/if}

{#if $toolbarVisible === "yes" && !flightOnly}
  <NowcastPlayback cap={lm.getCapability("radar") as RadarCapability} />
  <!-- The radar's tools, where the screen has room for them. -->
  {#if FEATURES.radarTools && $sharedActiveCap === "radar"}
    <ToolRail onLightning={goToLightning} />
    {#if $readingValues && !$besideProduct}<ValueReadout map={lm.getCapability("radar").getMap()} mouse={finePointer?.matches ?? false} />{/if}
  {/if}
{/if}
<!-- Not on the flight's page, whose plan says when it is flown (Preflight.svelte). -->
{#if !flightOnly}<ArchiveFrame />{/if}
