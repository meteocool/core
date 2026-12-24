import assert from "node:assert/strict";
import test from "node:test";
import { shownSightings } from "../../src/lib/chase/sightings.ts";
import type { TeamView } from "../../src/lib/chase/team.ts";

/** 14:05 UTC. */
const T = Date.UTC(2026, 11, 24, 14, 5);

const view = {
  team: { id: "0123456789abcdef", name: "Gewitterjäger", colour: 3 },
  members: [{ id: "1a2b3c4d", name: "Nina", colour: 0 }],
  sightings: [
    { id: "aa000002", member: "1a2b3c4d", lat: 50.5, lon: 9.5, falling: "hail", hailMm: 20, t: T + 600_000 },
    { id: "aa000001", member: "1a2b3c4d", lat: 50.4, lon: 9.4, falling: "rain", hailMm: null, t: T },
    // Seen by someone who has left the team since.
    { id: "aa000000", member: "ffffffff", lat: 50.3, lon: 9.3, falling: "snow", hailMm: null, t: T },
  ],
} as unknown as TeamView;

test("a sighting says who saw it and when, and how large the hail was", () => {
  const shown = shownSightings(view, "en-GB", "UTC");
  assert.deepEqual(shown.map(({ label }) => label), ["20 mm · Nina · 14:15", "Nina · 14:05", "14:05"]);
  assert.deepEqual(shown.map(({ name, clock }) => [name, clock]), [["Nina", "14:15"], ["Nina", "14:05"], ["", "14:05"]]);
});

test("its colour is its member's, and the team's once they have left", () => {
  assert.deepEqual(shownSightings(view, "en-GB", "UTC").map(({ colour }) => colour), [0, 0, 3]);
});

test("no team, no sightings", () => {
  assert.deepEqual(shownSightings(null, "en-GB"), []);
});
