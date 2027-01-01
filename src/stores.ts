import type { FollowState } from "./lib/follow";
import type { SiteMode, SiteSweepView } from "./lib/siteSweeps";
import type { RotationSignature } from "./lib/rotationSignatures";
import { DEFAULT_MANUAL_MOTION, type ManualMotion } from "./lib/srvMotion";
import { EMPTY_HEALTH, type ApiHealth } from "./lib/apiHealth";
import { NOT_DEGRADED, type DegradedState } from "./lib/degraded";
import { REACHABLE, type Reachability } from "./lib/reachability";
import { INITIAL_CONNECTION, type Connection } from "./lib/connectionState";
import { EMPTY_CADENCE, type Cadence } from "./lib/updateCadence";
import { DEFAULT_PRODUCT, OBSERVED_PRODUCTS, type NewestScans, type ObservedProduct, type ScanRange } from "./lib/observedProduct";
import { RVP6_ENCODING } from "./lib/rvp6";
import type { NoPicture } from "./lib/sideBySide";
import { showsForecastStep } from "./lib/freshness";
import { DEFAULT_CLOUD_STYLE, type CloudStyle } from "./lib/cloudStyle";
import type { CloudMapProduct } from "./lib/cloudMap";
import { DEFAULT_RAIN_WINDOW, type RainWindowHours } from "./lib/rainTotals";
import { defaultPeel } from "./lib/peel";
import { stationsOfferedAt } from "./lib/germany";
import { DEFAULT_STATION_CHOICE, type ShownStation, type StationChoice } from "./lib/stations";
import { derived, readable, writable } from "svelte/store";
import type { CellTrackProperties, HeavyRainArea, RainAt, RainTotals, Storm, StormGroup } from "./api";
import type { Section } from "./lib/section";
import type { ReelState } from "./lib/sectionReel";
import type { CountryNetwork } from "./api/events";
import { srvMotionOf, withCell, type StormSelection } from "./lib/stormSelection";
import { windowStep } from "./lib/archive";
import type { ArchiveWindow } from "./lib/archive";
import type { ServiceStatus } from "./lib/status";
import type { VolumeQuantity } from "./lib/volumeVelocity";

// XXX basically a list of places where global state was chosen instead of an actual, working
// abstraction.

export const bottomToolbarMode = writable<"collapsed" | "player" | "hidden">("collapsed");
/**
 * How many DismissableStrips (the radar/lightning strip above the toolbar)
 * are currently mounted; each is a fixed 104px tall. CellSelectionHint reads
 * this to stack itself above them: both float at roughly the same height above
 * the toolbar on their own, so without this they land on each other instead of
 * forming a notification-style stack.
 */
export const openStripCount = writable(0);
/** The cell hint bars mounted above the strips (CellSelectionHint): at most one, but counted, so an outgoing one cannot clear an incoming one's place. */
export const openHintCount = writable(0);
export const capDescription = writable<string>("Meteorology for everyone");
export const capLastUpdated = writable<Date | null>(null);
/** Which picture the clouds' map draws (caps/CloudsCapability.ts): the kind of cloud, or how high its top is. */
export const cloudMapProduct = writable<CloudMapProduct>("type");
/** Which window the rain totals' map draws (caps/RainTotalsCapability.ts): the last hour, six hours or day. */
export const rainWindow = writable<RainWindowHours>(DEFAULT_RAIN_WINDOW);
/**
 * What the rain totals' map has to draw: `loading` until the first answer,
 * the answer, `none` where there are no totals up to now, and `past` in a
 * past window, which has none.
 */
export const rainTotals = writable<RainTotals | "loading" | "none" | "past">("loading");
/**
 * The place tapped on the rain totals' map: its totals (`loading` until they
 * are here, `outside` where there are none, `failed` where asking did not
 * work), and the heavy-rain area it is in, if any. Null while nothing is asked.
 */
export interface RainAsked {
  lat: number;
  lon: number;
  at: RainAt | "loading" | "outside" | "failed";
  area: HeavyRainArea | null;
}
export const rainAsked = writable<RainAsked | null>(null);
/**
 * The frame on screen, and the newest observation the radar grid holds, as the
 * same unix-second steps the grid keys them by, or 0 before any grid has
 * arrived.
 *
 * The pair answers "is the map showing now?" independently of `live`, which
 * is also cleared when the radar is stale or a grid request fails. These two
 * only move when a frame changes, and both being 0 means there is no player
 * yet, not that the player is off the live edge.
 *
 * Held in one store and published through `setFrames` instead of written
 * separately, because a live grid refresh moves both halves at once and a
 * reader of the pair must never see half the move. As two stores it did: the
 * new observation landed while the indicator was still on the previous frame,
 * and for that one tick the map read as parked behind the live edge. That is
 * all the cell layer's gate in App.svelte needs to hide itself and drop the
 * selection with it, so the storm detail panel closed itself every few
 * minutes, under a reader who was in the middle of using it.
 */
