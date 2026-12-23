import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { noteBadge, noteSentence, phonePill, pillLabelKey, pillNote, sweepNotes, type NoteFacts } from "../../src/lib/siteTray.ts";
import { QUANTITIES, type Quantity } from "../../src/lib/siteSweeps.ts";

const EVERY: Quantity[] = QUANTITIES.map(({ quantity }) => quantity);

/**
 * A phone's pill is one row that never scrolls: reflectivity and velocity
 * have segments of their own, and the third segment opens the sheet with the
 * rest, naming the chosen one while that is one only the sheet has.
 */
test("a phone's pill has segments for reflectivity and velocity, and an opener for the rest", () => {
  assert.deepEqual(phonePill(EVERY, "reflectivity"), { segments: ["reflectivity", "velocity"], opener: null });
  assert.deepEqual(phonePill(EVERY, "velocity"), { segments: ["reflectivity", "velocity"], opener: null });
});

test("a quantity only the sheet has is named on the opener while it is chosen", () => {
  for (const quantity of ["srv", "rhohv", "zdr", "shear", "divergence"] as Quantity[]) {
    assert.deepEqual(phonePill(EVERY, quantity), { segments: ["reflectivity", "velocity"], opener: quantity });
  }
});

test("a radar with velocity and no more has storm-relative, which comes with it, behind the opener", () => {
  assert.deepEqual(phonePill(["reflectivity", "velocity", "srv"], "velocity"), { segments: ["reflectivity", "velocity"], opener: null });
  assert.deepEqual(phonePill(["reflectivity", "velocity", "srv"], "srv"), { segments: ["reflectivity", "velocity"], opener: "srv" });
});

test("a radar without velocity has a segment for reflectivity alone", () => {
  assert.deepEqual(phonePill(["reflectivity"], "reflectivity"), { segments: ["reflectivity"], opener: null });
  // Chosen on another radar and kept until this one's listing settles it.
  assert.deepEqual(phonePill(["reflectivity", "rhohv", "zdr"], "velocity"), { segments: ["reflectivity"], opener: "velocity" });
});

test("the opener says More until a quantity of its own is chosen", () => {
  assert.equal(pillLabelKey(null, false), "site.quantity.more");
  assert.equal(pillLabelKey(null, true), "site.quantity.more");
  assert.equal(pillLabelKey("shear", false), "site.quantity.shear");
});

test("a pill short of room says the names short, and leaves the abbreviations as they are", () => {
  assert.equal(pillLabelKey("reflectivity", false), "site.quantity.reflectivity");
  assert.equal(pillLabelKey("reflectivity", true), "site.quantity.reflectivity_short");
  assert.equal(pillLabelKey("velocity", true), "site.quantity.velocity_short");
  assert.equal(pillLabelKey("srv", true), "site.quantity.srv_short");
  // Short in English, and long in other languages.
  assert.equal(pillLabelKey("shear", true), "site.quantity.shear_short");
  assert.equal(pillLabelKey("divergence", true), "site.quantity.divergence_short");
  assert.equal(pillLabelKey("rhohv", true), "site.quantity.rhohv");
  assert.equal(pillLabelKey("zdr", true), "site.quantity.zdr");
});

const facts = (overrides: Partial<Omit<NoteFacts, "srv">> & { speedMs?: number } = {}): NoteFacts => ({
  status: overrides.status ?? "shown",
  dealiased: overrides.dealiased === undefined ? null : overrides.dealiased,
  sourceQuantity: overrides.sourceQuantity ?? null,
  srv: { motion: { speedMs: overrides.speedMs ?? 5 } },
});
const kinds = (view: NoteFacts, quantity: Quantity) => sweepNotes(view, quantity).map((note) => note.kind);

test("a sweep drawn as it should be has nothing to say", () => {
  assert.deepEqual(sweepNotes(facts(), "reflectivity"), []);
  assert.equal(pillNote(sweepNotes(facts(), "reflectivity")), null);
});

test("a step without a sweep, or one that could not be loaded, is said first and shown on the pill", () => {
  const none = sweepNotes(facts({ status: "none" }), "velocity");
  assert.deepEqual(none, [{ kind: "none", warn: false, urgent: true }]);
  assert.equal(pillNote(none)?.kind, "none");
  const failed = sweepNotes(facts({ status: "failed" }), "reflectivity");
  assert.deepEqual(failed, [{ kind: "failed", warn: true, urgent: true }]);
  assert.equal(pillNote(failed)?.kind, "failed");
});

