import { get } from "svelte/store";
import { fetchSweeps, quietly } from "../api";
import type { Progress } from "../api";
import {
  archiveStep, archiveWindow, capLatestObservation, capTimeIndicator, compositeDim, radarColormap, selectedStorm, siteMarksVisible, siteMode,
  siteSweepView, srvManualMotion, srvMotionInUse, srvPrefersManual,
} from "../stores";
import { tileBaseUrl } from "../urls";
import { decodeSweep, readBin, SweepGone } from "./sweep";
import type { BinReading, Sweep } from "./sweep";
import { binAt, fromSite, reachM, stormRelative } from "./sweepGeometry";
import type { BinAt, SweepGeometry } from "./sweepGeometry";
import { aheadOf, briefHolds, listedFor, lowestOnly, offeredQuantities, QUANTITIES, sameMode, settledMode, sweepAt, tiltNear } from "./siteSweeps";
import type { ListedScan, ListedSite, OfferedTilt, SiteMode, SiteSweepView } from "./siteSweeps";
import { beamHeightKm, radarSite } from "./radarSites";
import { timedFetch } from "./timedFetch";
import { fileKey } from "./volumeDecode";
import type { SiteSweepLayer } from "../layers/siteSweep";
import type { RadarSiteMarks } from "../layers/radarSiteMarks";
import type { BeamRings } from "../layers/beamRings";

/**
 * Site mode, end to end: the radar marks, the open radar's sweep for the step
 * on screen, and what the tray and the long press read of it.
 *
 * Everything it decides is in `siteSweeps.ts` and `sweepGeometry.ts`, pure;
 * this is the plumbing between the listing, the timeline, the selected storm
 * and the layers. Its state is the stores: `siteMode` says what is open,
 * `siteSweepView` what is shown, `compositeDim` how faint (and grey) the composites
 * are drawn under it, and `srvManualMotion` and `srvPrefersManual` what SRV
 * takes out when it is not the selected storm's motion (`srvMotion.ts`).
 */

/**
 * How strongly the composites are drawn under an open radar's sweep, and
 * only while one is drawn. In grey there (caps/RadarCapability.ts) they no
 * longer mix with its colours, so they keep most of their structure.
 */
export const SITE_MODE_COMPOSITES = 0.6;

/** Sweeps kept decoded: a step's, the three ahead, and a few behind for scrubbing back. */
const KEPT_SWEEPS = 16;

/** Where a reading lands, and what is there. */
export interface SweepReading {
  bin: BinAt;
  reading: BinReading;
  quantity: SiteMode["quantity"];
  header: Sweep["header"];
}

/** The manager the page made, for the long press to read through (`readSiteAt`). */
let current: SiteSweepManager | null = null;

/** What the open radar's sweep holds at a point; null with none open or the point outside it. */
export function readSiteAt(lon: number, lat: number): SweepReading | null {
  return current?.readAt(lon, lat) ?? null;
}

/** Make `manager` the one the long press reads through. */
export function readThrough(manager: SiteSweepManager) {
  current = manager;
}

export default class SiteSweepManager {
  private readonly sweeps = new Map<string, Promise<Sweep>>();
  /** The open site as `/sweeps?site=` last answered, newer than the viewport's listing. */
  private openSite: ListedSite | null = null;
  /** The open site's own listing is not in: `openSite` is the marks' (`brief`), or none. */
  private brief = false;
  /** The site whose own listing `redraw` is waiting for. */
  private asking: string | null = null;
  private shown: { scan: ListedScan; sweep: Sweep } | null = null;
  /** The open site's last sweep drawn, kept through a step with none: how far it reaches. */
  private reach: { geometry: SweepGeometry; groundM: number } | null = null;
  /** Bumped on every redraw, so a sweep that lands after the reader has moved on is not drawn. */
  private generation = 0;
  private viewport: [number, number, number, number] | null = null;

  private readonly marks: RadarSiteMarks;
  private readonly layer: SiteSweepLayer;
  private readonly rings: BeamRings;
  private readonly credit: (network: string) => string | null;

