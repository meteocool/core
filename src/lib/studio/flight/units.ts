/**
 * How the flight's numbers are written over the view: in metres and
 * kilometres, or in the feet, knots and miles a crew has them in, as the
 * reader's settings say (settings.ts, `units`); and in either, as the
 * reader's own browser writes a number: its decimal mark, and what stands
 * between its thousands.
 *
 * Not the flight deck's own instruments: an airliner's altimeter reads feet
 * and its speed tape knots, whatever the reader has set, and so do the
 * briefing's lines in the crews' shorthand (plan.ts).
 */
import type { ExpressionSpecification } from "maplibre-gl";
import { flightSettings } from "./settings";
import type { UnitSystem } from "./settings";

const FEET = 3.28084;
const KNOTS = 1.943844;
const KMH = 3.6;
/** A nautical mile, metres. */
const NM = 1852;
/** A metre a second, in feet a minute. */
const FPM = 196.85;

/** The browser's languages, the reader's first choice first; whatever the machine is set to where it says none. */
const browserLocales = (): readonly string[] | undefined => {
  if (typeof navigator === "undefined") return undefined;
  if (navigator.languages?.length) return navigator.languages;
  return navigator.language ? [navigator.language] : undefined;
};

const formats = new Map<number, Intl.NumberFormat>();
function formatOf(digits: number): Intl.NumberFormat {
  let format = formats.get(digits);
  if (!format) {
    const options = { minimumFractionDigits: digits, maximumFractionDigits: digits };
    try {
      format = new Intl.NumberFormat(browserLocales() as string[] | undefined, options);
    } catch {
      // A browser that names a language no list of them has.
      format = new Intl.NumberFormat(undefined, options);
    }
    formats.set(digits, format);
  }
  return format;
}

/** A number as the reader's browser writes it, to so many decimals. */
export const numberSaid = (value: number, digits = 0): string => {
  const text = formatOf(digits).format(value);
  // Rounded to nothing, it is no less than nothing.
  return Object.is(value, -0) || (value < 0 && Number(value.toFixed(digits)) === 0) ? formatOf(digits).format(0) : text;
};

/** To the nearest `step`. */
const to = (value: number, step: number) => Math.round(value / step) * step;
/** A height in hundreds of feet, three figures of it, as a flight level. */
const flightLevel = (metres: number, step = 1) => `FL${String(Math.max(0, to((metres * FEET) / 100, step))).padStart(3, "0")}`;

/** How a system of units writes what a flight has: everything is given in metres, and metres a second. */
export interface UnitWords {
  speed: (ms: number) => string;
  /** An altitude, to the ten. */
  height: (metres: number) => string;
  /** How high over the ground, low down: to the ten, and finer for the last of it. */
  radio: (metres: number) => string;
  /** How high a storm's or a cloud's top is, or another aircraft: a flight level, or kilometres. */
  level: (metres: number) => string;
  /** The same as finely as the scale of heights beside a storm has it (`heightStep`). */
  fineLevel: (metres: number) => string;
  /** How far apart two heights on that scale are. */
  gap: (metres: number) => string;
  /** To the tenth nearer than `tenthsUnder` metres. */
  distance: (metres: number, tenthsUnder?: number) => string;
  /** How fast air or an aircraft goes up or down, without which way. */
  climb: (ms: number) => string;
  /** How fast a landing came down. */
  sink: (ms: number) => string;
  /** How far the bubble round the aircraft reaches, from an aircraft's size to a storm's. */
  reach: (metres: number) => string;
}

const metric: UnitWords = {
  speed: (ms) => `${numberSaid(ms * KMH)} km/h`,
  height: (metres) => `${numberSaid(to(metres, 10))} m`,
  radio: (metres) => `${numberSaid(metres < 15 ? metres : to(metres, 10))} m`,
  level: (metres) => `${numberSaid(Math.max(0, metres) / 1000, 1)} km`,
  fineLevel: (metres) => `${numberSaid(metres / 1000, 1)} km`,
  gap: (metres) => `${numberSaid(metres / 1000, 1)} km`,
  distance: (metres, tenthsUnder = 0) => `${numberSaid(metres / 1000, metres < tenthsUnder ? 1 : 0)} km`,
  climb: (ms) => `${numberSaid(Math.abs(ms))} m/s`,
  sink: (ms) => `${numberSaid(ms, 1)} m/s`,
  reach: (metres) => {
    if (metres < 1000) return `${numberSaid(metres < 100 ? metres : to(metres, 10))} m`;
    const tenths = metres < 10_000 && Math.round(metres / 100) % 10 !== 0;
    return `${numberSaid(metres / 1000, tenths ? 1 : 0)} km`;
  },
};

const aviation: UnitWords = {
  speed: (ms) => `${numberSaid(ms * KNOTS)} kt`,
  height: (metres) => `${numberSaid(to(metres * FEET, 10))} ft`,
  radio: (metres) => `${numberSaid(metres * FEET < 50 ? metres * FEET : to(metres * FEET, 10))} ft`,
  level: (metres) => flightLevel(metres, 10),
  fineLevel: (metres) => flightLevel(metres, 5),
  gap: (metres) => `${numberSaid(to(metres * FEET, 100))} ft`,
  distance: (metres, tenthsUnder = 0) => `${numberSaid(metres / NM, metres < tenthsUnder ? 1 : 0)} NM`,
  climb: (ms) => `${numberSaid(to(Math.abs(ms) * FPM, 100))} fpm`,
  sink: (ms) => `${numberSaid(to(ms * FPM, 10))} fpm`,
  reach: (metres) => (metres < NM / 2
    ? `${numberSaid(to(metres * FEET, metres < 100 ? 1 : 50))} ft`
    : `${numberSaid(metres / NM, 1)} NM`),
};

const WORDS: Record<UnitSystem, UnitWords> = { metric, aviation };
export const unitWords = (units: UnitSystem): UnitWords => WORDS[units];

/** What the settings say now: for what is drawn every frame, and asks then. */
let now: UnitSystem = "metric";
flightSettings.subscribe(({ units }) => { now = units; });
export const unitsNow = (): UnitSystem => now;

/** A flight level in full, whatever the units: the plan writes one beside the metres. */
export const levelOf = (metres: number): string => flightLevel(metres);

/** The height a map's label has under its name: `metres` is where the map's tile has it. */
export function heightLabel(metres: unknown, units: UnitSystem): ExpressionSpecification {
  const locale = formatOf(0).resolvedOptions().locale;
  const value = units === "metric" ? metres : ["*", metres, FEET];
  return [
    "concat", ["number-format", ["round", value], { locale, "max-fraction-digits": 0 }], units === "metric" ? " m" : " ft",
  ] as unknown as ExpressionSpecification;
}

/**
 * A map's names kept as the reader has them: `label` is called with the
 * units now and whether names are shown at all, and again whenever either is
 * changed; the answer ends it.
 */
export function onLabels(label: (units: UnitSystem, shown: boolean) => void): () => void {
  let last = "";
  return flightSettings.subscribe(({ units, placeNames }) => {
    const next = `${units} ${placeNames}`;
    if (next === last) return;
    last = next;
    label(units, placeNames);
  });
}