test("velocity that was not dealiased is a caution on the pill; dealiased is said in the sheet alone", () => {
  const folded = sweepNotes(facts({ dealiased: false }), "velocity");
  assert.deepEqual(folded, [{ kind: "not_dealiased", warn: true, urgent: true }]);
  assert.equal(pillNote(folded)?.kind, "not_dealiased");
  const unfolded = sweepNotes(facts({ dealiased: true }), "velocity");
  assert.deepEqual(unfolded, [{ kind: "dealiased", warn: false, urgent: false }]);
  assert.equal(pillNote(unfolded), null);
  // Reflectivity is never folded, whatever its sweep says.
  assert.deepEqual(kinds(facts({ dealiased: false }), "reflectivity"), []);
});

test("storm-relative velocity with no motion to take out says how to set one, in place of dealiased", () => {
  assert.deepEqual(kinds(facts({ dealiased: true, speedMs: 0 }), "srv"), ["srv_hint"]);
  assert.deepEqual(kinds(facts({ dealiased: true, speedMs: 12 }), "srv"), ["dealiased"]);
  // Not dealiased is still a caution, motion or not, and the one the pill shows.
  const folded = sweepNotes(facts({ dealiased: false, speedMs: 0 }), "srv");
  assert.deepEqual(folded.map((note) => note.kind), ["not_dealiased", "srv_hint"]);
  assert.equal(pillNote(folded)?.kind, "not_dealiased");
  assert.equal(pillNote(sweepNotes(facts({ dealiased: true, speedMs: 0 }), "srv")), null);
});

test("an unfiltered coefficient says so in the sheet, not on the pill", () => {
  const notes = sweepNotes(facts({ sourceQuantity: "URHOHV" }), "rhohv");
  assert.deepEqual(notes, [{ kind: "unfiltered", warn: false, urgent: false }]);
  assert.equal(pillNote(notes), null);
  assert.deepEqual(kinds(facts({ sourceQuantity: "RHOHV" }), "rhohv"), []);
});

test("a sweep still loading keeps the last one's notes, but not that there was none", () => {
  assert.deepEqual(kinds(facts({ status: "loading", dealiased: false }), "velocity"), ["not_dealiased"]);
});

test("a badge says a note short and its title whole; the sheet says it whole", () => {
  assert.deepEqual(noteBadge("not_dealiased", null), { text: { key: "site.not_dealiased_badge" }, title: { key: "site.not_dealiased" } });
  assert.deepEqual(noteBadge("failed", null), { text: { key: "site.failed" }, title: { key: "site.failed" } });
  assert.deepEqual(noteSentence("none"), { key: "site.none" });
  // What dealiased a sweep is the badge's title, not the sheet's sentence.
  assert.deepEqual(noteBadge("dealiased", "an unfolder 1.0").title, { key: "site.dealiased_by", values: { dealiaser: "an unfolder 1.0" } });
  assert.deepEqual(noteSentence("dealiased"), { key: "site.dealiased" });
});

/** The English catalogue, looked up along the dots of a key. */
const english = JSON.parse(readFileSync(new URL("../../src/locale/en.json", import.meta.url), "utf8"));
const say = (key: string): unknown => key.split(".").reduce<any>((node, part) => node?.[part], english);

test("every name and sentence the pill, its sheet and its badges can say is in the English catalogue", () => {
  const keys = new Set<string>();
  for (const short of [false, true]) {
    keys.add(pillLabelKey(null, short));
    for (const quantity of EVERY) keys.add(pillLabelKey(quantity, short));
  }
  for (const quantity of EVERY) keys.add(`site.sheet.${quantity}`).add(`site.sheet.${quantity}_hint`);
  for (const kind of ["none", "failed", "dealiased", "not_dealiased", "srv_hint", "unfiltered"] as const) {
    for (const dealiaser of [null, "an unfolder"]) {
      const { text, title } = noteBadge(kind, dealiaser);
      keys.add(text.key).add(title.key);
    }
  }
  for (const key of keys) assert.equal(typeof say(key), "string", `en.json has no "${key}"`);
});