const capFrames = writable<{ shown: number; newest: number }>({ shown: 0, newest: 0 });

/**
 * Publish either half of the frame pair, or both in one update.
 *
 * A write that changes nothing wakes nobody: `processRadar` republishes the
 * newest step after every grid, and on the live path `resetToLatest` has
 * already said the same thing on its way past.
 */
export function setFrames(next: { shown?: number; newest?: number }): void {
  capFrames.update((frames) => {
    const merged = { ...frames, ...next };
    return merged.shown === frames.shown && merged.newest === frames.newest ? frames : merged;
  });
}

/** The frame the player is showing. */
export const capTimeIndicator = derived(capFrames, (frames) => frames.shown);
/** The newest observation the grid holds. */
export const capLatestObservation = derived(capFrames, (frames) => frames.newest);
/** Whether the player is on a forecast step (`showsForecastStep`). */
export const onForecastStep = derived(capFrames, (frames) => showsForecastStep(frames.shown, frames.newest));
export const colorSchemeDark = writable<boolean>(false);
export const radarColormap = writable<string>("classic");

export const latLon = writable<[number, number] | null>(null);
/**
 * A point on the map the user tapped to ask about, as [lat, lon], or null for
 * "wherever I am". Separate from latLon: that one means the client's own
 * position and owns the blue dot, and a question about somewhere else must not
 * move it. Whatever is set here is what the forecast strip samples.
 */
export const inspectLatLon = writable<[number, number] | null>(null);
/**
 * Whether the radar has nothing for the client's own position: no echo at it
 * in any step of the grid, the two hours behind or the nowcast ahead. The
 * forecast strip's `hasPrecipitation` turned around: the strip shows when
 * there is rain to plot, and this is the moment it has nothing to say.
 *
 * Only ever answered from a grid sampled at `latLon`, never one sampled at a
 * tapped point, so asking about somewhere else leaves it as it was. False
 * whenever the answer is not known: no position, or no grid for it yet.
 */
export const dryAtUser = writable<boolean>(false);
/**
 * A point the map was held down on, or a tapped one whose "More" was pressed,
 * as [lat, lon], while the choice of what to ask about it is up (the
 * precipitation there, or the forecast). Null when no choice is being
 * offered. See PointMenu.
 */
export const pointMenuAt = writable<[number, number] | null>(null);
/**
 * Where the model comparison is open for, or null when it is shut. A store
 * instead of one component's state: the dry-weather strip over the tray opens
 * it, on the range it was showing, and so does a long press on the map. Open
 * it through `openModelCompare` in lib/modelCompare.ts.
 */
export const modelCompareAt = writable<{ lat: number; lon: number; hours?: number } | null>(null);
/**
 * Bumped on every hold on the map, whichever layer is showing. Separate from
 * inspectLatLon because a hold means "I am asking about the map" to strips that
 * have nothing to do with a point (the lightning histogram covers the whole
 * viewport), while only the radar strip wants the coordinate and the marker.
 */
export const mapTapped = writable<number>(0);
/**
 * What the map is currently showing, as [minLon, minLat, maxLon, maxLat], or
 * null before the first render. Published so components can reason about the
 * view without holding a map: whether the radar covers any of it, which area a
 * viewport-wide reading is about.
 */
export const mapExtent4326 = writable<[number, number, number, number] | null>(null);

/** Where the map on screen is looking; see `mapView`. */
export interface MapView {
  lat: number;
  lon: number;
  /** In the flat map's zoom levels, which the 3D map's run one below. */
  zoom: number;
  /** The 3D map's tilt and heading, in degrees; absent on the flat maps. */
  pitch?: number;
  bearing?: number;
}

/**
 * The camera of whichever map is showing, published when it comes to rest.
 *
 * Both kinds of map write it (LayerManager for the OpenLayers ones, the 3D
 * capability for MapLibre), so the one reader, the URL (lib/urlState.ts),
 * does not have to know which is on screen or reach into either. Null until
 * the first map has settled.
 */
export const mapView = writable<MapView | null>(null);

/* The shape and the transition rules live in lib/apiHealth.ts, so they can be
   tested without pulling a store or the generated client into the test. */
export const apiHealth = writable<ApiHealth>(EMPTY_HEALTH);

/**
 * Whether the map is in its degraded state, and which criteria put it there.
 *
 * Failed calls are only one of those criteria; what the whole set is lives in
 * lib/degraded.ts, and this store is written from there by lib/degradedStatus.ts
 * on a timer. Every criterion clears itself, but only if something keeps
 * asking. Before the timer the pill re-evaluated only when apiHealth happened
 * to change, so a state nothing was touching any more could sit on the map
 * indefinitely.
 */
