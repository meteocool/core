/**
 * Each radar network's newest scan and how long it took to reach the map,
 * for the status sheet (components/StatusSheet.svelte).
 *
 * From what the map already has: the status's `radar` components (one per
 * domain, with its newest scan and its state, lib/status.ts) and each
 * network's newest frame, which says when its radars measured it
 * (`upstream_time`) and when it was made (`processed_time`). The delay is
 * the one from the other; a network with no fresh frame has its newest
 * scan from the status alone, and no delay.
 *
 * Pure: the frames and the status are passed in.
 */
import type { StatusComponent, StatusState } from "./status";

/** A network's newest frame, as far as its times go. */
export interface NetworkFrame {
  upstream_time?: number | null;
  processed_time?: number | null;
}

export interface NetworkRow {
  /** As a status component's: `de`, a network's country code, `eu` for the composite of all of them. */
  domain: string;
  /** Unix seconds of its newest scan; null when there is none to show. */
  scan: number | null;
  /** Seconds from that scan to its picture being made; null without a frame that says. */
  delay: number | null;
  /** What the status judges it; null where the status has nothing on it. */
  state: StatusState | null;
}

/**
 * One row per network that either source knows. Sorted by `rank`, lower
 * first (the ones on screen, say), then by `name`.
 */
export function networkRows(
  components: readonly StatusComponent[] | null | undefined,
  frames: Readonly<Record<string, NetworkFrame | null | undefined>>,
  name: (domain: string) => string = (domain) => domain,
  rank: (domain: string) => number = () => 0,
): NetworkRow[] {
  const radar = new Map<string, StatusComponent>();
  for (const component of components ?? []) {
    if (component.kind === "radar" && component.domain) radar.set(component.domain, component);
  }
  const domains = new Set([...radar.keys(), ...Object.keys(frames).filter((domain) => frames[domain])]);
  const rows = [...domains].map((domain): NetworkRow => {
    const frame = frames[domain];
    const component = radar.get(domain);
    const upstream = frame?.upstream_time ?? null;
    const processed = frame?.processed_time ?? null;
    return {
      domain,
      scan: upstream ?? component?.newest ?? null,
      delay: upstream !== null && processed !== null && processed >= upstream ? processed - upstream : null,
      state: component?.state ?? null,
    };
  });
  const names = new Map(rows.map((row) => [row.domain, name(row.domain)]));
  const ranks = new Map(rows.map((row) => [row.domain, rank(row.domain)]));
  return rows.sort((a, b) => (ranks.get(a.domain)! - ranks.get(b.domain)!)
    || names.get(a.domain)!.localeCompare(names.get(b.domain)!));
}

/** A delay in minutes for a reader: to the tenth under ten minutes, whole above. */
export function delayMinutes(seconds: number, language: string | null | undefined): string {
  const minutes = seconds / 60;
  try {
    return new Intl.NumberFormat(language ?? "en", { maximumFractionDigits: minutes < 10 ? 1 : 0 }).format(minutes);
  } catch {
    return (minutes < 10 ? Math.round(minutes * 10) / 10 : Math.round(minutes)).toString();
  }
}