  constructor(marks: RadarSiteMarks, layer: SiteSweepLayer, rings: BeamRings, credit: (network: string) => string | null) {
    this.marks = marks;
    this.layer = layer;
    this.rings = rings;
    this.credit = credit;
    siteMode.subscribe((mode) => this.modeChanged(mode));
    // In a window the open radar is listed again for each step, as it was
    // then, and drawn from that; and once more on the way back to live.
    capTimeIndicator.subscribe(() => { if (!get(archiveWindow)) void this.redraw(); });
    archiveStep.subscribe(() => void this.relist());
    // The motion SRV takes out: the sweep on screen drawn again, nothing fetched.
    selectedStorm.subscribe(() => this.motionChanged());
    srvManualMotion.subscribe(() => this.motionChanged());
    srvPrefersManual.subscribe(() => this.motionChanged());
    radarColormap.subscribe((name) => layer.setPalette(name));
    siteMarksVisible.subscribe((visible) => marks.layer.setVisible(visible));
  }

  /** The map settled on this viewport: list its radars, if the marks are shown. */
  async listViewport(bbox: [number, number, number, number], bar: Progress = quietly) {
    this.viewport = bbox;
    if (!get(siteMarksVisible)) return;
    const at = get(archiveStep);
    const answer = await fetchSweeps({ bbox, at, brief: true }, bar).catch(() => null);
    if (!answer || this.viewport !== bbox || get(archiveStep) !== at) return;
    const sites = (answer.sites ?? []) as ListedSite[];
    // The open site stays listed while the reader pans away from it.
    if (this.openSite && !sites.some((site) => site.site === this.openSite!.site)) sites.push(this.openSite);
    this.marks.setSites(sites, bbox);
  }

  /** Open a radar: reflectivity at its lowest tilt, or what was open if it is the same radar. */
  open(code: string) {
    const current = get(siteMode);
    if (current?.site === code) return;
    const listed = this.marks.site(code);
    const lowest = listed ? Math.min(...listedFor(listed, "reflectivity").map((tilt) => tilt.elevation_deg)) : 0;
    siteMode.set({ site: code, quantity: current?.quantity ?? "reflectivity", elevation: Number.isFinite(lowest) ? lowest : 0 });
  }

  close() {
    siteMode.set(null);
  }

  /** A site published new sweeps (the `sweeps` socket event): refetch it, if it is the one open. */
  async sitePublished(code: string) {
    if (get(siteMode)?.site !== code) return;
    await this.refreshOpenSite(code);
    await this.redraw();
  }

  /**
   * Whether a point is inside the open radar's reach, as its last sweep drawn
   * covered it. False with none open, or none drawn yet.
   */
  reaches(lon: number, lat: number): boolean {
    if (!get(siteMode) || !this.reach) return false;
    const { geometry, groundM } = this.reach;
    return fromSite(geometry.lon, geometry.lat, lon, lat).groundM <= groundM;
  }

  /** What the open sweep holds at a point, for the long press; null outside it or with none open. */
  readAt(lon: number, lat: number): SweepReading | null {
    const mode = get(siteMode);
    if (!mode || !this.shown) return null;
    const { header, bins } = this.shown.sweep;
    const bin = binAt(header, lon, lat);
    if (!bin) return null;
    let reading = readBin(header.encoding, bins[bin.ray * header.nbins + bin.bin]);
    if (mode.quantity === "srv" && reading.kind === "value") {
      reading = { kind: "value", value: stormRelative(reading.value, bin.azimuthDeg, this.motion().srv.motion) };
    }
    return { bin, reading, quantity: mode.quantity, header };
  }

  /**
   * What SRV takes out, and whether a selected storm says how it moves, as
   * the tray reads them: the page's one motion, which the storm volumes take
   * out too (`srvMotionInUse`).
   */
  private motion(): Pick<SiteSweepView, "srv" | "stormMoves"> {
    return get(srvMotionInUse);
  }

  /**
   * The motion changed, a storm selected or the dial turned: the sweep on
   * screen drawn again with it. A drag turns the dial through dozens of
   * headings, and none of them is a reason to fetch anything.
   */
  private motionChanged() {
    const mode = get(siteMode);
    if (!mode) return;
    const motion = this.motion();
    siteSweepView.update((view) => (view ? { ...view, ...motion } : view));
    if (this.shown) this.layer.show({ sweep: this.shown.sweep, mode: mode.quantity, motion: motion.srv.motion });
  }