export const degradedStatus = writable<DegradedState>(NOT_DEGRADED);

/**
 * Whether the backend answers at all, as the API calls find it. The rules are
 * lib/reachability.ts, and api/index.ts applies them.
 */
export const reachability = writable<Reachability>(REACHABLE);

/**
 * Where the connection's state machine is (online, degraded, offline or
 * catching up), and since when. The machine is lib/connectionState.ts, and
 * lib/connectionStatus.ts runs it; the pill and the diagnostics read this.
 */
export const connectionStatus = writable<Connection>(INITIAL_CONNECTION);

/**
 * The backend's publish rhythm as observed this session, written by
 * RadarCapability from the grid it already has. Read by the diagnostics panel
 * for "next update expected", and by the degraded criteria to tell a late
 * frame from a missing one.
 */
export const radarCadence = writable<Cadence>(EMPTY_CADENCE);

/**
 * Whether the radar frames on screen have been overtaken by the clock.
 *
 * Set the instant the page notices it has come back from not running, before
 * the refetch that fixes it has been answered, and cleared by the grid that
 * lands. Distinct from degradedStatus: that is a claim about the backend, this
 * is one about us. What counts as overtaken is lib/freshness.ts, and the wiring
 * is RadarCapability.
 */
export const radarStale = writable<boolean>(false);
/**
 * The backend's own verdict on what is late (`GET /v3/status`, lib/status.ts),
 * and when it was received; null with none to trust: none yet, a backend
 * without the route, one older than lib/status.ts's TRUST_MS, or a past
 * window, which has no now. While it is null the map's own rules judge
 * (lib/feedOutage.ts, lib/freshness.ts). Written by lib/statusFeed.ts.
 */
export const serverStatus = writable<{ status: ServiceStatus; receivedAt: number } | null>(null);
/**
 * Whether the socket the nudges come over has been gone for a while
 * (App.svelte). While it is, the map asks for what it would have been told
 * of on a timer of its own.
 */
export const socketDown = writable<boolean>(false);
/**
 * Whether the backend is replaying a recorded storm instead of serving live
 * weather, as a local one can. Replay rewrites every timestamp to the present, so nothing on the map can tell; the backend says so on the
 * radar timeseries, and the top pill says "Demo" where it would say "Latest".
 */
export const replay = writable<boolean>(false);
export const zoomlevel = writable<number>(3);

export const lightningLayerVisible = writable<boolean>(true);
/**
 * Where the strikes nearest the flat map's middle are, in its own
 * coordinates, or null with none near (lib/nearestStrikes.ts): of the last
 * half hour, or in a past window of the half hour up to its step.
 */
export const strikesNear = writable<[number, number] | null>(null);
export const layerswitcherVisible = writable<"yes" | "no">("yes");
export const toolbarVisible = writable<"yes" | "no">("yes");
export const cycloneLayerVisible = writable<boolean>(true);
/** meteocool's rotation signatures as the `mesocyclones` list last carried them (lib/rotationSignatures.ts). */
export const rotationSignatures = writable<RotationSignature[]>([]);
/** Whether tracked thunderstorm cells are drawn. */
export const cellLayerVisible = writable<boolean>(true);
/**
 * What the map key (StormKey) can turn off of the storm marks: a tracker's
 * storms, a strength's, or one kind of mark everywhere. Persisted as the
 * `hiddenStormMarks` setting; lib/stormMarks.ts applies it.
 */
export type StormMarkToggle = "dwd" | "meteocool" | "weak" | "moderate" | "strong" | "extreme"
  | "live" | "path" | "join" | "system" | "hail" | "rotation" | "forecast" | "volume";
export const hiddenStormMarks = writable<ReadonlySet<StormMarkToggle>>(new Set());
/**
 * Whether the 3D map draws KONRAD3D's cells as extruded tiers. Off unless the
 * reader turns it on: the radar volumes are the storms there, and the cells
 * land minutes after the radar under them (see lib/scans.ts).
 */
export const cells3dVisible = writable<boolean>(false);
/**
 * Whether the 3D map stands on the ground's relief (elevation at true scale,
 * and a faint hillshade) or on a flat sea-level plane. On unless the reader
 * turns it off (since 2026-10-01): the storms stand on z = 0 and are stretched
 * with the ground, so over the Alps they read only with the mountains under them.
 */
export const terrain3dVisible = writable<boolean>(true);
/**
 * Whether the player's loop starts two hours back, at the start of its strip,
 * rather than at now. The `playbackFromStart` setting; off by default.
 */
