/**
 * What an open radar's tray shows, beyond which quantities and tilts there
 * are (lib/siteSweeps.ts): the notes it makes about the sweep on screen, and
 * how a phone fits its controls into one row that never scrolls.
 *
 * On a phone the pill has a segment for reflectivity and one for velocity,
 * and a third that opens a sheet with every quantity the radar offers
 * (SiteQuantitySheet): "More", or the chosen quantity's name while that is
 * one only the sheet has. Of the notes, the pill shows at most one, as a
 * disc, and only one the reader must know; the sheet writes out them all.
 *
 * Pure: plain values in and out, so the unit tests can hold it.
 */
import type { Quantity, SiteSweepView } from "./siteSweeps";

/** The quantities a phone's pill has a segment of its own for, in order, where the radar offers them. */
const SEGMENTS: readonly Quantity[] = ["reflectivity", "velocity"];

/**
 * The quantities whose names a pill short of room says short
 * (`site.quantity.<quantity>_short`): every one with a word for a name,
 * which is long in one language if not in another. The coefficient and ZDR
 * are abbreviations already.
 */
const SHORTENED: ReadonlySet<Quantity> = new Set<Quantity>(["reflectivity", "velocity", "srv", "shear", "divergence"]);

/** A phone's pill: its segments, and what its opener says. */
export interface PhonePill {
  /** Reflectivity and velocity, each where the radar offers it. */
  segments: Quantity[];
  /**
   * What the opener names: null for "More", while the chosen quantity is
   * one of the segments; else the chosen one, whose segment it then is.
   */
  opener: Quantity | null;
}

/** The pill for what the radar offers (SiteSweepView.quantities) and the quantity chosen. */
export function phonePill(offered: readonly Quantity[], chosen: Quantity): PhonePill {
  const segments = SEGMENTS.filter((quantity) => offered.includes(quantity));
  return { segments, opener: segments.includes(chosen) ? null : chosen };
}

/**
 * The translation key of what a pill calls a quantity, or its opener when
 * that names none: the short name where there is one and the pill is short
 * of room.
 */
export function pillLabelKey(quantity: Quantity | null, short: boolean): string {
  if (quantity === null) return "site.quantity.more";
  return short && SHORTENED.has(quantity) ? `site.quantity.${quantity}_short` : `site.quantity.${quantity}`;
}

/** What the tray can say about the sweep on screen. */
export type NoteKind = "none" | "failed" | "dealiased" | "not_dealiased" | "srv_hint" | "unfiltered";

/** One thing the tray says about the sweep on screen. */
export interface SweepNote {
  kind: NoteKind;
  /** A caution, in orange: the sweep could not be drawn, or a fold may pass for a couplet. */
  warn: boolean;
  /**
   * Something the reader must know to read the map at all, which a phone's
   * pill shows as a disc; the rest only its sheet says.
   */
  urgent: boolean;
}

/** What the notes are made from: the tray's view, or as much of it as they read. */
export type NoteFacts = Pick<SiteSweepView, "status" | "dealiased" | "sourceQuantity"> & { srv: { motion: { speedMs: number } } };

/**
 * What the tray says about the sweep on screen of `quantity`, in the order
 * it says it: that there is none at this step or it could not be loaded;
 * whether the velocity it is drawn from was dealiased; that storm-relative
 * velocity has no motion to take out; that a coefficient is the unfiltered
 * one.
 */
export function sweepNotes(view: NoteFacts, quantity: Quantity): SweepNote[] {
  const notes: SweepNote[] = [];
  if (view.status === "none") notes.push({ kind: "none", warn: false, urgent: true });
  else if (view.status === "failed") notes.push({ kind: "failed", warn: true, urgent: true });
  // Storm-relative with nothing to take out, no storm selected and no motion
  // set by hand: the way to one says more than that the sweep was dealiased,
  // and takes that note's place.
  const nothingTaken = quantity === "srv" && view.srv.motion.speedMs === 0;
  if (quantity !== "reflectivity" && view.dealiased === true && !nothingTaken) notes.push({ kind: "dealiased", warn: false, urgent: false });
  else if (quantity !== "reflectivity" && view.dealiased === false) notes.push({ kind: "not_dealiased", warn: true, urgent: true });
  if (nothingTaken) notes.push({ kind: "srv_hint", warn: false, urgent: false });
  // A coefficient some networks send unfiltered, drawn only where the echo
  // is strong enough to read: blank there is not dry.
  if (quantity === "rhohv" && view.sourceQuantity === "URHOHV") notes.push({ kind: "unfiltered", warn: false, urgent: false });
  return notes;
}

/** The note a phone's pill shows as a disc: the first the reader must know, or none. */
export function pillNote(notes: readonly SweepNote[]): SweepNote | null {
  return notes.find((note) => note.urgent) ?? null;
}

/** A message: its translation key, and what it fills in. */
export interface Message {
  key: string;
  values?: Record<string, string>;
}

/** A note as a wide screen's badge says it: short, with its whole sentence as the title. */
export function noteBadge(kind: NoteKind, dealiaser: string | null): { text: Message; title: Message } {
  switch (kind) {
    case "dealiased": {
      const text = { key: "site.dealiased" };
      return { text, title: dealiaser ? { key: "site.dealiased_by", values: { dealiaser } } : text };
    }
    case "not_dealiased": return { text: { key: "site.not_dealiased_badge" }, title: { key: "site.not_dealiased" } };
    case "srv_hint": return { text: { key: "site.srv_hint_badge" }, title: { key: "site.srv_hint" } };
    case "unfiltered": return { text: { key: "site.unfiltered_badge" }, title: { key: "site.unfiltered" } };
    default: return { text: { key: `site.${kind}` }, title: { key: `site.${kind}` } };
  }
}

/**
 * A note written out whole, as the sheet and a phone's disc say it. That a
 * sweep was dealiased is said plainly; what dealiased it is the badge's title.
 */
export function noteSentence(kind: NoteKind): Message {
  return noteBadge(kind, null).title;
}