  private async modeChanged(mode: SiteMode | null) {
    this.marks.setOpen(mode?.site ?? null);
    if (!mode) {
      this.openSite = null;
      this.brief = false;
      this.asking = null;
      this.shown = null;
      this.reach = null;
      this.sweeps.clear();
      this.generation++;
      compositeDim.set(1);
      this.layer.release();
      this.layer.setAttribution(null);
      this.rings.clear();
      siteSweepView.set(null);
      return;
    }
    if (this.openSite?.site !== mode.site) {
      this.openSite = this.marks.site(mode.site) ?? null;
      this.brief = true;
      this.reach = null;
      this.sweeps.clear();
    }
    await this.redraw();
  }

  private async refreshOpenSite(code: string) {
    const at = get(archiveStep);
    const answer = await fetchSweeps({ site: code, at }, quietly).catch(() => null);
    const site = (answer?.sites ?? []).find((listed) => listed.site === code) as ListedSite | undefined;
    if (!answer || get(siteMode)?.site !== code || get(archiveStep) !== at) return;
    // A radar the answer leaves out has scanned nothing lately: that is known, not failed.
    this.openSite = site ?? this.openSite;
    this.brief = !this.openSite;
  }

  /** The open radar listed for the step a window shows, or for now, and drawn. */
  private async relist() {
    const mode = get(siteMode);
    if (!mode) return;
    if (this.brief) this.clearUnknown();
    await this.refreshOpenSite(mode.site);
    await this.redraw();
  }

  /** The open site's sweep for the step on screen, as the listing in hand has it. */
  private pick(site: ListedSite, mode: SiteMode) {
    const tilt = tiltNear(listedFor(site, mode.quantity), mode.elevation);
    const step = get(capTimeIndicator);
    const newest = get(capLatestObservation);
    // A window's last step is not live: its sweeps are those scanned by then.
    const live = !get(archiveWindow) && (step === 0 || step === newest);
    const scan = tilt ? sweepAt(tilt.scans, step, live) : null;
    return { tilt, scan, unknown: this.brief && !briefHolds(mode, tilt, scan) };
  }

  /**
   * While the open radar's own listing is asked for, no sweep stays on the
   * map, or lands there, but the one the marks' listing says is the step's.
   */
  private clearUnknown() {
    const mode = get(siteMode);
    if (!mode) return;
    this.generation++;
    const { scan, unknown } = this.openSite ? this.pick(this.openSite, mode) : { scan: null, unknown: true };
    if (this.shown && !unknown && this.shown.scan.path === scan?.path) {
      // Velocity and SRV are the one sweep, drawn differently.
      this.motionChanged();
      return;
    }
    this.showNothing();
    this.rings.clear();
    siteSweepView.update((view) => view && {
      ...view, status: "loading", startedAt: null, scannedAt: null, nyquist: null, dealiased: null, dealiaser: null, sourceQuantity: null,
    });
  }