export const playbackFromStart = writable<boolean>(false);
/**
 * Where meteocool's nowcast draws, as RadarCapability publishes it: the
 * networks with a run at all, and those whose run has a lead at the step on
 * screen. Null before the first timeseries. What the
 * forecast step's wash leaves clear (layers/dwd.ts) and the player counts as
 * covered.
 */
export const nowcastCoverage = writable<{ withRun: CountryNetwork[]; shown: CountryNetwork[] } | null>(null);
/**
 * The domains whose radar has stopped arriving: by the backend's status,
 * Germany's (`de`) among them, else measured against DWD's newest scan
 * (lib/feedOutage.ts). The player says the weather service's data is not
 * coming in where they draw, rather than that there is no forecast there.
 */
export const stalledNetworks = writable<string[]>([]);
/**
 * Whether the backend serves the United States: true once its composite has
 * answered with a frame. Until then its ground stays under the no-radar
 * wash (layers/dwd.ts), and the forecast is not sampled from it, since an
 * environment without it draws nothing there.
 */
export const unitedStatesServed = writable<boolean>(false);
/**
 * "How the radar works" is open, from the radar product menu's "?". Held up
 * here, not in the menu: the tray the menu lives in can go while it is open.
 */
export const radarExplainerOpen = writable<boolean>(false);
/**
 * The share dialog, and the link it is open on (lib/share.ts). Held up here
 * with the other dialogs: the buttons that open it are in the map's controls
 * and in panels that can close while it is open.
 */
export const shareDialog = writable<{
  url: string;
  title: string;
  /** Whether the link made it onto the clipboard, which it is put on as the dialog opens. */
  copied: Promise<boolean>;
  /** A word under the link on what it carries, where that is not plain: a flight's start, not its weather. */
  note?: string;
} | null>(null);
/**
 * The open radar's own page (RadarInfo) is open, from the "i" in its tray.
 * Held up here with the explainer, which it links to: the tray can go while
 * it is open.
 */
export const radarInfoOpen = writable<boolean>(false);
/** The page about the clouds' satellites (SatelliteInfo) is open, from the "i" in their map's legend. */
export const satelliteInfoOpen = writable<boolean>(false);
/**
 * A radar's page opened from its greyed mark, by its code: a radar with no
 * sweeps to open in site mode, so its page stands alone and says so.
 */
export const unavailableRadarInfo = writable<string | null>(null);
/**
 * "meet you cool", the radars' dating screen, is open: only from
 * `#meetyoucool` in the address (App.svelte), with no way into it in the app.
 */
export const meetYouCoolOpen = writable<boolean>(false);
/**
 * Whether a phone or tablet draws the 3D map at its screen's full pixel
 * ratio instead of at 2x at most (lib/gpuBudget.ts). Off unless the reader
 * turns it on: a phone's 3x is 2.25 times the pixels, and the memory that
 * costs is what made the 3D map crash on iPhones.
 */
export const fullResolution3d = writable<boolean>(false);
/**
 * The 3D map's peel, 0 every storm whole to 1 down to its core (lib/peel.ts).
 * It stands where the style on the map starts it until the reader moves the
 * slider, which sets `peelManual`: from then on it is theirs, whatever the
 * style, for the rest of the visit.
 */
export const peelLevel = writable<number>(defaultPeel(DEFAULT_CLOUD_STYLE));
export const peelManual = writable<boolean>(false);
/**
 * How the 3D map draws its storms: a lit cloud, unlit light, or nested
 * shells (lib/cloudStyle.ts). Mirrors the `layer3dStyle` setting.
 */
export const cloudStyle = writable<CloudStyle>(DEFAULT_CLOUD_STYLE);
/**
 * Which scan the 3D map's storms are from, as Cells3DCapability.showScan
 * publishes it for the picker beside the peel slider. Scans are epoch
 * seconds on DWD's five-minute clock.
 */
export interface CloudsTime {
  /** The scan on the map; null for the newest, kept up to date as runs land. */
  shown: number | null;
  /** A scan being looked for, until it is on the map or turns out empty; null for none. */
  loading: number | null;
  /** How far that has got, 0 to 1. */
  progress: number;
  /** The newest scan, which "Latest" is and the earlier ones count back from; null before the first list. */
  newest: number | null;
  /** The last scan asked for that had nothing here, or could not be looked through, to say so. */
  missed: { scan: number; failed: boolean } | null;
}
export const cloudsTime = writable<CloudsTime>({ shown: null, loading: null, progress: 0, newest: null, missed: null });
/**
 * Which product the radar map's observed frames are drawn from, as the reader
 * picked it in the tray: HX with the networks around it, the merged
 * composite, the column maximum of every network, DMAX, or an echo top,
 * VIL or the reflectivity at a height of every network; see
 * lib/observedProduct.ts. Mirrors the
 * `radarProduct` setting.
 */
