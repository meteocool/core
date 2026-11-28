import assert from "node:assert/strict";
import test from "node:test";

const { networkRows, delayMinutes } = await import("../../src/lib/networkLatency.ts");

/** Each radar network's newest scan and its delay, for the status sheet. */

const radar = (domain: string, newest: number | null, state: "ok" | "delayed" | "down" = "ok") =>
  ({ kind: "radar" as const, domain, newest, state });

test("a network's delay is from its scan to its frame being made", () => {
  const [row] = networkRows([radar("pl", 900)], { pl: { upstream_time: 1000, processed_time: 1300 } });
  assert.deepEqual(row, { domain: "pl", scan: 1000, delay: 300, state: "ok" });
});

test("without a fresh frame, the status's newest scan and no delay", () => {
  const [row] = networkRows([radar("no", 800, "down")], {});
  assert.deepEqual(row, { domain: "no", scan: 800, delay: null, state: "down" });
});

test("a frame the status says nothing of is listed without a state", () => {
  const [row] = networkRows([], { us: { upstream_time: 1000, processed_time: 1060 } });
  assert.deepEqual(row, { domain: "us", scan: 1000, delay: 60, state: null });
});

test("only radar components count, and a frame made before its scan has no delay", () => {
  const rows = networkRows(
    [{ kind: "forecast", domain: "fr", newest: 1, state: "ok" }, { kind: "lightning", newest: 1, state: "ok" }],
    { ch: { upstream_time: 1000, processed_time: 900 } },
  );
  assert.deepEqual(rows.map((row) => [row.domain, row.delay]), [["ch", null]]);
});

test("sorted by rank, then by name", () => {
  const rows = networkRows(
    [radar("se", 1), radar("de", 1), radar("eu", 1), radar("cz", 1)],
    {},
    (domain) => ({ se: "Sweden", de: "Germany", eu: "Europe", cz: "Czechia" })[domain]!,
    (domain) => (domain === "de" ? 0 : domain === "eu" ? 2 : 1),
  );
  assert.deepEqual(rows.map((row) => row.domain), ["de", "cz", "se", "eu"]);
});

test("delays read to the tenth of a minute under ten, whole above", () => {
  assert.equal(delayMinutes(174, "en"), "2.9");
  assert.equal(delayMinutes(174, "de"), "2,9");
  assert.equal(delayMinutes(180, "en"), "3");
  assert.equal(delayMinutes(754, "en"), "13");
});