  /**
   * Draw what the step on screen should show of the open site, fetching it if
   * need be: its own listing first. Where that cannot be had, what the marks'
   * can draw, and it is asked for again on the next step or choice.
   */
  private async redraw() {
    if (this.brief) {
      const code = get(siteMode)?.site;
      if (!code) return;
      this.clearUnknown();
      if (this.asking === code) return;
      this.asking = code;
      await this.refreshOpenSite(code);
      if (this.asking === code) this.asking = null;
      if (get(siteMode)?.site !== code) return;
    }
    const mode = get(siteMode);
    const site = this.openSite;
    if (!mode || !site) return;
    // What the listing cannot draw any more, or never could, as it can.
    const settled = this.brief ? mode : settledMode(site, mode);
    if (!sameMode(settled, mode)) {
      siteMode.set(settled);
      return;
    }
    const generation = ++this.generation;
    const { tilt, scan, unknown } = this.pick(site, mode);
    const view = {
      site,
      brief: this.brief,
      tilts: this.offered(site, mode),
      quantities: offeredQuantities(site, mode),
    };
    this.layer.setAttribution(this.credit(site.network));
    if (!scan || unknown) {
      this.showNothing();
      this.rings.clear();
      siteSweepView.set({ ...view, ...this.motion(), status: unknown ? "failed" : "none", startedAt: null, scannedAt: null, nyquist: null, dealiased: null, dealiaser: null, sourceQuantity: null });
      return;
    }
    if (this.shown?.scan.path !== scan.path) {
      siteSweepView.update((current) => ({
        ...view,
        ...this.motion(),
        status: "loading",
        startedAt: current?.startedAt ?? null,
        scannedAt: current?.scannedAt ?? null,
        nyquist: current?.nyquist ?? null,
        dealiased: current?.dealiased ?? null,
        dealiaser: current?.dealiaser ?? null,
        sourceQuantity: current?.sourceQuantity ?? null,
      }));
    } else {
      // The same sweep, perhaps as another quantity (velocity and SRV are one file): not kept waiting for a file replaced.
      this.motionChanged();
    }
    const loading = this.load(scan);
    // The next few on their way now, not once this one is drawn: playback
    // moves on every 450 ms, and a sweep asked for only when its own step
    // comes lands after it, so a first pass over the hour drew none of them.
    for (const next of aheadOf(tilt!.scans, scan)) void this.load(next).catch(() => undefined);
    let sweep: Sweep;
    try {
      sweep = await loading;
    } catch {
      if (generation !== this.generation) return;
      if (this.shown?.scan.path !== scan.path) {
        this.showNothing();
        siteSweepView.set({ ...view, ...this.motion(), status: "failed", startedAt: null, scannedAt: scan.scanned_at, nyquist: null, dealiased: null, dealiaser: null, sourceQuantity: null });
        return;
      }
      // Replaced at its path, and the new one would not come: the one drawn is still that scan's.
      sweep = this.shown.sweep;
    }
    if (generation !== this.generation) return;
    // Taken now, not before the fetch: the dial may have turned while it was out.
    const motion = this.motion();
    this.shown = { scan, sweep };
    this.reach = { geometry: sweep.header, groundM: reachM(sweep.header) };
    this.layer.show({ sweep, mode: mode.quantity, motion: motion.srv.motion });
    compositeDim.set(SITE_MODE_COMPOSITES);
    this.rings.show(sweep.header);
    siteSweepView.set({
      ...view,
      ...motion,
      status: "shown",
      startedAt: sweep.header.started_at,
      scannedAt: sweep.header.scanned_at,
      nyquist: sweep.header.nyquist_m_s,
      dealiased: sweep.header.encoding === "vrad-u8" ? sweep.header.dealiased : null,
      dealiaser: sweep.header.dealiaser,
      sourceQuantity: sweep.header.source_quantity ?? null,
    });
  }

  /**
   * No sweep on the map, and the composites at their own strength: dimmed
   * with nothing over them, the map looks empty while the tray says why.
   */
  private showNothing() {
    this.shown = null;
    this.layer.show(null);
    compositeDim.set(1);
  }

  /**
   * Every tilt of what is open, lowest first, each with its beam's height
   * 100 km out. Shear and divergence offer the velocity's, and fall back to
   * it at one without them (`withTilt`); a quantity of the lowest tilt
   * alone its one.
   */
  private offered(site: ListedSite, mode: SiteMode): OfferedTilt[] {
    const height = this.shown?.sweep.header.height_m ?? radarSite(site.site)?.heightM ?? 0;
    const perTilt = QUANTITIES.find((entry) => entry.quantity === mode.quantity)?.tilts === "perTilt";
    const tilts = listedFor(site, perTilt ? "velocity" : mode.quantity);
    return (lowestOnly(mode.quantity) ? tilts.slice(0, 1) : tilts).map((tilt) => ({
      elevation: tilt.elevation_deg,
      beamKmAt100: beamHeightKm(100, tilt.elevation_deg, height),
    }));
  }

  /**
   * One sweep, from the ones held or the bucket; the oldest held is let go
   * past `KEPT_SWEEPS`. Held by its path and size: a scan's shear is replaced
   * at its path once its reflectivity has come.
   */
  private load(scan: ListedScan): Promise<Sweep> {
    const { path } = scan;
    const key = fileKey(scan);
    const held = this.sweeps.get(key);
    if (held) {
      // Most recently used last.
      this.sweeps.delete(key);
      this.sweeps.set(key, held);
      return held;
    }
    const loading = (async () => {
      const response = await timedFetch(`${tileBaseUrl}/${path}`);
      if (response.status === 403 || response.status === 404) throw new SweepGone(path, response.status);
      if (!response.ok) throw new Error(`sweep ${path}: ${response.status}`);
      return decodeSweep(await response.arrayBuffer());
    })();
    loading.catch(() => this.sweeps.delete(key));
    this.sweeps.set(key, loading);
    while (this.sweeps.size > KEPT_SWEEPS) this.sweeps.delete(this.sweeps.keys().next().value!);
    return loading;
  }
}