export const observedProduct = writable<ObservedProduct>(DEFAULT_PRODUCT);
/**
 * What the radar map does with that choice, for the picker: what it draws
 * (the choice, or the default while the choice falls behind), how old each
 * product's newest scan is, and the range of scans its picture is made of
 * (`scanRange`), which the picker shows. Published by RadarCapability.
 */
export const radarProducts = writable<{
  chosen: ObservedProduct;
  drawn: ObservedProduct;
  scans: NewestScans;
  ranges: Record<ObservedProduct, ScanRange | null>;
}>({
  chosen: DEFAULT_PRODUCT,
  drawn: DEFAULT_PRODUCT,
  scans: Object.fromEntries(OBSERVED_PRODUCTS.map((product) => [product, null])) as NewestScans,
  ranges: Object.fromEntries(OBSERVED_PRODUCTS.map((product) => [product, null])) as Record<ObservedProduct, ScanRange | null>,
});
/**
 * What the bytes of the radar the map draws on the step on screen mean, its
 * `values.encoding`: RVP6 for reflectivity, which is every step but one an
 * echo top or VIL is drawn on (lib/columnValues.ts). The legend follows it,
 * so a step the default stands in on, or a forecast step, is read in dBZ.
 * Published by RadarCapability.
 */
export const drawnEncoding = writable<string>(RVP6_ENCODING);
/**
 * The product a second map draws side by side with the radar map
 * (lib/sideBySide.ts), or null with one map. Not kept.
 */
export const besideProduct = writable<ObservedProduct | null>(null);
/** What that map draws on the step on screen: its values' encoding, or why it draws none. Published by RadarCapability; null with one map. */
export const besideDrawn = writable<{ product: ObservedProduct; encoding: string; missing: NoPicture | null } | null>(null);
/**
 * Whether the 3D map is still being brought up for the first time.
 *
 * MapLibre is fetched on first use, then compiles its shaders, parses the
 * style and pulls the basemap, radar and storm volumes: several seconds on
 * a phone, with the main thread pegged for much of it. Set by
 * Cells3DCapability from the switch to that map until its first settled
 * frame; App draws a glass veil over the map while it is true, so the
 * half-built map is not what the reader watches.
 */
export const cells3dLoading = writable<boolean>(false);
/**
 * Whether bringing the 3D map up failed: MapLibre itself could not be
 * fetched, which is the first open of the 3D map on a network that is down,
 * or a tab that has outlived the deploy whose chunks it was asking for. The
 * veil says so and offers a way to try again, instead of spinning over a
 * blank map for as long as anyone looks at it.
 */
export const cells3dFailed = writable<boolean>(false);
/**
 * The storm selected on either map, or null for none; see lib/stormSelection.ts.
 *
 * One selection where there were two (a KONRAD3D cell and a radar volume,
 * exclusive): whichever of a storm, a cell or a box of sky was tapped, the
 * storm it belongs to is what is open, found by lib/stormResolver.ts.
 */
export const selectedStorm = writable<StormSelection | null>(null);

/**
 * What the flat map holds of the storms in view: the storms and the groups
 * of them that are one system, as StormManager last drew them, and which of
 * the storms it drew (absent until it has drawn). The panel reads how many
 * storms a storm's system has from it.
 */
export const heldStormGroups = writable<{ storms: Storm[]; groups: StormGroup[]; drawn?: ReadonlySet<string> }>({ storms: [], groups: [] });

/**
 * The selected storm's KONRAD3D track, for what still reads one: the family
 * chart, the 3D map's tap on an extruded cell, a `cell=` link.
 *
 * A compatibility view of `selectedStorm`, not a second selection. Setting a
 * cell selects it as a seed of its storm (or as another of the open storm's
 * cells, walking a family); setting null clears the selection.
 */
export const selectedCell = {
  subscribe: derived(selectedStorm, (storm) => storm?.cell ?? null).subscribe,
  set(cell: CellTrackProperties | null): void {
    selectedStorm.update((current) => (cell ? withCell(current, cell) : null));
  },
};
/**
 * How far the cutaway's slice is turned away from the storm's own track, in
 * degrees clockwise.
 *
 * Relative to the track instead of to north, because the track is what makes
 * a cut meaningful: along it is where an overhang shows, across it is where
 * the storm's width does. Zero is the along-track cut every storm opens with.
 * One value shared by the panel and the 3D map, so turning the slice in one
 * turns it in both. Two views of one storm cut two different ways would be
 * two different claims about it.
 */
export const cutRotationDeg = writable<number>(0);
/**
 * How far the slice has swung on its own, on top of `cutRotationDeg`.
 *
 * Apart from it because it changes every frame and is nobody's choice: the
 * angle a reader set belongs in a link, a moment of an idle sweep does not,
 * and the URL is written from `cutRotationDeg` at most four times a second,
 * a rate Safari starts refusing if it goes on. See `lib/cutSweep.ts`.
 */
