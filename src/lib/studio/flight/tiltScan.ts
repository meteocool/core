/**
 * A radar's own tilts, for a tour of them (tiltTour.ts): the elevation
 * angles its reflectivity sweeps are listed at now, or at a past window's
 * step. Asked for once a radar and step, and kept: a tour steps back and
 * forth between a storm's radars.
 */
import { fetchSweeps, quietly } from "../../../api";
import { siteCode } from "../../radarSites";
import type { ListedSite } from "../../siteSweeps";
import { listedScan } from "./tiltTour";

const asked = new Map<string, Promise<number[] | null>>();
/** No more answers kept than a few storms' radars: the oldest goes first. */
const KEPT = 32;

/**
 * The tilts of the radar a volume names by `code`, degrees, lowest first,
 * as listed at `at` (unix seconds; null for now). Null where it has no
 * sweeps listed, or the listing would not come: the tour then shows a
 * typical scan and says so.
 */
export function scanOf(code: string, at: number | null): Promise<number[] | null> {
  const site = siteCode(code);
  const key = `${site}@${at ?? "now"}`;
  const known = asked.get(key);
  if (known) return known;
  const answer = fetchSweeps({ site, at }, quietly)
    .then((listing) => {
      const sites = (listing?.sites ?? []) as ListedSite[];
      // Its own and no other's: a listing of radars it is not in says nothing of its tilts.
      const listed = sites.find((one) => one.site === site);
      return listed ? listedScan((listed.reflectivity ?? []).map((tilt) => tilt.elevation_deg)) : null;
    })
    .catch(() => null);
  asked.set(key, answer);
  if (asked.size > KEPT) asked.delete(asked.keys().next().value!);
  // One that would not come is asked for again the next time.
  void answer.then((tilts) => { if (!tilts && asked.get(key) === answer) asked.delete(key); });
  return answer;
}
