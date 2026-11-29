import { derived, get } from "svelte/store";
import type RadarCapability from "../caps/RadarCapability";
import {
  archiveWindow, capLatestObservation, capTimeIndicator, drawnEncoding, latLon, live, mapExtent4326, playbackRunning, radarStale, selectedStation,
  sharedActiveCap, siteMode, stationLayerVisible,
} from "../stores";
import { stationsAtHome } from "./germany";
import { RVP6_ENCODING } from "./rvp6";
import type Settings from "./Settings";
import { stationsByDefault } from "./stations";

/** How long the map and the timeline rest before they are judged. */
const REST_MS = 500;

/** How long the newest frame's tiles may take to load before it is not judged. */
const PATIENCE_MS = 20_000;

/**
 * The weather stations on by themselves over a dry Germany, for a reader who
 * has never switched them (the setting `stationsAuto`).
 *
 * Judged (`stationsByDefault`) whenever the map comes to rest or a newer
 * frame is on it, from the live frame's own tiles once they are all in, and
 * only from them: nothing is asked for. Held with `Settings.override`, as a
 * link's overlays are, so it is never stored as the reader's choice. What
 * this turned on it turns off again; what anyone else did it leaves alone.
 */
export function startStationDefault(radar: RadarCapability, settings: Settings): () => void {
  /** Whether the stations on the map are this one's doing. */
  let ours = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let judging: AbortController | undefined;

  /** Whether the map shows the radar now, as reflectivity: what the rule is about. */
  const judgeable = () => get(sharedActiveCap) === "radar" && get(live) && !get(playbackRunning) && !get(archiveWindow) && !get(siteMode)
    && !get(radarStale) && get(drawnEncoding) === RVP6_ENCODING
    && get(capLatestObservation) > 0 && get(capTimeIndicator) === get(capLatestObservation);

  const judge = async () => {
    if (!settings.getBoolean("stationsAuto") || !judgeable()) return;
    const visible = get(stationLayerVisible);
    if (!visible) ours = false;
    else if (!ours) return;
    const atHome = stationsAtHome(get(latLon), get(mapExtent4326));
    let echo: number | null = null;
    if (atHome) {
      judging = new AbortController();
      const { signal } = judging;
      const step = get(capLatestObservation);
      const ready = await radar.whenStepReady(step, PATIENCE_MS, signal);
      if (signal.aborted || !judgeable() || !settings.getBoolean("stationsAuto")) return;
      // Switched while it was waited for: the next rest judges that.
      if (get(stationLayerVisible) !== visible) return;
      if (ready) echo = radar.echoInView(step);
    }
    const wanted = stationsByDefault(visible, atHome, echo);
    // A station being read keeps them.
    if (wanted === visible || (!wanted && get(selectedStation))) return;
    ours = wanted;
    settings.override("layerStations", wanted);
  };

  const unsubscribe = derived(
    [mapExtent4326, capLatestObservation, capTimeIndicator, latLon, sharedActiveCap, live, playbackRunning,
      archiveWindow, siteMode, radarStale, drawnEncoding, selectedStation],
    () => ({}),
  ).subscribe(() => {
    judging?.abort();
    clearTimeout(timer);
    timer = setTimeout(() => void judge(), REST_MS);
  });

  return () => {
    unsubscribe();
    clearTimeout(timer);
    judging?.abort();
  };
}