export const cutSweepDeg = writable<number>(0);
/**
 * Whether the selected storm's detail panel is open, as opposed to only its
 * marks being drawn on the map.
 *
 * The two are one step on a desktop and two on a phone, where the panel covers
 * the storm it describes; lib/cellSelection.ts holds the rules and App.svelte
 * wires them to the map's click handler.
 */
export const stormDetails = writable<boolean>(false);
/**
 * `stormDetails` under its name from before storms, for the one line that
 * still says it (the 3D map's `select`, beside a line another branch is
 * removing); use `stormDetails`.
 */

/**
 * Whether the viewport is phone-sized, at the 620px the stylesheets already
 * use for it.
 *
 * A store instead of a call, because this decides what is rendered as well as
 * how it is painted: a component that read `window.innerWidth` once would
 * keep whatever the page loaded at through a rotation or a resized window.
 * Readable, not writable, so the media query stays the only writer.
 */
export const smallScreen = readable(
  typeof window !== "undefined" && window.matchMedia("(max-width: 620px)").matches,
  (set) => {
    if (typeof window === "undefined") return undefined;
    const query = window.matchMedia("(max-width: 620px)");
    const update = () => set(query.matches);
    query.addEventListener("change", update);
    update();
    return () => query.removeEventListener("change", update);
  },
);
export const snowLayerVisible = writable<boolean>(true);
export const logoStyle = writable<string>("full");

export const mapBaseLayer = writable<string>("light");
export const radarColorScheme = writable<string>("classic");

export const showForecastPlaybutton = writable<boolean>(true);

export const live = writable<boolean>(false);

/**
 * The past window the map is open in (lib/archive.ts), or null for live:
 * archive mode is "a window is open". Set by the picker in the player's tray
 * and by a link's `from=` and `to=`; cleared by the frame's way back to live
 * (ArchiveFrame).
 * While one is open the timeline spans it, every overlay with a past answers
 * for the step on screen, and what has none is hidden.
 */
export const archiveWindow = writable<ArchiveWindow | null>(null);

/**
 * The step on screen while a window is open, unix seconds, or null live:
 * the time the routes that answer for one are asked for (`at`). Its end
 * while the frame on screen is not one of its steps: before the timeline
 * has one, and on the flight's page, which has no player.
 */
export const archiveStep = derived(
  [archiveWindow, capTimeIndicator],
  ([past, shown]): number | null => (past ? windowStep(past, shown) : null),
);

/**
 * Whether the archive's picker (ArchivePicker) is open: from the Archive pill
 * in the player's tray, or from the frame's tab while a window is open.
 */
export const archivePickerOpen = writable<boolean>(false);

/**
 * A frame the player is asked to open on, from outside it: a link naming one,
 * or Back returning to one. "live" asks it to close and follow the newest
 * frame again. NowcastPlayback takes the request once the grid can answer it,
 * and clears it either way; a frame the grid no longer holds is dropped.
 */
export const frameRequest = writable<number | "live" | null>(null);

/**
 * Whether the player is animating. The URL leaves the frame out while it is,
 * so the address bar is not rewritten twice a second.
 */
export const playbackRunning = writable<boolean>(false);

/**
 * Whether a step of playback fades from the frame before, in value, where the
 * radar's frame layer draws it (layers/radarFrames.ts): the `radarCrossfade`
 * setting, on unless turned off.
 */
export const radarCrossfade = writable<boolean>(true);

/** How fast the player plays, as a multiple of its usual speed (`PLAYBACK_SPEEDS` in lib/toolRail.ts). For this page load. */
export const playbackSpeed = writable<number>(1);

/**
 * Whether the player is stepping through frames: from Play, or the first hand
 * on its strip, until it is back on the live frame. The player is always open
 * on the radar, so this, not its being open, is what says frames are being
 * held (see the 3D map's unload in App.svelte).
 */
export const browsingFrames = writable<boolean>(false);
export const unit = writable<string>("pictogram");
export const precacheForecast = writable<boolean>(true);

/**
 * How much of each timeline step's tiles is decoded ahead (or still on the
 * GPU) for the map in view, ready to draw, 0 to 1, by step; empty while
 * nothing is preloaded. Drawn on the timeline; see lib/framePreload.ts.
 */
export const framesPreloaded = writable<ReadonlyMap<number, number>>(new Map());

export const sharedActiveCap = writable<string>("");
export const sharedCmap = writable<string>("");

export const lastFocus = writable<Date>(new Date());

