import { format } from "date-fns";
import type { Translate } from "../locale/t";

/**
 * The lightning histogram's y axis, which is labelled at its two ends only:
 * 0 at the foot and the busiest minute at the top, where the axis ends.
 *
 * Read off the tick's value rather than its place in the list: Chart.js
 * lists a vertical axis's ticks from the bottom up, and a rule that took the
 * first one for the top put the peak at the foot of the chart and the
 * quietest minute at its top.
 */
export function yTickLabel(value: number, peak: number): string {
  return value === 0 || value === peak ? String(value) : "";
}

/**
 * Accessible summary of the lightning histogram's strike counts and time window.
 */
export function lightningSummary(bins: readonly number[], t: Translate, until: number | null = null): string {
  const total = bins.reduce((sum, bin) => sum + bin, 0);
  if (total === 0) return t("lightning_none");
  const peak = Math.max(...bins);
  const values: Record<string, string | number> = {
    total,
    peak,
    minutes: bins.length,
  };
  if (until !== null) {
    values.until = format(until * 1000, "HH:mm");
    return t("lightning_summary_until", { values });
  }
  return t("lightning_summary_live", { values });
}
