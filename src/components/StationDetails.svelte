<script lang="ts">
/**
 * A weather station tapped on the stations' map: its name, its height, and
 * every value the newest answer has for it, with when it was measured.
 *
 * The answer holds only what the map asked for (lib/stations.ts
 * `parametersFor`), so this is the parameter on show, the wind's direction
 * with its speed. Those go first, in the line of facts under the title the
 * system's place cards carry: what it measures now, at a glance. Under them,
 * what the station measured over the last days (StationHistory), which is
 * what the sheet is opened for; its height and when it measured are small,
 * beside its state. In the storms' frame (StormPanel), as a sheet on a
 * phone and the corner drawer on a desktop.
 *
 * A station that is down (lib/stationOutage.ts) has no values to lead with:
 * it says so in their place, with when it last measured, and its history
 * still shows what it did.
 */
import { _, locale } from "svelte-i18n";
import { format } from "date-fns";
import StormPanel from "./StormPanel.svelte";
import StationHistory from "./StationHistory.svelte";
import { fetchStationHistory, quietly } from "../api";
import { creditOf, formatValue, placeOf } from "../lib/stations";
import type { ObservedProperties, ShownStation, StationChoice } from "../lib/stations";
import { askSince } from "../lib/stationHistory";
import { toKnots } from "../lib/windBarb";
import { currentLocale } from "../locale/t";

export let station: ShownStation;
export let onClose: () => void = () => {};

/** A fact: its value, and a second way of saying it in the secondary ink under it. */
type Reading = { value: string; also?: string };

/** The translator, handed in so the compass points follow the language. */
type Translate = (key: string) => string;
/** The facts the sheet can show, in the control's order; each only when the station has it. */
const ROWS: {
  key: keyof ObservedProperties;
  label: string;
  read: (value: number, lang: string, t: Translate) => Reading;
  /** Left out where this says so, though the station has it. */
  hidden?: (station: ShownStation) => boolean;
}[] = [
  { key: "wind_speed_m_s", label: "stations.parameter.wind", read: (value, lang) => speed(value, lang) },
  {
    key: "wind_direction_deg",
    label: "stations.parameter.wind_direction",
    read: (value, _lang, t) => heading(value, t),
    // Asked for with the gusts only to give a gust without a direction one: beside a gust that has its own it says nothing.
    hidden: (station) => typeof station.wind_speed_m_s !== "number" && typeof station.gust_direction_deg === "number",
  },
  { key: "gust_m_s", label: "stations.parameter.gusts", read: (value, lang) => speed(value, lang) },
  { key: "gust_1h_m_s", label: "stations.parameter.gusts_1h", read: (value, lang) => speed(value, lang) },
  { key: "gust_direction_deg", label: "stations.parameter.gust_direction", read: (value, _lang, t) => heading(value, t) },
  { key: "temperature_c", label: "stations.parameter.temperature", read: (value, lang) => ({ value: `${as("temperature", value, lang)} °C` }) },
  { key: "precipitation_mm", label: "stations.parameter.precipitation", read: (value, lang) => ({ value: `${as("precipitation", value, lang)} mm` }) },
  { key: "precipitation_1h_mm", label: "stations.parameter.precipitation_1h", read: (value, lang) => ({ value: `${as("precipitation", value, lang)} mm` }) },
  { key: "humidity_pct", label: "stations.parameter.humidity", read: (value, lang) => ({ value: `${as("humidity", value, lang)} %` }) },
  { key: "pressure_msl_hpa", label: "stations.parameter.pressure", read: (value, lang) => ({ value: `${as("pressure", value, lang)} hPa` }) },
];

const as = (choice: StationChoice, value: number, lang: string) => formatValue(choice, value, lang);
/** m/s as measured, and under it the knots a barb is drawn in. */
const speed = (value: number, lang: string): Reading => ({ value: `${as("wind", value, lang)} m/s`, also: `${Math.round(toKnots(value))} kt` });
/** Where it comes from as a compass point, its degrees under it. */
const heading = (value: number, t: Translate): Reading => ({
  value: t(`storm.compass.${["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(value / 45) % 8]}`),
  also: `${Math.round(value)}°`,
});

/* Named so the rows are written again when the language changes. */
$: lang = $locale ?? currentLocale();

$: rows = ROWS.filter(({ key, hidden }) => typeof station[key] === "number" && !hidden?.(station))
  .map(({ key, label, read }) => ({ label, ...read(station[key] as number, lang, (key) => $_(key)) }));
$: observed = station.observed_at ? format(new Date(station.observed_at), "HH:mm") : null;
/* Where it is, then its height and when it measured: small, as the place line is. Only what the station says of itself. */
$: ({ where, height } = placeOf(station, lang));
$: place = where !== null && height !== null && observed !== null
  ? $_("stations.sheet.place", { values: { state: where, height, time: observed } })
  : [where, height === null ? null : `${height} m`, observed === null ? null : $_("stations.sheet.measured", { values: { time: observed } })]
    .filter((part) => part !== null)
    .join(" · ");

/** When a station that is down last measured, epoch ms, in the week the service holds; null while it is not known, or where that is longer ago. */
let last: number | null = null;
let asked = 0;
async function askLast({ station: id, observed_at: reporting }: ShownStation) {
  const mine = ++asked;
  last = null;
  if (reporting) return;
  try {
    const { observations } = await fetchStationHistory(id, new Date(askSince("week", Date.now())), null, quietly);
    const newest = observations.at(-1);
    if (mine === asked && newest) last = Date.parse(newest.observed_at);
  } catch {
    // Said without the time.
  }
}
$: void askLast(station);

/** A time as the reader's language writes it, with its day where that is not today. */
function when(time: number, language: string): string {
  const today = new Date().toDateString() === new Date(time).toDateString();
  return new Intl.DateTimeFormat(language, {
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", ...(today ? {} : { weekday: "short", day: "numeric", month: "short" }),
  }).format(time);
}
</script>

<StormPanel label={station.name} {place} {onClose}>
  <span slot="header" class="headline">{station.name}</span>
  {#if observed === null}
    <p class="silent" role="status">
      <strong>{$_("stations.sheet.silent")}</strong>
      {#if last !== null}{$_("stations.sheet.silent_since", { values: { time: when(last, lang) } })}{/if}
    </p>
  {/if}
  {#if rows.length}
    <dl class="stats" aria-label={$_("stations.sheet.latest")}>
      {#each rows as row (row.label)}
        <div>
          <dt>{$_(row.label)}</dt>
          <dd>{row.value}</dd>
          {#if row.also}<dd class="also">{row.also}</dd>{/if}
        </div>
      {/each}
    </dl>
  {/if}
  {#key station.station}
    <StationHistory station={station.station} />
  {/key}
  <footer>{$_(creditOf(station))}</footer>
</StormPanel>

<style>
  /* In the place of its values: a station that is down has none. */
  .silent {
    margin: 0 0 12px;
    color: var(--mc-text-2);
  }
  .silent strong {
    color: var(--mc-orange);
    font-weight: 600;
  }
  /* The second way of saying a fact (knots, degrees): under it, quieter. */
  .stats .also {
    margin-top: 2px;
    font: 400 12px/1.25 var(--mc-font);
    color: var(--mc-text-2);
  }
</style>