/**
 * Connection state, as the browser reports it.
 *
 * `isSlow` is a hint: it comes from the Network Information API, which Safari
 * does not implement, so it stays false there.
 *
 * The shape lives here instead of beside the code that fills it in
 * (src/lib/networkStatus.ts), because that module imports this one. Defining
 * the initial value there too makes the cycle a real one, and the store reads
 * as undefined at load.
 */
export interface NetworkStatus {
  online: boolean;
  /** "slow-2g" | "2g" | "3g" | "4g", or null where the browser has no opinion. */
  effectiveType: string | null;
  isSlow: boolean;
}

/** Connection state, written by src/lib/networkStatus.ts. */
export const networkStatus = writable<NetworkStatus>({
  online: true,
  effectiveType: null,
  isSlow: false,
});

/**
 * When map tiles last arrived, written by src/lib/tileStatus.ts.
 *
 * Only `lastSuccessAt` is here because only `lastSuccessAt` is rendered: the
 * banner says how stale the map is. An in-flight counter and the last error
 * would both be cheap to add and neither would be read.
 */
export const tileStatus = writable<{ lastSuccessAt: number | null }>({ lastSuccessAt: null });

/** Bumped by the banner's retry button; LayerManager refreshes every source. */
export const tileRefreshSignal = writable<number>(0);

/**
 * Site mode (lib/siteSweeps.ts): the radar open on the flat map, what of it
 * is drawn and at which tilt; null when none is. Set by tapping a radar's
 * mark, cleared by the tray's close.
 */
export const siteMode = writable<SiteMode | null>(null);
/** The radars' marks, the way into site mode: the setting `layerSites`. */
export const siteMarksVisible = writable<boolean>(true);
/**
 * What site mode is showing, for the tray: the open radar as listed, its
 * tilts, the sweep drawn (or why none is), and the storm motion SRV takes
 * out. Written by `lib/SiteSweepManager.ts` only.
 */
export const siteSweepView = writable<SiteSweepView | null>(null);
/**
 * The storm motion set by hand on the tray's dial, for SRV with no storm
 * selected or when the reader prefers their own (lib/srvMotion.ts): the
 * setting `srvMotion`.
 */
export const srvManualMotion = writable<ManualMotion>(DEFAULT_MANUAL_MOTION);
/**
 * Whether SRV takes the motion set by hand even with a storm selected. For
 * this page load: selecting a storm next time takes its motion again.
 */
export const srvPrefersManual = writable<boolean>(false);
/**
 * The motion storm-relative velocity takes out, and whose, for every picture
 * that draws it: the open radar's sweep and the storm volumes alike. The
 * selected storm's where it says one and the reader has not asked for their
 * own, else the one set by hand (lib/srvMotion.ts).
 */
export const srvMotionInUse = derived(
  [selectedStorm, srvManualMotion, srvPrefersManual],
  ([storm, manual, prefersManual]) => srvMotionOf(storm, manual, prefersManual),
);
/**
 * What the storm volumes are coloured by, the cutaway, the CAPPI and every
 * cloud on the 3D map alike: reflectivity, radial velocity, or velocity
 * relative to the storm (lib/volumeVelocity.ts). For this page load, as
 * `srvPrefersManual` is: a reader opens on the rain, which every storm has,
 * and asks for the wind, which not every storm has.
 */
export const volumeQuantity = writable<VolumeQuantity>("reflectivity");
/**
 * How strongly the composites are drawn, 0 to 1: dimmed under an open
 * radar's own sweep, so the one does not drown in the other. Below 1 they
 * are drawn in grey as well (caps/RadarCapability.ts).
 */
export const compositeDim = writable<number>(1);

/**
 * The tool rail's look at the radar: the weakest echo to draw, in dBZ, or
 * null for all of it, and how strongly to draw it, 0 to 1. For this page
 * load, and only while there is a rail to say so: a map that opened with its
 * rain left out would look like a dry day.
 */
export const radarFloor = writable<number | null>(null);
export const radarStrength = writable<number>(1);
/** `radarFloor` as the flat radar map draws it: not under a single radar's sweep, which it does not reach. */
export const echoFloor = derived(
  [radarFloor, siteMode, sharedActiveCap],
  ([floor, site, cap]) => (site || cap !== "radar" ? null : floor),
);

/** The tool rail's readout: the radar's value under the pointer, or at the map's middle on a touch screen. */
export const readingValues = writable(false);
/** The tool rail's measured line, `[lon, lat]` each: `to` null until the mouse or a tap says where; null with none. */
export const measureLine = writable<{ from: [number, number]; to: [number, number] | null } | null>(null);
/** Which end of it the next tap on the flat map places; null when not measuring one out. */
export const measuring = writable<"from" | "to" | null>(null);

/**
 * The weather stations over the radar map (lib/StationManager.ts): whether
 * they are on, the setting `layerStations`, and the one parameter they show,
 * the setting `stationParameter`.
 */
export const stationLayerVisible = writable<boolean>(false);
/** Whether the stations are offered to this reader, over this map: they stand in Germany alone (lib/germany.ts). */
export const stationsOffered = derived([latLon, mapExtent4326], ([position, view]) => stationsOfferedAt(position, view));
/**
 * Whether the rain's motion arrows are drawn over the radar map
 * (lib/MotionArrowManager.ts); the setting `layerMotion`. Off unless turned on.
 */
export const motionLayerVisible = writable<boolean>(false);
/**
 * Whether the satellites' lightning flashes are drawn over the radar map
 * (lib/FlashManager.ts); the setting `layerFlashes`. Off unless turned on,
 * and always where the build does not offer them (features.ts).
 */
export const flashLayerVisible = writable<boolean>(false);
/**
 * Whether the map is in storm chasing mode; the setting `chaseMode`. Off
 * unless turned on, and always where the build does not offer it
 * (features.ts). On, the radar map draws where each storm is headed with
 * times along the way and rings of distance round the reader, the point menu
 * measures from the reader, the locate button follows them, and an opened
 * storm says how it stands to them (lib/ChaseManager.ts).
 */
export const chaseMode = writable<boolean>(false);
/**
 * Whether the public map of chasers is drawn; the setting `chaseOthers`. On
 * unless turned off, and it draws only while there is a reason to look: in
 * storm chasing mode, or with a chase team on the map (lib/chase/watch.ts).
 */
export const chaseOthers = writable<boolean>(true);
/** Whether the map follows the reader, and whether a pan has paused that (lib/follow.ts). */
export const followState = writable<FollowState>("off");
/**
 * The reader's own course and speed while they are followed and on the move;
 * null standing still, or when nobody is followed.
 */
export const readerMotion = writable<{ headingDeg: number; speedKmh: number } | null>(null);
/** The point the ruler runs to from the reader, as [lat, lon]; null with no ruler laid. */
export const rulerTo = writable<[number, number] | null>(null);
/**
 * The past steps the stations are loaded for ahead of the needle, epoch
 * seconds: every one the timeline has once the reader moves through it, with
 * the stations on; none before (NowcastPlayback, lib/StationManager.ts).
 */
export const stationSteps = writable<readonly number[]>([]);
export const stationChoice = writable<StationChoice>(DEFAULT_STATION_CHOICE);
/** Whether the tool rail (ToolRail) is unfolded, or a pill with its name; the setting `toolRailOpen`. */
export const toolRailOpen = writable<boolean>(true);
/**
 * What the station map's newest answer held, for the tray: how many stations
 * and the newest time any of them is from. Null before the first answer.
 */
export const stationView = writable<{ count: number; observedAt: Date | null } | null>(null);
/** The station tapped on the radar map, with the values the newest answer has for it, or none where it is down; null when none is. */
export const selectedStation = writable<ShownStation | null>(null);

/**
 * The cross-section's line on the flat map (lib/SectionManager.ts): where it
 * starts and ends, `[lon, lat]`; null for none. Set when the second end is
 * tapped, moved by the handles, cleared by the panel's close.
 */
export interface SectionEnds {
  from: [number, number];
  to: [number, number];
}
export const sectionLine = writable<SectionEnds | null>(null);
/** The first end, placed from the point menu and waiting for the tap that places the other; null when not placing. */
export const sectionPlacing = writable<[number, number] | null>(null);
/** The next tap on the flat map places the first end: the tool rail's cross-section, which has no point to start from. */
export const sectionAiming = writable(false);
/** While placing: the last tap, or the mouse now, is further from the first end than a section goes. */
export const sectionTooFar = writable(false);
/**
 * What the section panel shows: the line's reel (lib/sectionReel.ts), which
 * is at its own step in time whatever the map shows, and whether the line is
 * one no section is drawn along, its length being what is wrong. Written by
 * `lib/SectionManager.ts` only.
 */
export interface SectionView extends ReelState<Section> {
  unfit: boolean;
}
export const NO_SECTION: SectionView = {
  steps: [], step: 0, playing: false, loaded: new Set(), frame: null, waiting: false, trouble: null, unfit: false,
};
export const sectionView = writable<SectionView>(NO_SECTION);
/** Whether the section's player and the map's go together, where both are on screen. The `sectionSync` setting. */
export const sectionSync = writable(false);
/**
 * Where the section's player has the map's go while the two are tied
 * together: to a step (null leaves it where it is), and playing along or
 * standing still. Playing along the map keeps to the steps it is given, so
 * never into the forecast, which has no sections. Written by
 * `lib/SectionManager.ts`, taken by NowcastPlayback.
 */
export interface SectionLead {
  step: number | null;
  playing: boolean;
}
export const sectionLead = writable<SectionLead | null>(null);
